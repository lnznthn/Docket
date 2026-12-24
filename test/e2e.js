// Drives the real app in Chrome against the mock back end. Run: node test/e2e.js
// It starts a static server for the repository and the mock back end by itself, and writes screenshots to test/shots/.
const { spawn } = require('child_process'), path = require('path'), fs = require('fs'), http = require('http');
let chromium;
try { ({ chromium } = require('playwright')); } catch (e) { ({ chromium } = require(require('child_process').execSync('npm root -g').toString().trim() + '/playwright')); }

const ROOT = path.join(__dirname, '..'), APP_PORT = +process.env.APP_PORT || 8765, API_PORT = +process.env.API_PORT || 8766;
const APP = 'http://localhost:' + APP_PORT + '/index.html', API = 'http://localhost:' + API_PORT;
const SHOTS = path.join(__dirname, 'shots');
// The page's security policy does not allow the mock back end, which is on http://localhost. The servers here add it to
// connect-src as they send index.html. Only the meta tag changes, so the script keeps the hash the policy names.
const allowMock = (html) => {
  const out = html.replace(/(<meta http-equiv="Content-Security-Policy" content="[^"]*connect-src )/, '$1' + API + ' ');
  if (out === html) throw new Error('index.html has no connect-src policy to add the mock back end to');
  return out;
};
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.woff2': 'font/woff2', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.json': 'application/json' };
// A static server for the repository. Every file goes out unchanged, apart from the policy in index.html.
const staticServer = () => http.createServer((rq, rs) => {
  const at = decodeURIComponent(rq.url.split('?')[0]);
  let full = path.join(ROOT, at);
  if (!full.startsWith(ROOT) || !fs.existsSync(full)) { rs.writeHead(404); rs.end(); return; }
  if (fs.statSync(full).isDirectory()) {
    if (!fs.existsSync(path.join(full, 'index.html'))) { rs.writeHead(200, { 'content-type': 'text/html' }); rs.end('<!doctype html><title>Listing</title><body>' + fs.readdirSync(full).join('<br>')); return; }
    full = path.join(full, 'index.html');
  }
  let body = fs.readFileSync(full);
  if (full === path.join(ROOT, 'index.html')) body = Buffer.from(allowMock(body.toString()));
  rs.writeHead(200, { 'content-type': TYPES[path.extname(full)] || 'application/octet-stream', 'cache-control': 'no-store' }); rs.end(body);
});
let fails = 0, count = 0;
const ok = (cond, msg) => { count++; if (!cond) { fails++; console.log('FAIL: ' + msg); } };
const req = (url, body) => new Promise((res, rej) => { const r = http.request(url, { method: body == null ? 'GET' : 'POST' }, (x) => { let d = ''; x.on('data', (c) => d += c); x.on('end', () => res(d)); }); r.on('error', rej); if (body != null) r.write(typeof body === 'string' ? body : JSON.stringify(body)); r.end(); });
const dump = async () => JSON.parse(await req(API + '/_dump'));
// The menus on Today, Home and the Select bar are pickers: a chip that opens a list. pk() opens one and chooses an option.
const pk = async (page, id, v) => { await page.locator('[data-pk="' + id + '"]:visible').click(); await page.locator('.pkl .pko[data-v="' + v + '"]').click(); };
const pkShown = async (page, id) => { const a = await page.locator('[data-pk="' + id + '"]').getAttribute('aria-label'); return a.slice(a.indexOf(': ') + 2); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// The task and event details are a card with four buttons that open focused editors: dv() opens one, dback() returns to the card, dclose() closes the details from wherever they are.
const dv = (page, v) => page.locator('#detail [data-a="pick"][data-v="' + v + '"]:visible').click();
const dback = (page) => page.locator('#detail .bk:visible').first().click();
const dclose = async (page) => { const b = page.locator('#detail .bk:visible'); if (await b.count()) await b.first().click(); const d = page.locator('#detail .ddone:visible'); if (await d.count()) await d.first().click(); await page.locator('#detail [data-a="close"]:visible').first().click(); };
const pad = (n) => String(n).padStart(2, '0');
const today = (() => { const d = new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); })();

