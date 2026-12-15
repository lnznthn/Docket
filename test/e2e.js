// Drives the real app in Chrome against the mock back end. Run: node test/e2e.js
// It starts a static server for the repository and the mock back end by itself, and writes screenshots to test/shots/.
const { spawn } = require('child_process'), path = require('path'), fs = require('fs'), http = require('http');
let chromium;
try { ({ chromium } = require('playwright')); } catch (e) { ({ chromium } = require(require('child_process').execSync('npm root -g').toString().trim() + '/playwright')); }

const ROOT = path.join(__dirname, '..'), APP_PORT = +process.env.APP_PORT || 8765, API_PORT = +process.env.API_PORT || 8766;
const APP = 'http://localhost:' + APP_PORT + '/index.html', API = 'http://localhost:' + API_PORT;
const SHOTS = path.join(__dirname, 'shots');
let fails = 0, count = 0;
const ok = (cond, msg) => { count++; if (!cond) { fails++; console.log('FAIL: ' + msg); } };
const req = (url, body) => new Promise((res, rej) => { const r = http.request(url, { method: body == null ? 'GET' : 'POST' }, (x) => { let d = ''; x.on('data', (c) => d += c); x.on('end', () => res(d)); }); r.on('error', rej); if (body != null) r.write(typeof body === 'string' ? body : JSON.stringify(body)); r.end(); });
const dump = async () => JSON.parse(await req(API + '/_dump'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pad = (n) => String(n).padStart(2, '0');
const today = (() => { const d = new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); })();

(async () => {
  fs.mkdirSync(SHOTS, { recursive: true });
  const web = spawn('python3', ['-m', 'http.server', String(APP_PORT)], { cwd: ROOT, stdio: 'ignore' });
  const api = spawn('node', [path.join(__dirname, 'mock-backend.js'), String(API_PORT)], { stdio: 'ignore' });
  const stop = () => { web.kill(); api.kill(); };
  process.on('exit', stop);
  await sleep(1200);
  const key = await req(API + '/_reset');
  // The guesser's words and the block colours live in the sheet. Placeholders, put in as the owner or an assistant would.
  await req(API + '/_rows', { tab: 'Rules', rows: [['alpha', 'Domain', 'Admin', 'test', 'word'], ['alpha', 'Where', 'Home', 'test', 'word'], ['bravo', 'Domain', 'Admin', 'test', 'word'],
    ['bravo', 'Where', 'Out', 'test', 'word'], ['charlie', 'Where', 'Home', 'test', 'word'], ['delta', 'Where', 'Phone', 'test', 'start'], ['echo', 'Where', 'Phone', 'test', 'buy']] });
  await req(API + '/_rows', { tab: 'Settings', rows: [['Block colours', 'Out=1, Work=2']] });
  const browser = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const errors = [];
  const device = async (w, h) => {
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, serviceWorkers: 'block' });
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

  // ---- phone, not connected yet
  const A = await device(390, 844), p = A.page;
  ok((await p.locator('.empty').textContent()).includes('Nothing here yet'), 'a new device opens on an empty Today with a hint');
  ok((await vis(p, '.stat').first().textContent()) === 'Not connected', 'the status says the device is not connected');
  await add(p, 'buy Item A');
  ok((await texts(p, '#guess .gchip')).join('|') === 'Buy item|Personal|Shop', 'typing shows the guessed kind, Domain and Where');
  await p.click('#guess [data-a="cwh"]');
  ok((await texts(p, '#guess .gchip'))[2] === 'Order online' && (await p.evaluate(() => document.activeElement.id)) === 'draft', 'tapping a chip changes it and keeps the cursor in the field');
  await p.click('#guess [data-a="cwh"]');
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
  ok((await texts(p, '#guess .gchip')).join('|') === 'Task|Personal|Home', 'a word from the sheet is found with an ending');
  await p.fill('#draft', 'delta task'); const atStart = (await texts(p, '#guess .gchip'))[2];
  await p.fill('#draft', 'task delta'); const later = (await texts(p, '#guess .gchip'))[2];
  ok(atStart === 'Phone' && later === 'Phone ?', 'a start word counts only as the first word');
  await p.fill('#draft', 'buy item echo'); const online = (await texts(p, '#guess .gchip'))[2];
  await p.fill('#draft', 'task echo');
  ok(online === 'Order online' && (await texts(p, '#guess .gchip'))[2] === 'Phone ?', 'a buy word makes a Buy item an online order and nothing else');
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
  const whY = (await p.locator('.trait[data-v="wh"]').boundingBox()).y;
  await p.click('.trait[data-v="wh"]');
  ok(Math.abs((await p.locator('.trait[data-v="wh"]').boundingBox()).y - whY) < 1, 'opening a picker does not move the trait row');
  await p.click('#detail .segs [data-v="Out"]');
  await p.fill('#dPlace', 'Place A');
  await p.click('.day[data-v="' + today + '"]');
  await p.fill('#dTime', '15:30');
  await p.locator('#dTime').blur();
  await p.click('.calb');
  await p.click('#detail .segs [data-v="120"]');
  await p.fill('#dNotes', 'Note A');
  ok(await p.locator('#dNotes').inputValue() === 'Note A' && (await p.evaluate(() => document.activeElement.id)) === 'dNotes', 'typing notes keeps the field and the cursor');
  await shot(p, 'p_detail_full');
  await p.click('#detail .foot [data-a="close"]');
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
  await p.click('.trait[data-v="after"]');
  await p.fill('#aq', 'task a');
  ok((await texts(p, '#alist button')).join('|') === 'Nothing|Task A', 'the waits-for list filters as he types');
  await p.click('#alist button >> text=Task A');
  await p.click('#detail .foot [data-a="close"]');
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
  ok((await p.locator('.sec', { hasText: 'Prio' }).locator('.row', { hasText: 'Task E' }).count()) === 1, 'a Prio task from the Inbox shows under Prio');
  await row(p, 'Event A').locator('[data-a="ev"]').click();
  ok((await p.locator('#eTime').inputValue()) === '09:00' && (await p.locator('#eEnd').inputValue()) === '10:00' && (await p.locator('#detail .note').textContent()).includes('Calendar: Main'), 'tapping a calendar event shows its day, times and calendar');
  await p.fill('#eTitle', 'Event A, moved');
  await p.fill('#eTime', '11:00'); await p.locator('#eTime').blur();
  ok((await p.locator('#eEnd').inputValue()) === '12:00', 'moving an event\'s start keeps its length');
  await p.click('#detail .foot [data-a="close"]');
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
  ok(await p.locator('#detail [data-a="evscope"]').count() === 2 && await p.locator('#eDate').isEnabled(), 'a repeating event opens with a choice of this event or all events');
  await p.fill('#eTime', '19:00'); await p.locator('#eTime').blur();
  await p.click('#detail .foot [data-a="close"]'); await synced(p);
  d = await dump();
  let occ = d._events.filter((e) => e.id === 'series9@mock').sort((a, b) => (a.start < b.start ? -1 : 1));
  ok(new Date(occ[0].start).getHours() === 19 && new Date(occ[1].start).getHours() === 18, 'moving this event leaves the other occurrence where it was');
  await row(p, 'Event C').locator('[data-a="ev"]').click();
  await p.click('#detail [data-a="evscope"][data-v="all"]');
  ok(await p.locator('#eDate').isDisabled(), 'with All events chosen, the day is not offered');
  await p.fill('#eTitle', 'Event C, daily');
  await p.click('#detail .foot [data-a="close"]'); await synced(p);
  d = await dump();
  occ = d._events.filter((e) => e.id === 'series9@mock');
  ok(occ.length === 2 && occ.every((e) => e.title === 'Event C, daily'), 'renaming all events renames every occurrence');
  await p.selectOption('[data-c="trange"]', 'week');
  ok((await texts(p, '.sec .sh h2'))[0].startsWith('Today · ') && await row(p, 'Event A').count() === 1 && await row(p, 'Task A').count() === 1, 'the Week range lists each day with its events and tasks in one sequence');
  await shot(p, 'p_week');
  await p.selectOption('[data-c="trange"]', 'tomorrow');
  ok((await texts(p, '.sec .sh h2')).join('|').startsWith('Tomorrow · ') && await row(p, 'Event C, daily').count() === 1 && await row(p, 'Event A, moved').count() === 0, 'Tomorrow lists only that day, including its occurrence of the repeating event');
  await p.selectOption('[data-c="trange"]', 'today');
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
  await p.click('[data-a="clearf"]');
  ok(await p.locator('.empty').count() === 0 && await p.locator('.fpanel').count() === 1, 'Clear filters restores the list and leaves the panel open');
  await p.click('.fbtn');
  ok(await p.locator('.fpanel').count() === 0, 'the Filter button closes the panel');

  // ---- selecting several tasks and changing them at once
  await p.click('[data-a="selmode"]');
  ok(await p.locator('.bulk').isVisible() && await p.locator('.tabs').isHidden() && await p.locator('.bulk select[data-k="tier"]').isDisabled(), 'Select swaps the tab bar for an action bar that waits for a selection');
  await row(p, 'Task F charlie').locator('.lead').click();
  await row(p, 'Task G').locator('.body').click();
  ok((await p.locator('.hdr h1').textContent()) === '2 selected' && await p.locator('.row.picked').count() === 2 && await p.locator('#detail').count() === 0, 'ticking the box or the row selects it without opening details');
  await p.selectOption('.bulk select[data-k="tier"]', 'Archived');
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
  ok(true, 'offline, the status shows changes waiting');
  await p.reload().catch(() => {});
  await A.ctx.setOffline(false);
  await p.goto(APP);
  await synced(p);
  d = await dump();
  ok(d.Tasks.some((r) => r[1] === 'Task H'), 'a task added offline reaches the sheet after a reload and a reconnect');

  // ---- a wrong key and an older script are reported
  await vis(p, '.stat').first().click(); await p.fill('#code', API + '#wrong'); await p.click('[data-a="connect"]');
  await p.waitForSelector('.set p >> text=The key was refused');
  ok(true, 'a wrong key is reported in Settings');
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
  const mh = await w.locator('.tctl select').evaluateAll((els) => els.map((el) => el.getBoundingClientRect().height));
  ok(mh.length === 4 && mh.every((x) => x >= 24 && x <= 36) && await w.locator('.hdr [data-a="refresh"]').isVisible(), 'with a mouse on a wide screen the menus take the compact size and Refresh sits beside Select');
  const left = await texts(w, '.cols .col:first-child .row:not(.wait) .ttl'), right = await texts(w, '.cols .col.wide .row:not(.wait) .ttl');
  ok(right.length > 0 && right.every((t) => left.indexOf(t) >= 0) && await w.locator('.cols .col.wide .tctl, .cols .col.wide .fbtn').count() === 0, 'the Home column lists only what Today\'s plan holds, in one list, and repeats none of its menus');
  // the filters now live on All, a full page on the desktop too
  await w.click('.side [data-a="tab"][data-v="all"]');
  await w.click('.fbtn'); await w.click('.chip[data-k="dom"][data-v="Work"]'); await w.click('.chip[data-k="tier"][data-v="Prio"]');
  ok(await w.locator('.fpanel').count() === 1 && await w.locator('.fpanel .chip.on').count() === 2, 'on the desktop, choosing filters on All keeps the panel open and marks each choice');
  await w.emulateMedia({ colorScheme: 'dark' }); await shot(w, 'd_dark_filters'); await w.emulateMedia({ colorScheme: 'light' });
  await w.click('.chip[data-v="all"]'); await w.click('.fbtn');
  await w.click('.side [data-a="tab"][data-v="today"]');
  // a task in the plan is listed on both sides now; the first is in Today's plan
  await w.locator('.cols .row', { hasText: 'Task H' }).first().locator('[data-a="open"]').click();
  ok(await w.locator('.row.cur + .inl').isVisible() && (await w.locator('.row.cur #dTitle').inputValue()) === 'Task H' && await w.locator('.cols > .col').count() === 2, 'on the desktop, details open under the clicked row and add no column');
  await shot(w, 'd_home_detail');
  ok(await w.locator('.inl [data-a="dflip"]').count() === 0 && await w.locator('.inl .xbtn').count() === 0 && await w.locator('.inl #dTitle').count() === 0, 'the expanded part repeats neither the ring nor the title, which is edited in the row');
  // 320 px since 1.17.0, which adds one line for Week and Show from.
  ok((await w.locator('.inl').boundingBox()).height < 320 && (await w.locator('.inl select').first().boundingBox()).height >= 24, 'the expanded part is a few compact lines whose controls stay at least 24 px high');
  await w.selectOption('.inl select[data-c="wh"]', 'Out');
  await w.fill('#dPlace', 'Place B');
  await w.selectOption('.inl select[data-c="tier"]', 'Archived');
  ok((await w.locator('.inl select[data-c="wh"]').inputValue()) === 'Out' && (await w.locator('#dPlace').inputValue()) === 'Place B' && await w.locator('.inl [data-a="dconfirm"]').count() === 0, 'the menus change Tier and Where in place, and choosing Where confirms the guess');
  await w.selectOption('.inl select[data-c="tier"]', 'Active');
  await w.locator('.row.cur #dTitle').click();
  ok(await w.locator('.inl').count() === 1, 'clicking into the title keeps the row open');
  await w.locator('.row.cur .m1').click();
  ok(await w.locator('.inl').count() === 0 && await w.locator('.cols .row', { hasText: 'Task H' }).count() === 0, 'clicking the open row again closes its details, and the fold opened for them shuts again');
  await w.locator('.cols > .col:first-child .row', { hasText: 'not fit now' }).locator('[data-a="link"]').click();
  await w.locator('.cols .row', { hasText: 'Task H' }).first().locator('[data-a="open"]').click();
  await w.fill('#dTitle', 'Task H, changed');
  await w.locator('#dTitle').blur();
  await w.waitForFunction(() => { const e = document.querySelector('.row.cur #dTitle'); return e && e.value === 'Task H, changed' && document.activeElement !== e; });
  ok(true, 'a title edited in the row is kept when the field is left');
  await w.click('.inl [data-a="drop"]');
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
    const shown = (page, k) => page.locator('[data-c="' + k + '"]').evaluate((el) => el.options[el.selectedIndex].text);
    const pick = (page, k, v) => page.selectOption('[data-c="' + k + '"]', v);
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
    ok((await shown(e, 'tplace')) === 'Home (auto)' && await e.locator('.tctl select').count() === 4 && (await e.locator('.tctl').evaluate((el) => el.scrollWidth <= el.clientWidth)), 'with no event the place menu shows Home (auto), in one row of four menus');
    await pick(e, 'tlaptop', 'off');
    ok((await names(e, 'Next up')).join() === TL('ACG').join() && (await count(e, 'Everything else')) === '6', 'Laptop off hides the Desk task');
    await pick(e, 'tlaptop', 'on');
    await pick(e, 'tdom', 'Work');
    ok((await names(e, 'Next up')).join() === TL('AB').join() && await secOf(e, 'Also fits').count() === 0 && (await count(e, 'Everything else')) === '11', 'the Work chip keeps only Work tasks');
    await pick(e, 'tdom', '');
    await pick(e, 'tplace', 'out');
    ok((await names(e, 'Next up')).join() === TL('ABD').join() && (await names(e, 'Also fits')).join() === [T('E'), T('G'), T('H'), 'Label A · 2', 'Place C · 2 items', T('F')].join() && (await count(e, 'Everything else')) === '2', 'Out shows the Out tasks, a shared Place as one row, and drops the Home task');
    await e.reload();
    ok((await shown(e, 'tplace')) === 'Out' && (await e.locator('[data-c="tlaptop"]').inputValue()) === 'on', 'a place chosen by hand is kept on this device');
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
    ok((await rowT(e, T('E')).locator('.pin').boundingBox()).height >= 44, 'the pin is a 44 px target');
    const upd0 = (await dump()).Tasks.find((r) => r[0] === 'TqE')[22];
    await rowT(e, T('E')).locator('.pin').click();
    ok((await names(e, 'Next up')).join() === TL('EGA').join() && (await count(e, 'Next up')) === '3' && (await rowT(e, T('E')).locator('.pin').getAttribute('aria-label')).startsWith('Picked for today'), 'a picked task leads the top section and adds to its number');
    await refresh(e);
    ok((await names(e, 'Next up')).join() === TL('EGA').join(), 'the pick survives Refresh');
    await synced(e);
    let dd = await dump();
    ok(dd.Tasks.find((r) => r[0] === 'TqE')[30] === today && (await dayRow())[2] === 'TqE', 'the pick reaches the sheet, in the task and in the day\'s Picked list');
    ok(dd.Tasks.find((r) => r[0] === 'TqE')[22] === upd0 && upd0 !== '', 'a pin leaves the task\'s Updated stamp as it was');
    await rowT(e, T('E')).locator('.pin').click();
    ok((await names(e, 'Next up')).join() === TL('GA').join(), 'tapping the pin again lets it go');
    await pick(e, 'tplace', 'auto');
    // details show what the assistant saved, read-only
    await rowT(e, T('G')).locator('[data-a="open"]').click();
    const rec = await e.locator('#detail .rec').textContent();
    ok(rec.includes('Reason: Reason A') && rec.includes('Soft date ' + MON[+soon.slice(5, 7) - 1] + ' ' + (+soon.slice(8)) + ', lead 3 days') && await e.locator('#detail .rec input, #detail .rec textarea').count() === 0, 'the details show the reason and the soft date with its lead');
    await e.click('#detail .foot [data-a="close"]');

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
    ok((await coreSec(e).locator('.lead').first().boundingBox()).height >= 44 && await coreSec(e).locator('.lead[aria-pressed]').count() === 3 && await coreSec(e).locator('.ring').count() === 3, 'each core row has a 44 px tick ring with aria-pressed');
    // the core folds down to its head and opens again, and the choice is kept
    const fold = coreSec(e).locator('[data-a="corefold"]');
    const pb = coreSec(e).locator('[role="progressbar"]');
    ok((await fold.getAttribute('aria-expanded')) === 'true' && (await fold.evaluate((el) => el.tagName)) === 'BUTTON' && (await fold.boundingBox()).height >= 44 && Math.abs((await fold.boundingBox()).width - (await coreSec(e).locator('.card').boundingBox()).width) < 4 && await fold.locator('.ct').textContent() === 'Core', 'the core is open by default, and its whole header bar is one full-width button at least 44 px high');
    ok((await pb.getAttribute('aria-valuemin')) === '0' && (await pb.getAttribute('aria-valuemax')) === '3' && (await pb.getAttribute('aria-valuenow')) === '0' && !!(await pb.getAttribute('aria-label')) && Math.round((await pb.boundingBox()).height) === 4, 'a 4 px progress bar under it carries its values and a label');
    await e.evaluate(() => { S.day.bak = S.day.ticks.slice(); S.day.ticks = ['c0', 'c1', 'a0']; render(); });
    ok((await headTxt(e)) === 'Core 3 of 3' && (await pb.getAttribute('aria-valuenow')) === '3' && (await pb.locator('i').evaluate((el) => el.style.width)) === '100%', 'with everything ticked the count reads 3 of 3 and the bar is full');
    await e.evaluate(() => { S.day.ticks = S.day.bak; delete S.day.bak; render(); });
    // the accent card, in both themes: heading text 4.5:1, its border and the progress fill 3:1
    for (const scheme of ['light', 'dark']) {
      await e.emulateMedia({ colorScheme: scheme });
      const c = await e.evaluate(() => { const card = document.querySelector('.coreCard'), cs = (el) => getComputedStyle(el); return { ink: cs(document.querySelector('.corehd .ct')).color, mut: cs(document.querySelector('.corehd .cn')).color, card: cs(card).backgroundColor, border: cs(card).borderTopColor, page: cs(document.body).backgroundColor, fill: cs(document.querySelector('.prog i')).backgroundColor, track: cs(document.querySelector('.prog')).backgroundColor, plain: cs(document.querySelector('.sec:not(.core) .card')).borderTopColor }; });
      ok(ratio(c.ink, c.card) >= 4.5 && ratio(c.mut, c.card) >= 4.5 && ratio(c.border, c.page) >= 3 && ratio(c.fill, c.track) >= 3 && c.border !== c.plain, 'the core card has readable text and a border and bar that stand out in ' + scheme + ': ' + [ratio(c.ink, c.card), ratio(c.mut, c.card), ratio(c.border, c.page), ratio(c.fill, c.track)].map((x) => x.toFixed(2)).join(', '));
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
    ok(Math.round((await wd.locator('.corehd').boundingBox()).height) === 36, 'with a mouse at 900 px and up the Core header is 36 px high');
    await Wc.close();
    // the row of menus on a phone with touch, and Refresh in the header
    const Hc = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, serviceWorkers: 'block' }), h = await Hc.newPage();
    h.on('pageerror', (x) => errors.push(String(x)));
    await h.goto(APP); await connect2(h);
    const bar = await h.locator('.tctl').evaluate((el) => ({ fit: el.scrollWidth <= el.clientWidth, tops: [...el.children].map((c) => Math.round(c.getBoundingClientRect().top)), hs: [...el.children].map((c) => c.getBoundingClientRect().height) }));
    ok(bar.fit && new Set(bar.tops).size === 1 && bar.hs.length === 4 && bar.hs.every((x) => x >= 44) && await h.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'the four menus fit one line at 390 px on a touch screen, each 44 px high, with no sideways scroll');
    ok(await h.locator('.hdr [data-a="refresh"]').count() === 1 && (await h.locator('.hdr [data-a="refresh"]').getAttribute('class')) === (await h.locator('.hdr [data-a="selmode"]').getAttribute('class')).replace(/ on$/, ''), 'Refresh sits in the header, in the same style as Select');
    await pick(h, 'trange', 'week');
    ok(await h.locator('.tctl select').count() === 1 && await h.locator('[data-c="tplace"]').count() === 0, 'Place, Laptop and Domain show only when the range is Today');
    await pick(h, 'trange', 'today');
    ok(await h.locator('.tctl select').count() === 4, 'and come back with Today');
    // nothing in the header or the menus is clipped at 390 px or at 360 px, in the plainest and the widest state
    const clipped = () => h.evaluate(() => {
      const ctx = document.createElement('canvas').getContext('2d'), sub = document.querySelector('.hdr .sub'), out = { date: sub.scrollWidth > sub.clientWidth || !/^[A-Z][a-z]{2}, [A-Z][a-z]{2} \d+$/.test(sub.textContent), hdr: Math.round(document.querySelector('.hdr').getBoundingClientRect().height), menus: [] };
      const row = document.querySelector('.tctl'); out.row = row.scrollWidth > row.clientWidth || document.documentElement.scrollWidth > window.innerWidth;
      row.querySelectorAll('select').forEach((el) => { const cs = getComputedStyle(el); ctx.font = cs.font; out.menus.push(el.getBoundingClientRect().width < ctx.measureText(el.options[el.selectedIndex].text).width + parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight)); });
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
    ok((await pads(n)) === '59px 34px 50px ', 'on its own the app keeps the notch and home-bar spacing');
    ok((await pads(await frameIn('localhost'))) === '12px 0px 16px embed', 'framed by a page from this site it leaves that spacing to the outer page');
    await n.setViewportSize({ width: 1280, height: 800 });
    const wideFrame = await frameIn('localhost');
    ok(await wideFrame.locator('.side').isVisible() && await wideFrame.locator('.side.min').count() === 0 && (await wideFrame.locator('.side .logo').evaluate((el) => getComputedStyle(el).visibility)) === 'hidden', 'framed on a wide screen the side bar shows, unfolded, with the app name hidden');
    // localhost and 127.0.0.1 are different sites to the browser, which is what this needs: a real second host name.
    const other = await frameIn('127.0.0.1'), stopped = () => errors.some((e) => /Framed by another site/.test(e));
    for (let i = 0; i < 60 && !stopped(); i++) await sleep(50);
    ok(stopped() && await other.locator('.hdr').count() === 0 && await other.locator('#app > *').count() === 0, 'framed by another site the app draws nothing');
    await N.ctx.close();
  }

  // ---- the shared look: one block of style text, identical in Team HQ, Docket and Ledger
  {
    // Hash of the shared block: from the first marker's opening /* to the end marker's closing */, nothing after.
    const sharedHash = (html) => { const m = '/* end shared look */', a = html.indexOf('/* Shared look 1'), b = html.indexOf(m) + m.length; return require('crypto').createHash('sha256').update(html.slice(a, b)).digest('hex').slice(0, 16); };
    const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8'), sw = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
    ok(sharedHash(html) === '33c0af2999cecd8b', 'shared look block');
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
    ok(chosen === 'rgb(43, 102, 246) rgb(255, 255, 255)', 'in dark mode a chosen filter is the shared blue with white text: ' + chosen);
    await t.click('.chip[data-v="all"]'); await t.click('.fbtn');
    // every field on a touch screen is at least 16 px, so the phone does not zoom into it: the add panel, a task's details, Settings.
    // The title in the details drawer is left out: it stays 14 px, because its height is counted in lines of that size.
    const sizes = () => t.evaluate(() => [...document.querySelectorAll('input:not([type=checkbox]):not([type=radio]),textarea,select')].filter((el) => el.offsetParent && !el.closest('#detail .dhead')).map((el) => parseFloat(getComputedStyle(el).fontSize)));
    let seen = [];
    await vis(t, '[data-a="addopen"]').first().click(); seen = seen.concat(await sizes()); await t.click('[data-a="addcancel"]');
    await tab(t, 'all'); await row(t, 'Task N').locator('[data-a="open"]').click(); seen = seen.concat(await sizes()); await t.click('#detail .foot [data-a="close"]');
    await vis(t, '.stat').first().click(); seen = seen.concat(await sizes());
    ok(seen.length >= 4 && seen.every((n) => n >= 16), 'every field is at least 16 px on a touch screen: ' + seen.join(', '));
    ok((await t.evaluate(() => getComputedStyle(document.body).boxSizing)) === 'border-box', 'the rules after the shared block are intact: body sizes by its border box');
    ok((await t.evaluate(() => { const c = getComputedStyle(document.documentElement); return [c.getPropertyValue('--dash'), c.getPropertyValue('--c2'), c.getPropertyValue('--bg')].map((v) => v.trim().toUpperCase()).join(' '); })) === '#7A8492 #33B679 #111418', 'in dark mode the app\'s own colours and the mapped names resolve');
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
    await b.click('#detail [data-a="devhide"]');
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
    await b.click('#detail [data-a="close"]'); await b.waitForTimeout(400);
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
    const menus = await h.locator('#main .tctl select').evaluateAll((els) => els.map((el) => el.dataset.c).join(','));
    ok(menus === 'tplace,tlaptop,tdom' && await h.locator('[data-c="trange"]').count() === 0 && await h.locator('.sug').count() === 0, 'Home\'s menus are place, laptop and domain, with no Days shown menu and no routine suggestions: ' + menus);
    const domOpts = await h.locator('[data-c="tdom"] option').allTextContents();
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
    await tab(h, 'today'); await h.selectOption('[data-c="trange"]', 'week'); await tab(h, 'home');
    ok((await seq(h, '#main')).join() === s.join() && (await h.locator('.hdr h1').textContent()) === 'Today', 'with the sections set to the week, the one list still lists today');
    await tab(h, 'today'); await h.selectOption('[data-c="trange"]', 'today'); await tab(h, 'home');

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
    ok(secs.slice(0, 5).join('|') === 'Due today|Core|Timeline|Next up|Also fits', 'Today still reads Due today, Core, Timeline, Next up, Also fits: ' + secs.join(', '));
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
    ok(await h.locator('#detail').isVisible() && await h.locator('#detail [data-a="doff"]').count() === 1, 'a task opened from Home offers Not today in its details');
    await h.click('#detail .foot [data-a="close"]'); await h.waitForTimeout(400);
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
    const qy = (await h.locator('#q').boundingBox()).y, cy = (await h.locator('.ctl .segs').boundingBox()).y;
    ok((await h.locator('.hdr h1').textContent()) === 'All' && await h.locator('.ctl .segs [data-a="group"]').count() === 3 && await h.locator('[data-a="filter"]').count() === 1 && qy < cy, 'All has the search field, then Group by and Filter');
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
    await h.click('.chip[data-v="all"]'); await h.click('.fbtn'); await h.click('[data-a="group"][data-v="tier"]');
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
    await g.click('#detail [data-a="pick"][data-v="list"]');
    ok((await texts(g, '#detail [data-k="list"]')).join('|') === 'Prio|To buy|Wish list|Archived', 'a Buy item\'s details offer its list in place of the tier');
    await shot(g, 'w_detail_list');
    await g.click('#detail [data-a="setv"][data-k="list"][data-v="wish"]');
    await g.click('#detail .foot [data-a="close"]');
    ok((await texts(g, '[data-a="bseg"]')).join('|') === 'To buy|Wish list · 2|Archived · 1', 'it leaves To buy for the wish list');
    await settle();
    ok(await buyCell('Tw1') === 'Wish', 'the sheet\'s Buy column reads Wish');
    // a Buy item added while the wish list is open goes onto it
    await g.click('[data-a="bseg"][data-v="wish"]');
    await add(g, 'buy Item W5');
    ok((await texts(g, '#guess .gchip'))[0] === 'Wish item', 'the add panel says the new item goes to the wish list');
    await g.keyboard.press('Enter');
    ok((await g.locator('.toast span').textContent()).startsWith('Added Item W5 to the wish list'), 'and confirms it');
    ok((await ttls()).sort().join() === 'Item W1,Item W2,Item W5', 'the wish list shows it');
    await shot(g, 'w_buy_wish');
    // a task becomes a Buy item from its details
    await tab(g, 'today');
    await row(g, 'Task W4').locator('.body').click();
    ok((await texts(g, '#detail [data-k="kind"]')).join('|') === 'Make it a Buy item', 'a task\'s details offer to make it a Buy item');
    await g.click('#detail [data-a="setv"][data-k="kind"][data-v="buy"]');
    ok((await texts(g, '#detail [data-k="kind"]')).join('|') === 'Make it a task' && (await g.locator('#detail .band p').textContent()).startsWith('Buy item'), 'and a Buy item\'s details offer the way back');
    await shot(g, 'w_detail_kind');
    ok(await g.locator('#detail [data-a="pick"][data-v="list"]').count() === 1, 'once a Buy item, it shows its list');
    await g.click('#detail .foot [data-a="close"]');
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
    ok((await q.locator('#dFrom').inputValue()) === plus(20) && /held back until/.test(await q.locator('#detail .band p').textContent()), 'its details show Show from and say it is held back');
    await q.fill('#dFrom', ''); await q.locator('#dFrom').blur();
    await q.click('#detail .foot [data-a="close"]');
    await settle();
    ok((await dump()).Tasks.find((r) => r[0] === 'Tl1')[31] === '', 'clearing Show from reaches the sheet');
    await tab(q, 'today');
    ok((await ttls()).includes('Task L1'), 'and the task is back on Home');
    // one tap sets a Target week
    await row(q, 'Task K4').locator('.body').click();
    ok((await texts(q, '#detail [data-a="week"]')).join('|') === 'This week|Next week|No week', 'the details offer This week, Next week and No week');
    await q.click('#detail [data-a="week"][data-v="' + nextMon + '"]');
    await settle();
    ok((await dump()).Tasks.find((r) => r[0] === 'Tk4')[32] === nextMon, 'Next week writes next Monday to the sheet');
    await q.click('#detail [data-a="week"][data-v="' + mon + '"]');
    await q.click('#detail .foot [data-a="close"]');
    await settle();
    ok((await secOf('This week').locator('.row .ttl').allTextContents()).includes('Task K4') && (await dump()).Tasks.find((r) => r[0] === 'Tk4')[32] === mon, 'This week moves the task into This week and onto the sheet');
    await shot(q, 'x_week_set');
    await P.ctx.close();
    // with a mouse the same buttons sit in the open row
    const W = await device(1280, 800), w = W.page;
    await vis(w, '.stat').first().click(); await w.fill('#code', API + '#' + key7); await w.click('[data-a="connect"]'); await synced(w); await w.click('.sheet [data-a="setclose"]');
    await sleep(600);
    await w.locator('.col:not(.homecol) .row', { hasText: 'Task K1' }).first().locator('.body').click();
    ok((await w.locator('#detail select[data-c="week"]').inputValue()) === mon && await w.locator('#detail #dFrom').count() === 1, 'the open row shows the week as a menu, and Show from');
    await w.selectOption('#detail select[data-c="week"]', nextMon);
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

  ok(errors.filter((e) => !/Framed by another site/.test(e)).length === 0, 'no script errors on any device: ' + errors.join(' | '));
  await browser.close();
  stop();
  console.log(fails ? fails + ' of ' + count + ' checks failed' : 'all ' + count + ' app checks pass');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
