CONTROL CENTER | LOCAL TEST COPY
Source baseline: Donavin Redding's Control-Center repository, commit d4419c7.

START
1. Extract the ZIP into a new folder. Keep the HTML, JavaScript, CSS, and
   images together. Do not overwrite the current live site.
2. From that folder, use VS Code Live Server to open index.html, or run
   python -m http.server 8000 and visit http://localhost:8000/ in a browser.
   Use the same local address and browser profile on each visit to retain
   the test data. Direct file opening can isolate storage on different
   pages, so use a local web server for actual testing.
3. On desktop, check the three-column board and scratchpad. On phone,
   use Menu to navigate and tap the task arrow buttons to move tasks.

WHAT CHANGED
- Fixed narrow-screen overflow on Projects and My Websites. A compact
  mobile menu and task form leave more space for the Focus Board.
- Restored a three-column Focus Board at tablet and desktop widths,
  with stacked columns and larger task buttons on phones.
- No login, Supabase, live database, or account data in this copy.
  Tasks, projects, scratchpads, ideas, and website notes live in the
  browser. This is an independent workspace; it does not import old data.
- YouTube, space news, and site previews are optional; they go online
  only when requested. Outbound links still open their original sites.
  The private Google Sheet embed is intentionally not bundled.
- Browser storage can be cleared by the browser, and it is not a backup.
  Use sample information for this test copy.

CHECKED
Headless Chromium, local HTTP, at 320, 390, 820, and 1440 pixels:
all nine static pages, project detail, no horizontal overflow, no
uncaught page errors, no external requests on startup, task creation,
move/complete/clear and reload, scratchpad/ideas/finance notes after
navigation, project creation and project notes, and website addition
and persistence. The 390px and 1440px home layouts were visually
reviewed. Real Android/Safari and live third-party feeds were not tested.