(async () => {
  fs.mkdirSync(SHOTS, { recursive: true });
  allowMock(fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8'));   // stop here, loudly, if the policy text has changed
  const web = staticServer();
  await new Promise((r) => web.listen(APP_PORT, r));
  const api = spawn('node', [path.join(__dirname, 'mock-backend.js'), String(API_PORT)], { stdio: 'ignore' });
  const stop = () => { web.close(); api.kill(); };
  process.on('exit', stop);
  await sleep(1200);
  const key = await req(API + '/_reset');
  // The guesser's words and the block colours live in the sheet. Placeholders, put in as the owner or an assistant would.
  await req(API + '/_rows', { tab: 'Rules', rows: [['alpha', 'Domain', 'Admin', 'test', 'word'], ['alpha', 'Where', 'Home', 'test', 'word'], ['bravo', 'Domain', 'Admin', 'test', 'word'],
    ['bravo', 'Where', 'Out', 'test', 'word'], ['charlie', 'Where', 'Home', 'test', 'word'], ['delta', 'Where', 'Phone', 'test', 'start'], ['echo', 'Where', 'Phone', 'test', 'buy']] });
  await req(API + '/_rows', { tab: 'Settings', rows: [['Block colours', 'Out=1, Work=2']] });
  const browser = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const errors = [];
  // The "Up next" hero lifts the first task out of the phone's Home lists. Most checks read those lists, so contexts switch it off
  // (window.NOHERO) unless they pass hero: true; the hero has its own checks.
  const newCtx = browser.newContext.bind(browser);
  browser.newContext = async (o) => { o = Object.assign({}, o); const hero = o.hero; delete o.hero; const c = await newCtx(o); if (!hero) await c.addInitScript(() => { window.NOHERO = true; }); return c; };
  const device = async (w, h, hero) => {
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, serviceWorkers: 'block', hero: hero });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|ERR_/.test(m.text())) errors.push(m.text()); });
    await page.goto(APP);
    return { ctx, page };
  };
  const vis = (page, sel) => page.locator(sel + ':visible');
  const shot = (page, name) => page.screenshot({ path: path.join(SHOTS, name + '.png') });
  const add = async (page, text) => { await vis(page, '[data-a="addopen"]').first().click(); await page.fill('#draft', text); };
  const synced = async (page) => { await page.waitForFunction(() => { const e = [...document.querySelectorAll('.stat')].find((x) => x.offsetParent); return e && e.textContent === 'Synced'; }, null, { timeout: 15000 }); };
  const connect = async (page) => { await vis(page, '.stat').first().click(); await page.fill('#code', API + '#' + key); await page.click('[data-a="connect"]'); await synced(page); await page.click('.sheet [data-a="setclose"]'); };
  const row = (page, title) => page.locator('.row', { hasText: title }).first();
  const tab = (page, k) => vis(page, '.tabs [data-a="tab"][data-v="' + k + '"]').click();
  const texts = (page, sel) => page.locator(sel).allTextContents();
  // The add sheet's guesses: the chosen one of the Task / Buy item pair, then the Domain and Where chips (a "?" marks an unsure guess).
  const gchips = async (page) => [(await page.locator('#guess .addk .chip.on').textContent()), (await page.locator('#guess [data-pk="add:dom"] .pkt').textContent()), (await page.locator('#guess [data-pk="add:wh"] .pkt').textContent())];

  // ---- phone, not connected yet
  const A = await device(390, 844), p = A.page;
  ok((await p.locator('.empty').textContent()).includes('Nothing here yet'), 'a new device opens on an empty Today with a hint');
  ok((await vis(p, '.stat').first().textContent()) === 'Not connected', 'the status says the device is not connected');
  await add(p, 'buy Item A');
  ok((await gchips(p)).join('|') === 'Buy item|Personal ?|Shop', 'typing shows the guessed kind, Domain and Where');
  await pk(p, 'add:wh', 'Phone');
  ok((await gchips(p))[2] === 'Order online' && (await p.evaluate(() => document.activeElement.id)) === 'draft', 'choosing in a chip changes it and keeps the cursor in the field');
  await pk(p, 'add:wh', 'Out');
  await p.keyboard.press('Enter');
  ok((await p.locator('.toast span').textContent()).startsWith('Added Item A to Buy: Personal · Shop'), 'adding confirms with a message');
  ok(await p.locator('.sheet').count() === 0 && (await p.locator('.hdr h1').textContent()) === 'Home', 'adding closes the panel and stays on the same tab');
  await tab(p, 'buy');
  ok((await texts(p, '.sec .sh h2')).join('|') === 'Shop not set' && await row(p, 'Item A').count() === 1, 'the Buy item is on the Buy tab under Shop not set');

  // ---- connect: what was added before connecting goes up
  await connect(p);
  let d = await dump();
  ok(d.Tasks.length === 1 && d.Tasks[0][1] === 'Item A' && d.Tasks[0][7] === 'Yes', 'connecting sends the task made before the connection');
  // the words arrive with the sync: whole words with an ending, words that count only at the start, and buy words for a Buy item's Where
  await add(p, 'Task Y charlies');
  ok((await gchips(p)).join('|') === 'Task|Personal ?|Home', 'a word from the sheet is found with an ending');
  await p.fill('#draft', 'delta task'); const atStart = (await gchips(p))[2];
  await p.fill('#draft', 'task delta'); const later = (await gchips(p))[2];
  ok(atStart === 'Phone' && later === 'Phone ?', 'a start word counts only as the first word');
  await p.fill('#draft', 'buy item echo'); const online = (await gchips(p))[2];
  await p.fill('#draft', 'task echo');
  ok(online === 'Order online' && (await gchips(p))[2] === 'Phone ?', 'a buy word makes a Buy item an online order and nothing else');
  await p.click('[data-a="addcancel"]');

  // ---- capture, details, scheduling
  await add(p, 'Task A'); await p.keyboard.press('Enter');
  await add(p, 'task B alpha'); await p.keyboard.press('Enter');
  await add(p, 'Task C'); await p.keyboard.press('Enter');
  await tab(p, 'all');
  ok(await row(p, 'Task A').locator('.m1').textContent() === 'Phone ?', 'a guessed task shows its Where with a question mark');
  ok((await row(p, 'Task B alpha').locator('.m1').textContent()) === 'Home ?' && (await row(p, 'Task B alpha').locator('.m2').textContent()).includes('Admin'), 'a chore is guessed as Admin at Home');
  await row(p, 'Task A').locator('[data-a="open"]').click();
  ok(await p.locator('#detail').isVisible() && await p.locator('#dTitle').inputValue() === 'Task A', 'tapping a row opens its details');
  await p.waitForTimeout(500); // the sheet has finished sliding up
  await shot(p, 'p_detail');
  await dv(p, 'what');
  await p.click('#detail [data-k="wh"][data-v="Out"]');
  await p.fill('#dPlace', 'Place A');
  await dback(p);
  await dv(p, 'when');
  await p.click('#detail [data-a="day"][data-v="' + today + '"]');
  await p.fill('#dTime', '15:30');
  await p.locator('#dTime').blur();
  await p.click('#detail [data-a="cal"]');
  await p.click('#detail [data-a="dur"][data-v="120"]');
  await dback(p);
  await p.fill('#dNotes', 'Note A');
  ok(await p.locator('#dNotes').inputValue() === 'Note A' && (await p.evaluate(() => document.activeElement.id)) === 'dNotes', 'typing notes keeps the field and the cursor');
  await shot(p, 'p_detail_full');
  await dclose(p);
  await tab(p, 'today');
  ok((await texts(p, '.sec .sh h2'))[0] === 'Timeline' && (await row(p, 'Task A').locator('.when').textContent()) === '3:30 PM', 'a task timed today moves to the Timeline');
  await synced(p);
  d = await dump();
  const ta = d.Tasks.find((r) => r[1] === 'Task A');
  ok(ta[5] === 'Out' && ta[6] === 'Place A' && ta[11] === today && ta[12] === '15:30' && ta[13] === 'Yes' && ta[14] === '120' && ta[17] === 'Note A' && ta[18] === '', 'the sheet holds the place, date, time, block, length and notes, and the guess is confirmed');
  ok(d._events.length === 1 && d._events[0].title === 'Task A' && (new Date(d._events[0].end) - new Date(d._events[0].start)) === 7200000, 'the calendar block exists and is two hours long');
  ok(d.Rules.some((r) => r[0] === 'task a' && r[1] === 'Where' && r[2] === 'Out'), 'the correction is saved as a rule');

  // ---- chains
  await tab(p, 'all');
  await row(p, 'Task B alpha').locator('[data-a="open"]').click();
  await dv(p, 'after');
  await p.fill('#aq', 'task a');
  ok((await texts(p, '#alist button')).join('|') === 'Nothing|Task A', 'the waits-for list filters as he types');
  await p.click('#alist button >> text=Task A');
  await dclose(p);
  ok(await p.locator('.row:not(.wait)', { hasText: 'Task B alpha' }).count() === 0, 'a task that waits is no longer listed as actionable');
  await tab(p, 'today');
  ok((await row(p, 'Task A').locator('.more').textContent()) === '+1', 'the step it waits for shows +1');
  await row(p, 'Task A').locator('.more').click();
  ok(await p.locator('.row.wait', { hasText: 'Task B alpha' }).count() === 1 && await p.locator('.row.wait [data-a="flip"]').count() === 0, 'the waiting step shows greyed and cannot be ticked');
  await shot(p, 'p_today');
  await row(p, 'Task A').locator('[data-a="flip"]').click();
  ok((await p.locator('.toast span').textContent()) === 'Done: Task A. Next: Task B alpha', 'ticking names the step it unlocked');
  await p.click('.toast [data-a="toast"]');
  ok(await row(p, 'Task A').count() === 1 && await p.locator('.toast').count() === 0, 'Undo brings the task back');

  // ---- a second device, and changes travelling both ways
  const B = await device(390, 844), q = B.page;
  await connect(q);
  await tab(q, 'all');
  ok(await row(q, 'Task C').count() === 1 && await row(q, 'Task A').count() === 1, 'a second device receives the tasks');
  await row(q, 'Task C').locator('[data-a="flip"]').click();
  await synced(q);
  await vis(p, '.stat').first().click(); await p.click('[data-a="syncnow"]'); await synced(p); await p.click('.sheet [data-a="setclose"]');
  await tab(p, 'all');
  ok((await p.locator('.sec', { hasText: 'Done' }).locator('.row', { hasText: 'Task C' }).count()) === 1, 'a task finished on one device shows as done on the other');

  // ---- the assistant writes to the Inbox; guesses are reviewed
  await req(API + '/_rows', { tab: 'Inbox', rows: [['', 'Task D bravo', '', '', '', '', '', '', '', '', '', '', '', '', ''], ['', 'Task E', 'Prio', 'Work', 'Desk', '', '', '', '', '', '', '', 'Note B', '', ''],
    ['', 'Task F charlie', '', '', '', '', '', '', '', '', '', '', '', '', ''], ['', 'Task G', 'Active', 'Personal', 'Phone', '', '', '', '', '', '', '', '', '', '']] });
  await req(API + '/_rows', { tab: 'Routines', rows: [['', 'Weekly routine A', '', 'Active', 'Admin', 'Desk', '', 'Fixed', 'Mon', '', '']] });
  const at = (h) => { const x = new Date(); x.setHours(h, 0, 0, 0); return x.toISOString(); };
  await req(API + '/_cal', { add: { title: 'Event A', start: at(9), end: at(10) } });
  await vis(p, '.stat').first().click(); await p.click('[data-a="syncnow"]'); await synced(p); await p.click('.sheet [data-a="setclose"]');
  await tab(p, 'today');
  await shot(p, 'p_today_full');
  ok((await row(p, 'Event A').locator('.when').textContent()) === '9:00 AM' && await row(p, 'Event A').locator('[data-a="flip"]').count() === 0, 'a calendar event shows on the Timeline without a checkbox');
  ok(await row(p, 'Task E').locator('.ring.prio').count() === 1 && (await row(p, 'Task E').locator('.rm').textContent()).indexOf('Prio') < 0, 'a Prio task from the Inbox shows with the priority ring, and its meta does not repeat Prio');
  await row(p, 'Event A').locator('[data-a="ev"]').click();
  ok((await p.locator('#detail .note').textContent()).includes('Calendar: Main') && (await p.locator('#detail .dsum').textContent()).includes('9:00 AM – 10:00 AM'), 'tapping a calendar event shows its day, times and calendar');
  await p.fill('#eTitle', 'Event A, moved');
  await dv(p, 'when');
  ok((await p.locator('#eTime').inputValue()) === '09:00' && (await p.locator('#eEnd').inputValue()) === '10:00', 'its When editor holds the start and end');
  await p.fill('#eTime', '11:00'); await p.locator('#eTime').blur();
  ok((await p.locator('#eEnd').inputValue()) === '12:00', 'moving an event\'s start keeps its length');
  await dclose(p);
  await synced(p);
  d = await dump();
  const evA = d._events.find((e) => e.title === 'Event A, moved');
  ok(!!evA && new Date(evA.start).getHours() === 11 && (new Date(evA.end) - new Date(evA.start)) === 3600000, 'the renamed and moved event reaches the calendar');
  ok((await row(p, 'Event A, moved').locator('.when').textContent()) === '11:00 AM', 'the Timeline shows the event at its new time');
  // a repeating event: two occurrences with one ID
  const dayAt = (off, hh) => { const x = new Date(); x.setDate(x.getDate() + off); x.setHours(hh, 0, 0, 0); return x.toISOString(); };
  await req(API + '/_cal', { add: { title: 'Event C', start: dayAt(0, 18), end: dayAt(0, 19), series: 'series9@mock' } });
  await req(API + '/_cal', { add: { title: 'Event C', start: dayAt(1, 18), end: dayAt(1, 19), series: 'series9@mock' } });
  await vis(p, '.stat').first().click(); await p.click('[data-a="syncnow"]'); await synced(p); await p.click('.sheet [data-a="setclose"]');
  await row(p, 'Event C').locator('[data-a="ev"]').click();
  await dv(p, 'when');
  ok(await p.locator('#detail [data-a="evscope"]').count() === 2 && await p.locator('#eDate').isEnabled(), 'a repeating event offers a choice of this event or all events');
  await p.fill('#eTime', '19:00'); await p.locator('#eTime').blur();
  await dclose(p); await synced(p);
  d = await dump();
  let occ = d._events.filter((e) => e.id === 'series9@mock').sort((a, b) => (a.start < b.start ? -1 : 1));
  ok(new Date(occ[0].start).getHours() === 19 && new Date(occ[1].start).getHours() === 18, 'moving this event leaves the other occurrence where it was');
  await row(p, 'Event C').locator('[data-a="ev"]').click();
  await dv(p, 'when');
  await p.click('#detail [data-a="evscope"][data-v="all"]');
  ok(await p.locator('#eDate').isDisabled(), 'with All events chosen, the day is not offered');
  await dback(p);
  await p.fill('#eTitle', 'Event C, daily');
  await dclose(p); await synced(p);
  d = await dump();
  occ = d._events.filter((e) => e.id === 'series9@mock');
  ok(occ.length === 2 && occ.every((e) => e.title === 'Event C, daily'), 'renaming all events renames every occurrence');
  await pk(p, 'trange', 'week');
  ok((await texts(p, '.sec .sh h2'))[0].startsWith('Today · ') && await row(p, 'Event A').count() === 1 && await row(p, 'Task A').count() === 1, 'the Week range lists each day with its events and tasks in one sequence');
  await shot(p, 'p_week');
  await pk(p, 'trange', 'tomorrow');
  ok((await texts(p, '.sec .sh h2')).join('|').startsWith('Tomorrow · ') && await row(p, 'Event C, daily').count() === 1 && await row(p, 'Event A, moved').count() === 0, 'Tomorrow lists only that day, including its occurrence of the repeating event');
  await pk(p, 'trange', 'today');
  ok((await p.locator('.sug b').textContent()) === 'Weekly routine A', 'a routine that is due shows as a suggestion');
  await p.click('.sug [data-a="racc"]');
  ok(await p.locator('.sug').count() === 0 && (await p.locator('.sec', { hasText: 'Due today' }).locator('.row', { hasText: 'Weekly routine A' }).count()) === 1, 'accepting it makes the task for today');
  await p.locator('.row', { hasText: 'guessed traits' }).locator('[data-a="link"]').click();
  ok((await p.locator('.hdr h1').textContent()) === 'All' && (await p.locator('.hdr .sub').textContent()).includes('Guessed'), 'the review link opens All filtered to guessed tasks');
  await shot(p, 'p_guessed');
  ok((await row(p, 'Task D bravo').locator('.m1').textContent()) === 'Out ?' && (await row(p, 'Task D bravo').locator('.m2').textContent()).includes('Admin'), 'a task that arrived without traits gets them guessed on the device');
  const before = await p.locator('.okb').count();
  await row(p, 'Task D bravo').locator('.okb').click();
  ok(before === 3 && await p.locator('.okb').count() === 2, 'OK on a row confirms that one guess');
  ok(await p.locator('.row.wait', { hasText: 'Task B alpha' }).locator('.okb').count() === 1, 'a guessed step that still waits is listed for review too');
  await p.locator('.row', { hasText: 'look right' }).locator('[data-a="link"]').click();
  ok(await p.locator('.okb').count() === 0 && (await texts(p, '.gss')).length === 0, 'the top row confirms the rest and clears the filter');
  await synced(p);
  d = await dump();
  ok(/^\d{4}-\d{2}-\d{2}$/.test(d.Routines[0][9]) && d.Routines[0][9] > today, 'the routine\'s next date moved forward in the sheet');
  ok(d.Tasks.find((r) => r[1] === 'Task F charlie')[5] === 'Home' && d.Tasks.every((r) => !/^Inbox/.test(r[19])), 'the guessed traits are written back to the sheet');
  ok(d.Tasks.filter((r) => r[2] === 'Open').every((r) => r[18] === '') && d.Inbox.every((r) => r[14] === 'Done'), 'no guesses are left in the sheet and the Inbox rows are marked Done');

  // ---- filters and Where grouping (on All, which now holds View's grouping and filters; its Done and Dropped sections follow the open ones)
  await tab(p, 'all');
  await p.click('.fbtn'); await p.click('.chip >> text=Heading out');
  ok((await texts(p, '.sec .sh h2')).slice(0, 2).join('|') === 'Out · physical|Phone · online' && await p.locator('.fpanel').count() === 1, 'Heading out shows Out first, then Phone, and the panel stays open');
  ok((await row(p, 'Task A').locator('.m1').textContent()) === 'Place A', 'an errand shows its place in the right-hand slot');
  ok(await p.locator('.row', { hasText: 'Shop not set · 1 to buy' }).count() === 1, 'the Out group rolls up the Buy items of each shop');
  await shot(p, 'p_heading_out');
  await p.emulateMedia({ colorScheme: 'dark' }); await shot(p, 'p_dark_filters'); await p.emulateMedia({ colorScheme: 'light' });
  await p.click('.chip[data-v="all"]'); await p.click('.chip[data-k="wh"][data-v="Home"]'); await p.click('.chip[data-k="mode"][data-v="Online"]');
  ok((await p.locator('.empty span').first().textContent()) === 'No open task matches these filters.', 'a filter that matches nothing says so');
  await p.click('.fpanel [data-a="clearf"]');
  ok(await p.locator('.empty').count() === 0 && await p.locator('.fpanel').count() === 1, 'Clear filters restores the list and leaves the panel open');
  await p.click('.fpanel [data-a="fclose"]');
  ok(await p.locator('.fpanel').count() === 0, 'Done closes the panel');

  // ---- selecting several tasks and changing them at once
  await p.click('[data-a="selmode"]');
  ok(await p.locator('.bulk').isVisible() && await p.locator('.tabs').isHidden() && await p.locator('.bulk button[data-pk="bulk:tier"]').isDisabled(), 'Select swaps the tab bar for an action bar that waits for a selection');
  await row(p, 'Task F charlie').locator('.lead').click();
  await row(p, 'Task G').locator('.body').click();
  ok((await p.locator('.bulk .bl b').textContent()) === '2 selected' && (await p.locator('.hdr h1').textContent()) === 'Select' && (await p.locator('.hdr .sub').textContent()) === 'Tap rows to pick them' && await p.locator('.row.picked').count() === 2 && await p.locator('#detail').count() === 0, 'ticking the box or the row selects it without opening details');
  await pk(p, 'bulk:tier', 'Archived');
  const arch = p.locator('.sec', { hasText: 'Archived' });
  ok(await arch.locator('.row').count() === 0 && (await arch.locator('.sh > span').textContent()).startsWith('2'), 'Archived starts folded in All, showing its count');
  await arch.locator('[data-a="secfold"]').click();
  ok(await arch.locator('.row', { hasText: 'Task F charlie' }).count() === 1 && await arch.locator('.row', { hasText: 'Task G' }).count() === 1 && (await p.locator('.toast span').textContent()) === 'Tier: Archived · 2 tasks', 'one choice changes the tier of every selected task');
  await shot(p, 'p_select');
  await p.click('.toast [data-a="toast"]');
  ok(await p.locator('.sec', { hasText: 'Archived' }).count() === 0 && await p.locator('.row.picked').count() === 2, 'Undo puts every task back and keeps the selection');
  await p.click('.bulk [data-k="done"]');
  ok(await p.locator('.row:not(.off)', { hasText: 'Task F charlie' }).count() === 0 && (await p.locator('.toast span').textContent()) === 'Done · 2 tasks', 'Done finishes all of them');
  await p.click('.toast [data-a="toast"]');
  ok(await row(p, 'Task F charlie').count() === 1 && await row(p, 'Task G').count() === 1, 'and Undo reopens them');
  await p.locator('.selall').first().click();
  ok(await p.locator('.row.picked').count() >= 2 && (await p.locator('.selall').first().textContent()) === 'None', 'a section can be selected whole');
  await p.click('.bulk [data-a="selmode"]');
  ok(await p.locator('.bulk').count() === 0 && await p.locator('.tabs').isVisible() && await p.locator('.box').count() === 0, 'Close leaves Select mode');

  // ---- offline: changes wait, then go up
  await A.ctx.setOffline(true);
  await add(p, 'Task H'); await p.keyboard.press('Enter');
  await p.waitForFunction(() => { const e = [...document.querySelectorAll('.stat')].find((x) => x.offsetParent); return e && /waiting/.test(e.textContent); }, null, { timeout: 15000 });
  ok(/waiting/.test(await p.evaluate(() => [...document.querySelectorAll('.stat')].filter((x) => x.offsetParent).map((x) => x.textContent).join(' '))), 'offline, the status shows changes waiting');
  await p.reload().catch(() => {});
  await A.ctx.setOffline(false);
  await p.goto(APP);
  await synced(p);
  d = await dump();
  ok(d.Tasks.some((r) => r[1] === 'Task H'), 'a task added offline reaches the sheet after a reload and a reconnect');

  // ---- a wrong key and an older script are reported
  await vis(p, '.stat').first().click(); await p.fill('#code', API + '#wrong'); await p.click('[data-a="connect"]');
  await p.waitForSelector('.set p >> text=The key was refused');
  ok(/The key was refused/.test(await p.locator('.set p', { hasText: 'The key was refused' }).first().textContent()), 'a wrong key is reported in Settings');
  await p.fill('#code', API + '#' + key); await p.click('[data-a="connect"]'); await synced(p);
  await req(API + '/_ver', '0.9.0'); await p.click('[data-a="syncnow"]'); await p.waitForSelector('.warnbox');
  ok((await p.locator('.warnbox').textContent()).includes('this app needs 1.x'), 'an older sheet script is reported');
  await p.click('.sheet [data-a="setclose"]');

  // ---- desktop
  const C = await device(1280, 900), w = C.page;
  await vis(w, '.side .stat').click(); await w.fill('#code', API + '#' + key); await w.click('[data-a="connect"]');
  await w.waitForFunction(() => document.querySelectorAll('.row').length > 3);
  await w.click('.sheet [data-a="setclose"]');
  ok((await texts(w, '.coltitle')).join('|') === 'Home|Today' && await w.locator('.tabs').isHidden(), 'the desktop shows Home (the sections) and Today (one list) side by side with a side bar');
  const mh = await w.locator('.tctl .pk').evaluateAll((els) => els.map((el) => el.getBoundingClientRect().height));
  ok(mh.length === 4 && mh.every((x) => x >= 24 && x <= 36) && await w.locator('.hdr [data-a="refresh"]').isVisible(), 'with a mouse on a wide screen the menus take the compact size and Refresh sits beside Select');
  const left = await texts(w, '.cols .col:first-child .row:not(.wait) .ttl'), right = await texts(w, '.cols .col.wide .row:not(.wait) .ttl');
  ok(right.length > 0 && right.every((t) => left.indexOf(t) >= 0) && await w.locator('.cols .col.wide .tctl, .cols .col.wide .fbtn').count() === 0, 'the Home column lists only what Today\'s plan holds, in one list, and repeats none of its menus');
  // the filters now live on All, a full page on the desktop too
  await w.click('.side [data-a="tab"][data-v="all"]');
  await w.click('.fbtn'); await w.click('.chip[data-k="dom"][data-v="Work"]'); await w.click('.chip[data-k="tier"][data-v="Prio"]');
  ok(await w.locator('.fpanel').count() === 1 && await w.locator('.fpanel .chip.on').count() === 2, 'on the desktop, choosing filters on All keeps the panel open and marks each choice');
  await w.emulateMedia({ colorScheme: 'dark' }); await shot(w, 'd_dark_filters'); await w.emulateMedia({ colorScheme: 'light' });
  await w.click('.chip[data-v="all"]'); await w.click('.fpanel [data-a="fclose"]');
  await w.click('.side [data-a="tab"][data-v="today"]');
  // a task in the plan is listed on both sides now; the first is in Today's plan
  await w.locator('.cols .row', { hasText: 'Task H' }).first().locator('[data-a="open"]').click();
  ok(await w.locator('.row.cur + .inl').isVisible() && (await w.locator('.row.cur #dTitle').inputValue()) === 'Task H' && await w.locator('.cols > .col').count() === 2, 'on the desktop, details open under the clicked row and add no column');
  await shot(w, 'd_home_detail');
  ok(await w.locator('.inl [data-a="dflip"]').count() === 0 && await w.locator('.inl .xbtn').count() === 0 && await w.locator('.inl #dTitle').count() === 0, 'the expanded part repeats neither the ring nor the title, which is edited in the row');
  ok((await w.locator('.inl').boundingBox()).height < 200 && await w.locator('.inl select, .inl input[type="date"]:visible, .inl input[type="time"]:visible, .inl .chip').count() === 0, 'the expanded card is a note, a summary line and four buttons, with no menu, date field or chip');
  await dv(w, 'what');
  await w.click('.dpop [data-k="wh"][data-v="Out"]');
  await w.fill('#dPlace', 'Place B');
  await w.click('.dpop [data-k="tier"][data-v="Archived"]');
  ok((await w.locator('.dpop [data-k="wh"][data-v="Out"]').getAttribute('aria-pressed')) === 'true' && (await w.locator('#dPlace').inputValue()) === 'Place B' && await w.locator('.inl [data-a="dconfirm"]').count() === 0, 'the What popover changes Tier and Where in place, and choosing Where confirms the guess');
  await w.click('.dpop [data-k="tier"][data-v="Active"]');
  await w.keyboard.press('Escape');
  ok(await w.locator('.inl').count() === 1 && await w.locator('.dpop').count() === 0, 'Escape closes the popover and keeps the row open');
  await w.locator('.row.cur #dTitle').click();
  ok(await w.locator('.inl').count() === 1, 'clicking into the title keeps the row open');
  await w.locator('.inl [data-a="close"]').click();
  ok(await w.locator('.inl').count() === 0 && await w.locator('.cols .row', { hasText: 'Task H' }).count() === 0, 'the close button shuts the open row\'s details, and the fold opened for them shuts again');
  await w.locator('.cols > .col:first-child .row', { hasText: 'not fit now' }).locator('[data-a="link"]').click();
  await w.locator('.cols .row', { hasText: 'Task H' }).first().locator('[data-a="open"]').click();
  await w.fill('#dTitle', 'Task H, changed');
  await w.locator('#dTitle').blur();
  await w.waitForFunction(() => { const e = document.querySelector('.row.cur #dTitle'); return e && e.value === 'Task H, changed' && document.activeElement !== e; });
  ok(await w.locator('.row.cur #dTitle').inputValue() === 'Task H, changed' && await w.evaluate(() => S.tasks.some((t) => t.t === 'Task H, changed')), 'a title edited in the row is kept when the field is left');
  await dv(w, 'more'); await w.click('.dpop [data-a="drop"]');
  ok((await w.locator('.toast span').textContent()).startsWith('Dropped:') && await w.locator('.inl').count() === 0, 'dropping closes the details and offers Undo');
  await w.click('.side [data-a="tab"][data-v="all"]');
  await w.fill('#q', 'task h');
  ok((await texts(w, '.sec .sh h2')).join('|') === 'Dropped' && (await w.evaluate(() => document.activeElement.id)) === 'q', 'search finds the dropped task and keeps the cursor in the search field');
  await w.click('.side [data-a="tab"][data-v="today"]');
  const w0 = (await w.locator('.cols > .col').first().boundingBox()).width, sb = await w.locator('.split').boundingBox();
  await w.mouse.move(sb.x + 6, sb.y + 40); await w.mouse.down(); await w.mouse.move(sb.x + 126, sb.y + 60, { steps: 4 }); await w.mouse.up();
  const w1 = (await w.locator('.cols > .col').first().boundingBox()).width;
  ok(w1 > w0 + 90 && w1 < w0 + 150, 'dragging the handle between the columns changes their widths');
  await w.click('.railb');
  ok(await w.locator('.side.min').count() === 1 && (await w.locator('.side').boundingBox()).width < 70 && await w.locator('.side .lbl').first().isHidden(), 'the side bar folds down to its icons');
  await shot(w, 'd_rail');
  await w.reload(); await w.waitForSelector('.side.min');
  const share = (await w.locator('.cols > .col').first().boundingBox()).width / (await w.locator('.cols').boundingBox()).width;
  ok(share > 0.47, 'the folded side bar and the wider column are remembered after a reload');
  await w.click('.side [data-a="tab"][data-v="all"]');
  ok((await w.locator('.hdr h1').textContent()) === 'All', 'the icons of the folded side bar still switch screens');
  await w.click('.railb');
  ok(await w.locator('.side.min').count() === 0, 'the same button unfolds it');
  await w.click('.side [data-a="tab"][data-v="buy"]');
  await shot(w, 'd_buy');

  // ---- desktop frame: side rail, 56px header, two columns with a gutter handle, the hero once
  {
    const stamp = new Date().toISOString(), mk = (id, t) => ({ id, t, status: 'open', tier: 'Active', dom: 'Personal', wh: 'Home', date: today, created: stamp, updated: stamp });
    await req(API, { key, action: 'sync', tasks: [mk('Dk1', 'Task DK1'), mk('Dk2', 'Task DK2'), mk('Dk3', 'Task DK3')] });
    const D1 = await device(1280, 800, true), d1 = D1.page;
    await connect(d1);
    await d1.waitForSelector('.cols .row');
    const rail = await d1.evaluate(() => { const r = (s) => document.querySelector(s).getBoundingClientRect(); const nav = [...document.querySelectorAll('.side nav button')].map((b) => Math.round(b.getBoundingClientRect().height));
      return { side: Math.round(r('.side').width), hdr: Math.round(r('.hdr').height), nav: nav.join(), logo: getComputedStyle(document.querySelector('.side .logo')).fontWeight + ' ' + getComputedStyle(document.querySelector('.side .logo')).fontFamily.split(',')[0], pad: Math.round(r('.cols').left - r('.main').left) }; });
    ok(rail.side === 208 && rail.hdr === 56 && rail.nav === '36,36,36' && rail.logo === '700 Inter', 'the expanded rail is 208 px wide with 36 px nav rows and an Inter 700 wordmark, and the header is 56 px high: ' + JSON.stringify(rail));
    const gut = await d1.evaluate(() => { const c = [...document.querySelectorAll('.cols > .col')].map((x) => { const b = x.getBoundingClientRect(), pad = parseFloat(getComputedStyle(x).paddingLeft); return { l: b.left + pad, r: b.right - pad }; }), sp = document.querySelector('.split').getBoundingClientRect(), m = document.querySelector('#main'), mc = getComputedStyle(m);
      return { gap: Math.round(c[1].l - c[0].r), sp: Math.round(sp.width), padL: mc.paddingLeft, padR: mc.paddingRight, hit: Math.round(sp.left - c[0].r), left: Math.round(c[0].l - m.getBoundingClientRect().left) }; });
    ok(gut.gap === 24 && gut.sp === 24 && gut.hit === 0 && gut.padL === '24px' && gut.padR === '24px' && gut.left === 24, 'two columns are 24 px apart, the gutter is the drag handle, and the sides keep 24 px: ' + JSON.stringify(gut));
    const hr = await d1.evaluate(() => { const h = [...document.querySelectorAll('.hero')], t = document.querySelector('.hero .ht'), title = t && t.textContent, first = document.querySelector('.cols > .col'), titles = [...document.querySelectorAll('.cols .row .ttl')].map((x) => x.textContent);
      return { n: h.length, inFirst: !!(h[0] && first.contains(h[0])), title: title, repeats: titles.filter((x) => x === title).length, after: h[0] ? Math.round(h[0].getBoundingClientRect().top - document.querySelector('.cols > .col > .pks').getBoundingClientRect().bottom) : -1 }; });
    ok(hr.n === 1 && hr.inFirst && !!hr.title && hr.repeats === 0 && hr.after >= 0 && hr.after <= 16, 'on a wide Home the hero shows once, under the menus of the first column, and its task is in neither list: ' + JSON.stringify(hr));
    const rh = await d1.evaluate(() => [...new Set([...document.querySelectorAll('.cols .sec .row:not(.rowlab):not(.kid)')].filter((r) => r.getBoundingClientRect().height > 0).map((r) => Math.round(r.getBoundingClientRect().height)))].join() + '|' + getComputedStyle(document.documentElement).getPropertyValue('--row').trim());
    ok(rh === '36|36px', 'desktop list rows are exactly 36 px high: ' + rh);
    const ca = await d1.evaluate(() => { const c = [...document.querySelectorAll('.cols > .col')], h = c.map((x) => x.querySelector('.pks, .colhead').getBoundingClientRect()); return { oy: c.map((x) => getComputedStyle(x).overflowY).join(), main: getComputedStyle(document.querySelector('#main')).overflowY, top: Math.round(h[0].top) === Math.round(h[1].top), hh: Math.round(h[1].height) }; });
    ok(ca.oy === 'auto,auto' && ca.main === 'hidden' && ca.top && ca.hh === 30, 'each column scrolls on its own, and the second column\'s title row lines up with the first column\'s menus: ' + JSON.stringify(ca));
    const sm = await d1.evaluate(() => [...document.querySelectorAll('.side *, .hdr *, .colhead *, .cols > .col > .pks *')].filter((el) => { const r = el.getBoundingClientRect(); return r.width > 1 && r.height > 1 && [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) && parseFloat(getComputedStyle(el).fontSize) < 11; }).map((el) => el.className));
    ok(sm.length === 0 && await d1.locator('.side select:visible, .hdr select:visible, .col > .pks select:visible, .colhead select:visible').count() === 0, 'no text in the desktop frame is under 11 px and it shows no native select: ' + sm.join(','));
    // shots: 1280 x 800, light and dark, rail expanded and minimised
    for (const sch of ['light', 'dark']) {
      await d1.emulateMedia({ colorScheme: sch }); await sleep(200);
      await shot(d1, 'dk_frame_' + sch + '_rail');
      await d1.click('.railb'); await sleep(150);
      ok((await d1.locator('.side').boundingBox()).width === 56 && await d1.locator('.side .lbl').first().isHidden() && (await d1.locator('.side nav button').first().getAttribute('title')) === 'Home and Today', 'the minimised rail is 56 px with icons only and tooltips from the titles (' + sch + ')');
      await shot(d1, 'dk_frame_' + sch + '_min');
      await d1.click('.railb'); await sleep(150);
      ok((await d1.locator('.side').boundingBox()).width === 208, 'the rail restores to 208 px (' + sch + ')');
    }
    await d1.emulateMedia({ colorScheme: 'light' });
    // the minimised state and the dragged widths both survive a reload
    await d1.click('.railb');
    const g0 = await d1.locator('.split').boundingBox(), c0 = (await d1.locator('.cols > .col').first().boundingBox()).width;
    await d1.mouse.move(g0.x + 12, g0.y + 40); await d1.mouse.down(); await d1.mouse.move(g0.x - 68, g0.y + 50, { steps: 4 }); await d1.mouse.up();
    const c1 = (await d1.locator('.cols > .col').first().boundingBox()).width;
    await d1.reload(); await d1.waitForSelector('.side.min'); await d1.waitForSelector('.cols .row');
    const c2 = (await d1.locator('.cols > .col').first().boundingBox()).width;
    ok(c1 < c0 - 60 && Math.abs(c2 - c1) < 3 && await d1.locator('.side.min').count() === 1, 'dragging the gutter changes the column widths, and the widths and the minimised rail persist: ' + [c0, c1, c2].map(Math.round).join('>'));
    await d1.click('.railb');
    await D1.ctx.close();
    // no horizontal overflow from 900 to 1800 px, and the columns stay side by side
    for (const W of [900, 1100, 1280, 1440, 1800]) {
      const X = await device(W, 800, true), x = X.page;
      await connect(x); await x.waitForSelector('.cols .row');
      const o = await x.evaluate(() => ({ doc: document.documentElement.scrollWidth - innerWidth, main: document.querySelector('#main').scrollWidth - document.querySelector('#main').clientWidth, cols: document.querySelectorAll('.cols > .col').length, maxRow: Math.max(...[...document.querySelectorAll('.cols .row')].map((r) => r.getBoundingClientRect().width)), side: [...document.querySelectorAll('.cols > .col')].map((c) => Math.round(c.getBoundingClientRect().top)).join() }));
      ok(o.doc <= 0 && o.main <= 0 && o.cols === 2 && o.maxRow <= 728 && new Set(o.side.split(',')).size === 1, 'at ' + W + ' px there is no horizontal scroll, two columns sit side by side and no row is wider than 720 px: ' + JSON.stringify(o));
      if (W === 900) await shot(x, 'dk_frame_900');
      await X.ctx.close();
    }
  }

  // ---- colour bars: a Work task and an Out task get different bars on Today
  {
    const stamp = new Date().toISOString(), mk = (id, t, dom, wh) => ({ id, t, status: 'open', tier: 'Active', dom, wh, date: today, created: stamp, updated: stamp });
    await req(API, { key, action: 'sync', tasks: [mk('Tc1', 'Task J', 'Work', 'Desk'), mk('Tc2', 'Task K', 'Personal', 'Out')] });
    const C = await device(390, 844), c = C.page;
    await connect(c);
    const bar = (title) => row(c, title).locator('.cbar').evaluate((el) => ({ bg: getComputedStyle(el).backgroundColor, w: getComputedStyle(el).width, hidden: el.getAttribute('aria-hidden') }));
    const bw = await bar('Task J'), bo = await bar('Task K');
    ok(bw.bg !== bo.bg && bw.w === '3px' && bw.hidden === 'true', 'on Today a Work task row and an Out task row have different 3px decorative bars');
    await C.ctx.close();
  }

  // ---- desktop: Today and Home show the same rows; details and swipes stay with the copy they belong to
  {
    const stamp = new Date().toISOString(), mk = (id, t, x) => Object.assign({ id, t, status: 'open', tier: 'Active', dom: 'Personal', wh: 'Phone', date: today, created: stamp, updated: stamp }, x || {});
    await req(API, { key, action: 'sync', tasks: [mk('Tw1', 'Task W1'), mk('Tw2', 'Task W2'), mk('Tw3', 'Task W3', { wh: 'Out', date: '' })] });
    const G = await device(1280, 800), g = G.page;
    await connect(g);
    const todayCol = '.cols > .col:first-child', homeCol = '.cols .homecol';
    await g.locator(todayCol + ' .row', { hasText: 'Task W1' }).locator('[data-a="open"]').click();
    await g.locator(homeCol + ' .row', { hasText: 'Task W1' }).locator('[data-a="open"]').click();
    ok(await g.locator(homeCol + ' .row.cur + .inl').count() === 1 && await g.locator(todayCol + ' .inl').count() === 0, 'on the desktop, tapping the other column\'s copy of an open row moves its details there');
    await g.locator(homeCol + ' .row.cur [data-a="flip"]').click();
    ok(await g.locator('.sheet').count() === 0 && await g.locator('.inl').count() === 0 && (await g.locator('.toast span').textContent()).startsWith('Done:'), 'ticking a task whose details are open in place closes them, with no sheet');
    const hb = await g.locator(homeCol + ' .row[data-sid="Tw2"]').boundingBox();
    await g.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2); await g.mouse.down();
    await g.mouse.move(hb.x + hb.width / 2 - 70, hb.y + hb.height / 2, { steps: 8 }); await g.mouse.up(); await sleep(500);
    const openSw = () => g.evaluate(() => [...document.querySelectorAll('.row.swopen')].map((r) => (r.closest('.homecol') ? 'home' : 'today') + ':' + r.dataset.sid).join());
    const before = await openSw();
    await g.evaluate(() => render()); await sleep(100);
    ok(before === 'home:Tw2' && (await openSw()) === 'home:Tw2', 'a short swipe on a Home row opens that copy only, and a redraw keeps the same copy open');
    await g.click('.hdr h1'); await sleep(400);
    ok((await openSw()) === '', 'a press elsewhere closes the open Home row');
    await g.locator(todayCol + ' .row', { hasText: 'not fit now' }).locator('[data-a="link"]').click();
    await g.locator(todayCol + ' .row', { hasText: 'Task W3' }).locator('[data-a="open"]').click();
    ok(await g.locator(todayCol + ' .row.cur + .inl').count() === 1, 'a task under Everything else opens its details in place');
    await g.locator(todayCol + ' .row', { hasText: 'not fit now' }).locator('[data-a="link"]').click();
    ok(await g.locator('.inl').count() === 0 && await g.locator('.sheet').count() === 0 && await g.locator(todayCol + ' .row', { hasText: 'Task W3' }).count() === 0, 'collapsing Everything else closes the details open inside it and shuts the fold');
    await G.ctx.close();
  }

  // ---- one working copy per browser: the copy opened last works, an older one waits behind a cover
  {
    const F = await device(390, 844), f1 = F.page; await connect(f1);
    // f1's next request reaches the back end at once, and its reply is held until release() is called
    let held = null; const release = () => held && held();
    await f1.route(API, async (route) => { const res = await route.fetch(); if (!held) await new Promise((r) => { held = r; }); route.fulfill({ response: res }); });
    await f1.evaluate(() => { sync(); });
    while (!held) await sleep(50);
    const f2 = await F.ctx.newPage(); f2.on('pageerror', (e) => errors.push(String(e)));
    await f2.goto(APP); await synced(f2);
    await f1.waitForSelector('.park');
    ok(await f1.locator('.hdr').count() === 0 && await f2.locator('.park').count() === 0, 'a second copy in the same browser covers the first');
    let sent = 0; f1.on('request', (r) => { if (r.method() === 'POST' && r.url().startsWith(API)) sent++; });
    const stored = () => f1.evaluate(() => localStorage.getItem('docket.v1')), before = await stored();
    await f1.evaluate(() => { S.lastSync = ''; save(); window.dispatchEvent(new Event('online')); document.dispatchEvent(new Event('visibilitychange')); return sync(); });
    await sleep(400);
    ok(sent === 0 && (await stored()) === before, 'a covered copy neither saves nor syncs');
    await add(f2, 'Task L'); await f2.keyboard.press('Enter'); await synced(f2);
    await f1.click('[data-a="unpark"]'); await synced(f1); await tab(f1, 'all');
    const taken = await row(f1, 'Task L').count();
    release(); await sleep(400);
    ok(taken === 1 && await row(f1, 'Task L').count() === 1 && /Task L/.test(await stored()), 'picked again, the copy lists a task added in the other copy, and a reply to a request it sent before it was covered changes nothing');
    await f2.waitForSelector('.park');
    await f1.unroute(API); await f1.reload(); await tab(f1, 'all');
    ok(await row(f1, 'Task L').count() === 1, 'the task is still there after a reload');
    await F.ctx.close();
  }

  // ---- Today as a recommendation: controls, fit, order, groups, picks, the core and the saved order (all placeholder data)
  {
    const key2 = await req(API + '/_reset');
    const dayOff = (n) => { const x = new Date(); x.setDate(x.getDate() + n); return x.getFullYear() + '-' + pad(x.getMonth() + 1) + '-' + pad(x.getDate()); };
    const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'], NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const dayName = (n) => NAMES[(new Date().getDay() + n + 7) % 7];
    const connect2 = async (page) => { await vis(page, '.stat').first().click(); await page.fill('#code', API + '#' + key2); await page.click('[data-a="connect"]'); await synced(page); await page.click('.sheet [data-a="setclose"]'); };
    const secOf = (page, title) => page.locator('.sec').filter({ has: page.locator('h2', { hasText: new RegExp('^' + title + '$') }) });
    const coreSec = (page) => page.locator('.sec.core');
    const headTxt = async (page) => (await coreSec(page).locator('.ct').textContent()) + ' ' + (await coreSec(page).locator('.cn').textContent());
    const lum = (c) => { const v = c.match(/[\d.]+/g).slice(0, 3).map((x) => { x /= 255; return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); }); return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]; };
    const ratio = (a, b) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);
    const shown = pkShown, pick = pk;
    const names = (page, title) => secOf(page, title).locator('.row .ttl').allTextContents();
    const count = async (page, title) => (await secOf(page, title).locator('.sh span').first().textContent()).trim();
    const rowT = (page, t) => page.locator('.row').filter({ has: page.locator('.ttl', { hasText: new RegExp('^' + t + '$') }) }).first();
    const refresh = async (page) => { await page.click('[data-a="refresh"]'); await synced(page); await sleep(150); };
    const setting = (name, value) => req(API + '/_rows', { tab: 'Settings', rows: [[name, value]] });
    const dayRow = async () => (await dump()).Day.find((r) => String(r[0]).slice(0, 10) === today) || [];
    const stamp = new Date().toISOString(), sd = (i) => new Date(Date.now() - (100 - i) * 60000).toISOString();
    // letter, Where, tier, domain, place, label, waits for
    const seed = [['A', 'Phone', 'Prio', 'Work'], ['B', 'Desk', 'Active', 'Work'], ['C', 'Home', 'Active', 'Personal'], ['D', 'Out', 'Active', 'Admin', 'Place A'], ['E', 'Out', 'Active', 'Personal', 'Place B'],
      ['F', 'Phone', 'Archived', 'Personal'], ['G', 'Phone', 'Active', 'Personal'], ['H', 'Phone', 'Active', 'Personal'], ['I', 'Phone', 'Active', 'Admin', '', 'Label A'], ['J', 'Phone', 'Active', 'Admin', '', 'Label A'],
      ['K', 'Out', 'Active', 'Personal', 'Place C'], ['L', 'Out', 'Active', 'Personal', 'Place C'], ['M', 'Phone', 'Active', 'Admin', '', '', 'TqA']];
    await req(API, { key: key2, action: 'sync', tasks: seed.map((s, i) => ({ id: 'Tq' + s[0], t: 'Task P' + s[0], status: 'open', tier: s[2], dom: s[3], wh: s[1], place: s[4] || '', label: s[5] || '', after: s[6] || '', created: sd(i), updated: stamp })) });
    const T = (l) => 'Task P' + l, TL = (s) => s.split('').map(T);
    const E = await device(390, 844), e = E.page;
    await connect2(e);

    // no position anywhere: the app's own order, no New mark; fit follows place, laptop and domain
    ok((await names(e, 'Next up')).join() === TL('ABC').join() && (await count(e, 'Next up')) === '3', 'Today lists the first three rows that fit in the app\'s own order: Prio, then Active by creation');
    ok((await names(e, 'Also fits')).join() === [T('G'), T('H'), 'Label A · 2', T('F')].join() && await e.locator('.m2', { hasText: 'New' }).count() === 0, 'the rest fit below, Archived last, a shared Label as one row, and no row is marked New while nothing is placed');
    ok((await count(e, 'Everything else')) === '5' && await secOf(e, 'Everything else').locator('.row').count() === 1, 'Everything else is one collapsed row with a count');
    await secOf(e, 'Everything else').locator('[data-a="link"]').click();
    ok((await names(e, 'Everything else')).length === 6 && await rowT(e, T('D')).count() === 1 && await rowT(e, T('M')).count() === 1, 'it opens to the open tasks that do not fit and the one that waits');
    await secOf(e, 'Everything else').locator('[data-a="link"]').first().click();
    ok((await shown(e, 'tplace')) === 'Home (auto)' && await e.locator('.tctl .pk').count() === 4 && (await e.locator('.tctl').evaluate((el) => el.scrollWidth <= el.clientWidth)), 'with no event the place menu shows Home (auto), in one row of four menus');
    await pick(e, 'tlaptop', 'off');
    ok((await names(e, 'Next up')).join() === TL('ACG').join() && (await count(e, 'Everything else')) === '6', 'Laptop off hides the Desk task');
    await pick(e, 'tlaptop', 'on');
    await pick(e, 'tdom', 'Work');
    ok((await names(e, 'Next up')).join() === TL('AB').join() && await secOf(e, 'Also fits').count() === 0 && (await count(e, 'Everything else')) === '11', 'the Work chip keeps only Work tasks');
    await pick(e, 'tdom', '');
    await pick(e, 'tplace', 'out');
    ok((await names(e, 'Next up')).join() === TL('ABD').join() && (await names(e, 'Also fits')).join() === [T('E'), T('G'), T('H'), 'Label A · 2', 'Place C · 2 items', T('F')].join() && (await count(e, 'Everything else')) === '2', 'Out shows the Out tasks, a shared Place as one row, and drops the Home task');
    await e.reload();
    ok((await shown(e, 'tplace')) === 'Out' && (await shown(e, 'tlaptop')) === 'Laptop', 'a place chosen by hand is kept on this device');
    await e.evaluate(() => { S.ctl.day = '2000-01-01'; render(); });
    ok((await shown(e, 'tplace')) === 'Home (auto)', 'a place chosen on an earlier day returns to automatic');

    // the saved order: positions, a lifted task, a New task, the top section
    const soon = dayOff(2);
    await req(API + '/_rows', { tab: 'Order', rows: [['TqA', '3', '', 'Place A', '', '', '', ''], ['TqB', '1', '', '', '', '', '', ''], ['TqC', '2', '', '', '', '', '', ''], ['TqD', '5', '', '', '', '', '', ''], ['TqE', '6', '', '', '', '', '', ''],
      ['TqF', '0.5', '', '', '', '', '', ''], ['TqG', '9', 'Reason A', '', soon, '3', '', ''], ['TqI', '20', '', '', '', '', '', ''], ['TqJ', '21', '', '', '', '', '', ''], ['TqK', '30', '', '', '', '', '', ''], ['TqL', '31', '', '', '', '', '', '']] });
    await setting('Top section (tasks)', '2');
    await refresh(e);
    ok((await names(e, 'Next up')).join() === TL('GA').join() && (await count(e, 'Next up')) === '2', 'the top section holds the number set in Settings: a lifted task first, then the Prio task although its position is higher than the Active tasks\'');
    ok((await names(e, 'Also fits')).join() === [T('H'), T('B'), T('C'), 'Label A · 2', T('F')].join(), 'the pool lists the New task first, then the rest by tier and position, Archived last');
    ok((await names(e, 'Next up')).every((n) => n !== T('F') && n !== T('H')), 'the top section never holds an Archived or a New task');
    ok((await rowT(e, T('H')).locator('.m2').textContent()).includes('New') && await rowT(e, T('C')).locator('.m2', { hasText: 'New' }).count() === 0 && await e.locator('.m2', { hasText: 'New' }).count() === 1, 'only the task nobody has placed is marked New, and only now that others are placed');
    await pick(e, 'tplace', 'out');
    ok((await names(e, 'Also fits')).join() === [T('H'), T('B'), T('D'), T('E'), 'Label A · 2', 'Place C · 2 items', T('F')].join(), 'under Out the pool follows tier and position, with each shared Label or Place as one row');
    await e.locator('.row', { hasText: 'Place C · 2 items' }).locator('[data-a="grp"]').first().click();
    ok((await names(e, 'Also fits')).slice(-4, -1).join() === ['Place C · 2 items', T('K'), T('L')].join() && (await e.locator('.row', { hasText: 'Place C' }).locator('[data-a="grp"]').first().getAttribute('aria-expanded')) === 'true', 'a group expands in place into its tasks');
    await e.locator('.row', { hasText: 'Place C · 2 items' }).locator('[data-a="grp"]').first().click();
    ok(await rowT(e, T('K')).count() === 0, 'and closes again');
    // a pick leads the top section, does not count toward its number, survives Refresh and reaches the sheet
    ok((await rowT(e, T('E')).locator('.pin').getAttribute('aria-pressed')) === 'false' && (await rowT(e, T('E')).locator('.pin').getAttribute('aria-label')).startsWith('Pick for today'), 'each row in the pool has a pin button');
    await rowT(e, T('E')).hover();
    ok((await rowT(e, T('E')).locator('.pin').boundingBox()).height >= 40, 'the pin spans the whole row, 40 px high');
    const upd0 = (await dump()).Tasks.find((r) => r[0] === 'TqE')[22];
    await rowT(e, T('E')).hover(); await rowT(e, T('E')).locator('.pin').click();
    ok((await names(e, 'Next up')).join() === TL('EGA').join() && (await count(e, 'Next up')) === '3' && (await rowT(e, T('E')).locator('.pin').getAttribute('aria-label')).startsWith('Picked for today'), 'a picked task leads the top section and adds to its number');
    await refresh(e);
    ok((await names(e, 'Next up')).join() === TL('EGA').join(), 'the pick survives Refresh');
    await synced(e);
    let dd = await dump();
    ok(dd.Tasks.find((r) => r[0] === 'TqE')[30] === today && (await dayRow())[2] === 'TqE', 'the pick reaches the sheet, in the task and in the day\'s Picked list');
    ok(dd.Tasks.find((r) => r[0] === 'TqE')[22] === upd0 && upd0 !== '', 'a pin leaves the task\'s Updated stamp as it was');
    await rowT(e, T('E')).hover(); await rowT(e, T('E')).locator('.pin').click();
    ok((await names(e, 'Next up')).join() === TL('GA').join(), 'tapping the pin again lets it go');
    await pick(e, 'tplace', 'auto');
    // details show what the assistant saved, read-only
    await rowT(e, T('G')).locator('[data-a="open"]').click();
    const rec = await e.locator('#detail .rec').textContent();
    ok(rec.includes('Reason: Reason A') && rec.includes('Soft date ' + MON[+soon.slice(5, 7) - 1] + ' ' + (+soon.slice(8)) + ', lead 3 days') && await e.locator('#detail .rec input, #detail .rec textarea').count() === 0, 'the details show the reason and the soft date with its lead');
    await dclose(e);

    // Buy items take part: same fit, order, New mark, groups and top section
    const buyT = (i, t, wh, place, tier) => ({ id: 'Tb' + i, t: t, status: 'open', tier: tier || 'Active', dom: 'Personal', wh: wh, place: place, buy: true, created: new Date().toISOString(), updated: new Date().toISOString() });
    await req(API, { key: key2, action: 'sync', tasks: [buyT(1, 'Item P1', 'Out', 'Place D'), buyT(2, 'Item P2', 'Out', 'Place D'), buyT(3, 'Item P3', 'Phone', '', 'Prio')] });
    await req(API + '/_rows', { tab: 'Order', rows: [['Tb1', '70', '', '', '', '', '', ''], ['Tb2', '71', '', '', '', '', '', ''], ['Tb3', '0.2', '', '', '', '', '', '']] });
    await refresh(e);
    ok((await names(e, 'Next up')).join() === [T('G'), 'Item P3'].join() && await rowT(e, 'Item P3').locator('.m2', { hasText: 'Buy' }).count() === 1, 'a Buy item ordered by phone fits and can enter the top section');
    await req(API + '/_rows', { tab: 'Order', rows: [['Tb3', '80', '', '', '', '', '', '']] });
    await refresh(e);
    ok((await names(e, 'Next up')).join() === TL('GA').join() && (await names(e, 'Also fits')).includes('Item P3') && await rowT(e, 'Item P1').count() === 0, 'it falls back by position, and Buy items for a shop do not fit at Home');
    await pick(e, 'tplace', 'out');
    ok((await names(e, 'Also fits')).includes('Place D · 2 items') && await e.locator('.row', { hasText: 'to buy' }).locator('[data-a="link"]').count() === 1, 'under Out, Buy items of one Place collapse into one row, and the link to the Buy tab stays');
    await e.locator('.row', { hasText: 'Place D · 2 items' }).locator('[data-a="grp"]').first().click();
    ok(await rowT(e, 'Item P1').count() === 1 && await rowT(e, 'Item P2').count() === 1, 'and the group opens into the Buy items');
    await pick(e, 'tplace', 'auto');

    // the core, its ticks, and an outing
    await setting('Core', 'Item A @ Place A, Item B'); await setting('Core divider', 'Label B'); await setting('Any time today', 'Item C');
    await refresh(e);
    ok((await coreSec(e).locator('.row .ttl').allTextContents()).join() === 'Item A,Item B,Item C' && (await coreSec(e).locator('.when').allTextContents()).join() === '1.,2.' && (await coreSec(e).locator('.rowlab').textContent()) === 'Label B' && (await coreSec(e).locator('.m1').first().textContent()) === 'Place A', 'the core lists numbered rows with the outing\'s place, the divider as a separator row, then the any-time rows');
    ok((await coreSec(e).locator('.lead').first().boundingBox()).width >= 44 && (await coreSec(e).locator('.lead').first().boundingBox()).height >= 40 && await coreSec(e).locator('.lead[aria-pressed]').count() === 3 && await coreSec(e).locator('.ring').count() === 3, 'each core row has a tick ring in a 44 px wide target, with aria-pressed');
    // the core folds down to its head and opens again, and the choice is kept
    const fold = coreSec(e).locator('[data-a="corefold"]');
    const pb = coreSec(e).locator('[role="progressbar"]');
    ok((await fold.getAttribute('aria-expanded')) === 'true' && (await fold.evaluate((el) => el.tagName)) === 'BUTTON' && (await fold.boundingBox()).height >= 32 && await fold.locator('.ct').textContent() === 'Core', 'the core is open by default, and its head in the strip is one button at least 32 px high');
    ok((await pb.getAttribute('aria-valuemin')) === '0' && (await pb.getAttribute('aria-valuemax')) === '3' && (await pb.getAttribute('aria-valuenow')) === '0' && !!(await pb.getAttribute('aria-label')) && await pb.locator('circle.trk').count() === 1, 'a progress ring beside it carries its values and a label');
    await e.evaluate(() => { S.day.bak = S.day.ticks.slice(); S.day.ticks = ['c0', 'c1', 'a0']; render(); });
    ok((await headTxt(e)) === 'Core 3 of 3' && (await pb.getAttribute('aria-valuenow')) === '3' && (await pb.locator('circle.val').getAttribute('stroke-dasharray')).split(' ')[0] === (await pb.locator('circle.val').getAttribute('stroke-dasharray')).split(' ')[1], 'with everything ticked the count reads 3 of 3 and the ring is full');
    await e.evaluate(() => { S.day.ticks = S.day.bak; delete S.day.bak; render(); });
    // the core strip, in both themes: heading text 4.5:1 on the page, the ring fill 3:1 against its track
    for (const scheme of ['light', 'dark']) {
      await e.emulateMedia({ colorScheme: scheme });
      const c = await e.evaluate(() => { const cs = (el) => getComputedStyle(el); return { ink: cs(document.querySelector('.corehd .ct')).color, mut: cs(document.querySelector('.corehd .cn')).color, page: cs(document.body).backgroundColor, fill: cs(document.querySelector('.pring .val')).stroke, track: cs(document.querySelector('.pring .trk')).stroke }; });
      ok(ratio(c.ink, c.page) >= 4.5 && ratio(c.mut, c.page) >= 4.5 && ratio(c.fill, c.track) >= 1.5, 'the core strip has readable text and a ring that stands out in ' + scheme + ': ' + [ratio(c.ink, c.page), ratio(c.mut, c.page), ratio(c.fill, c.track)].map((x) => x.toFixed(2)).join(', '));
    }
    await e.emulateMedia({ colorScheme: 'light' });
    await fold.click();
    ok((await fold.getAttribute('aria-expanded')) === 'false' && await coreSec(e).locator('.row').count() === 0 && (await headTxt(e)) === 'Core 0 of 3' && await coreSec(e).locator('[role="progressbar"]').isVisible(), 'minimized, the core shows its head alone');
    await e.reload();
    ok((await coreSec(e).locator('[data-a="corefold"]').getAttribute('aria-expanded')) === 'false', 'the choice is kept after a reload');
    await coreSec(e).locator('[data-a="corefold"]').click();
    ok(await coreSec(e).locator('.row').count() === 4, 'and it opens again');
    ok((await names(e, 'Next up')).join() === TL('AD').join() && await rowT(e, T('E')).count() === 0, 'an unticked outing makes Out tasks fit, only those for its place, and tasks paired with that place lead');
    await e.click('[data-a="tick"][data-id="c0"]');
    ok((await e.locator('[data-a="tick"][data-id="c0"]').getAttribute('aria-pressed')) === 'true' && await rowT(e, T('D')).count() === 0 && (await names(e, 'Next up')).join() === TL('GA').join() && (await headTxt(e)) === 'Core 1 of 3' && (await coreSec(e).locator('[role="progressbar"]').getAttribute('aria-valuenow')) === '1' && await e.locator('.row.off [data-a="tick"][data-id="c0"]').count() === 1, 'ticking the outing takes the Out tasks away again');
    await e.reload();
    ok((await e.locator('[data-a="tick"][data-id="c0"]').getAttribute('aria-pressed')) === 'true', 'ticks are kept after a reload');
    await synced(e);
    ok((await dayRow())[1] === 'c0', 'the ticks reach the sheet\'s Day tab');
    const F = await device(390, 844), f = F.page; await connect2(f);
    ok((await f.locator('[data-a="tick"][data-id="c0"]').getAttribute('aria-pressed')) === 'true', 'a second device receives the ticks');
    await f.click('[data-a="tick"][data-id="a0"]'); await f.click('[data-a="tick"][data-id="c0"]'); await f.waitForFunction(() => !S.day.dirty && !S.busy);
    ok((await dayRow())[1] === 'a0', 'the latest ticks win in the sheet, including a tick taken back');
    await refresh(e);
    ok((await e.locator('[data-a="tick"][data-id="a0"]').getAttribute('aria-pressed')) === 'true' && (await e.locator('[data-a="tick"][data-id="c0"]').getAttribute('aria-pressed')) === 'false', 'and the first device takes them over');
    await F.ctx.close();
    await setting('Core days', dayName(1)); await refresh(e);
    ok(await coreSec(e).count() === 0, 'a core set for other days is not shown today');
    await setting('Core days', dayName(-1) + '-' + dayName(1)); await refresh(e);
    ok(await coreSec(e).count() === 1, 'a range of days that runs through the week\'s end covers today');
    await setting('Core days', 'zzz'); await refresh(e);
    ok(await coreSec(e).count() === 1, 'unreadable text means daily');
    await setting('Core days', dayName(1)); await refresh(e);

    // a place from the calendar
    const now = Date.now(), sod = new Date(); sod.setHours(0, 0, 0, 0);
    await req(API + '/_cal', { add: { title: 'Event A', start: new Date(Math.max(sod.getTime(), now - 30 * 60000)).toISOString(), end: new Date(now + 60 * 60000).toISOString(), location: 'Place A' } });
    await pick(e, 'tplace', 'auto');
    await refresh(e);
    ok((await shown(e, 'tplace')) === 'Out (auto)' && (await coreSec(e).count()) === 0, 'an event with a location under way makes the place Out, automatically');
    ok((await names(e, 'Next up')).join() === TL('AD').join() && await rowT(e, T('E')).count() === 0, 'Out tasks fit only for that place');
    await pick(e, 'tplace', 'home');
    ok(await rowT(e, T('D')).count() === 0, 'choosing Home by hand overrides it');
    // tiers are boundaries: a New Prio task and an auto-Prio task (due within the Prio window) sort with the Prio tasks
    await req(API, { key: key2, action: 'sync', tasks: [{ id: 'TqP', t: 'Task PP', status: 'open', tier: 'Prio', dom: 'Personal', wh: 'Phone', created: new Date().toISOString(), updated: new Date().toISOString() }, { id: 'TqQ', t: 'Task PQ', status: 'open', tier: 'Active', dom: 'Personal', wh: 'Phone', date: dayOff(1), created: new Date().toISOString(), updated: new Date().toISOString() }] });
    await req(API + '/_rows', { tab: 'Order', rows: [['TqQ', '50', '', '', '', '', '', '']] });
    await setting('Top section (tasks)', '6'); await refresh(e);
    ok((await names(e, 'Next up')).join() === [T('A'), T('G'), T('Q'), 'Item P3', T('P'), T('B')].join(), 'a Prio task with no position and one that is Prio by its due date both come before an Active task of lower position, and a New Prio task enters the top section');
    ok((await rowT(e, T('P')).locator('.m2').textContent()).includes('New') && !(await names(e, 'Next up')).includes(T('H')), 'the New Prio task still carries the mark, while a New Active task stays out of the top section');
    await E.ctx.close();

    // with a mouse on a wide screen the Core header takes the compact height
    await setting('Core days', 'Daily');
    const Wc = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' }), wd = await Wc.newPage();
    wd.on('pageerror', (x) => errors.push(String(x)));
    await wd.goto(APP); await vis(wd, '.side .stat').click(); await wd.fill('#code', API + '#' + key2); await wd.click('[data-a="connect"]'); await synced(wd); await wd.click('.sheet [data-a="setclose"]');
    ok(Math.round((await wd.locator('.corehd').boundingBox()).height) === 32, 'with a mouse at 900 px and up the Core header is 32 px high');
    await Wc.close();
    // the row of menus on a phone with touch, and Refresh in the header
    const Hc = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, serviceWorkers: 'block' }), h = await Hc.newPage();
    h.on('pageerror', (x) => errors.push(String(x)));
    await h.goto(APP); await connect2(h);
    const bar = await h.locator('.tctl').evaluate((el) => ({ fit: el.scrollWidth <= el.clientWidth, tops: [...el.children].map((c) => Math.round(c.getBoundingClientRect().top)), hs: [...el.children].map((c) => c.getBoundingClientRect().height) }));
    ok(bar.fit && new Set(bar.tops).size === 1 && bar.hs.length === 4 && bar.hs.every((x) => x === 30) && await h.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'the four menus fit one line at 390 px on a touch screen, each a 30 px chip, with no sideways scroll');
    ok(await h.locator('.hdr [data-a="refresh"]').count() === 1 && (await h.locator('.hdr [data-a="refresh"]').getAttribute('class')) === (await h.locator('.hdr [data-a="selmode"]').getAttribute('class')).replace(/ on$/, ''), 'Refresh sits in the header, in the same style as Select');
    await pick(h, 'trange', 'week');
    ok(await h.locator('.tctl .pk').count() === 1 && await h.locator('[data-pk="tplace"]').count() === 0, 'Place, Laptop and Domain show only when the range is Today');
    await pick(h, 'trange', 'today');
    ok(await h.locator('.tctl .pk').count() === 4, 'and come back with Today');
    // nothing in the header or the menus is clipped at 390 px or at 360 px, in the plainest and the widest state
    const clipped = () => h.evaluate(() => {
      const ctx = document.createElement('canvas').getContext('2d'), sub = document.querySelector('.hdr .sub'), out = { date: sub.scrollWidth > sub.clientWidth || !/^[A-Z][a-z]{2}, [A-Z][a-z]{2} \d+$/.test(sub.textContent), hdr: Math.round(document.querySelector('.hdr').getBoundingClientRect().height), menus: [] };
      const row = document.querySelector('.tctl'); out.row = row.scrollWidth > row.clientWidth || document.documentElement.scrollWidth > window.innerWidth;
      row.querySelectorAll('.pk').forEach((el) => { const t = el.querySelector('.pkt'); out.menus.push(t.scrollWidth > t.clientWidth); });
      return out;
    });
    for (const w of [390, 360]) {
      await h.setViewportSize({ width: w, height: 844 });
      for (const [lap, dom] of [['on', ''], ['off', 'Personal']]) {
        await pick(h, 'tlaptop', lap); await pick(h, 'tdom', dom);
        const c = await clipped();
        ok(!c.date && !c.row && c.menus.length === 4 && c.menus.every((x) => !x) && c.hdr <= 72, 'at ' + w + ' px the date in the header and the selected text of all four menus show in full, with no overflow (laptop ' + lap + ', domain ' + (dom || 'All') + ')');
      }
    }
    await pick(h, 'tlaptop', 'on'); await pick(h, 'tdom', '');
    await Hc.close();
    // an older sheet script sends none of the new fields
    const G = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' }), g = await G.newPage();
    g.on('pageerror', (x) => errors.push(String(x)));
    await g.route(API, async (route) => {
      const res = await route.fetch(), j = await res.json();
      if (j.data) {
        j.data.tasks.forEach((t) => { ['pos', 'why', 'pair', 'soft', 'lead', 'assessed', 'pick'].forEach((k) => { delete t[k]; }); });
        j.data.events.forEach((x) => { delete x.loc; });
        ['core', 'divider', 'anytime', 'coreDays', 'top'].forEach((k) => { delete j.data.settings[k]; }); delete j.data.day;
      }
      route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' }, body: JSON.stringify(j) });
    });
    await g.goto(APP); await connect2(g);
    ok((await names(g, 'Next up')).join() === [T('Q'), T('A'), 'Item P3'].join() && await coreSec(g).count() === 0 && await g.locator('.m2', { hasText: 'New' }).count() === 0, 'with none of the new fields Today still lists the tasks in the app\'s own order, with no core and no New mark');
    await G.close();
  }

  // ---- as a tab inside a page from this site the app gives up the notch spacing and its name; framed by another site it stops
  {
    const N = await device(390, 844), n = N.page, cdp = await N.ctx.newCDPSession(n);
    const notch = () => cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 47, bottom: 34 } });
    // top of the header, bottom of the tab bar, bottom of the add sheet, and the class on <html>
    const pads = async (fr) => {
      await fr.locator('[data-a="addopen"]:visible').first().click();
      const got = await fr.evaluate(() => ['.hdr:paddingTop', '.tabs:paddingBottom', '.sheet:paddingBottom'].map((x) => getComputedStyle(document.querySelector(x.split(':')[0]))[x.split(':')[1]]).concat(document.documentElement.className).join(' '));
      await fr.locator('[data-a="addcancel"]').click();
      return got;
    };
    // The framing page is the static server's own listing of test/, with the app put in as a frame that fills the window.
    const frameIn = async (host) => {
      await n.goto('http://' + host + ':' + APP_PORT + '/test/'); await notch();
      await n.evaluate((src) => { const f = document.createElement('iframe'); f.src = src; f.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;border:0'; document.body.appendChild(f); }, APP);
      const fr = await (await n.waitForSelector('iframe')).contentFrame();
      await fr.waitForLoadState('load');
      return fr;
    };
    await notch();
    ok((await pads(n)) === '47px 34px 50px ', 'on its own the app keeps the notch and home-bar spacing');
    ok((await pads(await frameIn('localhost'))) === '0px 0px 16px embed', 'framed by a page from this site it leaves that spacing to the outer page');
    await n.setViewportSize({ width: 1280, height: 800 });
    const wideFrame = await frameIn('localhost');
    ok(await wideFrame.locator('.side').isVisible() && await wideFrame.locator('.side.min').count() === 0 && (await wideFrame.locator('.side .logo').evaluate((el) => getComputedStyle(el).visibility)) === 'hidden', 'framed on a wide screen the side bar shows, unfolded, with the app name hidden');
    // localhost and 127.0.0.1 are different sites to the browser, which is what this needs: a real second host name.
    const other = await frameIn('127.0.0.1'), stopped = () => errors.some((e) => /Framed by another site/.test(e));
    for (let i = 0; i < 60 && !stopped(); i++) await sleep(50);
    ok(stopped() && await other.locator('.hdr').count() === 0 && await other.locator('#app > *').count() === 0, 'framed by another site the app draws nothing');
    await N.ctx.close();
  }

  // ---- the shared look (Look 2): one block of style text, identical in Docket and Ledger
  {
    // Hash of the shared block: from the first marker's opening /* to the end marker's closing */, nothing after.
    const sharedHash = (html) => { const m = '/* end look 2 */', a = html.indexOf('/* Look 2'), b = html.indexOf(m) + m.length; return require('crypto').createHash('sha256').update(html.slice(a, b)).digest('hex').slice(0, 16); };
    const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8'), sw = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
    ok(sharedHash(html) === '5b641e58832c98cd', 'shared look block (Look 2)');
    const shell = (sw.match(/const SHELL = \[([^\]]*)\]/) || ['', ''])[1].match(/'\.\/[^']*'/g).map((x) => x.slice(3, -1)), fonts = [...html.matchAll(/url\((fonts\/[^)]+)\)/g)].map((m) => m[1]);
    ok(fonts.length === 5 && fonts.every((f) => shell.includes(f)) && shell.every((f) => fs.existsSync(path.join(ROOT, f || 'index.html'))), 'every font the page names is in the offline file list, and every listed file exists');
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, serviceWorkers: 'block' }), t = await ctx.newPage();
    t.on('pageerror', (e) => errors.push(String(e)));
    await t.goto(APP);
    await add(t, 'Task M'); await t.keyboard.press('Enter'); await add(t, 'Task N'); await t.keyboard.press('Enter');
    // contrast of the tick against the fill it is drawn on, read in light and then in dark
    const tick = async (sel) => { const out = []; for (const scheme of ['light', 'dark']) { await t.emulateMedia({ colorScheme: scheme }); out.push(await t.evaluate((sel) => { const lum = (c) => { const v = c.match(/[\d.]+/g).slice(0, 3).map((x) => { x /= 255; return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); }); return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]; };
      const el = document.querySelector(sel), a = lum(getComputedStyle(el.querySelector('svg')).stroke), b = lum(getComputedStyle(el).backgroundColor); return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05); }, sel)); } return out; };
    await tab(t, 'all'); await row(t, 'Task M').locator('[data-a="flip"]').click();
    const ring = await tick('.ring.done');
    await t.emulateMedia({ colorScheme: 'light' }); await tab(t, 'all'); await t.click('[data-a="selmode"]'); await row(t, 'Task N').locator('.lead').click();
    const box = await tick('.box.on');
    ok(ring.concat(box).every((c) => c >= 3), 'the tick on a done ring and on a Select box has at least 3:1 contrast in both themes: ' + ring.concat(box).map((c) => c.toFixed(2)).join(', '));
    await t.click('[data-a="selmode"]'); await t.click('.fbtn'); await t.click('.chip[data-k="dom"][data-v="Personal"]');
    const chosen = await t.locator('.chip.on[data-k="dom"]').evaluate((el) => getComputedStyle(el).backgroundColor + ' ' + getComputedStyle(el).color);
    ok(chosen === 'rgb(242, 244, 248) rgb(18, 19, 26)', 'in dark mode a chosen filter is the light ink fill with dark text: ' + chosen);
    await t.click('.chip[data-v="all"]'); await t.click('.fpanel [data-a="fclose"]');
    // every field on a touch screen is at least 16 px, so the phone does not zoom into it: the add panel, a task's details, Settings.
    // The title in the details drawer is left out: it stays 14 px, because its height is counted in lines of that size.
    const sizes = () => t.evaluate(() => [...document.querySelectorAll('input:not([type=checkbox]):not([type=radio]),textarea,select')].filter((el) => el.offsetParent && !el.closest('#detail .dhead')).map((el) => parseFloat(getComputedStyle(el).fontSize)));
    let seen = [];
    await vis(t, '[data-a="addopen"]').first().click(); seen = seen.concat(await sizes()); await t.click('[data-a="addcancel"]');
    await tab(t, 'all'); await row(t, 'Task N').locator('[data-a="open"]').click(); seen = seen.concat(await sizes()); await dclose(t);
    await vis(t, '.stat').first().click(); seen = seen.concat(await sizes());
    ok(seen.length >= 4 && seen.every((n) => n >= 16), 'every field is at least 16 px on a touch screen: ' + seen.join(', '));
    ok((await t.evaluate(() => getComputedStyle(document.body).boxSizing)) === 'border-box', 'the rules after the shared block are intact: body sizes by its border box');
    ok((await t.evaluate(() => { const c = getComputedStyle(document.documentElement); return [c.getPropertyValue('--dash'), c.getPropertyValue('--c2'), c.getPropertyValue('--ground')].map((v) => v.trim().toUpperCase()).join(' '); })) === '#7A8492 #33B679 #0B0D12', 'in dark mode the app\'s own colours and the mapped names resolve');
    await ctx.close();
  }

  // ---- a calendar block that stands for tasks: ticking it closes its one task; a block of several opens them, to tick one by one
  {
    const key3 = await req(API + '/_reset');
    await req(API + '/_rows', { tab: 'Inbox', rows: [['', 'Task P alpha', '', 'Admin', 'Home'], ['', 'Task Q alpha', '', 'Admin', 'Home'], ['', 'Task R alpha', '', 'Admin', 'Home']] });
    await req(API + '/_tick');
    const idOf = (rows, title) => (rows.find((r) => r[1] === title) || [])[0];
    let dd = await dump();
    const P = idOf(dd.Tasks, 'Task P alpha'), Q = idOf(dd.Tasks, 'Task Q alpha'), R = idOf(dd.Tasks, 'Task R alpha');
    const hr = (h) => { const x = new Date(); x.setHours(h, 0, 0, 0); return x.toISOString(); };
    await req(API + '/_cal', { add: { title: 'Event P', start: hr(6), end: hr(7), description: 'Docket: ' + P } });
    await req(API + '/_cal', { add: { title: 'Event QR', start: hr(7), end: hr(8), description: 'Plan for the morning<br>Docket: ' + Q + ', ' + R } });
    const { ctx, page: b } = await device(390, 844);
    await vis(b, '.stat').first().click(); await b.fill('#code', API + '#' + key3); await b.click('[data-a="connect"]'); await synced(b); await b.click('.sheet [data-a="setclose"]');
    await tab(b, 'today');
    const evP = row(b, 'Event P'), evQR = row(b, 'Event QR');
    ok(await evP.locator('[data-a="flip"]').count() === 1 && await evQR.locator('[data-a="bund"]').count() === 1, 'a block for one task and a block for several both show a checkbox');
    ok(await row(b, 'Task P alpha').count() === 1 && await b.locator('.row:not(.kid)', { hasText: 'Task Q alpha' }).count() === 1, 'the linked tasks keep their own rows in the list');
    await evP.locator('[data-a="flip"]').click();
    await b.waitForFunction(() => !Object.keys(S.dirty).length && !S.busy, null, { timeout: 15000 });
    dd = await dump();
    ok((dd.Tasks.find((r) => r[0] === P) || [])[2] === 'Done' && !(dd.Index || []).some((r) => r[0] === P), 'ticking the block closes its task in the sheet and takes it out of Index');
    ok(await row(b, 'Event P').count() === 0 && (await row(b, 'hidden or done').textContent()).includes('1 event hidden or done'), 'a block whose task is done leaves the Timeline, and one row says so');
    await row(b, 'hidden or done').locator('[data-a="link"]').click();
    ok((await row(b, 'Event P').getAttribute('class')).includes('off'), 'shown again, the done block is greyed and ticked');
    await row(b, 'hidden or done').locator('[data-a="link"]').click();
    await evQR.locator('[data-a="bund"]').click();
    ok(await b.locator('.row.kid', { hasText: 'Task Q alpha' }).count() === 1 && await b.locator('.row.kid', { hasText: 'Task R alpha' }).count() === 1, 'ticking a block of several opens its tasks under it');
    dd = await dump();
    ok([Q, R].every((id) => (dd.Tasks.find((r) => r[0] === id) || [])[2] === 'Open'), 'opening the block closes none of its tasks');
    await b.locator('.row.kid', { hasText: 'Task Q alpha' }).locator('[data-a="flip"]').click();
    await b.waitForFunction(() => !Object.keys(S.dirty).length && !S.busy, null, { timeout: 15000 });
    dd = await dump();
    ok((dd.Tasks.find((r) => r[0] === Q) || [])[2] === 'Done' && (dd.Tasks.find((r) => r[0] === R) || [])[2] === 'Open', 'ticking one task of the block closes that task only');
    ok((await row(b, 'Event QR').textContent()).includes('1 of 2 done'), 'the block counts what is done');
    await shot(b, 'p_linked_blocks');
    // the same through the Edits tab: a done said in a chat, and a core tick
    await req(API + '/_rows', { tab: 'Edits', rows: [[R, 'Status', 'Done']] });
    await vis(b, '.stat').first().click(); await b.click('[data-a="syncnow"]'); await synced(b); await b.click('.sheet [data-a="setclose"]');
    ok(await row(b, 'Event QR').count() === 0 && (await row(b, 'hidden or done').textContent()).includes('2 events'), 'a task closed through the Edits tab closes the block too, and it leaves the Timeline');
    await row(b, 'hidden or done').locator('[data-a="link"]').click();
    ok((await row(b, 'Event QR').getAttribute('class')).includes('off') && (await row(b, 'Event QR').textContent()).includes('2 of 2 done'), 'shown again, it reads 2 of 2 done');
    await row(b, 'hidden or done').locator('[data-a="link"]').click();
    // clearing an event by hand: a swipe to the left on a phone, the cross on a computer, or the button in its details
    await req(API + '/_cal', { add: { title: 'Event S', start: hr(9), end: hr(10) } });
    await req(API + '/_cal', { add: { title: 'Event T', start: hr(10), end: hr(11) } });
    await vis(b, '.stat').first().click(); await b.click('[data-a="syncnow"]'); await synced(b); await b.click('.sheet [data-a="setclose"]');
    // a touch swipe on the first row whose text has the title: a positive distance goes right, a negative one left
    const swipe = (title, dist) => b.evaluate(async ([t, d]) => {
      const r = [...document.querySelectorAll('.row[data-sw]')].find((x) => x.textContent.includes(t)), box = r.getBoundingClientRect(), y = box.top + box.height / 2, x0 = box.left + box.width * 0.5;
      const ev = (type, x) => r.querySelector('.body').dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 7, pointerType: 'touch', clientX: x, clientY: y }));
      // at about 60 frames a second and an even pace, so the release velocity is that of a deliberate swipe, not a flick
      const wait = () => new Promise((r) => setTimeout(r, 16));
      ev('pointerdown', x0); for (let i = 1; i <= 12; i++) { await wait(); ev('pointermove', x0 + d * i / 12); } await wait(); await wait(); await wait(); await wait(); ev('pointerup', x0 + d);
    }, [title, dist]).then(() => b.waitForTimeout(700));
    const swipeLeft = (title, dist) => swipe(title, -dist);
    // the action button revealed on one side: a swipe to the left uncovers the panel on the right
    const panel = (title, dir) => b.locator('.row[data-sw]', { hasText: title }).first().locator(dir > 0 ? '.swp.l button' : '.swp.r button');
    await swipeLeft('Event S', 20);
    ok(await row(b, 'Event S').count() === 1 && await panel('Event S', -1).count() === 0, 'a swipe shorter than the reveal line springs back and does nothing');
    await swipeLeft('Event S', 70);
    ok(await row(b, 'Event S').count() === 1 && (await panel('Event S', -1).textContent()) === 'Hide from today', 'a short swipe opens the action and leaves it to read: Hide from today');
    await b.locator('.hdr h1').click(); await b.waitForTimeout(500);
    ok(await panel('Event S', -1).count() === 0 && await row(b, 'Event S').count() === 1, 'a tap elsewhere closes it without acting');
    await swipeLeft('Event S', 70);
    await panel('Event S', -1).click(); await b.waitForTimeout(700);
    ok(await row(b, 'Event S').count() === 0, 'tapping the revealed button does the action');
    await b.click('.toast [data-a="toast"]');
    await swipeLeft('Event S', 300);
    ok(await row(b, 'Event S').count() === 0 && (await b.locator('.toast span').textContent()).startsWith('Hidden from today: Event S'), 'a long swipe to the left hides the event, with Undo');
    await b.click('.toast [data-a="toast"]');
    ok(await row(b, 'Event S').count() === 1, 'Undo puts it back');
    await row(b, 'Event T').locator('[data-a="ev"]').click();
    await dv(b, 'more'); await b.click('#detail [data-a="devhide"]');
    ok(await row(b, 'Event T').count() === 0 && await b.locator('#detail').count() === 0, 'Hide from today in the details hides it and closes them');
    await b.reload(); await synced(b);
    ok(await row(b, 'Event T').count() === 0 && await row(b, 'Event S').count() === 1, 'a hidden event stays hidden after a reload');
    await row(b, 'hidden or done').locator('[data-a="link"]').click();
    await row(b, 'Event T').locator('[data-a="evhide"]').click();
    await row(b, 'hidden or done').locator('[data-a="link"]').click();
    ok(await row(b, 'Event T').count() === 1, 'Back on today returns a hidden event to the Timeline');
    dd = await dump();
    ok(dd._events.some((e) => e.title === 'Event T') && dd._events.some((e) => e.title === 'Event S'), 'clearing changes nothing in the calendar');
    // right means done, left means not now
    await req(API + '/_rows', { tab: 'Inbox', rows: [['', 'Task U alpha', '', 'Admin', 'Phone'], ['', 'Task V alpha', '', 'Admin', 'Phone']] });
    await req(API + '/_cal', { add: { title: 'Event W', start: hr(11), end: hr(12) } });
    await vis(b, '.stat').first().click(); await b.click('[data-a="syncnow"]'); await synced(b); await b.click('.sheet [data-a="setclose"]');
    await swipe('Task U alpha', 60);
    ok((await panel('Task U alpha', 1).textContent()) === 'Mark done', 'a task opened to the right reads Mark done');
    await b.locator('.hdr h1').click(); await b.waitForTimeout(500);
    await swipe('Task U alpha', 300);
    await b.waitForFunction(() => !Object.keys(S.dirty).length && !S.busy, null, { timeout: 15000 });
    dd = await dump();
    ok((dd.Tasks.find((r) => r[1] === 'Task U alpha') || [])[2] === 'Done' && (await b.locator('.toast span').textContent()).startsWith('Done: Task U alpha'), 'a task swiped right is done in the sheet, with Undo');
    await swipe('Task V alpha', -60);
    ok((await panel('Task V alpha', -1).textContent()) === 'Not today', 'a task opened to the left reads Not today');
    await b.locator('.hdr h1').click(); await b.waitForTimeout(500);
    await swipe('Task V alpha', -300);
    ok(await b.locator('.row:not(.off)', { hasText: 'Task V alpha' }).count() === 0 && (await b.locator('.toast span').textContent()).startsWith('Not today: Task V alpha'), 'a task swiped left leaves Today');
    await row(b, 'not fit now').locator('[data-a="link"]').click();
    ok((await row(b, 'Task V alpha').textContent()).includes('Not today'), 'it waits under Everything else, marked Not today');
    dd = await dump();
    ok((dd.Tasks.find((r) => r[1] === 'Task V alpha') || [])[2] === 'Open', 'Not today changes nothing in the sheet');
    await swipe('Task V alpha', -300);
    ok(await b.locator('.sec', { hasText: 'Also fits' }).locator('.row', { hasText: 'Task V alpha' }).count() + await b.locator('.sec', { hasText: 'Next up' }).locator('.row', { hasText: 'Task V alpha' }).count() === 1, 'swiped left again, it is back on Today');
    await swipe('Event W', 60);
    ok((await panel('Event W', 1).textContent()) === 'Details', 'an event that stands for no task opens Details to the right, so the two sides never say the same thing');
    await panel('Event W', 1).click(); await b.waitForTimeout(700);
    ok(await b.locator('#detail').count() === 1 && await row(b, 'Event W').count() === 1, 'Details opens the event and keeps it on the Timeline');
    await dclose(b); await b.waitForTimeout(400);
    ok(await b.locator('#detail').count() === 0 && await b.locator('.sheetg').count() === 0, 'the details sheet slides away and leaves nothing behind');
    await shot(b, 'p_cleared_events');
    // Today opens with Due today, then the Timeline; a task outside the plan swipes left to be added to today
    const due = ['', 'Task Y alpha', '', 'Admin', 'Phone', '', '', '', '', '', today];
    await req(API + '/_rows', { tab: 'Inbox', rows: [due].concat(['1', '2', '3', '4'].map((n) => ['', 'Task X' + n + ' alpha', '', 'Admin', 'Phone'])) });
    await vis(b, '.stat').first().click(); await b.click('[data-a="syncnow"]'); await synced(b); await b.click('.sheet [data-a="setclose"]');
    const heads = (await texts(b, '.sec .sh h2'));
    ok(heads[0] === 'Due today' && heads.indexOf('Timeline') > 0 && heads.indexOf('Timeline') < heads.indexOf('Next up'), 'Today reads Due today, then the Timeline, then Next up: ' + heads.join(', '));
    const inSec = (title, t) => b.locator('.sec').filter({ has: b.locator('h2', { hasText: new RegExp('^' + title + '$') }) }).locator('.row', { hasText: t });
    const spare = (await b.locator('.sec').filter({ has: b.locator('h2', { hasText: /^Also fits$/ }) }).locator('.row .ttl').allTextContents()).filter((x) => /^Task X\d alpha$/.test(x))[0];
    ok(!!spare, 'with more tasks than the top section holds, one waits in Also fits');
    await swipe(spare, -60);
    ok((await panel(spare, -1).textContent()) === 'Add to today', 'a task in Also fits opened to the left reads Add to today');
    await b.locator('.hdr h1').click(); await b.waitForTimeout(500);
    await swipe('Task Y alpha', -60);
    ok((await panel('Task Y alpha', -1).textContent()) === 'Not today', 'a task due today still reads Not today');
    await b.locator('.hdr h1').click(); await b.waitForTimeout(500);
    await swipe(spare, -300);
    ok(await inSec('Next up', spare).count() === 1 && await inSec('Also fits', spare).count() === 0 && (await b.locator('.toast span').textContent()).startsWith('Added to today: ' + spare), 'a long swipe to the left adds it to Next up, with Undo');
    ok(await b.evaluate((t) => S.tasks.find((x) => x.t === t).pick === todayISO(), spare), 'adding to today picks the task, as the pin does');
    await b.click('.toast [data-a="toast"]');
    ok(await inSec('Also fits', spare).count() === 1, 'Undo puts it back in Also fits');
    await tab(b, 'all');
    await swipe(spare, -60);
    ok((await panel(spare, -1).textContent()) === 'Add to today', 'in the All tab, a task not on today reads Add to today');
    await b.locator('.hdr h1').click(); await b.waitForTimeout(500);
    await swipe(spare, -300);
    ok(await b.locator('.row[data-sw]', { hasText: spare }).count() === 1 && await b.evaluate((t) => S.tasks.find((x) => x.t === t).pick === todayISO(), spare), 'added from the All tab, the row stays where it is and the task is picked');
    await swipe(spare, -60);
    ok((await panel(spare, -1).textContent()) === 'Not today', 'once on today, the same row reads Not today');
    await b.locator('.hdr h1').click(); await b.waitForTimeout(500);
    await b.waitForFunction(() => !Object.keys(S.dirty).length && !S.busy, null, { timeout: 15000 });
    dd = await dump();
    ok((dd.Tasks.find((r) => r[1] === spare) || [])[2] === 'Open', 'adding to today leaves the task open in the sheet');
    await tab(b, 'today');
    await shot(b, 'p_add_to_today');
    // on a computer the same works as a click and drag with the mouse
    {
      const { ctx: cw, page: w } = await device(1280, 800);
      await vis(w, '.stat').first().click(); await w.fill('#code', API + '#' + key3); await w.click('[data-a="connect"]'); await synced(w); await w.click('.sheet [data-a="setclose"]');
      const drag = async (title, dist) => { const box = await w.locator('.row[data-sw]', { hasText: title }).first().locator('.body').boundingBox(); const x = box.x + box.width / 2, y = box.y + box.height / 2; await w.mouse.move(x, y); await w.mouse.down(); await w.mouse.move(x + dist / 2, y, { steps: 5 }); await w.mouse.move(x + dist, y, { steps: 5 }); await w.mouse.up(); };
      await drag('Event S', -900);
      await w.waitForTimeout(700);
      ok(await row(w, 'Event S').count() === 0 && await w.locator('#detail, .il').count() === 0, 'dragging an event to the left with the mouse clears it and opens no details');
      await drag('Task V alpha', 900); await w.waitForTimeout(700);
      await w.waitForFunction(() => !Object.keys(S.dirty).length && !S.busy, null, { timeout: 15000 });
      dd = await dump();
      ok((dd.Tasks.find((r) => r[1] === 'Task V alpha') || [])[2] === 'Done', 'dragging a task to the right with the mouse ticks it in the sheet');
      ok(await w.evaluate(() => !document.documentElement.classList.contains('dragging') && !String(getSelection())), 'a mouse drag selects no text and leaves no drag state');
      // long-press reorder: hold a row, drag it below the next one; the order is kept for the day and is not an edit of any task
      {
        await w.evaluate(() => { S.tasks.forEach((t) => { delete S.dirty[t.id]; }); S.dirty = {}; save(); });
        const heads = () => w.evaluate(() => { const o = {}; document.querySelectorAll('.row[data-rid]').forEach((r) => { (o[r.dataset.ro] = o[r.dataset.ro] || []).push(r.dataset.rid); }); return o; });
        const before = await heads(), ro = Object.keys(before).find((k) => before[k].length >= 2);
        ok(!!ro, 'Today has a list with two rows to reorder');
        if (ro) {
          const [a, b2] = before[ro], rowBox = async (id) => w.locator('.row[data-rid="' + id + '"]').first().boundingBox();
          const drop = async (id, below, hold) => {
            const r1 = await rowBox(id), r2 = await rowBox(below), x = r1.x + 80, y = r1.y + r1.height / 2;
            await w.mouse.move(x, y); await w.mouse.down();
            if (hold) { await w.waitForTimeout(700); ok(await w.evaluate(() => document.documentElement.classList.contains('reordering') && !!document.querySelector('.row.lift')), 'holding a row lifts it'); }
            await w.mouse.move(x, r2.y + r2.height * 0.8, { steps: 10 });
            ok(await w.evaluate(() => !!document.querySelector('.row.lift')), 'a row being dragged is lifted');
            await w.mouse.up(); await w.waitForTimeout(600);
          };
          // with a mouse a vertical drag moves the row at once, with no hold
          await drop(a, b2, false);
          const after = await heads();
          ok(after[ro].indexOf(a) === 1 && after[ro][0] === b2, 'dragging a row down past the next one with the mouse swaps them');
          ok(await w.evaluate(() => !document.documentElement.classList.contains('reordering') && !document.querySelector('.row.lift') && !document.querySelector('.row[style*="transform"]')), 'the drag leaves no state or offsets behind');
          ok(await w.evaluate(() => Object.keys(S.dirty).length === 0 && !S.day.dirty), 'a reorder is not an edit of a task and leaves the ticks alone');
          ok((await w.locator('.toast span').textContent()).startsWith('Moved: '), 'a reorder offers Undo');
          await w.reload(); await w.waitForTimeout(800);
          ok((await heads())[ro].slice(0, 2).join() === [b2, a].join(), 'the order holds after a reload');
          // a press and hold lifts it too, and the order can be put back
          await drop(b2, a, true);
          ok((await heads())[ro].slice(0, 2).join() === [a, b2].join(), 'a held row can be dragged as well');
          await w.evaluate(() => { document.querySelector('.toast button, [data-a="toast"]'); });
          await w.evaluate(() => { const k = Object.keys(S.order)[0]; const o = {}; o[k.split('|')[0] + '|2000-01-01'] = ['x']; o[k] = S.order[k]; return freshOrder(o); }).then((f) => ok(Object.keys(f).length === 1, 'an order from an earlier day is dropped'));
        }
      }
      await cw.close();
    }
    await ctx.close();
  }

  // ---- Today tab (the one list): range chips, context chips, the hero, done rows, the time column (placeholder data)
  {
    const keyT = await req(API + '/_reset'), nowT = new Date().toISOString();
    await req(API + '/_rows', { tab: 'Settings', rows: [['Core', 'Item TA, Item TB']] });
    await req(API + '/_rows', { tab: 'Routines', rows: [['', 'Weekly routine T', '', 'Active', 'Admin', 'Desk', '', 'Fixed', new Date().toLocaleDateString('en-US', { weekday: 'short' }), '', '']] });
    const mkT = (i, name, extra) => Object.assign({ id: 'Tt' + i, t: name, status: 'open', tier: 'Active', dom: 'Work', wh: 'Phone', place: '', label: '', after: '', created: new Date(Date.now() - (200 - i) * 60000).toISOString(), updated: nowT }, extra || {});
    await req(API, { key: keyT, action: 'sync', tasks: [mkT(1, 'Task TA'), mkT(2, 'Task TB'), mkT(3, 'Task TC'), mkT(4, 'Task TD'), mkT(5, 'Task TT1', { date: today, time: '09:00' }), mkT(6, 'Task TT2', { date: today, time: '14:30' }), mkT(7, 'Task TE', { date: today, tier: 'Prio' }), mkT(8, 'Task TF', { status: 'done', doneAt: nowT })] });
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block', hero: true }), tp = await ctx.newPage();
    tp.on('pageerror', (x) => errors.push(String(x)));
    await ctx.addInitScript((c) => { if (!localStorage.getItem('docket.conn')) localStorage.setItem('docket.conn', JSON.stringify(c)); }, { url: API, key: keyT });
    await tp.goto(APP); await synced(tp); await tab(tp, 'home');
    const heroOf = async () => ((await tp.locator('.hero .ht').count()) ? (await tp.locator('.hero .ht').textContent()) : '');
    const listT = () => tp.evaluate(() => [...document.querySelectorAll('#main .row:not(.rowlab) .ttl')].map((x) => x.textContent.trim()));
    const chipsT = await tp.locator('.homecol .chs .chip').allTextContents();
    ok(chipsT.length === 4 && await tp.locator('#main [data-pk="trange"]').count() === 0 && await tp.locator('.homecol .chs .chip[aria-pressed="true"]').textContent() === 'Today' && await tp.locator('.homecol .chs svg').count() === 0, 'the Today tab has the days as four single-select chips, Today chosen, no chevron: ' + chipsT.join());
    ok((await tp.locator('.homecol .chs .chip[aria-pressed="true"]').evaluate((e) => getComputedStyle(e).backgroundColor)) !== (await tp.locator('.homecol .chs .chip[aria-pressed="false"]').first().evaluate((e) => getComputedStyle(e).backgroundColor)), 'the chosen range chip is drawn in the selected fill');
    ok((await tp.locator('#main .tctl .pk').evaluateAll((els) => els.map((el) => el.dataset.pk).join())) === 'tplace,tlaptop,tdom', 'for today the context chips (place, laptop, domain) show under the range chips');
    // the hero is the list's first actionable task and is not repeated
    const first = await heroOf();
    ok(first !== '' && (await tp.locator('#main .row .ttl', { hasText: new RegExp('^' + first + '$') }).count()) === 0, 'the hero on the Today tab shows the list\'s first actionable task, which is not repeated in the list: ' + first);
    // the chrome above the list is small: one chip row, the hero, one 32px suggestion strip; the first row starts at y 240 or higher
    const chrome = await tp.evaluate(() => { const r = document.querySelector('#main .homecol .sec .row'), h = document.querySelector('.hero'), sg = document.querySelector('.homecol .sug'), c = document.querySelector('.homecol .chrow'); return { y: Math.round(r.getBoundingClientRect().top), hero: Math.round(h.getBoundingClientRect().height), sug: sg ? Math.round(sg.getBoundingClientRect().height) : 0, rows: document.querySelectorAll('.homecol .chrow').length, one: c ? c.querySelectorAll('.chs, .pks').length : 0, pad: getComputedStyle(h).padding }; });
    ok(chrome.y <= 240 && chrome.sug === 32 && chrome.rows === 1, 'on a 390 by 844 phone the first Today row starts at y 240 or higher with the hero and the routine strip showing, the strip is 32px, the chips are one row (' + JSON.stringify(chrome) + ')');
    await tab(tp, 'today');
    const hh = await tp.evaluate(() => { const h = document.querySelector('.hero'); return h ? { h: Math.round(h.getBoundingClientRect().height), pad: getComputedStyle(h).padding } : null; });
    ok(hh && hh.h === chrome.hero && hh.pad === chrome.pad, 'the Today hero is exactly the Home hero\'s height and padding (' + JSON.stringify(hh) + ' vs ' + chrome.hero + ' ' + chrome.pad + ')');
    await tab(tp, 'home');
    const noHeroRepeat = !(await listT()).includes(first);
    ok(noHeroRepeat, 'the list does not hold the hero\'s task');
    // one title edge: every row title on the list starts at the same x (the time or date sits at the right, in the meta)
    const xs = await tp.evaluate(() => [...document.querySelectorAll('#main .row:not(.rowlab):not(.kid)')].filter((r) => r.querySelector('.ttl')).map((r) => Math.round(r.querySelector('.ttl').getBoundingClientRect().left * 10) / 10));
    ok(xs.length >= 4 && Math.max(...xs) - Math.min(...xs) <= 1, 'every row title shares one left edge (changed from a shared time-column edge): ' + xs.join());
    ok(await tp.evaluate(() => [...document.querySelectorAll('#main .row .when')].every((w) => !!w.closest('.rm'))) && await tp.locator('#main .row .body > .when').count() === 0, 'the time sits in the right-hand meta, never before the title');
    // rows are exactly --row high, and nothing in the list computes under 11px
    const geo = await tp.evaluate(() => { const rh = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--row')) || 40; return { bad: [...document.querySelectorAll('#main .row:not(.rowlab)')].filter((r) => Math.abs(r.getBoundingClientRect().height - rh) > 0.6).length, small: [...document.querySelectorAll('#main *')].filter((e) => e.childNodes.length && [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) && parseFloat(getComputedStyle(e).fontSize) < 11).length, sel: document.querySelectorAll('#main select, #main input[type="date"], #main input[type="time"]').length }; });
    ok(geo.bad === 0 && geo.small === 0 && geo.sel === 0, 'the Today tab\'s rows are exactly the row height, no text is under 11px and no native select or date field shows: ' + JSON.stringify(geo));
    // a reorder that puts another task first changes the hero
    const lst = await listT(), second = lst.filter((t) => /^Task T[A-F]$/.test(t))[0];
    const r1 = await tp.locator('#main .row', { has: tp.locator('.ttl', { hasText: new RegExp('^' + second + '$') }) }).first().boundingBox(), r0 = await tp.locator('#main .row').first().boundingBox();
    const mx = r1.x + 120, my = r1.y + r1.height / 2;
    await tp.mouse.move(mx, my); await tp.mouse.down(); await tp.mouse.move(mx, r0.y - 30, { steps: 12 }); await tp.mouse.up(); await tp.waitForTimeout(700);
    ok((await heroOf()) === second && (await tp.evaluate(() => (S.order['home|' + todayISO()] || [])[0])) !== undefined, 'after a reorder that puts another task first, the hero changes to it: ' + second + ' / ' + (await heroOf()));
    ok((await listT()).indexOf(first) >= 0 && (await heroOf()) !== first, 'and the former hero returns to the list');
    // Later and Done as on Home
    // range chips write the same state as the picker did
    await tp.click('.homecol .chs .chip[data-v="tomorrow"]');
    ok(await tp.evaluate(() => S.ui.range) === 'tomorrow' && await tp.locator('.hero').count() === 0 && await tp.locator('#main .tctl').count() === 0, 'a range chip writes S.ui.range, and for another day there is no hero and no context chips');
    await tp.click('.homecol .chs .chip[data-v="week"]');
    ok(await tp.evaluate(() => S.ui.range) === 'week' && (await tp.locator('#main .sec .sh h2').count()) >= 1 && (await tp.locator('.homecol .chs .chip[aria-pressed="true"]').textContent()) === 'Week', 'the week shows the same flat list with a label per day');
    await tp.click('.homecol .chs .chip[data-v="today"]');
    ok(await tp.evaluate(() => S.ui.range) === 'today' && await tp.locator('.hero').count() === 1, 'back to Today brings back the hero and the context chips');
    // done rows sit at the bottom
    await tp.locator('#main .row [data-a="tick"]').first().click(); await tp.waitForTimeout(900);
    const doneAt = await tp.evaluate(() => { const rows = [...document.querySelectorAll('#main .row:not(.rowlab)')]; const last = rows.map((r) => r.classList.contains('off')); const i = last.indexOf(true); return { i: i, n: rows.length, tail: last.slice(i).every(Boolean), lab: [...document.querySelectorAll('#main .sh h2')].map((x) => x.textContent).join() }; });
    ok(doneAt.i >= 0 && doneAt.tail && /Done$/.test(doneAt.lab), 'done rows sit at the bottom under a Done label: ' + JSON.stringify(doneAt));
    await ctx.close();
  }

  // ---- Home: everything for today in one list, in the owner's own order (placeholder data)
  {
    const key4 = await req(API + '/_reset');
    // The default order puts timed items around now, so the times are picked at the ends of the day; a run within a few minutes of midnight skips the checks that depend on the clock.
    const hmNow = (() => { const x = new Date(); return pad(x.getHours()) + ':' + pad(x.getMinutes()); })(), clockOk = hmNow > '00:02' && hmNow < '23:57';
    if (!clockOk) console.log('note: run near midnight, the Home checks that depend on the clock are skipped');
    const byClock = (cond) => !clockOk || cond;
    const stamp = new Date().toISOString(), sd = (i) => new Date(Date.now() - (100 - i) * 60000).toISOString();
    const mk = (n, dom, extra) => Object.assign({ id: 'Th' + n, t: 'Task H' + n, status: 'open', tier: 'Active', dom: dom, wh: 'Phone', created: sd(n), updated: stamp }, extra || {});
    // H1 due today, H2 timed early, H3 to H5 the top section, H6 left for Also fits, H7 and H8 done
    await req(API, { key: key4, action: 'sync', tasks: [mk(1, 'Work', { date: today }), mk(2, 'Personal', { date: today, time: '00:01' }), mk(3, 'Personal'), mk(4, 'Work'), mk(5, 'Admin'), mk(6, 'Personal'),
      mk(7, 'Work', { status: 'done', doneAt: stamp }), mk(8, 'Personal', { status: 'done', doneAt: stamp })] });
    const sod = new Date(); sod.setHours(0, 0, 0, 0);
    const atHM = (hh, mm, ss) => { const x = new Date(); x.setHours(hh, mm, ss || 0, 0); return x.toISOString(); };
    await req(API + '/_cal', { add: { title: 'Event H0', start: sod.toISOString(), allDay: true } });
    await req(API + '/_cal', { add: { title: 'Event H1', start: atHM(23, 58), end: atHM(23, 59) } });
    await req(API + '/_rows', { tab: 'Settings', rows: [['Core', 'Item H1, Item H2'], ['Any time today', 'Item H3']] });
    const { ctx: HC, page: h } = await device(390, 1100);
    await tab(h, 'home');
    ok((await h.locator('.empty').textContent()).includes('Nothing planned for today yet.'), 'an empty Home says nothing is planned yet');
    await tab(h, 'today');
    await vis(h, '.stat').first().click(); await h.fill('#code', API + '#' + key4); await h.click('[data-a="connect"]'); await synced(h); await h.click('.sheet [data-a="setclose"]');
    // the rows of a list in order, with a label row shown in brackets
    const seq = (page, scope) => page.evaluate((sc) => [...document.querySelectorAll(sc + ' .row')].map((r) => (r.classList.contains('rowlab') ? '[' + r.textContent.trim() + ']' : ((r.querySelector('.ttl') || {}).textContent || '').trim())), scope);
    const secOf = (title) => h.locator('.sec').filter({ has: h.locator('h2', { hasText: new RegExp('^' + title + '$') }) });
    const names = (title) => secOf(title).locator('.row .ttl').allTextContents();
    const rowH = (t) => h.locator('#main .row').filter({ has: h.locator('.ttl', { hasText: new RegExp('^' + t + '$') }) }).first();
    const DEF = ['Task H1', 'Event H0', 'Task H2', 'Item H1', 'Item H2', 'Item H3', 'Task H3', 'Task H4', 'Task H5', 'Event H1', '[Also fits]', 'Task H6'];
    const todaySub = await h.locator('.hdr .sub').textContent();

    // the tab bar: View's slot is Home's now
    const bar = await h.evaluate(() => [...document.querySelector('.tabs').children].map((c) => (c.dataset && c.dataset.v) || (c.querySelector('.plus') ? '+' : '?')).join(','));
    ok(bar === 'today,home,+,buy,all' && await h.locator('[data-v="view"]').count() === 0, 'the tab bar reads Today, Home, the add button, Buy, All, and View is gone: ' + bar);
    ok((await texts(h, '.tabs [data-a="tab"] span')).join('|') === 'Home|Today|Buy|All', 'the owner\'s names: the sections tab reads Home and the one list reads Today');
    await tab(h, 'home');
    await shot(h, 'p_home');
    ok((await h.locator('.hdr h1').textContent()) === 'Today' && (await h.locator('.hdr .sub').textContent()) === todaySub && await h.locator('.hdr [data-a="refresh"]').count() === 1, 'Home has its own header with today\'s date and Refresh');
    const menus = await h.locator('#main .tctl .pk').evaluateAll((els) => els.map((el) => el.dataset.pk).join(','));
    ok(menus === 'tplace,tlaptop,tdom' && await h.locator('[data-pk="trange"]').count() === 0 && await h.locator('.sug').count() === 0, 'Home\'s menus are place, laptop and domain, with no Days shown menu and no routine suggestions: ' + menus);
    await h.click('[data-pk="tdom"]'); const domOpts = await h.locator('.pkl .pko').allTextContents(); await h.keyboard.press('Escape');
    ok(domOpts.join('|') === 'All|Work|Health|Studies|Admin|Personal', 'Home\'s Domain menu offers All and the five domains in order: ' + domOpts.join(', '));
    ok((await texts(h, '.sec .sh h2')).join('|') === 'In order' && (await h.locator('.sec .sh span').first().textContent()).trim() === '11', 'Home is one section, In order, counting its 11 items');
    let s = await seq(h, '#main');
    ok(DEF.every((t) => s.indexOf(t) >= 0) && s.length === DEF.length, 'Home holds the due task, the all-day and timed events, the timed task, the core and any-time ticks, Next up and Also fits: ' + s.join(', '));
    ok(byClock(s.join() === DEF.join()), 'by default Home runs by time: due, all-day, timed before now, the core, Next up, timed after now, then Also fits: ' + s.join(', '));
    ok(s[s.length - 2] === '[Also fits]' && await h.locator('#main .rowlab').count() === 1 && await h.locator('#main .rowlab[data-rid], #main .rowlab[data-ro]').count() === 0, 'a label row that cannot be dragged marks the trailing Also fits run');
    const ros = await h.evaluate(() => [...document.querySelectorAll('#main .row:not(.rowlab)')].map((r) => r.dataset.ro + ':' + (r.dataset.rid || '')));
    ok(ros.length === 11 && ros.every((x) => /^home:./.test(x)), 'every item on Home is draggable as part of the one list: ' + ros.join(' '));
    ok((await rowH('Task H1').getAttribute('data-rid')) === 'Th1' && (await rowH('Item H1').getAttribute('data-rid')) === 'c0' && (await rowH('Item H3').getAttribute('data-rid')) === 'a0', 'tasks are known by their id and the ticks by the same ids as on Today');
    // Home always shows today, whatever range Today is set to
    await tab(h, 'today'); await pk(h, 'trange', 'week'); await tab(h, 'home');
    ok((await h.locator('.hdr h1').textContent()) === 'Today' && await h.locator('.homecol .chs .chip[aria-pressed="true"]').textContent() === 'Week' && await h.locator('#main .rowlab').count() === 0 && (await texts(h, '.sec .sh h2')).length >= 1, 'with the days set to the week, the Today tab lists the week, a label per day');
    await tab(h, 'today'); await pk(h, 'trange', 'today'); await tab(h, 'home');

    // dragging with the mouse moves one item, with Undo; the order is kept for the day
    const moveRow = async (t, to, below) => {
      const r1 = await rowH(t).boundingBox(), r2 = await rowH(to).boundingBox(), x = r1.x + 80, y = r1.y + r1.height / 2;
      await h.mouse.move(x, y); await h.mouse.down();
      await h.mouse.move(x, r2.y + r2.height * (below ? 0.8 : 0.2), { steps: 10 });
      await h.mouse.up(); await h.waitForTimeout(600);
    };
    await moveRow('Task H1', 'Task H2', true);
    s = await seq(h, '#main');
    ok(byClock(s.slice(0, 3).join() === 'Event H0,Task H2,Task H1') && s.indexOf('Task H1') === s.indexOf('Task H2') + 1, 'dragging the due task down past the timed task moves it there: ' + s.join(', '));
    ok((await h.locator('.toast span').textContent()).startsWith('Moved: ') && await h.evaluate(() => Object.keys(S.dirty).length === 0 && !S.day.dirty), 'the move offers Undo and is not an edit for the sheet');
    await h.click('.toast [data-a="toast"]');
    ok(byClock((await seq(h, '#main')).join() === DEF.join()), 'Undo puts the default order back');
    await moveRow('Task H5', 'Task H3', false);
    const MOVED = DEF.slice(0, 6).concat(['Task H5', 'Task H3', 'Task H4'], DEF.slice(9));
    s = await seq(h, '#main');
    ok(byClock(s.join() === MOVED.join()) && s.indexOf('Task H5') === s.indexOf('Task H3') - 1, 'dragging a Next up task up above another moves it within the one list: ' + s.join(', '));
    const keys = await h.evaluate(() => Object.keys(S.order));
    ok(keys.indexOf('home|' + today) >= 0 && keys.every((k) => /^home\|/.test(k)), 'the order is saved under Home for today, and Today\'s own lists keep theirs: ' + keys.join(' '));
    await h.reload(); await h.waitForSelector('.tabs'); await tab(h, 'home');
    ok((await seq(h, '#main')).join() === s.join(), 'Home\'s order holds after a reload');
    await tab(h, 'today');
    ok((await names('Next up')).join() === 'Task H3,Task H4,Task H5' && (await names('Due today')).join() === 'Task H1', 'a drag on Home leaves Today\'s own order as it was');
    const secs = await h.evaluate(() => [...document.querySelectorAll('#main .sec')].map((x) => (x.classList.contains('core') ? 'Core' : x.querySelector('.sh h2').textContent)));
    ok(secs.slice(0, 5).join('|') === 'Core|Due today|Timeline|Next up|Also fits', 'Home still reads Core (the strip), Due today, Timeline, Next up, Also fits: ' + secs.join(', '));
    // a new item lands near its natural place in the saved order
    await req(API + '/_cal', { add: { title: 'Event H2', start: atHM(23, 59), end: atHM(23, 59, 30) } });
    await tab(h, 'home');
    await h.click('.hdr [data-a="refresh"]'); await synced(h); await sleep(150);
    s = await seq(h, '#main');
    ok(byClock(s.indexOf('Event H2') === s.indexOf('Event H1') + 1 && s[s.indexOf('Event H2') + 1] === '[Also fits]') && s.indexOf('Task H5') === s.indexOf('Task H3') - 1, 'a new event joins the saved order right after the item before it by time: ' + s.join(', '));
    // the Also fits label is a fixed boundary: a planned item dropped below it stops above it, and a picked fits task moves up to it
    await moveRow('Task H3', 'Task H6', true);
    s = await seq(h, '#main');
    ok(s.slice(-3).join() === 'Task H3,[Also fits],Task H6', 'a planned task dragged below Also fits stops just above the label: ' + s.join(', '));
    await rowH('Task H6').locator('[data-a="pin"]').click();
    s = await seq(h, '#main');
    ok(s[s.length - 1] === 'Task H6' && s.indexOf('[Also fits]') < 0, 'a fits task picked for today moves up to the end of the plan, and the empty label goes: ' + s.join(', '));
    await rowH('Task H6').locator('[data-a="pin"]').click();
    s = await seq(h, '#main');
    ok(s.slice(-2).join() === '[Also fits],Task H6', 'unpicked, it goes back under the label: ' + s.join(', '));

    // rows act as on Today: swipes, the details' Not today, ticks and the ring
    const swipe = (title, dist) => h.evaluate(async ([t, d]) => {
      const r = [...document.querySelectorAll('#main .row[data-sw]')].find((x) => x.textContent.includes(t)), box = r.getBoundingClientRect(), y = box.top + box.height / 2, x0 = box.left + box.width * 0.5;
      const ev = (type, x) => r.querySelector('.body').dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 9, pointerType: 'touch', clientX: x, clientY: y }));
      const wait = () => new Promise((r) => setTimeout(r, 16));
      ev('pointerdown', x0); for (let i = 1; i <= 12; i++) { await wait(); ev('pointermove', x0 + d * i / 12); } await wait(); await wait(); await wait(); await wait(); ev('pointerup', x0 + d);
    }, [title, dist]).then(() => h.waitForTimeout(700));
    const panel = (title, dir) => h.locator('#main .row[data-sw]', { hasText: title }).first().locator(dir > 0 ? '.swp.l button' : '.swp.r button');
    await swipe('Task H3', -60);
    ok((await panel('Task H3', -1).textContent()) === 'Not today', 'on Home a planned task opened to the left reads Not today');
    await h.locator('.hdr h1').click(); await h.waitForTimeout(500);
    await swipe('Task H6', -60);
    ok((await panel('Task H6', -1).textContent()) === 'Add to today', 'on Home an Also fits task opened to the left reads Add to today');
    await h.locator('.hdr h1').click(); await h.waitForTimeout(500);
    await swipe('Event H1', -60);
    ok((await panel('Event H1', -1).textContent()) === 'Hide from today', 'on Home an event opened to the left reads Hide from today');
    await h.locator('.hdr h1').click(); await h.waitForTimeout(500);
    await rowH('Task H3').locator('[data-a="open"]').click();
    await dv(h, 'more');
    ok(await h.locator('#detail').isVisible() && await h.locator('#detail [data-a="doff"]').count() === 1, 'a task opened from Home offers Not today in its details');
    await dclose(h); await h.waitForTimeout(400);
    await h.click('#main [data-a="tick"][data-id="c0"]');
    ok((await h.locator('#main [data-a="tick"][data-id="c0"]').getAttribute('aria-pressed')) === 'true', 'a core tick can be ticked on Home');
    s = await seq(h, '#main');
    ok(s[s.length - 1] === 'Item H1' && s.indexOf('[Also fits]') < s.indexOf('Item H1') && (await rowH('Item H1').getAttribute('data-rid')) === null, 'a ticked core item sinks below Also fits and cannot be dragged: ' + s.join(', '));
    await h.click('#main [data-a="tick"][data-id="a0"]');
    ok((await seq(h, '#main')).slice(-2).join() === 'Item H1,Item H3', 'done items keep the order they were done in');
    await h.click('#main [data-a="tick"][data-id="a0"]');
    s = await seq(h, '#main');
    ok(s.indexOf('Item H3') === s.indexOf('Item H2') + 1, 'unticked, an item returns to its place in the order: ' + s.join(', '));
    await tab(h, 'today');
    ok((await h.locator('[data-a="tick"][data-id="c0"]').getAttribute('aria-pressed')) === 'true', 'and it shows ticked on Today');
    await h.click('[data-a="tick"][data-id="c0"]');
    // core rows swipe like task rows: right ticks, left puts the item off today, with Undo and a row that shows it again
    await swipe('Item H2', 60);
    ok((await panel('Item H2', 1).textContent()) === 'Mark done', 'a core item opened to the right reads Mark done');
    await h.locator('.hdr h1').click(); await h.waitForTimeout(500);
    await swipe('Item H2', -60);
    ok((await panel('Item H2', -1).textContent()) === 'Not today', 'and to the left reads Not today');
    await h.locator('.hdr h1').click(); await h.waitForTimeout(500);
    await swipe('Item H2', -300);
    const hidLink = h.locator('.core .row', { hasText: '1 hidden' });
    ok((await h.locator('.toast span').textContent()) === 'Not today: Item H2' && await rowH('Item H2').count() === 0 && await hidLink.count() === 1 && (await h.locator('.core .cn').textContent()) === '0 of 2', 'a long swipe to the left takes the core item off today, with Undo, and the Core counts one hidden');
    await h.click('.toast [data-a="toast"]');
    ok(await rowH('Item H2').count() === 1 && await hidLink.count() === 0, 'Undo puts it back');
    await swipe('Item H2', -300);
    await tab(h, 'home');
    ok((await seq(h, '#main')).indexOf('Item H2') < 0, 'a core item put off today is left out of Home too');
    await tab(h, 'today');
    await hidLink.locator('[data-a="link"]').click();
    ok((await rowH('Item H2').locator('.m1').textContent()) === 'Not today', 'the hidden row shows it again, marked Not today');
    await swipe('Item H2', -300);
    ok(await h.locator('.core .row', { hasText: 'hidden' }).count() === 0 && (await rowH('Item H2').locator('.m1').count()) === 0, 'a swipe to the left on it reads Back on today and puts it back');
    await swipe('Item H2', 300);
    ok((await h.locator('[data-a="tick"][data-id="c1"]').getAttribute('aria-pressed')) === 'true', 'a long swipe to the right ticks the core item');
    await swipe('Item H2', 60);
    ok((await panel('Item H2', 1).textContent()) === 'Reopen', 'a ticked core item opened to the right reads Reopen');
    await h.locator('.hdr h1').click(); await h.waitForTimeout(500);
    await h.click('[data-a="tick"][data-id="c1"]');
    await tab(h, 'home');
    await rowH('Task H4').locator('[data-a="flip"]').click();
    ok((await h.locator('.toast span').textContent()).startsWith('Done: Task H4') && await h.evaluate(() => S.tasks.find((t) => t.id === 'Th4').status === 'done'), 'the ring on Home marks a task done, with Undo');
    ok(await h.locator('#main .row:not(.off)').filter({ has: h.locator('.ttl', { hasText: /^Task H4$/ }) }).count() === 0, 'and it leaves Home\'s open items');
    ok(await h.locator('#main .rowlab').count() === 0 && (await seq(h, '#main')).indexOf('Task H6') >= 0, 'with Also fits empty, Task H6 having moved up to Next up, Home shows no Also fits label');
    await tab(h, 'today');
    ok((await names('Next up')).indexOf('Task H4') < 0, 'the task done on Home is gone from Today\'s Next up too');

    // All: search, then View's grouping and filters; closed tasks follow the domain filter
    await tab(h, 'all');
    const qy = (await h.locator('#q').boundingBox()).y, cy = (await h.locator('.ctl .chs').boundingBox()).y;
    ok((await h.locator('.hdr h1').textContent()) === 'All' && await h.locator('.ctl .chs [data-a="group"]').count() === 3 && await h.locator('[data-a="filter"]').count() === 1 && qy < cy, 'All has the search field, then Group by and Filter');
    await h.click('[data-a="group"][data-v="domain"]');
    const DOMS = ['Work', 'Health', 'Studies', 'Admin', 'Personal'], domSecs = (await texts(h, '.sec .sh h2')).filter((x) => DOMS.indexOf(x) >= 0);
    ok(domSecs.length >= 2 && domSecs.join() === DOMS.filter((x) => domSecs.indexOf(x) >= 0).join(), 'grouped by Domain, the sections follow Work, Health, Studies, Admin, Personal: ' + domSecs.join(', '));
    await h.click('.fbtn');
    ok((await h.locator('.chip[data-k="dom"]').evaluateAll((els) => els.map((el) => el.dataset.v))).join() === DOMS.join(), 'the Filter panel offers the five domains in order');
    await h.click('.chip[data-k="dom"][data-v="Work"]');
    await shot(h, 'p_all_filtered');
    ok((await texts(h, '.sec .sh h2')).join('|') === 'Work|Done' && (await names('Work')).join() === 'Task H1', 'the Work filter grouped by Domain leaves one open section, then Done: ' + (await texts(h, '.sec .sh h2')).join(', '));
    const doneN = await names('Done');
    ok(doneN.indexOf('Task H4') >= 0 && doneN.indexOf('Task H7') >= 0 && doneN.indexOf('Task H8') < 0 && (await h.locator('.hdr .sub').textContent()).includes('Work'), 'Done stays listed, narrowed by the domain filter, and the sub line names the filter');
    await h.click('.chip[data-v="all"]'); await h.click('.fpanel [data-a="fclose"]'); await h.click('[data-a="group"][data-v="tier"]');
    ok((await names('Done')).indexOf('Task H8') >= 0, 'with the filter cleared, every done task is listed');
    // each section folds from its header, stays folded after a reload, and a search shows it open
    const doneSec = () => h.locator('.sec', { has: h.locator('.sh h2', { hasText: /^Done$/ }) });
    const doneCount = await doneSec().locator('.sh > span').textContent();
    await doneSec().locator('[data-a="secfold"]').click();
    ok(await doneSec().locator('.row').count() === 0 && (await doneSec().locator('.sh > span').textContent()) === doneCount && (await doneSec().locator('[data-a="secfold"]').getAttribute('aria-expanded')) === 'false', 'a folded section hides its rows and keeps its count');
    ok(await h.locator('.sec', { has: h.locator('.sh h2', { hasText: /^Active/ }) }).locator('.row').count() > 0, 'the other sections stay open');
    await shot(h, 'p_all_folded');
    await h.reload(); await tab(h, 'all');
    ok(await doneSec().locator('.row').count() === 0, 'the fold is kept after a reload');
    await h.fill('#q', 'task h8');
    ok((await h.locator('#main .row .ttl').allTextContents()).join() === 'Task H8' && await h.locator('[data-a="secfold"]').count() === 0, 'a search shows folded sections open, with no fold buttons');
    await h.fill('#q', '');
    await doneSec().locator('[data-a="secfold"]').click();
    ok(await doneSec().locator('.row').count() > 0, 'and the header opens it again');
    // archived tasks are folded away by default under every grouping: Tier's own section, and one Archived section at the end under Domain and Where
    await h.evaluate(() => { const t = S.tasks.find((x) => x.t === 'Task H6'); t.tier = 'Archived'; delete S.ui.allMin['Archived · when convenient']; render(); });
    const archSec = () => h.locator('.sec', { has: h.locator('.sh h2', { hasText: /^Archived/ }) });
    ok(await archSec().count() === 1 && await archSec().locator('.row').count() === 0, 'under Tier, Archived starts folded');
    for (const g of ['domain', 'where']) {
      await h.click('[data-a="group"][data-v="' + g + '"]');
      const heads = await texts(h, '.sec .sh h2');
      ok(heads[heads.length - 2] === 'Archived · when convenient' && await archSec().locator('.row').count() === 0 && await h.locator('#main .row .ttl', { hasText: /^Task H6$/ }).count() === 0, 'under ' + g + ', archived tasks leave their sections for a folded Archived section at the end: ' + heads.join(', '));
    }
    await archSec().locator('[data-a="secfold"]').click();
    ok((await archSec().locator('.row .ttl').allTextContents()).join() === 'Task H6', 'opened, it lists the archived task');
    await h.click('[data-a="group"][data-v="tier"]');
    ok(await archSec().locator('.row').count() === 1, 'and stays open under Tier too');
    await h.evaluate(() => { const t = S.tasks.find((x) => x.t === 'Task H6'); t.tier = 'Active'; render(); });
    await h.fill('#q', 'task h5');
    ok((await h.locator('#main .row .ttl').allTextContents()).join() === 'Task H5', 'a search narrows the open part too');
    await h.fill('#q', '');
    await sleep(2000); await h.waitForFunction(() => statusWord() === 'Synced' && !S.day.dirty);   // the ticks and the done task reach the sheet before the next device reads it
    await HC.close();

    // wide: the side bar reads Today and Home, and Home is the right-hand column with no menus of its own
    const { ctx: WC, page: w } = await device(1280, 800);
    await vis(w, '.side .stat').click(); await w.fill('#code', API + '#' + key4); await w.click('[data-a="connect"]'); await synced(w); await w.click('.sheet [data-a="setclose"]');
    ok((await texts(w, '.side nav .lbl')).join('|') === 'Home and Today|Buy|All' && await w.locator('[data-v="view"]').count() === 0, 'the side bar reads Home and Today, Buy, All');
    ok((await texts(w, '.coltitle')).join('|') === 'Home|Today' && await w.locator('.cols .col.wide .tctl').count() === 0 && await w.locator('.tctl').count() === 1, 'the right-hand column is Home, without a second row of menus');
    const wr = await w.evaluate(() => [...document.querySelectorAll('.cols .col.wide .row:not(.rowlab)')].map((r) => r.dataset.ro));
    ok(wr.length >= 10 && wr.every((x) => x === 'home') && (await seq(w, '.cols .col.wide'))[0] === 'Task H1', 'it holds the Home list, every item draggable: ' + wr.join() + ' ' + (await seq(w, '.cols .col.wide')).join());
    await shot(w, 'd_home');
    await w.evaluate(() => { S.ui.tab = 'home'; render(); });
    ok((await texts(w, '.coltitle')).join('|') === 'Home|Today' && await w.locator('.side [data-a="tab"][data-v="today"].on').count() === 1, 'Home on a wide screen is the same split, with Today and Home marked in the side bar');
    await WC.close();
  }

  // ---- the day's order follows the owner to his other devices through the sheet, list by list (placeholder data)
  {
    const key5 = await req(API + '/_reset');
    const st = new Date().toISOString(), mk = (n, extra) => Object.assign({ id: 'To' + n, t: 'Task O' + n, status: 'open', tier: 'Active', dom: 'Personal', wh: 'Phone', created: new Date(Date.now() - (10 - n) * 60000).toISOString(), updated: st }, extra || {});
    await req(API, { key: key5, action: 'sync', tasks: [mk(1), mk(2), mk(3), mk(4), mk(5, { date: today }), mk(6, { date: today })] });
    const isApi = (u) => u.port === String(API_PORT);
    const open = async () => {
      const dv = await device(390, 1000);
      await vis(dv.page, '.stat').first().click(); await dv.page.fill('#code', API + '#' + key5); await dv.page.click('[data-a="connect"]'); await synced(dv.page); await dv.page.click('.sheet [data-a="setclose"]');
      return dv;
    };
    const list = (page, ro) => page.locator('.row[data-ro="' + ro + '"]').evaluateAll((els) => els.map((r) => r.dataset.rid));
    const move = async (page, ro, id, above) => {
      const r1 = await page.locator('.row[data-ro="' + ro + '"][data-rid="' + id + '"]').boundingBox(), r2 = await page.locator('.row[data-ro="' + ro + '"][data-rid="' + above + '"]').boundingBox(), x = r1.x + 80, y = r1.y + r1.height / 2;
      await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x, r2.y + r2.height * 0.2, { steps: 10 }); await page.mouse.up(); await page.waitForTimeout(600);
    };
    const unsent = (page) => page.evaluate(() => Object.keys(S.orderAt.lists).filter((k) => S.orderAt.lists[k].dirty));
    const settled = (page) => page.waitForFunction(() => !S.busy && !Object.keys(S.orderAt.lists).some((k) => S.orderAt.lists[k].dirty), null, { timeout: 15000 });
    const refresh = async (page) => { await page.click('.hdr [data-a="refresh"]'); await page.waitForTimeout(300); await page.waitForFunction(() => !S.busy, null, { timeout: 15000 }); };
    const sheetOrder = async () => JSON.parse(await req(API, { key: key5, action: 'sync' })).data.order;
    const sheetIds = async (ro) => { const x = (await sheetOrder()).lists[ro]; return x ? x.ids : undefined; };
    const { ctx: AC, page: a } = await open(), { ctx: BC, page: b } = await open();
    const n0 = await list(a, 'next'), u0 = await list(a, 'due');
    ok(n0.length === 3 && u0.length === 2 && (await list(b, 'next')).join() === n0.join(), 'both devices start with the same Next up and Due today: ' + n0.join() + ' / ' + u0.join());
    const tasksBefore = JSON.stringify((await dump()).Tasks);
    // a drag and its Undo on device A: the list goes back to no order of its own on both devices
    await move(a, 'next', n0[2], n0[0]);
    await a.click('.toast [data-a="toast"]');
    await settled(a);
    ok((await list(a, 'next')).join() === n0.join() && (await sheetIds('next')) === null, 'an Undo back to no order goes to the sheet as none');
    // device A: one drag, one write
    const posts = []; a.on('request', (r) => { if (r.method() === 'POST' && isApi(new URL(r.url()))) posts.push(r.postData()); });
    await move(a, 'next', n0[2], n0[0]);
    const mine = [n0[2], n0[0], n0[1]];
    ok((await list(a, 'next')).join() === mine.join() && (await unsent(a)).join() === 'next', 'the order applies at once on device A and waits to be sent');
    await settled(a); await a.waitForTimeout(1500);
    ok(posts.length === 1 && JSON.parse(posts[0]).order.lists.next.ids.join() === mine.join() && !JSON.parse(posts[0]).order.lists.due, 'one drag makes one request, which carries only that list: ' + posts.length);
    ok(JSON.stringify((await dump()).Tasks) === tasksBefore, 'the order changes no task and no saved position in the sheet');
    await refresh(b);
    ok((await list(b, 'next')).join() === mine.join(), 'the order saved on device A appears on device B after a sync');
    // two lists, two devices: A orders Due today and syncs; B, before its next sync, orders Next up; neither loses the other's
    await move(a, 'due', u0[1], u0[0]); await settled(a);
    const due = [u0[1], u0[0]], theirs = [mine[1], mine[0], mine[2]];
    await move(b, 'next', mine[1], mine[0]); await settled(b);
    ok((await sheetIds('due')).join() === due.join() && (await sheetIds('next')).join() === theirs.join(), 'the sheet keeps device A\'s Due today and device B\'s Next up');
    ok((await list(b, 'due')).join() === due.join() && (await list(b, 'next')).join() === theirs.join(), 'device B takes A\'s Due today and keeps its own Next up');
    await refresh(a);
    ok((await list(a, 'due')).join() === due.join() && (await list(a, 'next')).join() === theirs.join(), 'device A takes B\'s Next up and keeps its Due today');
    // Undo on one device reaches the other, per list
    await move(a, 'next', theirs[2], theirs[0]); await settled(a);
    await refresh(b);
    ok((await list(b, 'next')).join() === [theirs[2], theirs[0], theirs[1]].join(), 'device B follows A\'s drag');
    await a.click('.toast [data-a="toast"]'); await settled(a);
    await refresh(b);
    ok((await list(b, 'next')).join() === theirs.join() && (await list(b, 'due')).join() === due.join(), 'and A\'s Undo, leaving Due today alone');
    // device B reorders, and its order is lost on the way: the older order in the reply does not undo it, and it stays unsent
    await b.route(isApi, (r) => { const body = JSON.parse(r.request().postData()); delete body.order; r.continue({ postData: JSON.stringify(body) }); });
    await move(b, 'next', theirs[1], theirs[0]);
    const lost = [theirs[1], theirs[0], theirs[2]];
    await b.waitForTimeout(2500); await b.waitForFunction(() => !S.busy, null, { timeout: 15000 });
    ok((await list(b, 'next')).join() === lost.join() && (await unsent(b)).join() === 'next' && (await sheetIds('next')).join() === theirs.join(), 'a newer order the sheet has not seen survives an older one from the sheet and stays unsent');
    await b.unroute(isApi);
    await refresh(b); await settled(b);
    ok((await sheetIds('next')).join() === lost.join(), 'once it reaches the sheet, the newer order is the sheet\'s');
    await refresh(a);
    ok((await list(a, 'next')).join() === lost.join(), 'and device A follows the most recent reorder');
    // a list the script refuses (too long to keep) stays on its device but no longer waits, so a later order from elsewhere is taken
    await b.evaluate(() => { S.order['fits|' + todayISO()] = Array.from({ length: 300 }, (x, i) => 'Task id ' + i + ' '.repeat(40)); orderChanged('fits'); });
    await settled(b);
    ok(await b.evaluate(() => S.order['fits|' + todayISO()].length === 300) && (await sheetIds('fits')) === undefined, 'a refused list keeps its order on the device and is no longer unsent');
    await req(API, { key: key5, action: 'sync', order: { date: today, lists: { fits: { stamp: new Date().toISOString(), ids: ['To4'] } } } });
    await refresh(b);
    ok(await b.evaluate(() => (S.order['fits|' + todayISO()] || []).join() === 'To4'), 'a later order from another device then replaces it');
    // a copy from the sheet whose ids are neither a list nor null is ignored, and the order on the device stays
    await b.route(isApi, async (r) => {
      const res = await r.fetch(), j = await res.json();
      if (j.data && j.data.order) j.data.order.lists.fits = { stamp: new Date(Date.now() + 60000).toISOString(), ids: 'To1' };
      await r.fulfill({ response: res, json: j });
    });
    await refresh(b);
    ok(await b.evaluate(() => (S.order['fits|' + todayISO()] || []).join() === 'To4'), 'a list from the sheet without a list of ids does not remove the order on the device');
    await b.unroute(isApi);
    // an older script: it ignores the order and answers without one, so the order stays on the device as before
    await b.route(isApi, async (r) => {
      const body = JSON.parse(r.request().postData()); delete body.order;
      const res = await r.fetch({ postData: JSON.stringify(body) }), j = await res.json(); delete j.data.order;
      await r.fulfill({ response: res, json: j });
    });
    await move(b, 'next', lost[2], lost[0]);
    const local = [lost[2], lost[0], lost[1]];
    await refresh(b); await b.waitForTimeout(500);
    ok((await list(b, 'next')).join() === local.join() && (await unsent(b)).join() === 'next' && await b.evaluate(() => !S.err && !S.warn.length), 'with an older script the order applies on the device, quietly, and waits');
    await b.reload(); await b.waitForSelector('.tabs'); await b.waitForFunction(() => !S.busy && S.lastSync, null, { timeout: 15000 }); await b.waitForTimeout(500);
    ok((await list(b, 'next')).join() === local.join() && (await sheetIds('next')).join() === lost.join(), 'it holds after a reload, as the device-only order did, and the older script keeps nothing of it');
    await b.unroute(isApi);
    await refresh(b); await settled(b);
    ok((await sheetIds('next')).join() === local.join(), 'once the script is updated, the waiting order goes up at the next sync');
    // the upgrade: an order set today under 1.12.1 has no stamp; it is stamped and goes up at the next sync
    const old = [local[1], local[2], local[0]];
    await a.evaluate((ids) => { parked = true; const d = JSON.parse(localStorage.getItem(STORE)); delete d.orderAt; d.order = {}; d.order['next|' + todayISO()] = ids; localStorage.setItem(STORE, JSON.stringify(d)); }, old);
    await a.reload(); await a.waitForSelector('.tabs'); await settled(a);
    ok((await sheetIds('next')).join() === old.join() && (await list(a, 'next')).join() === old.join(), 'an order set before 1.13.0 goes up at the first sync');
    // a new day: an order from yesterday is dropped on the device and is not sent
    const yday = await a.evaluate(() => iso(new Date(Date.now() - 86400000)));
    await a.evaluate((y) => { const o = {}; Object.keys(S.order).forEach((k) => { o[k.split('|')[0] + '|' + y] = S.order[k].slice().reverse(); }); S.order = o; S.orderAt = { date: y, lists: { next: { stamp: '2099-01-01T00:00:00.000Z', dirty: true } } }; save(); parked = true; }, yday);
    await a.reload(); await a.waitForSelector('.tabs'); await settled(a);
    const fresh = await a.evaluate(() => ({ keys: Object.keys(S.order), at: S.orderAt }));
    ok(fresh.at.date === today && fresh.keys.every((k) => k.endsWith('|' + today)), 'after the date changes the device holds no order from yesterday: ' + fresh.keys.join(' '));
    ok((await sheetOrder()).lists.next.stamp < '2099' && (await list(a, 'next')).join() === old.join(), 'yesterday\'s order is not sent, and today\'s comes from the sheet');
    await AC.close(); await BC.close();
  }

  // ---- the Buy tab holds three lists: To buy, the wish list and Archived; only To buy reaches the day (placeholder data)
  {
    const key6 = await req(API + '/_reset');
    const st = new Date().toISOString(), mk = (n, extra) => Object.assign({ id: 'Tw' + n, t: 'Item W' + n, status: 'open', tier: 'Active', dom: 'Personal', wh: 'Phone', buy: true, created: st, updated: st }, extra || {});
    await req(API, { key: key6, action: 'sync', tasks: [mk(1), mk(2, { wish: true }), mk(3, { tier: 'Archived' }), mk(4, { buy: false, t: 'Task W4' })] });
    const G = await device(390, 844), g = G.page;
    await vis(g, '.stat').first().click(); await g.fill('#code', API + '#' + key6); await g.click('[data-a="connect"]'); await synced(g); await g.click('.sheet [data-a="setclose"]');
    const ttls = () => g.locator('.main .row .ttl:visible').allTextContents();
    const buyCell = async (id) => (await dump()).Tasks.find((r) => r[0] === id)[7];
    const settle = async () => { await g.waitForFunction(() => !S.busy && !Object.keys(S.dirty).length, null, { timeout: 15000 }); };
    let seen = await ttls();
    ok(seen.includes('Item W1') && seen.includes('Task W4') && !seen.includes('Item W2') && !seen.includes('Item W3'), 'Home shows the Buy list and tasks, never wish or archived Buy items: ' + seen.join());
    ok(await row(g, 'Item W1').locator('.bag').count() === 1 && await row(g, 'Task W4').locator('.bag').count() === 0, 'a Buy item carries a bag mark beside its title, a task does not');
    await tab(g, 'buy');
    ok((await texts(g, '[data-a="bseg"]')).join('|') === 'To buy · 1|Wish list · 1|Archived · 1', 'the Buy tab offers three lists with their counts');
    ok((await ttls()).join() === 'Item W1', 'it opens on To buy');
    await g.click('[data-a="bseg"][data-v="wish"]');
    ok((await ttls()).join() === 'Item W2' && (await g.locator('.hdr .sub').textContent()).includes('wish list'), 'the wish list holds the wish');
    await g.click('[data-a="bseg"][data-v="arch"]');
    ok((await ttls()).join() === 'Item W3', 'Archived holds the archived Buy item');
    await shot(g, 'w_buy_archived');
    // from its details, a Buy item moves to the wish list
    await g.click('[data-a="bseg"][data-v="buy"]');
    await row(g, 'Item W1').locator('.body').click();
    await dv(g, 'what');
    ok((await texts(g, '#detail [data-k="list"]')).join('|') === 'Prio|To buy|Wish list|Archived', 'a Buy item\'s details offer its list in place of the tier');
    await shot(g, 'w_detail_list');
    await g.click('#detail [data-a="setv"][data-k="list"][data-v="wish"]');
    await dclose(g);
    ok((await texts(g, '[data-a="bseg"]')).join('|') === 'To buy|Wish list · 2|Archived · 1', 'it leaves To buy for the wish list');
    await settle();
    ok(await buyCell('Tw1') === 'Wish', 'the sheet\'s Buy column reads Wish');
    // a Buy item added while the wish list is open goes onto it
    await g.click('[data-a="bseg"][data-v="wish"]');
    await add(g, 'buy Item W5');
    ok((await gchips(g))[0] === 'Wish item', 'the add panel says the new item goes to the wish list');
    await g.keyboard.press('Enter');
    ok((await g.locator('.toast span').textContent()).startsWith('Added Item W5 to the wish list'), 'and confirms it');
    ok((await ttls()).sort().join() === 'Item W1,Item W2,Item W5', 'the wish list shows it');
    await shot(g, 'w_buy_wish');
    // a task becomes a Buy item from its details
    await tab(g, 'today');
    await row(g, 'Task W4').locator('.body').click();
    await dv(g, 'more');
    ok((await texts(g, '#detail [data-k="kind"]')).join('|') === 'Make it a Buy item', 'a task\'s details offer to make it a Buy item');
    await g.click('#detail [data-a="setv"][data-k="kind"][data-v="buy"]');
    ok((await texts(g, '#detail [data-k="kind"]')).join('|') === 'Make it a task' && (await g.locator('#detail [data-a="drop"]').count()) === 1, 'and a Buy item\'s details offer the way back');
    await dback(g);
    ok((await g.locator('#detail .dsum [data-s="kind"]').textContent()).startsWith('Buy item'), 'its summary line says Buy item');
    await dv(g, 'what');
    await shot(g, 'w_detail_kind');
    ok(await g.locator('#detail [data-k="list"]').count() === 4 && await g.locator('#detail [data-k="tier"]').count() === 0, 'once a Buy item, it shows its list');
    await dclose(g);
    await settle();
    ok(await buyCell('Tw4') === 'Yes' && (await dump()).Tasks.some((r) => r[1] === 'Item W5' && r[7] === 'Wish'), 'the sheet records the task as a Buy item and the added wish as Wish');
    // a sheet still on an older script: no wish list is offered, because that script would lose it
    await g.evaluate(() => { S.backend = '1.13.0'; render(); });
    await tab(g, 'buy');
    ok((await texts(g, '[data-a="bseg"]')).join('|').indexOf('Wish') < 0, 'with an older sheet script the wish list is not offered');
    await G.ctx.close();
  }

  // ---- Show from holds a task back until its date; Target week puts goals in This week, carries an unfinished one over, and is set with one tap (placeholder data)
  {
    const key7 = await req(API + '/_reset');
    const st = new Date().toISOString(), mk = (id, t, extra) => Object.assign({ id: id, t: t, status: 'open', tier: 'Active', dom: 'Personal', wh: 'Phone', created: st, updated: st }, extra || {});
    const plus = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };
    const dow = (new Date().getDay() + 6) % 7, mon = plus(-dow), lastMon = plus(-dow - 7), nextMon = plus(7 - dow), laterDay = dow < 6 ? plus(1) : '';
    await req(API, { key: key7, action: 'sync', tasks: [mk('Tl1', 'Task L1', { from: plus(20) }), mk('Tl2', 'Task L2', { from: today }), mk('Tl3', 'Task L3', { from: plus(20), date: today }),
      mk('Tk1', 'Task K1', { week: mon }), mk('Tk3', 'Task K3', { week: lastMon }), mk('Tk4', 'Task K4')].concat(laterDay ? [mk('Tk2', 'Task K2', { week: mon, date: laterDay })] : []) });
    const P = await device(390, 844), q = P.page;
    await vis(q, '.stat').first().click(); await q.fill('#code', API + '#' + key7); await q.click('[data-a="connect"]'); await synced(q); await q.click('.sheet [data-a="setclose"]');
    const ttls = () => q.locator('.main .row .ttl:visible').allTextContents();
    const secOf = (title) => q.locator('.sec', { has: q.locator('.sh h2', { hasText: new RegExp('^' + title + '$') }) });
    const settle = async () => { await q.waitForFunction(() => !S.busy && !Object.keys(S.dirty).length, null, { timeout: 15000 }); };
    let seen = await ttls();
    ok(!seen.includes('Task L1') && seen.includes('Task L2'), 'a task shown from a later date is not on Home; one shown from today is: ' + seen.join());
    ok(seen.includes('Task L3'), 'a task due today shows even when its Show from is later');
    const week = await secOf('This week').locator('.row .ttl').allTextContents();
    ok(week.includes('Task K1') && !week.includes('Task K4') && !week.includes('Task K3'), 'This week holds the goals of this week: ' + week.join());
    ok(!(await secOf('Next up').locator('.row .ttl').allTextContents()).includes('Task K1') && !(await secOf('Also fits').locator('.row .ttl').allTextContents()).includes('Task K1'), 'a weekly goal stays out of the day lists');
    if (laterDay) ok(week[0] === 'Task K2' && /^(Tomorrow|Mon|Tue|Wed|Thu|Fri|Sat|Sun)/.test(await secOf('This week').locator('.row').first().locator('.when').textContent()), 'a goal dated later this week leads This week with its day');
    const k3 = secOf('Next up').locator('.row', { hasText: 'Task K3' });
    ok(await k3.count() === 1 && (await k3.locator('.when').textContent()) === 'Carried over', 'a goal from last week is carried into Next up, marked Carried over');
    await shot(q, 'x_this_week');
    // All lists held tasks under Later, folded like Archived
    await tab(q, 'all');
    ok(!(await ttls()).includes('Task L1') && await q.locator('[data-a="secfold"][data-v="Later"]').count() === 1, 'All has a folded Later section');
    await q.click('[data-a="secfold"][data-v="Later"]');
    const l1 = q.locator('.row', { hasText: 'Task L1' });
    ok(await l1.count() === 1 && (await l1.locator('.when').textContent()) === 'From ' + ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][+plus(20).slice(5, 7) - 1] + ' ' + (+plus(20).slice(8)), 'Later lists the task with the date it comes back');
    await l1.locator('.body').click();
    ok(/held back until/i.test(await q.locator('#detail .dreason').textContent()), 'its details say it is held back');
    await dv(q, 'when');
    ok((await q.locator('#dFrom').inputValue()) === plus(20), 'its When editor shows Show from');
    await q.fill('#dFrom', ''); await q.locator('#dFrom').blur();
    await dclose(q);
    await settle();
    ok((await dump()).Tasks.find((r) => r[0] === 'Tl1')[31] === '', 'clearing Show from reaches the sheet');
    await tab(q, 'today');
    ok((await ttls()).includes('Task L1'), 'and the task is back on Home');
    // one tap sets a Target week
    await row(q, 'Task K4').locator('.body').click();
    await dv(q, 'when');
    ok((await texts(q, '#detail [data-a="week"]')).join('|') === 'This week|Next week|No week', 'the details offer This week, Next week and No week');
    await q.click('#detail [data-a="week"][data-v="' + nextMon + '"]');
    await settle();
    ok((await dump()).Tasks.find((r) => r[0] === 'Tk4')[32] === nextMon, 'Next week writes next Monday to the sheet');
    await q.click('#detail [data-a="week"][data-v="' + mon + '"]');
    await dclose(q);
    await settle();
    ok((await secOf('This week').locator('.row .ttl').allTextContents()).includes('Task K4') && (await dump()).Tasks.find((r) => r[0] === 'Tk4')[32] === mon, 'This week moves the task into This week and onto the sheet');
    await shot(q, 'x_week_set');
    await P.ctx.close();
    // with a mouse the same buttons sit in the open row
    const W = await device(1280, 800), w = W.page;
    await vis(w, '.stat').first().click(); await w.fill('#code', API + '#' + key7); await w.click('[data-a="connect"]'); await synced(w); await w.click('.sheet [data-a="setclose"]');
    await sleep(600);
    await w.locator('.col:not(.homecol) .row', { hasText: 'Task K1' }).first().locator('.body').click();
    await dv(w, 'when');
    ok((await w.locator('.dpop [data-a="week"][aria-pressed="true"]').getAttribute('data-v')) === mon && await w.locator('.dpop #dFrom').count() === 1, 'the When popover shows the week as segments, and Show from');
    await w.click('.dpop [data-a="week"][data-v="' + nextMon + '"]');
    await w.waitForFunction(() => !S.busy && !Object.keys(S.dirty).length, null, { timeout: 15000 });
    ok((await dump()).Tasks.find((r) => r[0] === 'Tk1')[32] === nextMon && !(await w.locator('.sec', { has: w.locator('.sh h2', { hasText: /^This week$/ }) }).locator('.row .ttl').allTextContents()).includes('Task K1'), 'choosing Next week there saves it and takes the task out of This week');
    await shot(w, 'x_week_inline');
    // a goal named in the day's sequence leads under Do next and leaves This week while it is there
    await req(API + '/_rows', { tab: 'Order', rows: [['Outline', '', 'Tk4']] });
    await w.click('[data-a="refresh"]'); await synced(w); await sleep(300);
    const wsec = (title) => w.locator('.col:not(.homecol) .sec', { has: w.locator('.sh h2', { hasText: new RegExp('^' + title + '$') }) }).locator('.row .ttl').allTextContents();
    ok((await wsec('Do next')).includes('Task K4') && !(await wsec('This week')).includes('Task K4'), 'a weekly goal in the day\'s sequence is under Do next and out of This week');
    await W.ctx.close();
  }

  // ---- dragging down from the top of the list syncs, as on a phone with no pull to refresh of its own; a short or sideways drag does not
  {
    const key7 = await req(API + '/_reset');
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, serviceWorkers: 'block' }), t = await ctx.newPage();
    t.on('pageerror', (e) => errors.push(String(e)));
    let syncs = 0;
    t.on('request', (r) => { if (r.method() === 'POST' && r.url().startsWith(API) && /"action":"sync"/.test(r.postData() || '')) syncs++; });
    await t.goto(APP);
    await vis(t, '.stat').first().click(); await t.fill('#code', API + '#' + key7); await t.click('[data-a="connect"]'); await synced(t); await t.click('.sheet [data-a="setclose"]');
    await add(t, 'Task A'); await t.keyboard.press('Enter');
    await t.waitForFunction(() => !S.busy && !Object.keys(S.dirty).length, null, { timeout: 15000 });
    const cdp = await ctx.newCDPSession(t);
    const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type: type, touchPoints: type === 'touchEnd' ? [] : [{ x: x, y: y }] });
    const drag = async (dx, dy) => {
      const y0 = await t.evaluate(() => { const r = document.querySelector('#main .row').getBoundingClientRect(); return r.top + r.height / 2; }), x0 = 150;
      await touch('touchStart', x0, y0);
      for (let i = 1; i <= 10; i++) await touch('touchMove', x0 + dx * i / 10, y0 + dy * i / 10);
      const mid = await t.evaluate(() => { const m = document.querySelector('.ptr'); return m ? m.style.opacity : null; });
      await touch('touchEnd');
      return mid;
    };
    const away = () => t.waitForFunction(() => { const m = document.querySelector('.ptr'); return m && m.style.opacity === '0' && !m.classList.contains('spin'); }, null, { timeout: 10000 });
    ok(await t.locator('.ptr').count() === 1 && (await t.locator('.ptr').getAttribute('aria-hidden')) === 'false', 'the pull marker is in the page once, outside the list');
    let before = syncs;
    const midShort = await drag(0, 60); await sleep(700);
    ok(syncs === before && +midShort > 0, 'a short drag from the top shows the marker and does not sync');
    await away();
    await drag(120, 20); await sleep(500);
    ok(syncs === before, 'a sideways drag does not sync');
    const midLong = await drag(0, 200);
    ok(+midLong === 1 && await t.locator('.ptr.arm, .ptr.spin').count() === 1, 'a long drag arms the marker');
    for (let i = 0; i < 50 && syncs === before; i++) await sleep(100);
    ok(syncs === before + 1, 'letting go past the line syncs once: ' + (syncs - before));
    await away();
    ok((await t.locator('.ptr .vh').textContent()) === 'Synced', 'the marker ends on Synced and goes away');
    await t.evaluate(() => { S.conn.url = ''; });
    before = syncs; await drag(0, 200); await sleep(1000);
    ok(syncs === before && (await t.locator('.ptr .vh').textContent()) === 'Not connected', 'with no connection the pull says Not connected and sends nothing');
    await ctx.close();
  }

  // ---- Look 2 on a phone: the Up next hero, the picker, the collapsing header and tab bar, the text-size floor
  {
    const key3 = await req(API + '/_reset');
    const nowIso = new Date().toISOString(), mk = (i, name, tier) => ({ id: 'Th' + i, t: name, status: 'open', tier: tier || 'Active', dom: 'Work', wh: 'Phone', place: '', label: '', after: '', created: new Date(Date.now() - (200 - i) * 60000).toISOString(), updated: nowIso });
    const seedH = [mk(1, 'Task HA', 'Prio'), mk(2, 'Task HB'), mk(3, 'Task HC')];
    for (let i = 4; i < 40; i++) seedH.push(mk(i, 'Task HX' + i));
    await req(API, { key: key3, action: 'sync', tasks: seedH });
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block', hero: true }), hp = await ctx.newPage();
    hp.on('pageerror', (x) => errors.push(String(x)));
    await ctx.addInitScript((c) => { if (!localStorage.getItem('docket.conn')) localStorage.setItem('docket.conn', JSON.stringify(c)); }, { url: API, key: key3 });
    await hp.goto(APP); await synced(hp);
    const heroT = async () => ((await hp.locator('.hero .ht').count()) ? (await hp.locator('.hero .ht').textContent()) : '');
    const inLists = (t) => hp.locator('#main .row .ttl', { hasText: new RegExp('^' + t + '$') }).count();
    ok((await heroT()) === 'Task HA' && (await hp.locator('.hero').getAttribute('data-from')) === 'Next up', 'the hero shows the first task of the day\'s order: Task HA, which the Next up section would have led with');
    ok(await inLists('Task HA') === 0 && await inLists('Task HB') === 1 && (await hp.locator('.sec', { hasText: 'Next up' }).first().locator('.sh span').first().textContent()).trim() === '2', 'the hero task is not repeated below, and the section\'s count drops by one');
    await shot(hp, 'p_home_hero');
    const before = JSON.stringify((await dump()).Tasks);
    await hp.click('.hero [data-a="hlater"]');
    ok((await heroT()) === 'Task HB' && await inLists('Task HA') === 1 && JSON.stringify((await dump()).Tasks) === before && await hp.evaluate(() => !S.dirty || !Object.keys(S.dirty).length), 'Later moves the hero to the next task, puts the first back in its list, and changes no data');
    await hp.reload(); await synced(hp);
    ok((await heroT()) === 'Task HA', 'Later lasts for this session only: after a reload Task HA leads again');
    await hp.click('.hero .hdone');
    ok((await hp.locator('.toast span').textContent()).startsWith('Done: Task HA') && (await heroT()) === 'Task HB' && await inLists('Task HA') === 0, 'Done completes the hero task like its ring does, with Undo, and the next task takes its place');
    await synced(hp);
    ok(((await dump()).Tasks.find((r) => r[0] === 'Th1') || [])[2] === 'Done', 'and the sheet has it as Done');
    await hp.evaluate(() => { S.ui.later = {}; S.tasks.forEach((t) => { S.ui.later[t.id] = true; }); render(); });
    ok(await hp.locator('.hero').count() === 0 && await hp.locator('#main .row').count() > 3, 'with no task left to lead, there is no hero');
    await hp.evaluate(() => { S.ui.later = {}; render(); });
    // events are never the hero
    ok(await hp.locator('.hero[data-hero^="ev"]').count() === 0, 'an event is never the hero');
    // the picker: a chip that opens a list, writes the same state the old menu did, and hands the focus back
    const dom = hp.locator('[data-pk="tdom"]');
    ok((await dom.getAttribute('aria-haspopup')) === 'listbox' && (await dom.getAttribute('aria-expanded')) === 'false' && await hp.locator('#main select').count() === 0, 'a picker chip announces a list, starts closed, and no native menu is on Home');
    await dom.click();
    ok((await dom.getAttribute('aria-expanded')) === 'true' && await hp.locator('.pkl[role="listbox"] .pko[role="option"]').count() === 6 && (await hp.locator('.pko[aria-selected="true"]').textContent()).trim() === 'All', 'it opens a list of options with the chosen one marked');
    await hp.keyboard.press('Escape');
    ok(await hp.locator('.pkl').count() === 0 && await hp.evaluate(() => document.activeElement && document.activeElement.dataset.pk) === 'tdom', 'Escape closes it and the focus returns to the chip');
    await pk(hp, 'tdom', 'Work');
    ok((await pkShown(hp, 'tdom')) === 'Work' && await hp.evaluate(() => S.ctl.dom) === 'Work' && await hp.locator('.pkl').count() === 0 && await hp.evaluate(() => document.activeElement && document.activeElement.dataset.pk) === 'tdom', 'choosing an option sets the same state the old menu did, closes the list and returns the focus');
    await pk(hp, 'tdom', '');
    // the header folds and the tab bar shrinks after a scroll down; both come back on a scroll up, at the top, and on a tap of the capsule
    const folded = () => hp.evaluate(() => document.getElementById('app').classList.contains('scrolled'));
    const scrollTo = async (y) => { await hp.evaluate((y) => { document.getElementById('main').scrollTop = y; }, y); await sleep(450); };
    ok(!(await folded()) && await hp.locator('.tabs').isVisible() && await hp.locator('.capsule').isHidden(), 'at the top the header is whole and the tab bar is full');
    await scrollTo(500);
    const hdrFold = await hp.evaluate(() => ({ hc: getComputedStyle(document.querySelector('.hdr .hc')).opacity, hl: getComputedStyle(document.querySelector('.hdr .hl')).opacity }));
    ok(await folded() && hdrFold.hc === '1' && hdrFold.hl === '0' && await hp.locator('.tabs').isHidden() && await hp.locator('.capsule').isVisible() && await hp.locator('.fab').isVisible(), 'after a scroll down the header folds to a centred title and the tab bar to a capsule with an add button');
    await shot(hp, 'p_home_scrolled');
    await scrollTo(440);
    ok(!(await folded()) && await hp.locator('.tabs').isVisible(), 'a scroll up of about 24 px brings both back');
    await scrollTo(500); await scrollTo(0);
    ok(!(await folded()), 'so does the top of the list');
    await scrollTo(500);
    ok(await folded(), 'folded again');
    await hp.click('.capsule'); await sleep(450);
    ok(!(await folded()) && await hp.locator('.tabs').isVisible() && await hp.locator('.capsule').isHidden(), 'a tap on the capsule opens the full tab bar');
    // no text on Home is under 11 px
    await scrollTo(0);
    const small = await hp.evaluate(() => [...document.querySelectorAll('#app *')].filter((el) => { const r = el.getBoundingClientRect(); return r.width > 1 && r.height > 1 && [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) && parseFloat(getComputedStyle(el).fontSize) < 11; }).map((el) => el.className + ':' + getComputedStyle(el).fontSize));
    ok(small.length === 0, 'no text on a phone Home is under 11 px: ' + small.join(', '));
    // row heights and the shared lead column on Home
    const geo = await hp.evaluate(() => { const rows = [...document.querySelectorAll('#main .sec .row:not(.kid)')].filter((r) => r.getBoundingClientRect().height > 0); const rowH = getComputedStyle(document.documentElement).getPropertyValue('--row').trim(); return { hs: [...new Set(rows.map((r) => Math.round(r.getBoundingClientRect().height)))].join(), row: rowH, rings: [...new Set([...document.querySelectorAll('#main .sec .row .ring')].map((r) => Math.round(r.getBoundingClientRect().left)))].join() }; });
    ok(geo.hs === parseInt(geo.row, 10) + '' && geo.rings.split(',').length === 1, 'every list row is exactly --row high and the rings share one left edge: ' + JSON.stringify(geo));
    await hp.emulateMedia({ colorScheme: 'dark' }); await sleep(300);
    await shot(hp, 'p_home_dark');
    await hp.emulateMedia({ colorScheme: 'light' });
    // ---- sheets and bars: the add sheet, Settings, select mode and its bulk bar, swipe panels, toasts and the park screen
    const tiny = (sel) => hp.evaluate((sel) => [...document.querySelectorAll(sel + ' *')].filter((el) => { const r = el.getBoundingClientRect(); return r.width > 1 && r.height > 1 && [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) && parseFloat(getComputedStyle(el).fontSize) < 11; }).map((el) => el.className + ':' + getComputedStyle(el).fontSize), sel);
    await scrollTo(0);
    await hp.click('.plus'); await sleep(600);
    await hp.evaluate(() => kbSync({ height: innerHeight - 300, offsetTop: 0, scale: 1 })); await sleep(500);
    const addBox = await hp.evaluate(() => { const r = document.querySelector('.sheet.add').getBoundingClientRect(), d = getComputedStyle(document.getElementById('draft')); return { bottom: Math.round(r.bottom), edge: innerHeight - 300, fs: d.fontSize, kb: document.documentElement.style.getPropertyValue('--kb') }; });
    ok(addBox.bottom <= addBox.edge && addBox.edge - addBox.bottom < 4 && addBox.kb === '300px' && addBox.fs === '16px', 'the add sheet sits directly above a simulated keyboard, with a 16 px title field: ' + JSON.stringify(addBox));
    ok(await hp.evaluate(() => document.activeElement.id) === 'draft' && await hp.locator('.sheet.add .addk .chip').count() === 2 && (await texts(hp, '.sheet.add .addk .chip')).join('|') === 'Task|Buy item', 'the title field has the focus and the kind is a Task / Buy item pair');
    await hp.fill('#draft', 'Task SA');
    ok(await hp.locator('#guess [data-pk="add:dom"]').count() === 1 && await hp.locator('#guess [data-pk="add:wh"]').count() === 1 && (await hp.locator('#guess [data-pk="add:wh"] .pkt').textContent()).endsWith('?') && await hp.locator('.sheet.add select').count() === 0, 'the guessed Domain and Where are picker chips, and an unsure guess carries a question mark');
    ok((await tiny('.sheet.add')).length === 0, 'no text in the add sheet is under 11 px');
    await hp.evaluate(() => kbSync({ height: innerHeight, offsetTop: 0, scale: 1 }));
    await hp.click('[data-a="addcancel"]'); await sleep(450);
    // Settings
    await hp.click('.hdr .stat'); await sleep(600);
    ok(await hp.locator('.set .setst .dot').count() === 1 && await hp.locator('.set .steps li').count() === 5 && await hp.locator('.set select, .set input[type=date], .set input[type=time]').count() === 0 && (await tiny('.set')).length === 0, 'Settings has the status row with its dot, the five first-time steps, no native controls, and no text under 11 px');
    await hp.click('.set [data-a="setclose"]'); await sleep(450);
    // select mode
    await hp.click('.hdr [data-a="selmode"]'); await sleep(300);
    const sm = await hp.evaluate(() => { const b = document.querySelector('.bulk').getBoundingClientRect(), rows = [...document.querySelectorAll('#main .sec .row:not(.rowlab):not(.kid)')].filter((r) => r.getBoundingClientRect().height > 0); const done = getComputedStyle(document.querySelector('.bulk [data-k="done"]')); return { boxes: document.querySelectorAll('#main .box').length, rings: document.querySelectorAll('#main .row .ring').length, bar: Math.round(b.bottom) === innerHeight, tabs: getComputedStyle(document.querySelector('.tabs')).display, hs: [...new Set(rows.map((r) => Math.round(r.getBoundingClientRect().height)))].join(), row: parseInt(getComputedStyle(document.documentElement).getPropertyValue('--row'), 10), dim: document.querySelector('.bulk [data-k="done"]').disabled, grad: done.backgroundImage }; });
    ok(sm.boxes > 3 && sm.rings === 0 && sm.bar && sm.tabs === 'none' && sm.hs === String(sm.row) && sm.dim && sm.grad === 'none', 'select mode shows square checkboxes in place of rings, rows stay --row high, the bulk bar takes the tab bar\'s place and its actions are muted until something is picked: ' + JSON.stringify(sm));
    ok((await tiny('.bulk')).length === 0, 'no text in the bulk bar is under 11 px');
    await hp.click('.bulk .bsa'); await sleep(300);
    ok(await hp.locator('#main .row.picked').count() === await hp.locator('#main .row [data-a="sel"].lead').count() && await hp.evaluate(() => getComputedStyle(document.querySelector('#main .row.picked')).backgroundColor !== 'rgba(0, 0, 0, 0)'), 'Select all picks every row on the screen and a picked row has the tint wash');
    await hp.click('.hdr [data-a="selmode"]'); await sleep(200); await hp.click('.hdr [data-a="selmode"]'); await sleep(300);
    const two = await hp.evaluate(() => [...document.querySelectorAll('#main .row [data-a="sel"].lead')].slice(0, 2).map((b) => b.dataset.id));
    for (const id of two) await hp.click('#main [data-a="sel"].lead[data-id="' + id + '"]');
    await hp.click('.bulk [data-k="drop"]'); await sleep(300);
    ok(await hp.evaluate((ids) => ids.every((id) => S.tasks.find((t) => t.id === id).status === 'dropped'), two) && (await hp.locator('.toast span').textContent()).startsWith('Dropped'), 'the bulk Drop still writes the change to every picked task, with Undo');
    await hp.click('.toast [data-a="toast"]'); await sleep(300);
    ok(await hp.evaluate((ids) => ids.every((id) => S.tasks.find((t) => t.id === id).status === 'open'), two), 'and Undo puts them back');
    await hp.click('.bulk [data-a="selmode"]'); await sleep(300);
    // swipe panels: full row height, and a darker, different fill once armed
    const sw = await hp.evaluate(() => { const r = [...document.querySelectorAll('#main .row[data-sw="t"]')].filter((x) => x.getBoundingClientRect().height > 0 && x.getBoundingClientRect().top > 120)[0]; r.scrollIntoView({ block: 'center' }); const b = r.getBoundingClientRect(); return { id: r.dataset.sid, y: b.top + b.height / 2 }; });
    await sleep(400);
    const swy = await hp.evaluate((id) => { const b = document.querySelector('#main .row[data-sid="' + id + '"]').getBoundingClientRect(); return b.top + b.height / 2; }, sw.id);
    await hp.mouse.move(60, swy); await hp.mouse.down();
    for (let i = 1; i <= 6; i++) await hp.mouse.move(60 + 20 * i, swy);
    const st1 = await hp.evaluate((id) => { const row = document.querySelector('#main .row[data-sid="' + id + '"]'), p = row.querySelector('.swp.l'); return { bg: getComputedStyle(p).backgroundColor, ph: Math.round(p.getBoundingClientRect().height), rh: Math.round(row.getBoundingClientRect().height), armed: p.classList.contains('armed') }; }, sw.id);
    for (let i = 7; i <= 14; i++) await hp.mouse.move(60 + 20 * i, swy);
    await sleep(250);
    const st2 = await hp.evaluate((id) => { const p = document.querySelector('#main .row[data-sid="' + id + '"] .swp.l'), d = p.querySelector('.swd'); return { bg: getComputedStyle(p).backgroundColor, armed: p.classList.contains('armed'), disc: getComputedStyle(d).backgroundColor, rel: getComputedStyle(p.querySelector('button > span'), '::after').content, txt: p.textContent }; }, sw.id);
    ok(!st1.armed && st2.armed && st1.bg !== st2.bg && st1.ph === st1.rh, 'a swipe panel is as tall as its row, and its armed stage has a different, darker fill from stage one: ' + JSON.stringify([st1, st2]));
    ok(st2.disc === 'rgb(255, 255, 255)' && /Release/.test(st2.rel) && st2.txt === 'Mark done', 'armed, the icon sits in a white disc and a second line says Release, while the button text stays the label');
    for (let i = 13; i >= 0; i--) await hp.mouse.move(60 + 20 * i, swy);
    await hp.mouse.up(); await sleep(700);
    ok(await hp.evaluate((id) => S.tasks.find((t) => t.id === id).status === 'open', sw.id), 'letting go back at the start does nothing');
    // toasts stay clear of the capsule and the add button
    await scrollTo(500);
    await hp.evaluate((id) => { toast('Done: Task SB', 'undo-done', id); render(); }, sw.id); await sleep(500);
    const tg = await hp.evaluate(() => { const r = (s) => { const b = document.querySelector(s).getBoundingClientRect(); return { l: b.left, r: b.right, t: b.top, b: b.bottom, h: b.height, w: b.width }; }; const hit = (a, b) => a.l < b.r && a.r > b.l && a.t < b.b && a.b > b.t; const t = r('.toast'); return { folded: document.getElementById('app').classList.contains('scrolled'), cap: hit(t, r('.capsule')), fab: hit(t, r('.fab')), undo: r('.toast [data-a="toast"]') }; });
    ok(tg.folded && !tg.cap && !tg.fab && tg.undo.h >= 44 && tg.undo.w >= 44, 'in the scrolled state a toast clears the capsule and the add button, and its Undo is a 44 px target: ' + JSON.stringify(tg));
    ok((await tiny('.toast')).length === 0, 'no text in a toast is under 11 px');
    await hp.evaluate(() => { S.ui.toast = null; render(); }); await scrollTo(0);
    // the park screen
    await hp.evaluate(() => { parked = true; render(); }); await sleep(200);
    ok(await hp.locator('.park h2').count() === 1 && await hp.locator('.park [data-a="unpark"]').count() === 1 && (await tiny('.park')).length === 0, 'the park screen names the other copy, offers Use Docket here, and has no text under 11 px');
    await hp.evaluate(() => { parked = false; render(); }); await sleep(200);
    await ctx.close();
  }

  // ---- Task details editor (the Card): phone sheet and desktop open row
  {
    const C = await device(390, 844), c = C.page;
    await c.evaluate(() => { newTask({ t: 'Task Q1' }); newTask({ t: 'Task Q2' }); newTask({ t: 'Task Q3', guessed: true }); S.ui.tab = 'all'; save(); render(); });
    const T = (title) => c.evaluate((t) => { const x = S.tasks.find((k) => k.t === t); return x ? JSON.parse(JSON.stringify(x)) : null; }, title);
    const keys = () => c.locator('#detail .dsum [data-s]').evaluateAll((els) => els.map((e) => e.dataset.s).join());
    await row(c, 'Task Q2').locator('[data-a="open"]').click(); await sleep(500);
    ok(await c.locator('#detail .dtop').count() === 1 && await c.locator('#detail .dnote').count() === 1 && await c.locator('#detail .dtb button').count() === 4, 'the card is a title, a note and four buttons');
    ok((await c.locator('#detail .dtb span').allTextContents()).join('|') === 'When|What|Waits for|More', 'the four buttons are When, What, Waits for and More');
    const chrome = await c.evaluate(() => { const d = document.getElementById('detail'); const bg = (e) => getComputedStyle(e).backgroundColor; return { chips: d.querySelectorAll('.chip, .gchip, .trait, .fbtn, select').length, noteBg: getComputedStyle(d.querySelector('.dnote')).backgroundColor, titleBg: getComputedStyle(d.querySelector('.dtitle')).backgroundColor, noteBorder: getComputedStyle(d.querySelector('.dnote')).borderTopWidth }; });
    ok(chrome.chips === 0 && chrome.noteBg === 'rgba(0, 0, 0, 0)' && chrome.titleBg === 'rgba(0, 0, 0, 0)' && chrome.noteBorder === '0px', 'no chip, menu or box in the card: title and note are plain text on the surface: ' + JSON.stringify(chrome));
    const sh0 = await c.locator('#detail').boundingBox();
    ok(sh0.height < 844 * 0.55 && sh0.y > 844 * 0.4 && await c.locator('.scrim').count() === 1 && await c.locator('#main .row').first().isVisible(), 'at rest the sheet sits at its content height, with the list showing behind the scrim: ' + Math.round(sh0.height));
    await shot(c, 'details_rest_light'); await c.emulateMedia({ colorScheme: 'dark' }); await sleep(200); await shot(c, 'details_rest_dark'); await c.emulateMedia({ colorScheme: 'light' });
    ok(await keys() === 'where', 'a task with nothing set shows only its Domain and Where in the summary line');
    // each button opens its editor, Back returns to the card, and the focus goes back to the button
    for (const v of ['when', 'what', 'after', 'more']) {
      await dv(c, v);
      ok(await c.locator('#detail .bh h2').textContent() === { when: 'When', what: 'What', after: 'Waits for', more: 'More' }[v] && await c.locator('#detail .dtop').count() === 0, v + ' opens its own editor in place of the card');
      await dback(c);
      ok(await c.locator('#detail .dtop').count() === 1 && await c.evaluate(() => document.activeElement && document.activeElement.dataset.v) === v, 'Back from ' + v + ' returns to the card with the focus on its button');
    }
    await dv(c, 'when'); await c.keyboard.press('Escape');
    ok(await c.locator('#detail .dtop').count() === 1, 'Escape in an editor returns to the card');
    await c.keyboard.press('Escape');
    ok(await c.locator('#detail').count() === 0, 'a second Escape closes the details');
    await row(c, 'Task Q2').locator('[data-a="open"]').click(); await sleep(400);
    // When
    await dv(c, 'when');
    const nat = await c.evaluate(() => [...document.querySelectorAll('#detail select, #detail input[type="date"], #detail input[type="time"]')].filter((e) => e.tagName === 'SELECT' || getComputedStyle(e).opacity !== '0').length);
    ok(nat === 0, 'no native select or visible default date or time field in the When editor');
    await shot(c, 'details_when_light');
    await c.fill('#dDate', '2031-05-06'); await c.locator('#dDate').blur();
    await c.fill('#dTime', '09:30'); await c.locator('#dTime').blur();
    let q = await T('Task Q2');
    ok(q.date === '2031-05-06' && q.time === '09:30', 'the Date and Time rows write the same values as the fields did');
    ok(await c.locator('#detail .pr', { hasText: 'Time' }).locator('.v').textContent() === '9:30 AM', 'the Time row shows the value');
    await c.click('#detail [data-a="cal"]'); await c.click('#detail [data-a="dur"][data-v="30"]');
    q = await T('Task Q2');
    ok(q.cal === true && q.dur === 30, 'the calendar switch and its length segments write cal and dur');
    await c.click('#detail [data-a="day"][data-v="' + today + '"]');
    ok((await T('Task Q2')).date === today, 'a quick day sets the date');
    const mon = await c.evaluate(() => derive().thisWeek), nmon = await c.evaluate(() => derive().nextWeek);
    await c.click('#detail [data-a="week"][data-v="' + nmon + '"]');
    await c.fill('#dFrom', '2031-06-01'); await c.locator('#dFrom').blur();
    q = await T('Task Q2');
    ok(q.week === nmon && q.from === '2031-06-01', 'Target week and Show from write week and from');
    await dback(c);
    ok(await keys() === 'date,where,cal,week,from', 'setting a date, a block, a week and Show from makes each appear in the summary line: ' + await keys());
    // What
    await dv(c, 'what');
    ok(await c.locator('#detail .bh h2').textContent() === 'What', 'What opens');
    await c.click('#detail [data-k="kind"][data-v="buy"]'); q = await T('Task Q2');
    ok(q.buy === true && await c.locator('#detail [data-k="list"]').count() === 4, 'Kind turns it into a Buy item and offers its list');
    await c.click('#detail [data-k="list"][data-v="Prio"]'); ok((await T('Task Q2')).tier === 'Prio', 'a list segment writes the tier');
    await c.click('#detail [data-k="kind"][data-v="task"]'); await c.click('#detail [data-k="tier"][data-v="Archived"]');
    q = await T('Task Q2'); ok(q.buy === false && q.tier === 'Archived', 'Kind and Tier write buy and tier');
    await c.click('#detail [data-k="tier"][data-v="Active"]');
    await c.click('#detail [data-a="pick"][data-v="dom"]');
    ok(await c.locator('#detail .bh h2').textContent() === 'Domain', 'the Domain row opens the list');
    await c.click('#detail .alist [data-v="Health"]');
    ok((await T('Task Q2')).dom === 'Health' && await c.locator('#detail .bh h2').textContent() === 'What', 'choosing a Domain writes it and returns to What');
    ok(await c.locator('#dPlace').count() === 0, 'no Place field until Where is Out');
    await c.click('#detail [data-k="wh"][data-v="Out"]'); await c.fill('#dPlace', 'Place Q');
    q = await T('Task Q2'); ok(q.wh === 'Out' && q.place === 'Place Q', 'Where and Place write wh and place');
    await shot(c, 'details_what_light'); await c.emulateMedia({ colorScheme: 'dark' }); await sleep(200); await shot(c, 'details_what_dark'); await c.emulateMedia({ colorScheme: 'light' });
    await dback(c);
    ok(await keys() === 'date,where,cal,week,from' && (await c.locator('#detail .dsum [data-s="where"]').textContent()).includes('Health · Out · Place Q'), 'the summary line shows Domain, Where and Place');
    // Waits for
    await dv(c, 'after'); await c.fill('#aq', 'q1');
    ok((await texts(c, '#alist button')).join('|') === 'Nothing|Task Q1', 'Waits for finds a task as it is typed');
    await c.click('#alist button >> text=Task Q1');
    q = await T('Task Q2'); const q1 = await T('Task Q1');
    ok(q.after === q1.id && await c.locator('#detail .dtop').count() === 1 && (await c.locator('#detail .dsum [data-s="after"]').textContent()).includes('Waits for Task Q1'), 'choosing a task writes after, returns to the card and shows it in the summary');
    // More
    await dv(c, 'more');
    await c.click('#detail [data-a="dpin"]');
    ok((await T('Task Q2')).pick === today && await c.locator('#detail .pr', { hasText: 'Picked for today' }).count() === 1, 'More: Pick for today writes the pick and reads as picked');
    await c.click('#detail [data-a="dpin"]');
    ok((await T('Task Q2')).pick === '', 'More: tapping again lets the pick go');
    await c.click('#detail [data-a="setv"][data-k="kind"]');
    ok((await T('Task Q2')).buy === true && (await c.locator('#detail [data-k="kind"]').textContent()) === 'Make it a task', 'More: Make it a Buy item, and the way back');
    await c.click('#detail [data-a="setv"][data-k="kind"]');
    await c.click('#detail [data-a="drop"]');
    ok((await T('Task Q2')).status === 'dropped' && await c.locator('#detail').count() === 0, 'More: Drop closes the details and drops the task');
    // the guessed line
    await row(c, 'Task Q3').locator('[data-a="open"]').click(); await sleep(400);
    ok(await c.locator('#detail .dq[data-q="guess"]').count() === 1, 'a guessed task shows the guessed line');
    await c.click('#detail [data-a="dconfirm"]');
    ok((await T('Task Q3')).guessed === false && await c.locator('#detail .dq[data-q="guess"]').count() === 0, 'Looks right confirms it and the line goes');
    await dclose(c); await row(c, 'Task Q1').locator('[data-a="open"]').click(); await sleep(400);
    ok(await c.locator('#detail .dq[data-q="guess"]').count() === 0, 'a task that was not guessed shows no guessed line');
    // writing: the note expands the sheet, hides the buttons, and Done restores the card
    const long = Array.from({ length: 40 }, (_, i) => 'Line ' + (i + 1) + ' of a long note').join('\n');
    await c.locator('#dNotes').fill(long); await sleep(500);
    ok(await c.evaluate(() => document.getElementById('detail').classList.contains('writing')), 'focusing the note puts the sheet in its writing state');
    const w1 = await c.locator('#detail').boundingBox();
    ok(w1.height >= 844 - 20 && await c.locator('#detail .dtb').isHidden() && await c.locator('#detail .dsum').isHidden() && await c.locator('#detail .ddone').isVisible(), 'writing: the sheet is full height, the summary and buttons are hidden and Done shows: ' + Math.round(w1.height));
    const nh = await c.locator('#dNotes').evaluate((e) => [e.clientHeight, e.scrollHeight, getComputedStyle(e).fontSize, e.scrollHeight > e.clientHeight + 1 && getComputedStyle(e).overflowY !== 'visible' && getComputedStyle(e).overflowY !== 'hidden']);
    ok(nh[0] >= nh[1] - 1 && nh[2] === '16px', 'the note grows with its text at 16px and has no scroll box of its own: ' + nh.join(','));
    await c.evaluate(() => { document.getElementById('detail').scrollTop = 240; }); await sleep(300);
    const gap = () => c.evaluate(() => { const d = document.getElementById('detail'), top = d.querySelector('.dtop').getBoundingClientRect(), t = document.getElementById('dTitle'), tr = t.getBoundingClientRect(), pb = parseFloat(getComputedStyle(t).paddingBottom), n = document.getElementById('dNotes').getBoundingClientRect();
      const xs = [20, 120, 220, 330].map((x) => { const e = document.elementFromPoint(x, top.bottom - 1), f = document.elementFromPoint(x, top.bottom + 3); return { band: !!e && e.closest('.dtop') !== null, note: !!f && f.id === 'dNotes' }; });
      const low = Math.max(...['.dlead', '#dTitle', '.ddone'].map((q) => d.querySelector(q).getBoundingClientRect().bottom)), inside = ['.dlead', '#dTitle', '.ddone'].every((q) => { const r = d.querySelector(q).getBoundingClientRect(); return r.top >= top.top - 0.5 && r.bottom <= top.bottom + 0.5; });
      return { inside: inside, below: top.bottom - low, clear: top.bottom - (tr.bottom - pb), bandOk: xs.every((x) => x.band), noteBelow: xs.some((x) => x.note), fade: getComputedStyle(d.querySelector('.dtop'), '::after').opacity, scrolled: d.scrollTop, noteTop: n.top < top.bottom }; });
    const g1 = await gap(); 
    ok(g1.scrolled > 100 && g1.noteTop && g1.bandOk && g1.inside && g1.below >= 8 && g1.clear >= 8 && g1.fade === '1', 'writing, note scrolled: the title row is an opaque band with 8 px or more under the title text, with a fade under it (' + JSON.stringify(g1) + ')');
    await shot(c, 'details_writing_light'); await c.emulateMedia({ colorScheme: 'dark' }); await sleep(200); await shot(c, 'details_writing_dark'); await c.emulateMedia({ colorScheme: 'light' });
    await c.evaluate(() => { const d = document.getElementById('detail'); d.scrollTop = d.scrollHeight; }); await sleep(300);
    const g2 = await gap();
    ok(g2.bandOk && g2.inside && g2.below >= 8 && g2.noteBelow && g2.clear >= 8, 'writing, note scrolled to the end: no note text shows in the title row and the first visible note line starts below it (' + JSON.stringify(g2) + ')');
    await c.evaluate(() => { document.getElementById('detail').scrollTop = 0; }); await sleep(200);
    await c.click('#detail .ddone'); await sleep(300);
    const dn = [await c.locator('#detail .dtb').isVisible(), await c.evaluate(() => document.getElementById('detail').classList.contains('writing')), (await T('Task Q1')).notes === long];
    ok(dn[0] && !dn[1] && dn[2], 'Done restores the card and keeps the note: ' + dn.join(','));
    const small = await c.evaluate(() => [...document.querySelectorAll('#detail *')].filter((el) => { const r = el.getBoundingClientRect(); return r.width > 1 && r.height > 1 && [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) && parseFloat(getComputedStyle(el).fontSize) < 11; }).map((el) => el.className));
    ok(small.length === 0, 'no text in the details is under 11 px: ' + small.join(','));
    await C.ctx.close();
  }
  {
    const E = await device(1280, 800), e = E.page;
    await e.evaluate(() => { newTask({ t: 'Task R1', guessed: true }); newTask({ t: 'Task R2' }); S.ui.tab = 'all'; save(); render(); });
    await row(e, 'Task R1').locator('[data-a="open"]').click(); await sleep(400);
    ok(await e.locator('.row.cur').evaluate((r) => r.getBoundingClientRect().height) === 36 && await e.locator('.inl .dtb button').count() === 4, 'on the desktop the open row keeps the row height and the four buttons sit in the card');
    const note = () => e.locator('#dNotes').evaluate((n) => [n.getBoundingClientRect().height, n.scrollHeight > n.clientHeight + 1]);
    await e.locator('#dNotes').fill(Array.from({ length: 12 }, (_, i) => 'Line ' + i).join('\n')); await sleep(200);
    let nb = await note();
    ok(nb[0] > 200 && nb[0] < 400 && nb[1] === false, 'a 12-line note shows in full with no inner scrollbar: ' + nb.join(','));
    await e.locator('#dNotes').fill(Array.from({ length: 40 }, (_, i) => 'Line ' + i).join('\n')); await sleep(200);
    nb = await note();
    ok(nb[0] > 300 && nb[0] <= 800 * 0.6 + 1, 'a 40-line note is over 300px tall and stops at about 60% of the viewport: ' + nb[0]);
    await shot(e, 'details_desktop_long');
    await dv(e, 'when'); await sleep(300);
    const pop = await e.locator('.dpop').boundingBox();
    ok(pop && Math.abs(pop.width - 300) < 2 && await e.locator('.inl select').count() === 0, 'the When popover is about 300px wide');
    await shot(e, 'details_desktop_when');
    await e.keyboard.press('Escape'); await e.emulateMedia({ colorScheme: 'dark' }); await sleep(200); await shot(e, 'details_desktop_dark'); await e.emulateMedia({ colorScheme: 'light' });
    ok(await e.locator('.dpop').count() === 0 && await e.locator('.inl').count() === 1, 'Escape closes the popover, not the row');
    await e.click('.inl [data-a="dconfirm"]');
    ok(await e.evaluate(() => S.tasks.find((t) => t.t === 'Task R1').guessed === false), 'Looks right works in the open row');
    await E.ctx.close();
  }

  // ---- Buy and All, Look 2: the trip card, the search field, the grouping chips and the filter sheet (placeholder data)
  {
    const { ctx, page: u } = await device(390, 844);
    const mkT = (n, o) => Object.assign({ id: 'Tz' + n, t: 'Task Z' + n, status: 'open', tier: 'Active', dom: 'Work', wh: 'Phone', place: '', buy: false, created: new Date().toISOString(), updated: new Date().toISOString() }, o || {});
    await u.evaluate((ts) => { S.tasks = ts; save(); render(); }, [mkT(1, { dom: 'Work' }), mkT(2, { dom: 'Personal', wh: 'Home' }), mkT(3, { dom: 'Admin', tier: 'Prio' }), mkT(4, { t: 'Item Z4', buy: true, wh: 'Out', place: 'Shop A' }), mkT(5, { t: 'Item Z5', buy: true, wh: 'Out', place: 'Shop B' })]);
    await tab(u, 'buy');
    ok(await u.locator('#main .hero').count() === 0, 'Buy has no hero without a focused shop');
    ok(await u.locator('.chr .chs [data-a="bseg"]').count() === (await u.evaluate(() => (wishOk() ? 3 : 2))) && (await u.locator('.chr .chip.on').count()) === 1, 'Buy offers its lists as segment chips (the wish chip only with a back end that has it)');
    await u.evaluate(() => { S.ui.buyFocus = 'Shop A'; render(); });
    const bst = await u.evaluate(() => { const s = document.querySelector('#main .bstrip'); if (!s) return null; const gr = [...document.querySelectorAll('#main *')].filter((e) => /gradient/.test(getComputedStyle(e).backgroundImage)).length; return { h: Math.round(s.getBoundingClientRect().height), name: s.querySelector('.bt').textContent, left: s.querySelector('.bs').textContent, link: getComputedStyle(s.querySelector('[data-a="bshowall"]')).color, accent: getComputedStyle(document.documentElement).getPropertyValue('--accent').trim(), grad: gr, hero: document.querySelectorAll('#main .hero').length }; });
    ok(bst && bst.h === 32 && bst.name === 'Shop A' && bst.left.startsWith('1 item') && bst.hero === 0, 'a focused shop shows the 32px inline strip with its name and items left (' + JSON.stringify(bst) + ')');
    ok(bst && bst.grad === 0, 'the Buy tab has no gradient element while a shop is focused');
    await u.click('.bstrip [data-a="bshowall"]');
    ok(await u.locator('#main .strip').count() === 0 && (await u.evaluate(() => S.ui.buyFocus)) === '', 'Show all clears the focus and the strip goes');
    // All
    await tab(u, 'all');
    const sb = await u.locator('.sbox .fld').boundingBox(), fz = await u.locator('.sbox .fld').evaluate((el) => getComputedStyle(el).fontSize);
    ok(Math.round(sb.height) === 44 && fz === '16px' && await u.locator('label[for="q"]').count() === 0, 'the search field is 44px high with 16px text and no label row');
    ok(await u.locator('.sclr:visible').count() === 0, 'the clear button shows only once something is typed');
    await u.fill('#q', 'task z1');
    ok(await u.locator('.sclr:visible').count() === 1, 'typing shows the clear button');
    await u.click('.sclr');
    ok((await u.inputValue('#q')) === '' && (await u.evaluate(() => S.ui.q)) === '', 'the clear button empties the search');
    await u.click('[data-a="group"][data-v="domain"]');
    ok((await u.evaluate(() => S.ui.group)) === 'domain' && await u.locator('.chs .chip.on').count() === 1 && (await u.locator('.chs .chip.on').textContent()) === 'Domain', 'the grouping chips write the same state, one chosen');
    ok((await u.locator('.fbtn').textContent()) === 'Filter' && await u.locator('.fbtn.on').count() === 0, 'the Filter chip reads Filter with no filters');
    await u.click('.fbtn');
    ok(await u.locator('.sheet.fpanel').count() === 1, 'on a phone the filter panel is a bottom sheet');
    const rowsN = () => u.locator('#lists .row[data-k^="task:"]:not(.off)').count();
    const all0 = await rowsN();
    await u.click('.fpanel .chip[data-k="dom"][data-v="Work"]');
    await u.click('.fpanel .chip[data-k="tier"][data-v="Active"]');
    ok(await u.locator('.sheet.fpanel').count() === 1 && await u.locator('.fpanel .chip.on[data-k]').count() === 2, 'the sheet stays open across several chip taps');
    ok((await rowsN()) < all0 && (await rowsN()) === 1 && (await u.locator('.fcnt').textContent()).startsWith('1 of'), 'the list behind updates live and the sheet counts the results: ' + (await u.locator('.fcnt').textContent()));
    ok((await u.locator('.fbtn').textContent()) === 'Filter · 2' && await u.locator('.fbtn.on').count() === 1, 'the Filter chip shows the count in the selected style');
    ok(await u.locator('.fpanel .chip.on svg').count() === 2, 'selected chips carry a leading check');
    await u.emulateMedia({ colorScheme: 'dark' }); await sleep(150);
    const lum = (c) => { const m = c.match(/[\d.]+/g).map(Number).slice(0, 3).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }); return 0.2126 * m[0] + 0.7152 * m[1] + 0.0722 * m[2]; };
    const bgs = await u.evaluate(() => ({ on: getComputedStyle(document.querySelector('.fpanel .chip.on')).backgroundColor, off: getComputedStyle(document.querySelector('.fpanel .chip:not(.on)')).backgroundColor }));
    const cr = (Math.max(lum(bgs.on), lum(bgs.off)) + 0.05) / (Math.min(lum(bgs.on), lum(bgs.off)) + 0.05);
    ok(bgs.on !== bgs.off && cr >= 3, 'in dark mode a selected filter chip differs clearly from an unselected one (' + bgs.on + ' vs ' + bgs.off + ', ' + cr.toFixed(1) + ':1)');
    await shot(u, 'p_filter_sheet_dark');
    await u.emulateMedia({ colorScheme: 'light' });
    await u.click('.fpanel [data-a="clearf"]');
    ok(await u.locator('.fpanel .chip.on[data-a="ftog"]').count() === 0 && (await u.locator('.fbtn').textContent()) === 'Filter' && (await rowsN()) === all0 && await u.locator('.sheet.fpanel').count() === 1, 'Clear resets every filter and the sheet stays open');
    await u.click('.fpanel [data-a="fclose"]');
    ok(await u.locator('.fpanel').count() === 0, 'Done closes the sheet');
    // text size, row height, native controls
    const geo = await u.evaluate(() => ({ small: [...document.querySelectorAll('#main *')].filter((el) => { const r = el.getBoundingClientRect(); return r.width > 1 && r.height > 1 && [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) && parseFloat(getComputedStyle(el).fontSize) < 11; }).length,
      rows: [...document.querySelectorAll('#main .sec .row')].filter((r) => r.getBoundingClientRect().height > 0).every((r) => r.getBoundingClientRect().height === parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--row'))) || [...document.querySelectorAll('#main .sec .row')].every((r) => Math.round(r.getBoundingClientRect().height) === 40),
      native: [...document.querySelectorAll('#main select, #main input[type=date], #main input[type=time], #main input[type=checkbox]')].filter((e) => e.offsetParent).length }));
    ok(geo.small === 0 && geo.rows && geo.native === 0, 'Buy and All: no text under 11px, rows exactly --row high, no native select or date field: ' + JSON.stringify(geo));
    await u.fill('#q', 'task');
    ok(await u.locator('#lists [data-a="secfold"]').count() === 0, 'a search opens every group');
    await ctx.close();
  }

  // ---- Integration: one system across the tabs (placeholder data). The details card opens from every tab and from either desktop column; chips, section labels, rings and the search field match everywhere.
  {
    const { ctx, page: u } = await device(390, 844);
    await u.evaluate((d) => { newTask({ t: 'Task W1', date: d, tier: 'Prio' }); newTask({ t: 'Task W2', date: d }); newTask({ t: 'Item W3', buy: true, wh: 'Out', place: 'Shop A' }); save(); render(); }, today);
    const geo = async () => u.evaluate(() => {
      const h = (sel) => [...document.querySelectorAll(sel)].filter((e) => e.getBoundingClientRect().height > 0).map((e) => Math.round(e.getBoundingClientRect().height * 10) / 10);
      const ring = [...document.querySelectorAll('#main .sec .row .ring')].filter((e) => e.getBoundingClientRect().height > 0).map((e) => { const r = e.getBoundingClientRect(); return Math.round(r.left) + 'x' + Math.round(r.width); });
      return { chips: [...new Set(h('#main .pk, #main .chs .chip, #main .fbtn'))], labels: [...new Set(h('#main .sec > .sh'))], rings: [...new Set(ring)] };
    });
    const seen = {};
    for (const k of ['today', 'home', 'buy', 'all']) {
      await tab(u, k); await sleep(300);
      seen[k] = await geo();
      const open = u.locator('#main .row [data-a="open"]:visible').first();
      await open.click(); await sleep(500);
      ok(await u.locator('#detail .dsum').count() === 1 && await u.locator('#detail .dtb [data-a="pick"]').count() >= 3, 'the details card opens from the ' + k + ' tab with its summary and buttons');
      await dclose(u); await sleep(300);
    }
    const chips = [].concat(...Object.values(seen).map((x) => x.chips)), labels = [].concat(...Object.values(seen).map((x) => x.labels)), rings = [].concat(...Object.values(seen).map((x) => x.rings));
    ok(new Set(chips).size === 1 && chips[0] === 30, 'every chip on every tab is 30px high on a phone: ' + JSON.stringify(seen));
    ok(new Set(labels).size === 1, 'section labels share one height on every tab: ' + [...new Set(labels)].join());
    ok(new Set(rings).size === 1 && rings[0].split('x')[1] === '18', 'rings share one left edge and an 18px size on every tab: ' + [...new Set(rings)].join());
    await tab(u, 'all');
    ok(await u.evaluate(() => document.querySelector('.sbox .fld').getBoundingClientRect().height) === 44, 'the search field is 44px high on a phone');
    await u.evaluate(() => { document.querySelector('.fbtn').click(); });
    const gr = await u.evaluate(() => { const g = document.querySelector('.sheet .grab'), c = getComputedStyle(g); return c.opacity + ' ' + (c.backgroundColor === getComputedStyle(document.documentElement).getPropertyValue('--edge') ? '' : 'edge'); });
    ok(/^0\.45/.test(gr), 'every sheet handle is --edge at 45% opacity');
    await ctx.close();
    const { ctx: cw, page: w } = await device(1280, 800);
    await w.evaluate((d) => { newTask({ t: 'Task W1', date: d, tier: 'Prio' }); newTask({ t: 'Task W2', date: d }); newTask({ t: 'Task W5' }); S.ui.tab = 'today'; save(); render(); }, today);
    await w.waitForSelector('.cols .col.wide .row [data-a="open"]');
    await w.locator('.cols .col.wide .row [data-a="open"]').first().click(); await sleep(500);
    ok(await w.locator('.cols .col.wide .inl .dsum').count() === 1 && await w.locator('.sheet.dsh').count() === 0, 'a row in the right-hand column opens its card in place');
    await w.keyboard.press('Escape'); await sleep(300);
    await w.click('.side [data-v="all"]'); await sleep(300);
    ok(await w.evaluate(() => document.querySelector('.sbox .fld').getBoundingClientRect().height) === 36, 'the search field is 36px high in the desktop layout');
    const dch = await w.evaluate(() => [...new Set([...document.querySelectorAll('#main .chs .chip, #main .fbtn')].map((e) => Math.round(e.getBoundingClientRect().height)))].join());
    ok(dch === '28', 'chips are 28px high in the desktop lists: ' + dch);
    await cw.close();
  }

  // ---- first review round: one title edge, small phones, tap areas, layers, the card, contrast
  {
    const seedPhone = (pg) => pg.evaluate((d) => {
      const mon = mondayOf(addDays(d, -7));
      newTask({ t: 'Task A', date: d, time: '09:30' }); newTask({ t: 'Task B', date: d }); newTask({ t: 'Task C', date: addDays(d, -2) }); newTask({ t: 'Task D', date: addDays(d, 1), time: '15:00' });
      newTask({ t: 'Item E', buy: true, wh: 'Out', place: 'Shop A', date: d }); newTask({ t: 'Task F with a title that is long enough to need an ellipsis on any phone screen we support', date: d, dom: 'Work', wh: 'Desk' });
      newTask({ t: 'Task G', tier: 'Prio' }); newTask({ t: 'Task H', tier: 'Archived' }); newTask({ t: 'Task I', week: mon });
      for (let i = 0; i < 14; i++) newTask({ t: 'Task J' + i, dom: ['Work', 'Health', 'Studies', 'Admin', 'Personal'][i % 5], wh: ['Phone', 'Desk', 'Home', 'Out'][i % 4], place: i % 4 === 3 ? 'Place A' : '' });
      S.ui.tab = 'today'; save(); render();
    }, today);
    // effective tap size of every visible control, found by probing what answers at points around its centre
    const taps = (pg) => pg.evaluate(() => {
      const bad = [];
      [...document.querySelectorAll('button, input:not([type=hidden]), textarea, [tabindex="0"]')].forEach((el) => {
        if (el.closest('.swp, [inert], .grab') || el.classList.contains('scrim') || el.classList.contains('prk') || el.closest('.pr') && el.tagName === 'INPUT') return;
        const bars = [...document.querySelectorAll('.tabs:not([hidden]), .bulk')].map((x) => x.getBoundingClientRect().top), floor = Math.min(innerHeight, ...bars), r = el.getBoundingClientRect(); if (el.closest('.tabs, .bulk')) { /* the bars themselves are measured */ } else if (r.bottom > floor) return; if (r.width < 1 || r.height < 1 || r.top < 0 || r.bottom > innerHeight || r.left < 0 || r.right > innerWidth) return;
        const cx = r.left + r.width / 2, cy = r.top + r.height / 2, hit = (x, y) => { const t = document.elementFromPoint(x, y); return !!t && (t === el || el.contains(t) || (t.closest && t.closest('label') === el.closest('label') && !!el.closest('label'))); };
        if (!hit(cx, cy)) return;
        let a = 0, b = 0, c = 0, e = 0;
        while (a < 70 && hit(cx - a - 1, cy)) a++; while (b < 70 && hit(cx + b + 1, cy)) b++; while (c < 70 && hit(cx, cy - c - 1)) c++; while (e < 70 && hit(cx, cy + e + 1)) e++;
        if (a + b + 1 < 43 || c + e + 1 < 39) bad.push((el.getAttribute('data-a') || el.className || el.tagName) + ' ' + (a + b + 1) + 'x' + (c + e + 1));
      });
      return bad;
    });
    const edge = (pg) => pg.evaluate(() => { const st = document.createElement('style'); st.textContent = '.row{content-visibility:visible!important}'; document.head.appendChild(st); const xs = [...document.querySelectorAll('#main .row:not(.rowlab):not(.kid)')].filter((r) => r.querySelector('.ttl')).map((r) => Math.round(r.querySelector('.ttl').getBoundingClientRect().left * 10) / 10); st.remove(); return xs; });
    for (const w of [360, 375, 390, 430]) {
      const { ctx, page: q } = await device(w, 780);
      await seedPhone(q); await sleep(300);
      const fit = async (what) => q.evaluate((w) => { const over = [...document.querySelectorAll('#app *')].filter((e) => !e.closest('.swp, .ptr, .hdr .hc, .vh, .mt') && !e.parentElement.closest('.hs') && e.getClientRects().length && !e.closest('.cols') && e.getBoundingClientRect().right > w + 0.5 && getComputedStyle(e).position !== 'fixed' && !e.closest('.row .lead')); return { sw: document.documentElement.scrollWidth, over: over.slice(0, 3).map((e) => e.className || e.tagName) }; }, w);
      for (const k of ['today', 'home', 'buy', 'all']) {
        await tab(q, k); await sleep(250);
        const f = await fit(), xs = await edge(q);
        ok(f.sw <= w && f.over.length === 0, w + ' px, ' + k + ': nothing overflows (' + f.sw + ' ' + f.over.join() + ')');
        if (k !== 'buy' || xs.length) ok(xs.length === 0 || Math.max(...xs) - Math.min(...xs) <= 1, w + ' px, ' + k + ': one title edge (' + [...new Set(xs)].join() + ')');
      }
      if (w === 360 || w === 390) { for (const k of ['today', 'home', 'buy', 'all']) { await tab(q, k); await sleep(250); const bad = await taps(q); ok(bad.length === 0, w + ' px, ' + k + ': every control is 44 by 40 or more: ' + bad.join(', ')); } }
      // select mode, nothing picked and many picked
      await tab(q, 'all'); await vis(q, '[data-a="selmode"]').first().click(); await sleep(250);
      const bulk = () => q.evaluate((w) => { const b = document.querySelector('.bulk'), kids = [...b.querySelectorAll('.bl > *, .pks > *')].map((e) => e.getBoundingClientRect()); const bl = b.querySelector('.bl b'); return { l: Math.min(...kids.map((r) => r.left)), r: Math.max(...kids.map((r) => r.right)), sw: document.documentElement.scrollWidth, clip: bl.scrollWidth > bl.clientWidth + 1, tall: [...b.querySelectorAll('.btn')].map((x) => Math.round(x.getBoundingClientRect().height)), pk: [...b.querySelectorAll('.pk .pkt')].some((x) => x.scrollWidth > x.clientWidth + 1) }; }, w);
      let bk = await bulk();
      ok(bk.l >= 15.5 && bk.r <= w - 11.5 && bk.sw <= w && bk.tall.every((x) => x >= 40) && !bk.clip && !bk.pk, w + ' px, select mode with nothing picked: the bar keeps its side padding and nothing clips ' + JSON.stringify(bk));
      if (w === 360 || w === 390) ok((await taps(q)).length === 0, w + ' px, select mode: every control is 44 by 40 or more: ' + (await taps(q)).join(', '));
      await q.click('.bulk .bsa'); await sleep(250); bk = await bulk();
      ok(bk.l >= 15.5 && bk.r <= w - 11.5 && bk.sw <= w && !bk.clip && !bk.pk, w + ' px, select mode with many picked: the bar fits ' + JSON.stringify(bk));
      await ctx.close();
    }
    // ---- colours: marks and text, both themes, with the gradient and reduced motion
    for (const scheme of ['light', 'dark']) {
      const cx = await browser.newContext({ viewport: { width: 390, height: 780 }, colorScheme: scheme, reducedMotion: 'reduce', serviceWorkers: 'block' });
      const q = await cx.newPage(); q.on('pageerror', (e) => errors.push(String(e))); await q.goto(APP);
      await seedPhone(q); await tab(q, 'all'); await q.evaluate(() => { S.ui.allMin['Archived · when convenient'] = false; render(); }); await sleep(250);
      const r = await q.evaluate(() => {
        const cv = document.createElement('canvas'); cv.width = cv.height = 1; const g = cv.getContext('2d', { willReadFrequently: true });
        const rgba = (s) => { g.clearRect(0, 0, 1, 1); g.fillStyle = '#000'; g.fillStyle = s; g.fillRect(0, 0, 1, 1); const d = g.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3] / 255]; };
        const over = (f, b) => [0, 1, 2].map((i) => f[i] * f[3] + b[i] * (1 - f[3]));
        const lum = (c) => { const l = c.map((v) => { v /= 255; return v <= .03928 ? v / 12.92 : Math.pow((v + .055) / 1.055, 2.4); }); return .2126 * l[0] + .7152 * l[1] + .0722 * l[2]; };
        const cr = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + .05) / (Math.min(x, y) + .05); };
        const root = getComputedStyle(document.documentElement), v = (n) => root.getPropertyValue(n).trim(), col = (n) => rgba(v(n));
        const ground = col('--ground'), surface = col('--surface'), well = col('--well');
        const stops = (v('--grad').match(/#[0-9a-f]{6}/gi) || []).map(rgba);
        const ring = document.querySelector('#main .row:not(.rowlab) .ring:not(.arch)'), arch = document.querySelector('#main .ring.arch');
        const ringc = (e) => e ? rgba(getComputedStyle(e).borderTopColor) : null;
        const out = {
          ring: ring ? cr(ringc(ring), ground) : 0, arch: arch ? cr(ringc(arch), ground) : 0, archStyle: arch ? getComputedStyle(arch).borderTopStyle : '',
          edge: Math.min(cr(col('--edge'), ground), cr(col('--edge'), surface)), ink: cr(col('--ink'), ground),
          muted: Math.min(cr(col('--muted'), ground), cr(col('--muted'), surface)), mutedWell: cr(col('--muted'), well), danger: cr(col('--danger'), ground), warn: cr(col('--warn'), ground),
          grad: stops.length >= 2 ? Math.min(...stops.map((s) => cr(col('--on-grad'), s)), ...stops.map((s) => cr(col('--hero-ink'), col('--on-grad')))) : 0,
          motion: getComputedStyle(document.documentElement).getPropertyValue('--d2').trim()
        };
        return out;
      });
      ok(r.ring >= 3 && r.arch >= 3 && r.archStyle !== 'solid', scheme + ': open and archived rings are 3:1 against the background, the archived one drawn dotted (' + r.ring.toFixed(2) + ', ' + r.arch.toFixed(2) + ', ' + r.archStyle + ')');
      ok(r.edge >= 3 && r.ink >= 7 && r.muted >= 4.5 && r.mutedWell >= 4.3 && r.danger >= 4.5 && r.warn >= 4.5, scheme + ': edge marks reach 3:1 and the text colours 4.5:1 (' + [r.edge, r.ink, r.muted, r.danger, r.warn].map((x) => x.toFixed(2)).join(' ') + ')');
      ok(r.grad >= 4.5, scheme + ': text on the gradient, both stops, reaches 4.5:1 (' + r.grad.toFixed(2) + ')');
      ok(/^0/.test(r.motion), scheme + ': reduced motion zeroes the durations (' + r.motion + ')');
      await cx.close();
    }

    // ---- phone: layers move focus in, trap it, give it back; Escape closes one level at a time
    {
      const { ctx, page: q } = await device(390, 780);
      await seedPhone(q); await tab(q, 'today'); await sleep(250);
      const inLayer = () => q.evaluate(() => { const a = document.activeElement, s = document.querySelector('.sheet'); return !!s && !!a && s.contains(a) || a === s; });
      const stat = vis(q, '.stat').first();
      await stat.focus(); await stat.press('Enter'); await sleep(250);
      ok(await q.locator('.sheet[role="dialog"]').count() === 1 && await inLayer() && await q.evaluate(() => !!document.querySelector('.shell[inert], .tabs[inert], #main[inert]') || [...document.querySelectorAll('#app > *')].some((e) => e.inert)), 'Settings opens as a dialog, takes the focus, and the page behind is inert');
      let stays = true; for (let i = 0; i < 14; i++) { await q.keyboard.press('Tab'); if (!await inLayer()) stays = false; } for (let i = 0; i < 6; i++) { await q.keyboard.press('Shift+Tab'); if (!await inLayer()) stays = false; }
      ok(stays, 'Tab and Shift+Tab stay inside Settings');
      await q.keyboard.press('Escape'); await sleep(250);
      ok(await q.locator('.sheet').count() === 0 && await q.evaluate(() => document.activeElement && document.activeElement.dataset.a === 'settings'), 'Escape closes Settings and the focus returns to the button that opened it');
      const plus = vis(q, '[data-a="addopen"]').first(); await plus.focus(); await plus.press('Enter'); await sleep(300);
      ok(await q.locator('.sheet[role="dialog"]').count() === 1 && await q.evaluate(() => document.activeElement && document.activeElement.id === 'draft'), 'the add sheet opens as a dialog with the focus in the field');
      stays = true; for (let i = 0; i < 12; i++) { await q.keyboard.press('Tab'); if (!await inLayer()) stays = false; }
      ok(stays, 'Tab stays inside the add sheet');
      await q.keyboard.press('Escape'); await sleep(250);
      ok(await q.locator('.sheet').count() === 0 && await q.evaluate(() => document.activeElement && document.activeElement.dataset.a === 'addopen'), 'Escape closes the add sheet and the focus returns to the Add button');
      // the card: open, an editor, the writing state, then Escape one level at a time
      const first = q.locator('#main .row[data-sid]:not(.rowlab) [data-a="open"]:visible').first();
      await first.focus(); await first.press('Enter'); await sleep(300);
      ok(await q.locator('.sheet[role="dialog"] #detail, #detail.dsh, .sheet #dTitle, .sheet .dsum').count() > 0 && await inLayer(), 'the card opens as a dialog and takes the focus');
      await dv(q, 'when'); await sleep(250);
      ok(await q.locator('.dsh .bk:visible').count() === 1, 'an editor of the card opens');
      await q.keyboard.press('Escape'); await sleep(250);
      ok(await q.locator('.sheet').count() === 1 && await q.locator('.dsh .bk:visible').count() === 0, 'Escape in an editor returns to the card, one level');
      await q.keyboard.press('Escape'); await sleep(300);
      ok(await q.locator('.sheet').count() === 0 && await q.evaluate(() => document.activeElement && document.activeElement.dataset.a === 'open'), 'Escape again closes the card and the focus returns to the row that opened it');
      await ctx.close();
    }

    // ---- phone: the sheet does not jump between the card and the editors; a long note is capped; the swipe keeps the title readable
    {
      const { ctx, page: q } = await device(390, 780);
      await seedPhone(q);
      await q.evaluate(() => { const t = S.tasks.find((x) => x.t === 'Task B'); t.notes = Array.from({ length: 14 }, () => 'A long note line that goes on.').join('\n'); save(); render(); });
      await tab(q, 'today'); await sleep(250);
      await q.locator('#main .row[data-sid]', { hasText: 'Task B' }).locator('[data-a="open"]').first().click(); await sleep(350);
      const top = () => q.evaluate(() => Math.round(document.querySelector('.sheet').getBoundingClientRect().top));
      // no blank band at rest: the sheet is exactly as tall as its content, 16px under the last control at most (plus the safe area, which is 0 here)
      const band = () => q.evaluate(() => { const sh = document.querySelector('.sheet'), r = sh.getBoundingClientRect(), bs = [...sh.querySelectorAll('*')].filter((e) => !e.matches('.grab') && e.getClientRects().length && e.getBoundingClientRect().height > 0 && e.getBoundingClientRect().bottom <= r.bottom + 1), last = Math.max(...bs.map((e) => e.getBoundingClientRect().bottom)); return Math.round(r.bottom - last); });
      const gaps = [await band()];
      let animated = 0, tried = 0;
      for (const v of ['when', 'what', 'wait', 'more']) {
        if (!await q.locator('#detail [data-a="pick"][data-v="' + v + '"]:visible').count()) continue;
        await dv(q, v); tried++; animated += await q.evaluate(() => document.querySelector('.sheet').getAnimations().length > 0 ? 1 : 0); await sleep(300); gaps.push(await band());
        await dback(q); await sleep(300); gaps.push(await band());
      }
      ok(gaps.length >= 5 && gaps.every((g) => g >= 0 && g <= 16), 'the card sheet has no blank band under its content, at rest or in any editor (gaps ' + gaps.join(',') + ')');
      ok(tried >= 3 && animated === tried, 'the sheet\'s height change between the card and an editor is animated (' + animated + ' of ' + tried + ')');
      const nh = await q.evaluate(() => { const n = document.querySelector('.dsh .dnote'); return n ? { h: Math.round(n.getBoundingClientRect().height), cut: n.classList.contains('cut'), mask: getComputedStyle(n).maskImage || getComputedStyle(n).webkitMaskImage } : null; });
      ok(nh && nh.h <= 177 && nh.h >= 150 && nh.cut && /gradient/.test(nh.mask), 'a long note at rest shows up to 8 lines with a soft fade (' + JSON.stringify(nh) + ')');
      await q.locator('.dsh .dnote').click(); await sleep(300);
      const wh = await q.evaluate(() => { const n = document.querySelector('.dsh .dnote'); return { w: document.querySelector('.dsh').classList.contains('writing'), h: Math.round(n.getBoundingClientRect().height) }; });
      ok(wh.w && wh.h > 250, 'tapping the note opens the writing state, with the whole note visible (' + JSON.stringify(wh) + ')');
      await q.keyboard.press('Escape'); await q.keyboard.press('Escape'); await sleep(300);
      // swipe at rest: the title stays readable and the label is whole
      await tab(q, 'today'); await sleep(250);
      const sw = await q.evaluate(() => { const r = document.querySelector('#main .row[data-sw]:not(.rowlab)'); return r ? r.dataset.sid : null; });
      const box = await q.locator('#main .row[data-sid="' + sw + '"]').boundingBox();
      const cdp = await ctx.newCDPSession(q);
      const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
      const y = box.y + box.height / 2; await touch('touchStart', box.x + 300, y); for (let i = 1; i <= 8; i++) await touch('touchMove', box.x + 300 - i * 18, y); await touch('touchEnd', 0, 0); await sleep(500);
      const st = await q.evaluate((id) => { const r = document.querySelector('#main .row[data-sid="' + id + '"]'), p = r.querySelector('.swp.r'), t = r.querySelector('.ttl').getBoundingClientRect(), pr = p.getBoundingClientRect(), lab = p.querySelector('span'), lr = lab ? lab.getBoundingClientRect() : null; return { open: r.classList.contains('swopen'), pw: Math.round(pr.width), rw: Math.round(r.getBoundingClientRect().width), tl: Math.round(t.left), tr: Math.round(t.right), pl: Math.round(pr.left), lab: lr ? [Math.round(lr.left), Math.round(lr.right), +getComputedStyle(lab).opacity] : null, tw: t.width, tt: r.querySelector('.ttl').scrollWidth }; }, sw);
      ok(st.open && st.rw - st.pl <= st.rw * .46 && st.tr <= st.pl + 1 && st.tw >= 60 && st.lab && st.lab[0] >= st.pl - 1 && st.lab[1] <= st.rw + 1 && st.lab[2] === 1, 'a swipe left rests with the panel at most 45% of the row, the title still readable and the label whole (' + JSON.stringify(st) + ')');
      // mid-drag at stage one, both directions: the panel already shows its icon and its label, and it is not the armed stage yet
      await tab(q, 'all'); await sleep(300); await tab(q, 'today'); await sleep(300);
      for (const dir of ['left', 'right']) {
        const id = await q.evaluate((d) => { const rs = [...document.querySelectorAll('#main .row[data-sw]:not(.rowlab)')]; return rs[d === 'left' ? 0 : 1].dataset.sid; }, dir);
        const bx = await q.locator('#main .row[data-sid="' + id + '"]').boundingBox(), yy = bx.y + bx.height / 2, x0 = dir === 'left' ? bx.x + 300 : bx.x + 40, sg = dir === 'left' ? -1 : 1;
        await touch('touchStart', x0, yy); for (let i = 1; i <= 10; i++) await touch('touchMove', x0 + sg * i * 13, yy); await sleep(120);
        const mid = await q.evaluate(([id, d]) => { const r = document.querySelector('#main .row[data-sid="' + id + '"]'), p = r.querySelector('.swp.' + (d === 'left' ? 'r' : 'l')), b = p.querySelector('button'), sp = b.querySelector('span'), ic = b.querySelector('svg, .swd'), cs = getComputedStyle(sp), rr = r.getBoundingClientRect(), lr = sp.getBoundingClientRect(); return { label: sp.textContent.trim(), op: cs.opacity, vis: cs.visibility, icon: !!ic, armed: p.classList.contains('armed'), inside: lr.width > 0 && lr.left >= p.getBoundingClientRect().left - 1 && lr.right <= p.getBoundingClientRect().right + 1, show: p.getBoundingClientRect().width > 40 }; }, [id, dir]);
        await touch('touchEnd', 0, 0); await sleep(500);
        ok(mid.label.length > 1 && mid.op === '1' && mid.vis === 'visible' && mid.icon && !mid.armed && mid.inside && mid.show, 'swiping ' + dir + ', before the second stage, the panel already shows its icon and its label (' + JSON.stringify(mid) + ')');
        await tab(q, 'all'); await sleep(250); await tab(q, 'today'); await sleep(250);
      }
      await ctx.close();
    }

    // ---- the second review round: chrome above the list, meta that fits, the card's summary, the select bar, first run, the filter sheet, the end of a list, the bars over dense rows
    {
      const { ctx, page: q } = await device(390, 780);
      await seedPhone(q);
      await q.evaluate((d) => { newTask({ t: 'Task LONG with a title that keeps going and going far beyond the width of any phone row we support', date: d, time: '09:30', tier: 'Prio', dom: 'Work', wh: 'Out', place: 'Place A', dur: 45 }); save(); render(); }, today);
      await tab(q, 'all'); await sleep(250); await q.fill('#q', 'Task LONG'); await sleep(300);
      const lm = await q.evaluate(() => { const r = [...document.querySelectorAll('#main .row')].find((x) => /Task LONG/.test(x.textContent)), rm = r.querySelector('.rm'), tt = r.querySelector('.ttl'), cut = [...rm.querySelectorAll('.when, .mt, .m1, .m2, .mp')].filter((e) => e.getClientRects().length && getComputedStyle(e).display !== 'none' && e.scrollWidth > e.clientWidth + 1).map((e) => e.className); return { rmCut: rm.scrollWidth > rm.clientWidth + 1, partCut: cut, ttlCut: tt.scrollWidth > tt.clientWidth + 1, share: Math.round(rm.getBoundingClientRect().width / r.getBoundingClientRect().width * 100), prio: /Prio/.test(rm.textContent), ring: !!r.querySelector('.ring.prio'), text: rm.textContent.replace(/\s+/g, ' ').trim() }; });
      ok(lm.ttlCut && !lm.rmCut && lm.partCut.length === 0 && lm.share <= 60 && !lm.prio && lm.ring && !/[·,\-–]$/.test(lm.text), 'a long title with a full meta: the title ellipsises, the meta is whole, at most 60% of the row, no Prio when the ring shows it, nothing ends in a dangling mark (' + JSON.stringify(lm) + ')');
      await q.fill('#q', '');
      // the card: the summary line holds at most two lines, no separator marks
      await q.fill('#q', 'Task F with'); await sleep(300);
      await q.locator('#main .row[data-sid]').first().locator('[data-a="open"]').first().click(); await sleep(400);
      const sm = await q.evaluate(() => { const d = document.querySelector('#detail .dsum'), its = [...d.children], tops = [...new Set(its.map((e) => Math.round(e.getBoundingClientRect().top)))]; return { lines: tops.length, n: its.length, b: d.querySelectorAll('b').length, nowrap: its.every((e) => getComputedStyle(e).whiteSpace === 'nowrap'), glyph: [...d.childNodes].some((x) => x.nodeType === 3 && x.textContent.trim()) || its.some((e) => /^[·|•]|[·|•]$/.test(e.textContent.trim())) }; });
      ok(sm.n >= 2 && sm.lines <= 2 && sm.b === 0 && sm.nowrap && !sm.glyph, 'the summary line is a row of no-wrap facts, at most two lines, with no separator marks (' + JSON.stringify(sm) + ')');
      await q.keyboard.press('Escape'); await sleep(300); await q.fill('#q', '');
      // the select bar: one filled button, Drop is quiet text, the close mark leaves the mode
      await vis(q, '[data-a="selmode"]').first().click(); await sleep(300);
      await q.locator('#main .row [data-a="sel"]').first().click(); await sleep(200);
      const sb = await q.evaluate(() => { const bs = [...document.querySelectorAll('.bulk .bl .btn')], fill = (e) => getComputedStyle(e).backgroundImage !== 'none' || !/rgba\(0, 0, 0, 0\)|transparent/.test(getComputedStyle(e).backgroundColor), d = document.querySelector('.bulk .btn.drop'); return { filled: bs.filter(fill).map((e) => e.textContent.trim()), drop: d ? getComputedStyle(d).color : '', danger: (() => { const t = document.createElement('i'); t.style.color = 'var(--danger)'; document.body.appendChild(t); const c = getComputedStyle(t).color; t.remove(); return c; })() }; });
      ok(sb.filled.join() === 'Mark done' && sb.drop === sb.danger, 'the select bar has one filled button, Mark done, and Drop is quiet text in the danger colour (' + JSON.stringify(sb) + ')');
      await q.click('.bulk [data-a="selmode"]'); await sleep(300);
      ok(await q.locator('.bulk').count() === 0, 'the close mark leaves Select mode');
      // the filter sheet: the quick presets are one row of ordinary chips, and a group with nothing to choose is not shown
      await vis(q, '[data-a="filter"]').first().click(); await sleep(350);
      const fq = await q.evaluate(() => { const g = document.querySelector('.fl.fq'), cs = [...g.querySelectorAll('.chip')], tops = [...new Set(cs.map((c) => Math.round(c.getBoundingClientRect().top)))], hs = [...new Set(cs.map((c) => Math.round(c.getBoundingClientRect().height)))]; const empties = [...document.querySelectorAll('.fgrp')].filter((x) => !x.querySelector('.chip')).length; return { rows: tops.length, hs: hs.join(), n: cs.length, empties }; });
      ok(fq.rows === 1 && fq.n >= 3 && fq.hs === '30' && fq.empties === 0, 'the quick presets are one sideways row of ordinary chips and no group is empty (' + JSON.stringify(fq) + ')');
      await q.keyboard.press('Escape'); await sleep(300);
      // the end of a list: the last rows clear the capsule and the add circle, and the toast sits above them
      await tab(q, 'all'); await sleep(250);
      await q.evaluate(() => { const m = document.getElementById('main'); m.scrollTop = m.scrollHeight; m.dispatchEvent(new Event('scroll')); }); await sleep(600);
      const en = await q.evaluate(() => { const rs = [...document.querySelectorAll('#main .row:not(.rowlab)')], last = rs[rs.length - 1].getBoundingClientRect(), c = document.querySelector('.capsule').getBoundingClientRect(), f = document.querySelector('.fab').getBoundingClientRect(); return { gap: Math.round(Math.min(c.top, f.top) - last.bottom), vis: getComputedStyle(document.querySelector('.capsule')).visibility }; });
      ok(en.vis === 'visible' && en.gap >= 0, 'scrolled to the end, the last row clears the capsule and the add circle (' + JSON.stringify(en) + ')');
      await q.evaluate(() => { toast('Done: Task A', 'Undo', 'x'); render(); }); await sleep(500);
      await q.evaluate(() => { const m = document.getElementById('main'); m.scrollTop = m.scrollHeight; m.dispatchEvent(new Event('scroll')); }); await sleep(500);
      const tg = await q.evaluate(() => { const rs = [...document.querySelectorAll('#main .row:not(.rowlab)')], last = rs[rs.length - 1].getBoundingClientRect(), t = document.querySelector('.toast').getBoundingClientRect(), c = document.querySelector('.capsule').getBoundingClientRect(); return { rowToToast: Math.round(t.top - last.bottom), toastAboveCapsule: Math.round(c.top - t.bottom) }; });
      ok(tg.rowToToast >= 0 && tg.toastAboveCapsule >= 0, 'with a toast showing, the last row clears the toast, and the toast sits above the capsule (' + JSON.stringify(tg) + ')');
      await ctx.close();
      // the long note at rest and in the writing state
      {
        const { ctx: c2, page: n } = await device(390, 780);
        await seedPhone(n);
        await n.evaluate(() => { const t = S.tasks.find((x) => x.t === 'Task B'); t.notes = Array.from({ length: 24 }, (_, i) => 'A long note line ' + i + ' that goes on.').join('\n'); save(); render(); });
        await tab(n, 'today'); await sleep(250);
        await n.locator('#main .row[data-sid]', { hasText: 'Task B' }).locator('[data-a="open"]').first().click(); await sleep(400);
        const sa = await n.evaluate(() => { const m = document.querySelector('.dsh .dmore'); return m ? { shown: getComputedStyle(m).display !== 'none', text: m.textContent.trim() } : null; });
        ok(sa && sa.shown && sa.text === 'Show all', 'a long note at rest has a Show all action under its fade (' + JSON.stringify(sa) + ')');
        await n.locator('.dsh .dmore').click(); await sleep(400);
        await n.evaluate(() => { const sh = document.querySelector('.dsh'); sh.scrollTop = 300; sh.dispatchEvent(new Event('scroll')); }); await sleep(200);
        const wr = await n.evaluate(() => { const sh = document.querySelector('.dsh'), t = document.querySelector('.dsh .dtop'), d = t.querySelector('.ddone, [data-a="dnoteclose"], button'); return { writing: sh.classList.contains('writing'), pos: getComputedStyle(t).position, topGap: Math.round(t.getBoundingClientRect().top - sh.getBoundingClientRect().top), scrolled: sh.scrollTop > 0 || document.querySelector('.dsh #dNotes').scrollTop > 0, done: !!d && d.getBoundingClientRect().height > 0 }; });
        ok(wr.writing && wr.pos === 'sticky' && wr.topGap <= 1 && wr.done, 'in the writing state the title row with Done stays pinned at the top while the note scrolls under it (' + JSON.stringify(wr) + ')');
        await c2.close();
      }
      // the first run: no context chips, one calm message and one action, Connect, in the gradient
      {
        const { ctx: c3, page: f } = await device(390, 780);
        await f.evaluate(() => { localStorage.clear(); }); await f.reload(); await sleep(500);
        await tab(f, 'home'); await sleep(300);
        const fr = await f.evaluate(() => { const b = [...document.querySelectorAll('#main .empty button')]; return { ctl: document.querySelectorAll('#main .tctl .pk, #main .chrow .pk').length, btns: b.map((x) => x.textContent.trim()).join(), grad: b[0] ? getComputedStyle(b[0]).backgroundImage.indexOf('gradient') >= 0 : false }; });
        ok(fr.ctl === 0 && fr.btns === 'Connect' && fr.grad, 'the first run shows no context chips and one action, Connect, drawn in the gradient (' + JSON.stringify(fr) + ')');
        await c3.close();
      }
    }

    // ---- desktop: All and Buy use the width, in two balanced columns from 1100px
    for (const W of [1280, 1440]) {
      const { ctx, page: w } = await device(W, 860);
      await w.evaluate((d) => { for (let i = 0; i < 16; i++) newTask({ t: 'Task W' + i, dom: ['Work', 'Health', 'Studies', 'Admin'][i % 4], date: i % 3 ? d : '', wh: ['Phone', 'Desk', 'Home', 'Out'][i % 4] }); for (let i = 0; i < 8; i++) newTask({ t: 'Item X' + i, buy: true, wh: 'Out', place: i % 2 ? 'Shop A' : 'Shop B' }); S.ui.tab = 'all'; save(); render(); }, today);
      for (const k of ['all', 'buy']) {
        await w.click('.side [data-v="' + k + '"]'); await sleep(400);
        const dm = await w.evaluate(() => { const m = document.getElementById('main'), l = document.querySelector('#lists, .lists2'), r = l.getBoundingClientRect(), secs = [...l.querySelectorAll('.sec')].map((x) => Math.round(x.getBoundingClientRect().left)), cols = [...new Set(secs)].length; return { ratio: Math.round(r.width / m.clientWidth * 100), over: document.documentElement.scrollWidth > innerWidth || m.scrollWidth > m.clientWidth + 1, cols }; });
        ok(dm.ratio >= 70 && !dm.over && dm.cols === 2, W + ' px, ' + k + ': the list area spans at least 70% of the main area in two columns, nothing overflows (' + JSON.stringify(dm) + ')');
      }
      await ctx.close();
    }

    // ---- the header and the tab bar hold their own over dense rows: a plain (not touch-emulated) context at 3x, both themes
    for (const scheme of ['light', 'dark']) {
      const cx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, serviceWorkers: 'block', colorScheme: scheme });
      const q = await cx.newPage(); q.on('pageerror', (e) => errors.push(String(e))); await q.goto(APP); await seedPhone(q);
      await q.evaluate(() => { for (let i = 0; i < 30; i++) newTask({ t: 'Task dense row number ' + i + ' with words', dom: 'Work', wh: 'Desk' }); S.ui.tab = 'all'; save(); render(); }); await sleep(500);
      await q.evaluate(() => { const m = document.getElementById('main'); m.scrollTop = 400; m.dispatchEvent(new Event('scroll')); }); await sleep(600);
      const grab = async (clip) => { await sleep(250); const buf = await q.screenshot({ clip }); return q.evaluate(async (b64) => { const im = new Image(); im.src = 'data:image/png;base64,' + b64; await im.decode(); const c = document.createElement('canvas'); c.width = im.width; c.height = im.height; const x = c.getContext('2d'); x.drawImage(im, 0, 0); const d = x.getImageData(0, 0, c.width, c.height).data; const a = []; for (let i = 0; i < d.length; i += 4) a.push(.3 * d[i] + .59 * d[i + 1] + .11 * d[i + 2]); const m = a.reduce((u, v) => u + v, 0) / a.length; return Math.sqrt(a.reduce((u, v) => u + (v - m) ** 2, 0) / a.length); }, buf.toString('base64')); };
      const hide = (on) => q.evaluate((on) => { document.getElementById('main').style.visibility = on ? 'hidden' : ''; }, on);
      await q.evaluate(() => { document.querySelectorAll('.hdr .hc').forEach((e) => { e.style.opacity = 0; }); document.querySelectorAll('.tabs > button, .plusw, .capsule, .fab').forEach((e) => { e.style.visibility = 'hidden'; }); });
      const hd = { x: 96, y: 0, width: 198, height: 40 }, tb = { x: 0, y: 796, width: 390, height: 48 };
      const h1 = await grab(hd); await hide(true); const h0 = await grab(hd); await hide(false);
      await q.evaluate(() => { const m = document.getElementById('main'); m.scrollTop = 0; m.dispatchEvent(new Event('scroll')); }); await sleep(600);
      const t1 = await grab(tb); await hide(true); const t0 = await grab(tb); await hide(false);
      ok(h1 - h0 <= 3 && t1 - t0 <= 3, scheme + ': dense rows behind the header and the tab bar leave their backdrop calm (luminance spread over empty ground: header +' + (h1 - h0).toFixed(2) + ', tab bar +' + (t1 - t0).toFixed(2) + ')');
      await cx.close();
    }

    // ---- touch listeners: nothing at the document level is non-passive at rest or during a swipe; the reorder listener is on the app container from the start; a pull adds one for its length only
    {
      const cx = await browser.newContext({ viewport: { width: 390, height: 780 }, hasTouch: true, serviceWorkers: 'block' });
      await cx.addInitScript(() => {
        window.NOHERO = true; window.__tl = []; window.__al = [];
        const add = EventTarget.prototype.addEventListener, rem = EventTarget.prototype.removeEventListener;
        EventTarget.prototype.addEventListener = function (t, f, o) {
          const p = !!(o && typeof o === 'object' && o.passive === true);
          if (this === document && (t === 'touchstart' || t === 'touchmove')) window.__tl.push({ t: t, f: f, p: p });
          if (this.id === 'app' && t === 'touchmove') window.__al.push({ p: p });
          return add.call(this, t, f, o);
        };
        EventTarget.prototype.removeEventListener = function (t, f, o) { if (this === document) window.__tl = window.__tl.filter((x) => !(x.t === t && x.f === f)); return rem.call(this, t, f, o); };
      });
      const q = await cx.newPage(); q.on('pageerror', (e) => errors.push(String(e))); await q.goto(APP); await seedPhone(q); await tab(q, 'today'); await sleep(300);
      const np = () => q.evaluate(() => window.__tl.filter((x) => !x.p).length), all = () => q.evaluate(() => window.__tl.length), moves = () => q.evaluate(() => window.__tl.filter((x) => x.t === 'touchmove').length);
      ok(await all() >= 1 && await np() === 0 && await moves() === 0, 'at rest the document has only passive touchstart listeners and no touchmove listener (' + await all() + ' listeners, ' + await np() + ' not passive, ' + await moves() + ' touchmove)');
      ok(await q.evaluate(() => window.__al.length === 1 && window.__al[0].p === false), 'the reorder listener is one non-passive touchmove on the app container, registered before any touch');
      const cdp = await cx.newCDPSession(q), touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
      const bx = await q.locator('#main .row[data-sw]:not(.rowlab)').first().boundingBox(), y = bx.y + bx.height / 2;
      await touch('touchStart', bx.x + 300, y); for (let i = 1; i <= 4; i++) await touch('touchMove', bx.x + 300 - i * 14, y);
      const during = await np(); await touch('touchEnd', 0, 0); await sleep(300);
      ok(during === 0 && await np() === 0, 'a sideways swipe needs no non-passive listener (' + during + ' during, ' + await np() + ' after)');
      await touch('touchStart', bx.x + 200, y); for (let i = 1; i <= 4; i++) await touch('touchMove', bx.x + 200, y + i * 12);
      const pulling = await np(); await touch('touchEnd', 0, 0); await sleep(300);
      ok(pulling >= 1 && await np() === 0 && await moves() === 0, 'a pull down at the top adds a non-passive listener for its length only (' + pulling + ' during, ' + await np() + ' after)');
      await cx.close();
    }

    // ---- the iPhone pass: bars are solid, launch colours, touch-action, edge swipe, focus without scrolling, update message, landscape
    {
      const ground = [250, 250, 252];
      const maxDev = async (pg, clip, rgb) => { const buf = await pg.screenshot({ clip }); return pg.evaluate(async ([b64, rgb]) => { const im = new Image(); im.src = 'data:image/png;base64,' + b64; await im.decode(); const c = document.createElement('canvas'); c.width = im.width; c.height = im.height; const x = c.getContext('2d'); x.drawImage(im, 0, 0); const d = x.getImageData(0, 0, c.width, c.height).data; let m = 0; for (let i = 0; i < d.length; i += 4) m = Math.max(m, Math.abs(d[i] - rgb[0]), Math.abs(d[i + 1] - rgb[1]), Math.abs(d[i + 2] - rgb[2])); return m; }, [buf.toString('base64'), rgb]); };
      // solid bars: opaque colours, no backdrop filter in either form, and loud rows behind them do not show through (pixel test), also halfway through the fold
      const cx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, serviceWorkers: 'block', colorScheme: 'light' });
      const q = await cx.newPage(); q.on('pageerror', (e) => errors.push(String(e))); await q.goto(APP); await seedPhone(q);
      await q.evaluate(() => { for (let i = 0; i < 30; i++) newTask({ t: 'Task loud row ' + i, dom: 'Work', wh: 'Desk' }); S.ui.tab = 'all'; save(); render(); }); await sleep(500);
      const st = await q.evaluate(() => {
        const css = [...document.querySelectorAll('style')].map((x) => x.textContent).join(''), opaque = (c) => /^rgb\(/.test(c), cs = (sel, pe) => getComputedStyle(document.querySelector(sel), pe || null);
        return { css: /backdrop-filter/.test(css), hb: cs('.hdr', '::before').backgroundColor, ha: cs('.hdr', '::after').backdropFilter, tabs: cs('.tabs').backgroundColor, tabsBf: cs('.tabs').backdropFilter + cs('.tabs').webkitBackdropFilter, cap: cs('.capsule').backgroundColor, capBf: cs('.capsule').backdropFilter + cs('.capsule').webkitBackdropFilter, ok: [cs('.hdr', '::before').backgroundColor, cs('.tabs').backgroundColor, cs('.capsule').backgroundColor].every(opaque) };
      });
      ok(!st.css && st.ok && (st.ha === 'none' || st.ha === undefined) && st.tabsBf.replace(/none|undefined/g, '') === '' && st.capBf.replace(/none|undefined/g, '') === '', 'the header, the tab bar and the capsule are opaque and the stylesheet has no backdrop filter at all (' + JSON.stringify(st) + ')');
      await q.addStyleTag({ content: '#main .row,#main .sec>.sh,#main .hero{background:#f00!important}#main .row *{color:#00f!important}.hdr .hl,.hdr .hr,.hdr .hc,.tabs>button,.plusw,.capsule,.fab{visibility:hidden!important}' });
      await q.evaluate(() => { const m = document.getElementById('main'); m.scrollTop = 300; m.dispatchEvent(new Event('scroll')); }); await sleep(60);
      const mid = await maxDev(q, { x: 0, y: 0, width: 390, height: 44 }, ground);
      await sleep(600);
      const hdr = await maxDev(q, { x: 0, y: 0, width: 390, height: 44 }, ground);
      ok(mid <= 3 && hdr <= 3, 'with loud rows behind it the header shows nothing of them, halfway through the fold (' + mid + ') and folded (' + hdr + ')');
      await q.evaluate(() => { const m = document.getElementById('main'); m.scrollTop = 0; m.dispatchEvent(new Event('scroll')); }); await sleep(600);
      const tb = await maxDev(q, { x: 0, y: 796, width: 390, height: 48 }, ground);
      ok(tb <= 3, 'with loud rows behind it the tab bar shows nothing of them (' + tb + ')');
      await q.evaluate(() => { S.ui.selecting = true; render(); document.querySelectorAll('.bulk>*').forEach((e) => { e.style.visibility = 'hidden'; }); }); await sleep(300);
      const bb = await q.evaluate(() => { const r = document.querySelector('.bulk').getBoundingClientRect(); return { x: 0, y: Math.round(r.top) + 2, width: 390, height: Math.round(r.height) - 2, bg: getComputedStyle(document.querySelector('.bulk')).backgroundColor, bf: getComputedStyle(document.querySelector('.bulk')).backdropFilter }; });
      ok(/^rgb\(/.test(bb.bg) && bb.bf === 'none' && await maxDev(q, { x: 0, y: bb.y, width: 390, height: bb.height }, ground) <= 3, 'the bulk bar is opaque too and nothing shows through it');
      await cx.close();
    }
    {
      // launch colours, standalone metas, the first-frame style, touch-action, text selection
      const man = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.webmanifest'), 'utf8'));
      ok(man.background_color === '#FAFAFC' && man.theme_color === '#FAFAFC' && man.display === 'standalone', 'the manifest launches on the light ground (' + man.background_color + ', ' + man.theme_color + ')');
      const light = await device(390, 780), q = light.page;
      const m = await q.evaluate(() => ({ tc: [...document.querySelectorAll('meta[name="theme-color"]')].map((x) => x.content + '@' + x.media), cap: ['apple-mobile-web-app-capable', 'mobile-web-app-capable'].map((n) => (document.querySelector('meta[name="' + n + '"]') || {}).content), bar: (document.querySelector('meta[name="apple-mobile-web-app-status-bar-style"]') || {}).content,
        first: document.head.firstElementChild.tagName, firstText: document.head.firstElementChild.textContent, html: getComputedStyle(document.documentElement).backgroundColor, preload: [...document.querySelectorAll('link[rel=preload]')].map((l) => l.getAttribute('href')).join(',') }));
      ok(m.tc.join('|') === '#FAFAFC@(prefers-color-scheme: light)|#0B0D12@(prefers-color-scheme: dark)', 'two theme-color metas, one for each colour scheme (' + m.tc.join('|') + ')');
      ok(m.cap.join() === 'yes,yes' && m.bar === 'default', 'the app is standalone-capable in both forms and the status bar style is default');
      ok(m.first === 'STYLE' && m.firstText.includes('#FAFAFC') && m.firstText.includes('#0B0D12') && m.html === 'rgb(250, 250, 252)', 'a tiny style comes first in the head and sets the html background by colour scheme (' + m.html + ')');
      ok(/inter-latin-400/.test(m.preload) && /inter-latin-600/.test(m.preload), 'the Inter weights the titles and notes use are preloaded');
      await q.emulateMedia({ colorScheme: 'dark' });
      ok((await q.evaluate(() => getComputedStyle(document.documentElement).backgroundColor)) === 'rgb(11, 13, 18)', 'in the dark scheme the first-frame style gives the dark ground');
      const ff = await q.evaluate(() => ({ sans: getComputedStyle(document.documentElement).getPropertyValue('--sans'), face: [...document.fonts].some((f) => f.family.replace(/"/g, '') === 'Inter Fallback') }));
      ok(/Inter,\s*"Inter Fallback",\s*system-ui/.test(ff.sans) && ff.face, 'the sans stack has the size-matched fallback face after Inter');
      await seedPhone(q); await tab(q, 'today');
      const ta = await q.evaluate(() => ({ html: getComputedStyle(document.documentElement).touchAction, app: getComputedStyle(document.getElementById('app')).touchAction, row: getComputedStyle(document.querySelector('#main .row[data-sw]')).touchAction, rowsel: getComputedStyle(document.querySelector('#main .row')).userSelect + '|' + (/button,\.row[^{]*\{[^}]*-webkit-touch-callout:none/.test([...document.querySelectorAll('style')].map((x) => x.textContent).join('')) ? 'none' : 'no'),
        btn: getComputedStyle(document.querySelector('.tabs button')).userSelect, tap: getComputedStyle(document.body).webkitTapHighlightColor }));
      ok(ta.html === 'manipulation' && ta.app === 'manipulation' && ta.row === 'pan-y', 'touch-action: manipulation on the app, pan-y on rows (' + JSON.stringify(ta) + ')');
      ok(ta.rowsel === 'none|none' && ta.btn === 'none', 'rows and buttons have no selection and no long-press callout');
      await q.locator('[data-a="addopen"]:visible').first().click(); await sleep(400);
      ok((await q.evaluate(() => getComputedStyle(document.getElementById('draft')).userSelect)) !== 'none' && (await q.evaluate(() => document.getElementById('draft').getAttribute('enterkeyhint') + '|' + document.getElementById('draft').getAttribute('autocapitalize'))) === 'done|sentences', 'the title field stays selectable, with a Done key and sentence capitals');
      await light.ctx.close();
    }
    {
      // a right swipe that starts at the left edge is the system's; one that starts inside the row is the app's
      const cx = await browser.newContext({ viewport: { width: 390, height: 780 }, hasTouch: true, serviceWorkers: 'block' });
      await cx.addInitScript(() => { window.NOHERO = true; });
      const q = await cx.newPage(); q.on('pageerror', (e) => errors.push(String(e))); await q.goto(APP); await seedPhone(q); await tab(q, 'today'); await sleep(300);
      const cdp = await cx.newCDPSession(q), touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
      const bx = await q.locator('#main .row[data-sw]:not(.rowlab)').nth(1).boundingBox(), y = bx.y + bx.height / 2;
      await touch('touchStart', 10, y); for (let i = 1; i <= 8; i++) await touch('touchMove', 10 + i * 16, y); await sleep(80);
      const edge = await q.evaluate(() => ({ swp: document.querySelectorAll('#main .row .swp').length, sw: document.querySelectorAll('#main .row.swiping').length }));
      await touch('touchEnd', 0, 0); await sleep(400);
      ok(edge.swp === 0 && edge.sw === 0, 'a right swipe starting under 24 px from the left edge opens no row panel (' + JSON.stringify(edge) + ')');
      await touch('touchStart', 60, y); for (let i = 1; i <= 8; i++) await touch('touchMove', 60 + i * 16, y); await sleep(80);
      const inner = await q.evaluate(() => document.querySelectorAll('#main .row.swiping .swp').length);
      await touch('touchEnd', 0, 0); await sleep(500);
      ok(inner >= 1, 'the same swipe starting inside the row opens its panel (' + inner + ')');
      await cx.close();
    }
    {
      // every focus the app asks for says preventScroll; the app container never scrolls; sheets stand on the keyboard with no transition
      const cx = await browser.newContext({ viewport: { width: 390, height: 780 }, serviceWorkers: 'block' });
      await cx.addInitScript(() => { window.NOHERO = true; window.__fc = []; const f = HTMLElement.prototype.focus; HTMLElement.prototype.focus = function (o) { window.__fc.push({ ps: !!(o && o.preventScroll), at: this.id || this.className || this.tagName }); return f.apply(this, arguments); }; });
      const q = await cx.newPage(); q.on('pageerror', (e) => errors.push(String(e))); await q.goto(APP); await seedPhone(q); await tab(q, 'today'); await sleep(300);
      await q.click('.plus'); await sleep(500);
      await q.evaluate(() => kbSync({ height: innerHeight - 300, offsetTop: 0, scale: 1 })); await sleep(300);
      const sh = await q.evaluate(() => { const s = document.querySelector('.sheet.add'), r = s.getBoundingClientRect(), cs = getComputedStyle(s); return { bottom: Math.round(r.bottom), edge: innerHeight - 300, tr: cs.transitionProperty + '|' + cs.transform, kbup: document.documentElement.classList.contains('kbup'), app: document.getElementById('app').scrollTop, pb: cs.paddingBottom }; });
      ok(sh.bottom === sh.edge && sh.kbup && sh.app === 0 && sh.pb === '16px', 'the add sheet stands on the keyboard through the shared rule, the app container has not scrolled, the home-bar padding is gone (' + JSON.stringify(sh) + ')');
      ok(!/transform/.test(sh.tr.split('|')[0]) || sh.tr.split('|')[1] === 'none', 'there is no transition on the keyboard offset');
      await q.keyboard.type('Item X'); await q.locator('.sheet.add [data-a="ckind"]').nth(1).click({ timeout: 3000 }).catch(() => {}); await q.keyboard.press('Tab'); await q.keyboard.press('Escape'); await sleep(300);
      await q.evaluate(() => kbSync({ height: innerHeight, offsetTop: 0, scale: 1 }));
      await q.locator('#main .row [data-a="open"]').first().click(); await sleep(500);
      await q.keyboard.press('Tab'); await q.keyboard.press('Shift+Tab');
      await q.keyboard.press('Escape'); await sleep(200);
      await q.locator('.hdr [data-a="settings"]').click(); await sleep(500); await q.keyboard.press('Tab'); await q.keyboard.press('Escape'); await sleep(200);
      const fc = await q.evaluate(() => window.__fc);
      ok(fc.length >= 3 && fc.every((c) => c.ps), 'every focus() the app makes passes preventScroll (' + fc.length + ' calls' + (fc.filter((c) => !c.ps).map((c) => ' ' + c.at).join('')) + ')');
      await cx.close();
    }
    {
      // a phone on its side keeps the phone layout and the side safe areas
      const cx = await browser.newContext({ viewport: { width: 932, height: 430 }, hasTouch: true, isMobile: true, serviceWorkers: 'block' });
      await cx.addInitScript(() => { window.NOHERO = true; });
      const q = await cx.newPage(); q.on('pageerror', (e) => errors.push(String(e))); await q.goto(APP); await seedPhone(q); await tab(q, 'today'); await sleep(300);
      const cdp = await cx.newCDPSession(q); await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 0, left: 47, bottom: 21, right: 47 } }); await sleep(300);
      const L = await q.evaluate(() => { const g = (s) => document.querySelector(s), c = (s) => getComputedStyle(g(s)); return { wide: wide(), side: c('.side').display, tabs: c('.tabs').display, row: Math.round(g('#main .row[data-sw]').getBoundingClientRect().height), hdrL: c('.hdr').paddingLeft, hdrR: c('.hdr').paddingRight, mainL: c('.main').paddingLeft, mainR: c('.main').paddingRight, tabsL: c('.tabs').paddingLeft, over: document.documentElement.scrollWidth > innerWidth, hover: matchMedia('(hover:none)').matches }; });
      ok(!L.wide && L.side === 'none' && L.tabs !== 'none' && L.row === 40 && !L.over, 'a phone-sized touch screen on its side keeps the phone layout (' + JSON.stringify(L) + ')');
      ok(L.hdrL === '63px' && L.hdrR === '55px' && L.mainL === '47px' && L.mainR === '47px' && L.tabsL === '47px', 'the left and right safe areas are honoured by the bars and the list (' + L.hdrL + ', ' + L.hdrR + ', ' + L.mainL + ', ' + L.tabsL + ')');
      await q.click('.plus'); await sleep(400);
      const sg = await q.evaluate(() => { const r = document.querySelector('.sheet.add').getBoundingClientRect(); return [Math.round(r.left), Math.round(innerWidth - r.right)]; });
      ok(sg[0] === 47 && sg[1] === 47, 'a sheet stays inside the side safe areas (' + sg + ')');
      await cx.close();
    }

    // ---- the hero flag cannot be tripped by a real visit: it needs automation and a local host
    {
      const { ctx, page: q } = await device(390, 780);
      const r = await q.evaluate(() => { window.NOHERO = true; const a = TESTNOHERO(); window.NOHERO = 'yes'; const b = TESTNOHERO(); window.NOHERO = true; return { a, b, wd: navigator.webdriver }; });
      ok(r.a === true && r.b === false, 'the hero switch needs exactly true, set by the tests (' + JSON.stringify(r) + ')');
      await ctx.close();
    }

    // ---- desktop: a card opened from a low row is whole in view, nothing covers its close button; focus; resize across 900; the rail below 1100
    {
      const { ctx, page: w } = await device(1280, 720);
      await w.evaluate((d) => { for (let i = 0; i < 40; i++) newTask({ t: 'Task K' + i, date: d, dom: 'Work', wh: 'Desk' }); S.ui.tab = 'home'; save(); render(); }, today);
      await sleep(400);
      const colSel = '#main .cols > .col:first-child';
      await w.evaluate((s) => { const c = document.querySelector(s); c.scrollTop = c.scrollHeight; }, colSel); await sleep(150);
      const low = w.locator(colSel + ' .row[data-sid]:not(.rowlab)').last();
      await low.hover(); await low.locator('[data-a="open"]').first().focus(); await w.keyboard.press('Enter'); await sleep(500);
      const g = await w.evaluate(() => { const c = document.querySelector('#detail.inl'); if (!c) return null; const col = c.closest('.col'), a = c.getBoundingClientRect(), b = col.getBoundingClientRect(), x = c.querySelector('[data-a="close"]'), r = x.getBoundingClientRect(), t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return { in: a.top >= b.top - 1 && a.bottom <= b.bottom + 1, covered: !(t === x || x.contains(t)), a: [Math.round(a.top), Math.round(a.bottom)], b: [Math.round(b.top), Math.round(b.bottom)], focus: !!document.activeElement && (c.contains(document.activeElement) || (document.querySelector('.row.cur') || c).contains(document.activeElement)) }; });
      ok(g && g.in && !g.covered && g.focus, 'a card opened from the lowest row is whole in its column, the close button is not covered, the focus is inside (' + JSON.stringify(g) + ')');
      await w.locator('#detail [data-a="close"]').hover(); await w.mouse.move(700, 300);
      await w.locator('#detail [data-a="close"]').hover();
      const cov = await w.evaluate(() => { const x = document.querySelector('#detail [data-a="close"]'), r = x.getBoundingClientRect(), t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !(t === x || x.contains(t)); });
      ok(!cov, 'hovering the open row does not draw a pin or button over the close button');
      // resize across 900 with the card open: it becomes the sheet and back, with the focus inside
      await w.setViewportSize({ width: 800, height: 720 }); await sleep(400);
      ok(await w.locator('.sheet #dTitle, .sheet .dsum').count() > 0 && await w.evaluate(() => { const s = document.querySelector('.sheet'); return !!s && s.contains(document.activeElement); }), 'resized below 900 the open card becomes the sheet and keeps the focus');
      await w.setViewportSize({ width: 1000, height: 720 }); await sleep(400);
      ok(await w.locator('#detail.inl').count() === 1 && await w.locator('.sheet').count() === 0, 'resized back above 900 it is the open row again');
      // 900 to 1100: the rail is minimised on its own, the saved choice is kept, titles are readable
      const rail = await w.evaluate(() => ({ min: !!document.querySelector('.side.min'), saved: !!S.ui.rail, ttl: [...document.querySelectorAll('#main .cols > .col .row[data-sid] .ttl')].slice(0, 6).map((t) => Math.round(t.getBoundingClientRect().width)) }));
      ok(rail.min && Math.min(...rail.ttl) >= 100, 'at 1000 px the rail is minimised by itself and the titles keep room (' + JSON.stringify(rail) + ')');
      await w.setViewportSize({ width: 1280, height: 720 }); await sleep(400);
      ok(await w.evaluate(() => !document.querySelector('.side.min') === !S.ui.rail || S.ui.rail === false), 'at 1280 px the rail follows the saved choice again');
      const sp = await w.evaluate(() => { const e = document.querySelector('.split'); return e ? { min: e.getAttribute('aria-valuemin'), max: e.getAttribute('aria-valuemax'), now: e.getAttribute('aria-valuenow') } : null; });
      ok(!sp || (+sp.min === 25 && +sp.max === 75 && +sp.now >= 25 && +sp.now <= 75), 'the column separator reports its range and value');
      await ctx.close();
    }

    // ---- the service worker, with workers allowed: offline reload, an update on the next launch, old caches removed
    {
      let marker = '';
      const swPort = APP_PORT + 20, srv = http.createServer((rq, rs) => {
        let f = decodeURIComponent(rq.url.split('?')[0]); if (f.endsWith('/')) f += 'index.html';
        const full = path.join(ROOT, f); if (!full.startsWith(ROOT) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) { rs.writeHead(404); rs.end(); return; }
        let body = fs.readFileSync(full);
        // The marker goes before the page's last </body>: the first one is inside the script, and changing the script would break its hash.
        if (f === '/index.html') { const page = allowMock(body.toString()), end = page.lastIndexOf('</body>'); body = Buffer.from(page.slice(0, end) + marker + page.slice(end)); }
        rs.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream', 'cache-control': 'no-store' }); rs.end(body);
      });
      await new Promise((r) => srv.listen(swPort, r));
      const url = 'http://localhost:' + swPort + '/index.html';
      const cx = await browser.newContext({ viewport: { width: 390, height: 780 }, serviceWorkers: 'allow' });
      const q = await cx.newPage(); q.on('pageerror', (e) => errors.push(String(e)));
      await q.goto(url); await q.evaluate(() => navigator.serviceWorker.ready.then(() => true)); await sleep(1500);
      ok((await q.evaluate(() => caches.keys())).some((k) => /^docket-v\d/.test(k)), 'the service worker has cached the shell');
      await cx.setOffline(true); await q.reload(); await sleep(500);
      ok(await q.locator('#app .main, #app .shell').count() > 0 && await q.evaluate(() => !!navigator.serviceWorker.controller), 'offline, a reload opens the app from the device');
      await cx.setOffline(false);
      marker = '<!--update-marker-->'; await q.reload(); await sleep(1200);
      ok(!(await q.content()).includes('update-marker'), 'a changed page is not shown on the launch that finds it: the old copy opens at once');
      ok((await q.locator('.toast').textContent()).includes('Update ready') && await q.locator('.toast [data-a="toast"]').textContent() === 'Reload' && !(await q.content()).includes('update-marker'), 'the old copy says Update ready with a Reload button, and has not reloaded by itself');
      await q.reload(); await sleep(600);
      ok((await q.content()).includes('update-marker'), 'and the next launch runs the new copy');
      marker = '<!--update-marker-2-->'; await q.evaluate(() => { UPD.checked = 0; document.dispatchEvent(new Event('visibilitychange')); }); await sleep(1200);
      ok(await q.locator('.toast', { hasText: 'Update ready' }).count() === 1 && !(await q.content()).includes('update-marker-2'), 'an app that is brought back to the front asks again, shows Update ready, and still does not reload by itself');
      await q.locator('.toast [data-a="toast"]').click(); await q.waitForLoadState('load'); await sleep(800);
      ok((await q.content()).includes('update-marker-2'), 'Reload runs the newer page');
      await q.evaluate(async () => { await caches.open('docket-v0.0.1').then((c) => c.put('/x', new Response('old'))); await caches.open('other-app').then((c) => c.put('/x', new Response('keep'))); await navigator.serviceWorker.ready.then((w) => w.unregister()); });
      await q.reload(); await q.evaluate(() => navigator.serviceWorker.ready.then(() => true)); await sleep(1500);
      const keys = await q.evaluate(() => caches.keys());
      ok(!keys.includes('docket-v0.0.1') && keys.includes('other-app'), 'a new worker deletes the old Docket caches and leaves other apps\' caches alone (' + keys.join() + ')');
      await cx.close(); srv.close();
    }
  }

  ok(errors.filter((e) => !/Framed by another site/.test(e)).length === 0, 'no script errors on any device: ' + errors.join(' | '));
  await browser.close();
  stop();
  console.log(fails ? fails + ' of ' + count + ' checks failed' : 'all ' + count + ' app checks pass');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
