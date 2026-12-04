/* Browser-only storage. This test build has no account or network database. */
const LocalWorkspace = (() => {
    const prefix = 'control-center.test.v1.';
    const storageError = 'Could not save in this browser. Storage may be full or blocked; copy any unsaved text before leaving.';
    const showError = (message = storageError) => {
        const status = document.getElementById('local-storage-status');
        if (status) { status.textContent = message; status.hidden = false; }
    };
    function read(key, fallback) {
        try {
            const raw = localStorage.getItem(prefix + key);
            return raw === null ? fallback : JSON.parse(raw);
        } catch {
            showError('Could not read local browser storage. Check whether storage is blocked or the saved data is invalid.');
            return fallback;
        }
    }
    function write(key, data) {
        try {
            localStorage.setItem(prefix + key, JSON.stringify(data));
            const status = document.getElementById('local-storage-status');
            if (status) status.hidden = true;
            return null;
        } catch {
            showError();
            return { message: storageError };
        }
    }
    function from(table) {
        if (!['tasks', 'projects', 'scratchpad', 'ideas'].includes(table)) throw new Error('Unknown local collection');
        let op = 'select', payload, fields = '*', wantedOne = false, sortKey, ascending = true;
        const filters = [];
        const query = {
            select(columns = '*') { op = 'select'; fields = columns; return query; },
            eq(column, value) { filters.push([column, value]); return query; },
            order(column, options) { sortKey = column; ascending = options?.ascending !== false; return query; },
            single() { wantedOne = true; return query; },
            insert(values) { op = 'insert'; payload = values; return query; },
            upsert(values) { op = 'upsert'; payload = values; return query; },
            update(values) { op = 'update'; payload = values; return query; },
            delete() { op = 'delete'; return query; },
            then(resolve, reject) {
                return Promise.resolve().then(() => {
                    const key = 'table.' + table;
                    const rows = read(key, []);
                    const match = row => filters.every(([column, value]) => String(row[column]) === String(value));
                    if (op === 'select') {
                        let selected = rows.filter(match);
                        if (sortKey) selected.sort((a, b) => String(a[sortKey] || '').localeCompare(String(b[sortKey] || '')) * (ascending ? 1 : -1));
                        if (fields !== '*') selected = selected.map(row => Object.fromEntries(fields.split(',').map(field => [field.trim(), row[field.trim()]])));
                        return { data: wantedOne ? selected[0] || null : selected, error: null };
                    }
                    let next = rows;
                    if (op === 'delete') next = rows.filter(row => !match(row));
                    if (op === 'update') next = rows.map(row => match(row) ? { ...row, ...payload } : row);
                    if (op === 'insert') next = rows.concat((Array.isArray(payload) ? payload : [payload]).map(row => ({
                        id: crypto.randomUUID?.() || Date.now().toString(36) + Math.random().toString(36).slice(2),
                        created_at: new Date().toISOString(),
                        ...row
                    })));
                    if (op === 'upsert') {
                        const primary = table === 'scratchpad' || table === 'ideas' ? 'user_id' : 'id';
                        const pos = rows.findIndex(row => row[primary] === payload[primary]);
                        next = pos < 0 ? [...rows, payload] : rows.map((row, i) => i === pos ? { ...row, ...payload } : row);
                    }
                    return { data: null, error: write(key, next) };
                }).then(resolve, reject);
            }
        };
        return query;
    }
    return { from, read, write };
})();
