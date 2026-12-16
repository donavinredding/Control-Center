/* Shared controls for Home, Add-on, Finance, Ideas and individual projects. */
(() => {
    'use strict';
    const editors = new WeakSet();
    const allowed = new Set('A B BLOCKQUOTE BR CODE DIV EM H1 H2 H3 H4 HR I IMG LI OL P PRE S SPAN STRIKE STRONG U UL'.split(' '));
    const discard = new Set('SCRIPT STYLE IFRAME OBJECT EMBED SVG MATH TEMPLATE NOSCRIPT'.split(' '));
    const colliding = 'Another copy has changes. Your draft is on this device.';
    const safeImage = /^(?:data:image\/(?:png|jpe?g|webp|gif|avif);base64,[a-z\d+/=\s]+)$/i;
    const safeLink = raw => {
        try {
            const input = raw.trim();
            if (!input || /[\s<>"']/u.test(input)) return '';
            const url = new URL(/^[a-z][a-z\d+.-]*:/i.test(input) ? input : 'https://' + input);
            return /^(https?:)$/.test(url.protocol) && !url.username && !url.password ? url.href : '';
        } catch { return ''; }
    };
    function cleanHTML(html) {
        const src = document.createElement('template');
        src.innerHTML = typeof html === 'string' ? html : '';
        const target = document.createElement('div');
        function copy(node, into) {
            if (node.nodeType === 3) { into.append(document.createTextNode(node.data)); return; }
            if (node.nodeType !== 1 || discard.has(node.tagName)) return;
            const tag = node.tagName;
            const item = allowed.has(tag) ? document.createElement(tag) : into;
            if (tag === 'A') {
                const raw = node.getAttribute('href');
                const href = raw && safeLink(raw);
                if (href) { item.href = href; item.target = '_blank'; item.rel = 'noopener noreferrer'; item.title = 'Ctrl-click or tap to open'; }
            }
            if (tag === 'IMG') {
                const url = node.getAttribute('src') || '';
                if (!safeImage.test(url) && !/^https?:\/\//i.test(url)) return;
                item.src = url;
                item.alt = node.getAttribute('alt') || 'Note image';
                item.referrerPolicy = 'no-referrer';
            }
            if (tag === 'SPAN' || tag === 'FONT') {
                if (item !== into && ['rgb(255, 222, 130)','#ffde82'].includes(node.style.backgroundColor)) {
                    item.style.backgroundColor = '#ffde82'; item.style.color = '#21180a';
                }
            }
            if (tag === 'LI' && node.hasAttribute('data-pad-check')) {
                item.dataset.padCheck = node.dataset.padCheck === 'done' ? 'done' : 'open';
            }
            if (item !== into) into.append(item);
            for (const child of node.childNodes) copy(child, item);
        }
        for (const node of src.content.childNodes) copy(node, target);
        return target.innerHTML;
    }
    function storage(key) { try { return localStorage.getItem(key); } catch { return null; } }
    function restore(key) { try { return JSON.parse(storage(key)); } catch { return null; } }
    function cache(key,value) { try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; } }
    const queue = new Map();
    function enqueue(key, action) {
        const next = (queue.get(key) || Promise.resolve()).catch(() => {}).then(action);
        queue.set(key, next);
        return next.finally(() => { if (queue.get(key) === next) queue.delete(key); });
    }
    function adapters(pad, user, db) {
        const id = pad.id;
        if (id === 'finance-ideas') return {local:true, id};
        const grouped = id.startsWith('idea-');
        const project = id === 'project-scratchpad';
        const projectId = new URLSearchParams(location.search).get('id');
        const table = project ? 'projects' : grouped ? 'ideas' : 'scratchpad';
        const col = project ? 'scratchpad' : 'content';
        const match = project ? 'id' : 'user_id';
        const value = project ? projectId : user.id;
        const read = async () => {
            if (!value) throw Error('Missing project');
            const {data,error} = await db.from(table).select(col).eq(match,value).maybeSingle();
            if (error || (project && !data)) throw error || Error('Project unavailable');
            let map = {};
            if (grouped && data?.content) {
                map = typeof data.content === 'string' ? JSON.parse(data.content) : data.content;
                if (!map || typeof map !== 'object' || Array.isArray(map)) throw Error('Invalid notes');
            }
            return {exists:!!data, raw:grouped ? map[id] : data?.[col], map};
        };
        const write = (html, base) => enqueue(user.id + ':' + table + ':' + value, async () => {
            const now = await read();
            if (cleanHTML(now.raw) !== base) return false;
            const next = grouped ? {...now.map,[id]:html} : html;
            let query;
            if (now.exists) {
                query = db.from(table).update({[col]:next}).eq(match,value);
            } else {
                query = db.from(table).insert({[match]:value,[col]:next});
            }
            const {data,error} = await query.select(match).maybeSingle();
            if (error || !data) throw error || Error('Write not confirmed');
            return true;
        });
        return {id:project ? id+':'+projectId : id, read, write};
    }
    function setup(pad,user,db) {
        if (editors.has(pad)) return;
        editors.add(pad);
        const model = adapters(pad,user,db);
        const key = 'control-center:pad:v1:'+user.id+':'+model.id;
        const draft = restore(key);
        const legacy = model.local || pad.id.startsWith('idea-') ? storage(pad.id) : null;
        let base = typeof draft?.base === 'string' ? draft.base : null;
        let dirty = !!draft?.dirty, state = model.local ? 'local' : 'loading';
        let timer, busy = false, lastRange, changed = 0;
        const history = {entries:[], index:-1, applying:false, kind:null, last:0};
        const historyBar = document.createElement('div'); historyBar.className='scratchpad-toolbar pad-toolbar pad-history';
        historyBar.setAttribute('role','group'); historyBar.setAttribute('aria-label','Edit history');
        const container = pad.parentElement;
        const toolbar = document.createElement('div'); toolbar.className = 'scratchpad-toolbar pad-toolbar';
        const formatting = document.createElement('div'); formatting.className = 'scratchpad-toolbar pad-toolbar pad-format';
        formatting.setAttribute('role','group'); formatting.setAttribute('aria-label','Text formatting');
        const status = document.createElement('span'); status.className = 'pad-status';
        status.setAttribute('role','status');
        const tell = msg => { status.textContent = msg; };
        function btn(label,fn,row=toolbar) {
            const b = document.createElement('button'); b.type='button'; b.className='scratchpad-tool-btn';
            b.textContent=label; b.addEventListener('pointerdown', remember); b.addEventListener('click',()=>{history.kind=null;fn();});
            row.append(b); return b;
        }
        function remember() {
            if (pad.contentEditable !== 'true') return;
            const s = getSelection();
            if (s?.rangeCount && pad.contains(s.getRangeAt(0).commonAncestorContainer)) lastRange=s.getRangeAt(0).cloneRange();
        }
        function place() {
            pad.focus();
            const range = lastRange && pad.contains(lastRange.commonAncestorContainer) ? lastRange.cloneRange() : document.createRange();
            if (!lastRange || !pad.contains(lastRange.commonAncestorContainer)) { range.selectNodeContents(pad); range.collapse(false); }
            const selection = getSelection(); selection.removeAllRanges(); selection.addRange(range);
            return range;
        }
        function spot(node,offset) {
            const path=[];
            while(node!==pad && node?.parentNode){path.unshift(Array.prototype.indexOf.call(node.parentNode.childNodes,node));node=node.parentNode;}
            return node===pad?{path,offset}:null;
        }
        function positions(){
            const s=getSelection();
            if(!s?.rangeCount||!pad.contains(s.getRangeAt(0).commonAncestorContainer))return null;
            return [spot(s.anchorNode,s.anchorOffset),spot(s.focusNode,s.focusOffset)];
        }
        function nodeAt(position) {
            if(!position)return null;
            let node=pad;
            for(const i of position.path){node=node.childNodes[i];if(!node)return null;}
            return [node,Math.min(position.offset,node.nodeType===3?node.length:node.childNodes.length)];
        }
        function updateHistoryControls() {
            undoBtn.disabled=history.index<=0;
            redoBtn.disabled=history.index<0||history.index>=history.entries.length-1;
        }
        function startHistory() {
            if(history.index>=0)return;
            history.entries=[{html:pad.innerHTML,positions:positions()}];history.index=0;updateHistoryControls();
        }
        function captureBefore() {
            startHistory();
            const point=positions();
            if(point&&history.entries[history.index].html===pad.innerHTML)history.entries[history.index].positions=point;
        }
        function trackEdit(e) {
            if(history.applying)return;
            startHistory();
            const html=pad.innerHTML, current=history.entries[history.index];
            if(current.html===html)return;
            const next={html,positions:positions()}, now=Date.now();
            const kind=['insertText','deleteContentBackward','deleteContentForward','insertCompositionText'].includes(e.inputType)?e.inputType:null;
            const tip=history.index===history.entries.length-1;
            if(kind&&kind===history.kind&&tip&&history.index>0&&now-history.last<650) history.entries[history.index]=next;
            else {history.entries.splice(history.index+1);history.entries.push(next);history.index++;}
            history.kind=kind;history.last=now;
            let chars=history.entries.reduce((n,item)=>n+item.html.length,0);
            while(history.entries.length>2&&(history.entries.length>55||chars>2_500_000)){
                chars-=history.entries.shift().html.length;history.index--;
            }
            updateHistoryControls();
        }
        function restoreHistory(direction) {
            const index=history.index+direction;
            if(!history.entries[index]||pad.contentEditable!=='true')return;
            history.index=index;history.kind=null;history.applying=true;
            try {
                const item=history.entries[index];
                pad.innerHTML=cleanHTML(item.html);
                // Use the canonical markup to keep subsequent input and sync consistent.
                item.html=pad.innerHTML;
                pad.focus();
                const a=nodeAt(item.positions?.[0]), b=nodeAt(item.positions?.[1]);
                const selection=getSelection();
                if(a&&b) selection.setBaseAndExtent(...a,...b);
                else { const r=document.createRange();r.selectNodeContents(pad);r.collapse(false);selection.removeAllRanges();selection.addRange(r); }
                remember();updateFormatting();
                pad.dispatchEvent(new Event('input',{bubbles:true}));
            } finally {history.applying=false;updateHistoryControls();}
        }
        const undoBtn=btn('Undo',()=>restoreHistory(-1),historyBar), redoBtn=btn('Redo',()=>restoreHistory(1),historyBar);
        undoBtn.title='Undo (Ctrl+Z or Command+Z)';redoBtn.title='Redo (Ctrl+Y or Command+Shift+Z)';
        undoBtn.disabled=redoBtn.disabled=true;
        function insert(node) {
            if (pad.contentEditable !== 'true') return;
            const r=place();
            captureBefore();
            r.deleteContents(); r.insertNode(node); r.setStartAfter(node); r.collapse(true);
            const s=getSelection(); s.removeAllRanges(); s.addRange(r);
            remember(); pad.dispatchEvent(new Event('input',{bubbles:true}));
        }
        function link(url,label) {
            const a=document.createElement('a'); a.href=url; a.textContent=label||url; a.target='_blank'; a.rel='noopener noreferrer';
            const part=document.createElement('span'); part.append(a,document.createTextNode('\u00a0')); return part;
        }
        const safeExport = () => {
            const holder=document.createElement('div'); holder.innerHTML=cleanHTML(pad.innerHTML);
            const anchors=[...holder.querySelectorAll('a[href]')];
            anchors.forEach(a=>{ if(a.textContent!==a.href) a.append(' ('+a.href+')'); });
            holder.querySelectorAll('img').forEach(i=>i.replaceWith('[Image: '+i.alt+']'));
            holder.querySelectorAll('br').forEach(i=>i.replaceWith('\n'));
            holder.querySelectorAll('li').forEach(i=>i.prepend(i.dataset.padCheck==='done'?'[x] ':i.hasAttribute('data-pad-check')?'[ ] ':'• '));
            holder.querySelectorAll('div,p,li,h1,h2,h3,h4,pre').forEach(i=>i.append('\n'));
            const url=URL.createObjectURL(new Blob([holder.textContent],{type:'text/plain;charset=utf-8'}));
            const a=document.createElement('a'); a.href=url; a.download=model.id.replace(/[^a-z0-9-]+/gi,'-')+'.txt'; a.click();
            setTimeout(()=>URL.revokeObjectURL(url),1000);
        };
        const addLink=btn('Add link',()=>{
            const selected=lastRange?.toString()||'';
            const value=prompt('Website address');
            if(value===null) return;
            const href=safeLink(value);
            if(!href) return tell('Enter a valid web address.');
            insert(link(href,selected));
        });
        const input=document.createElement('input'); input.type='file'; input.accept='image/png,image/jpeg,image/webp,image/gif,image/avif'; input.hidden=true;
        const addImg=btn('Add image',()=>input.click());
        async function addImage(file) {
            if(!file)return;
            if(!/^image\/(png|jpeg|webp|gif|avif)$/i.test(file.type))return tell('Choose a PNG, JPG, WebP, GIF or AVIF image.');
            if(file.size>8_000_000)return tell('Choose an image under 8 MB.');
            try {
                const url=URL.createObjectURL(file);
                const img=new Image();
                try { img.src=url; await img.decode(); } finally { URL.revokeObjectURL(url); }
                const ratio=Math.min(1,1000/Math.max(img.naturalWidth,img.naturalHeight));
                const canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(img.naturalWidth*ratio));canvas.height=Math.max(1,Math.round(img.naturalHeight*ratio));
                canvas.getContext('2d').drawImage(img,0,0,canvas.width,canvas.height);
                const result=document.createElement('img');result.src=canvas.toDataURL('image/webp',.76);result.alt='Note image';
                if(!safeImage.test(result.src)) throw Error('Could not encode');
                insert(result);
            } catch { tell('Could not add that image.'); }
        }
        input.addEventListener('change',()=>{addImage(input.files[0]);input.value='';});
        const formatButtons = [];
        function command(name,value) {
            if (pad.contentEditable!=='true') return;
            place();captureBefore();
            const before=pad.innerHTML;
            document.execCommand(name,false,value??null);
            remember(); updateFormatting();
            if(before!==pad.innerHTML&&history.entries[history.index]?.html!==pad.innerHTML)pad.dispatchEvent(new Event('input',{bubbles:true}));
        }
        function format(label,icon,cmd){
            const b=btn(icon,()=>command(cmd),formatting);
            b.setAttribute('aria-label',label);b.title=label;
            formatButtons.push([b,cmd]);return b;
        }
        format('Bold','B','bold').classList.add('pad-bold');
        format('Italic','I','italic').classList.add('pad-italic');
        format('Underline','U','underline').classList.add('pad-underline');
        format('Strikethrough','S','strikeThrough').classList.add('pad-strike');
        const heading=btn('Heading',()=>{ place(); if(!activeRow())command('formatBlock',document.queryCommandValue('formatBlock').toLowerCase()==='h3'?'div':'h3'); },formatting);
        const highlight=btn('Highlight',()=>{ place(); const on=['rgb(255, 222, 130)','#ffde82'].includes(document.queryCommandValue('hiliteColor')); command('hiliteColor',on?'transparent':'#ffde82'); },formatting);
        const clearFormat=btn('Clear formatting',()=>command('removeFormat'),formatting);
        format('Bulleted list','• List','insertUnorderedList');
        format('Numbered list','1. List','insertOrderedList');
        function activeRow(node=getSelection()?.anchorNode) {
            const row=(node?.nodeType===1?node:node?.parentElement)?.closest('li[data-pad-check]');
            return row&&pad.contains(row)?row:null;
        }
        // A collapsed selection targets just the sentence at the caret, not its neighbors.
        function checklistSentence(range) {
            if(!range.collapsed)return false;
            const owner=range.startContainer.nodeType===1?range.startContainer:range.startContainer.parentElement;
            if(owner.closest('li'))return false;
            const block=owner.closest('p,div,h1,h2,h3,h4,blockquote');
            if(!block||!pad.contains(block)||block.querySelector('p,div,h1,h2,h3,h4,blockquote,ul,ol,pre,br,img'))return false;
            const text=block.textContent;
            if(!text.trim())return false;
            const prefix=document.createRange();prefix.selectNodeContents(block);prefix.setEnd(range.startContainer,range.startOffset);
            const caret=prefix.toString().length;
            const spans=[];
            let lineOffset=0;
            for(const line of text.split('\n')){
                if(typeof Intl.Segmenter==='function'){
                    for(const part of new Intl.Segmenter('en',{granularity:'sentence'}).segment(line)){
                        if(part.segment.trim())spans.push([lineOffset+part.index,lineOffset+part.index+part.segment.length]);
                    }
                } else {
                    for(const part of line.matchAll(/[^.!?]+(?:[.!?]+[”"’')\]]*|$)/g)){
                        if(part[0].trim())spans.push([lineOffset+part.index,lineOffset+part.index+part[0].length]);
                    }
                }
                lineOffset+=line.length+1;
            }
            if(spans.length<2)return false;
            const source=spans.find(([a,b])=>caret>=a&&caret<b)||[...spans].reverse().find(([a])=>a<=caret)||spans[0];
            let [start,end]=source;
            while(start<end&&/\s/.test(text[start]))start++;
            while(end>start&&/\s/.test(text[end-1]))end--;
            const at=offset=>{
                const nodes=document.createTreeWalker(block,NodeFilter.SHOW_TEXT);
                let n;
                while((n=nodes.nextNode())){if(offset<=n.length)return [n,offset];offset-=n.length;}
                return [block,block.childNodes.length];
            };
            const contents=(a,b)=>{
                const r=document.createRange();r.setStart(...at(a));r.setEnd(...at(b));return r.cloneContents();
            };
            const before=contents(0,start), sentence=contents(start,end), after=contents(end,text.length);
            const list=document.createElement('ul'), item=document.createElement('li');
            item.dataset.padCheck='open';item.append(sentence);list.append(item);
            const portion=fragment=>{const outer=block===pad?document.createElement('div'):block.cloneNode(false);outer.append(fragment);return outer;};
            const parts=[];
            if(before.textContent.trim())parts.push(portion(before));
            parts.push(list);
            if(after.textContent.trim())parts.push(portion(after));
            if(block===pad)pad.replaceChildren(...parts);else block.replaceWith(...parts);
            const selection=getSelection(), target=document.createRange();
            target.selectNodeContents(item);target.collapse(false);
            selection.removeAllRanges();selection.addRange(target);
            remember();updateFormatting();pad.dispatchEvent(new Event('input',{bubbles:true}));
            return true;
        }
        const check=btn('Checklist',()=>{
            const r=place(), selection=getSelection();captureBefore();
            if(checklistSentence(r))return;
            const selectedRows=[...pad.querySelectorAll('li')].filter(li=>r.intersectsNode(li));
            if(selectedRows.length&&selectedRows.every(li=>li.hasAttribute('data-pad-check'))) {
                selectedRows.forEach(li=>li.removeAttribute('data-pad-check'));
            } else {
                if(!selectedRows.length) document.execCommand('insertUnorderedList',false,null);
                const current=selection.rangeCount?selection.getRangeAt(0):null;
                const rows=selectedRows.length?selectedRows:[...pad.querySelectorAll('li')].filter(li=>current?.intersectsNode(li));
                for(const li of rows) if(!li.hasAttribute('data-pad-check'))li.dataset.padCheck='open';
            }
            remember(); updateFormatting(); pad.dispatchEvent(new Event('input',{bubbles:true}));
        },formatting);
        check.title='Start a checklist or turn selected checklist items into bullets';
        function updateFormatting() {
            const s=getSelection();
            if(!s?.rangeCount||!pad.contains(s.getRangeAt(0).commonAncestorContainer))return;
            const row=activeRow();
            for(const [button,cmd] of formatButtons)button.setAttribute('aria-pressed',String((cmd==='insertUnorderedList'||cmd==='insertOrderedList')&&row?false:document.queryCommandState(cmd)));
            check.setAttribute('aria-pressed',String(!!row));
            heading.setAttribute('aria-pressed',String(document.queryCommandValue('formatBlock').toLowerCase()==='h3'));
            highlight.setAttribute('aria-pressed',String(['rgb(255, 222, 130)','#ffde82'].includes(document.queryCommandValue('hiliteColor'))));
        }
        document.addEventListener('selectionchange',()=>{remember();updateFormatting();});
        function processedEnter(e) {
            if(e.defaultPrevented||e.isComposing) return;
            const s=getSelection();
            if(!s?.rangeCount)return;
            const r=s.getRangeAt(0), row=activeRow(r.startContainer);
            if(!row||(!r.collapsed&&activeRow(r.endContainer)!==row))return;
            // Shift+Enter remains a line break within the same task.
            e.preventDefault();captureBefore();
            if(!r.collapsed)r.deleteContents();
            const empty=!row.textContent.replace(/[\u200b\u00a0]/g,'').trim()&&!row.querySelector('img');
            const next=document.createElement(empty?'div':'li');
            if(empty) {
                const list=row.parentElement;
                const tail=list.cloneNode(false);
                while(row.nextSibling)tail.append(row.nextSibling);
                next.append(document.createElement('br'));list.after(next);
                if(tail.childElementCount)next.after(tail);
                row.remove();if(!list.childElementCount)list.remove();
            } else {
                const remainder=r.cloneRange();
                remainder.setEnd(row,row.childNodes.length);
                next.append(remainder.extractContents());next.dataset.padCheck='open';
                if(!next.hasChildNodes())next.append(document.createElement('br'));
                if(!row.hasChildNodes())row.append(document.createElement('br'));
                row.after(next);
            }
            const caret=document.createRange();caret.setStart(next,0);caret.collapse(true);
            s.removeAllRanges();s.addRange(caret);remember();updateFormatting();pad.dispatchEvent(new Event('input',{bubbles:true}));
        }
        const exportBtn=btn('Export text',safeExport);
        const save=btn('Sync now',()=>{ if(state==='conflict') tell(colliding+' Export text to keep a copy.'); else if(state==='offline') initialize(); else flush(); });
        save.hidden=model.local;
        container.prepend(historyBar,formatting,toolbar); container.append(input,status);
        for(const b of [addLink,addImg,check,exportBtn,heading,highlight,clearFormat,...formatButtons.map(x=>x[0])]) b.disabled=true;
        pad.setAttribute('role','textbox');pad.setAttribute('aria-multiline','true');pad.setAttribute('aria-label',pad.id==='project-scratchpad'?'Project scratchpad':pad.id==='finance-ideas'?'Financial goals scratchpad':pad.id==='scratchpad'?'Scratchpad':pad.id.replace('idea-','')+' ideas');
        ['keyup','pointerup','focusout'].forEach(event=>pad.addEventListener(event,remember));
        pad.addEventListener('keydown',e=>{
            const key=e.key.toLowerCase();
            if((e.ctrlKey||e.metaKey)&&!e.altKey&&(key==='z'||key==='y')) {
                e.preventDefault();restoreHistory(key==='y'||e.shiftKey?1:-1);return;
            }
            if((e.ctrlKey||e.metaKey)&&e.key==='Enter') {
                const s=getSelection()?.anchorNode; const row=(s?.nodeType===1?s:s?.parentElement)?.closest('[data-pad-check]');
                if(row&&pad.contains(row)){e.preventDefault();toggle(row);}
            } else if(e.key==='Enter'&&!e.shiftKey&&!e.altKey) processedEnter(e);
        });
        pad.addEventListener('beforeinput',e=>{
            if(['historyUndo','historyRedo'].includes(e.inputType)&&e.cancelable){e.preventDefault();restoreHistory(e.inputType==='historyUndo'?-1:1);return;}
            captureBefore();
            if(e.inputType==='insertParagraph'&&e.cancelable)processedEnter(e);
        });
        function toggle(item){captureBefore();item.dataset.padCheck=item.dataset.padCheck==='done'?'open':'done';pad.dispatchEvent(new Event('input',{bubbles:true}));}
        pad.addEventListener('click',e=>{
            const row=e.target.closest('li[data-pad-check]');
            if(row&&e.clientX>=row.getBoundingClientRect().left&&e.clientX<row.getBoundingClientRect().left+31){e.preventDefault();toggle(row);}
            const a=e.target.closest('a[href]');
            if(a && (e.ctrlKey||e.metaKey||matchMedia('(pointer:coarse)').matches)){e.preventDefault();window.open(a.href,'_blank','noopener,noreferrer');}
        });
        pad.addEventListener('paste',e=>{
            e.preventDefault();remember();
            const files=[...e.clipboardData.files];if(files.length){void addImage(files[0]);return;}
            const text=e.clipboardData.getData('text/plain');
            if(!text)return;
            if(/^(https?:\/\/|www\.)\S+$/i.test(text.trim())&&safeLink(text.trim())) insert(link(safeLink(text.trim()),text.trim()));
            else insert(document.createTextNode(text));
        });
        pad.addEventListener('drop',e=>{
            e.preventDefault();remember();
            const file=e.dataTransfer.files[0];if(file)void addImage(file);
            else {const text=e.dataTransfer.getData('text/plain');if(text)insert(document.createTextNode(text));}
        });
        function persist() {
            const ok=cache(key,{html:cleanHTML(pad.innerHTML),base,dirty});
            return ok;
        }
        pad.addEventListener('input',e=>{
            if(e.inputType==='insertParagraph'){
                const li=activeRow();
                if(li?.dataset.padCheck==='done'&&!li.textContent.trim()&&!li.querySelector('img'))li.dataset.padCheck='open';
            }
            trackEdit(e);
            dirty=!model.local;changed++;
            const saved=persist();
            if(model.local) return tell(saved?'Saved on this device':'Storage is full or unavailable. Export before leaving.');
            if(state==='ready') {clearTimeout(timer);timer=setTimeout(flush,550);}
            tell(!saved?'Could not save on this device. Export before leaving.':state==='ready'?'Saved on device · Syncing…':state==='conflict'?colliding:'Saved on device · Cloud not synced');
        });
        async function flush() {
            if(state!=='ready'||busy||!dirty) return;
            clearTimeout(timer);busy=true;const version=changed;const html=cleanHTML(pad.innerHTML);
            try {
                if(!await model.write(html,base)){state='conflict';tell(colliding+' Export text to keep a copy.');return;}
                base=html;dirty=changed!==version;
                persist();tell(dirty?'Saved on device · Syncing…':'Synced');
            } catch { state='offline';tell((persist()?'Saved on device':'Not saved on this device')+' · Sync failed. Tap Sync now to retry.'); }
            finally {busy=false;if(state==='ready'&&dirty)void flush();}
        }
        async function initialize() {
            if(state==='sync-loading') return;
            state='sync-loading';
            tell('Loading notes…');
            try {
                const cloud=await model.read(), remote=cleanHTML(cloud.raw);
                if(dirty && base!==remote && !(base===null && !remote)) {
                    state='conflict';tell(colliding+' Export text to keep a copy.');
                } else {
                    if(!dirty&&changed===0) {
                        pad.innerHTML=remote||(!cloud.raw ? cleanHTML(legacy) : '');
                        // Retain earlier local text without uploading it on page load.
                    }
                    if(!dirty&&cloud.raw&&legacy&&cleanHTML(legacy)!==remote){
                        const legacyBtn=btn('Export earlier local note',()=>{
                            const temp=document.createElement('a');temp.href=URL.createObjectURL(new Blob([new DOMParser().parseFromString(cleanHTML(legacy),'text/html').body.textContent],{type:'text/plain'}));temp.download=pad.id+'-earlier.txt';temp.click();setTimeout(()=>URL.revokeObjectURL(temp.href),1000);
                        });legacyBtn.title='Earlier notes from this browser are separate from the cloud copy.';
                    }
                    base=remote;state='ready';persist();
                    tell(dirty?'Saved on device · Syncing…':'Synced');
                    if(dirty) void flush();
                }
            } catch {state='offline';tell('Cloud unavailable · You can edit and save on this device.');}
            finally { enable(); }
        }
        function enable(){startHistory();pad.contentEditable='true';for(const b of [addLink,addImg,check,exportBtn,heading,highlight,clearFormat,...formatButtons.map(x=>x[0])]) b.disabled=false;}
        if(draft)pad.innerHTML=cleanHTML(draft.html);
        else if(legacy)pad.innerHTML=cleanHTML(legacy);
        if(model.local){enable();tell('Saved on this device');}
        else {
            tell('Loading notes…');
            void initialize();
            window.addEventListener('online',()=>{if(state==='offline')void initialize();});
        }
    }
    window.startScratchpads=(user,db)=>document.querySelectorAll('.scratchpad-box[contenteditable]').forEach(p=>setup(p,user,db));
})();
