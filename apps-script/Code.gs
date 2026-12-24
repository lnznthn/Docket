/**
 * Docket back end. Paste this file into the Apps Script project bound to the Docket spreadsheet
 * (Extensions > Apps Script), run setup() once, then deploy it as a web app
 * (Deploy > New deployment > Web app, Execute as: Me, Who has access: Anyone).
 * The app talks to the /exec URL with the key that setup() makes; without the key every request is refused.
 * Besides the tasks it keeps the assistant's tabs: Order (the assistant writes a ranked order, the script applies it), Index, Changes and Events
 * (the script writes them for the assistant to read) and Day (one row per date). Method is free-form and never read.
 * Nothing personal lives in this file: the spreadsheet, the key, the calendars and every task stay in the owner's Google account.
 * ARCHITECTURE.md in the repository describes the tabs, the requests and the rules this file enforces.
 */

var VERSION_ = '1.16.2';

var TASK_HEAD_ = ['ID', 'Title', 'Status', 'Tier', 'Domain', 'Where', 'Place', 'Buy', 'Label', 'Chain', 'Waits for', 'Due date', 'Due time',
  'Calendar block', 'Block length', 'Event ID', 'Reminder ID', 'Notes', 'Unconfirmed traits', 'Source', 'Routine', 'Created', 'Updated', 'Done at',
  'Position', 'Reason', 'Pairs with', 'Soft date', 'Lead days', 'Assessed at', 'Picked on', 'Show from', 'Target week'];
// The same order as TASK_HEAD_: the name each column has in a request or a reply.
var TASK_KEYS_ = ['id', 't', 'status', 'tier', 'dom', 'wh', 'place', 'buy', 'label', 'chain', 'after', 'date', 'time',
  'cal', 'dur', 'eventId', 'remId', 'notes', 'guessed', 'src', 'routine', 'created', 'updated', 'doneAt',
  'pos', 'why', 'pair', 'soft', 'lead', 'assessed', 'pick', 'from', 'week'];
var ROUTINE_HEAD_ = ['ID', 'Title', 'Steps', 'Tier', 'Domain', 'Where', 'Place', 'Cadence', 'Every', 'Next due', 'On'];
var RULE_HEAD_ = ['Keyword', 'Trait', 'Value', 'Origin', 'Match'];
var INBOX_HEAD_ = ['Added', 'Title', 'Tier', 'Domain', 'Where', 'Place', 'Buy', 'Label', 'Chain', 'After', 'Due date', 'Due time', 'Notes', 'Unconfirmed traits', 'Status',
  'Task ID', 'Calendar block', 'Block length', 'Show from', 'Target week'];
var EDIT_HEAD_ = ['Task ID', 'Field', 'New value', 'Status', 'Note'];
var SET_HEAD_ = ['Setting', 'Value', 'What it does'];
var BROWSE_HEAD_ = ['ID', 'Title', 'Shown tier', 'Tier', 'Domain', 'Where', 'Mode', 'Place', 'Buy', 'Label', 'Chain', 'Waits for', 'Actionable',
  'Due date', 'Due time', 'Calendar block', 'Notes', 'Unconfirmed traits', 'Source', 'Created', 'Updated', 'Show from', 'Target week'];
var ORDER_HEAD_ = ['Task ID', 'Position', 'Reason', 'Pairs with', 'Soft date', 'Lead days', 'Status', 'Note'];
var INDEX_HEAD_ = ['ID', 'Title', 'Tier', 'Domain', 'Where', 'Place', 'Buy', 'Label', 'Actionable', 'Due date', 'Due time', 'Position', 'Pairs with', 'Soft date', 'Lead days', 'Assessed at', 'Show from', 'Target week'];
var EVENT_HEAD_ = ['Key', 'Title', 'Date', 'Time', 'End', 'Calendar', 'Location', 'Change', 'Changed at', 'Was'];
var CHANGE_HEAD_ = ['Kind', 'ID', 'Title', 'Tier', 'Domain', 'Where', 'Place', 'Label', 'Waits for', 'Due date', 'Notes', 'When'];
var DAY_HEAD_ = ['Date', 'Ticks', 'Picked', 'Finished', 'Named', 'Stamp'];
var METHOD_HEAD_ = ['Date', 'Line', 'Approved'];

var TIERS_ = ['Prio', 'Active', 'Archived'];
var DOMAINS_ = ['Work', 'Health', 'Studies', 'Admin', 'Personal'];
var WHERES_ = ['Phone', 'Desk', 'Home', 'Out'];
var STATUSES_ = ['Open', 'Done', 'Dropped'];
var RULE_TRAITS_ = ['Domain', 'Where', 'Buy'];
// Rules tab, Match column: blank matches the keyword anywhere in a title; these make the row one of the guesser's words.
var MATCHES_ = ['word', 'start', 'buy'];
// Edits tab: the Field names the owner or the assistant may write, and the task key each one changes.
var EDIT_FIELDS_ = { 'Title': 't', 'Status': 'status', 'Tier': 'tier', 'Domain': 'dom', 'Where': 'wh', 'Place': 'place', 'Buy': 'buy', 'Label': 'label',
  'Chain': 'chain', 'Waits for': 'after', 'Due date': 'date', 'Due time': 'time', 'Calendar block': 'cal', 'Block length': 'dur', 'Notes': 'notes',
  'Unconfirmed traits': 'guessed', 'Reminder ID': 'remId', 'Show from': 'from', 'Target week': 'week' };
var SETTINGS_ = [
  ['Calendars to show', '', 'Calendar IDs whose events appear on Today, separated by commas. Blank means your main calendar.'],
  ['Block calendar', '', 'Calendar ID that receives a task\'s calendar block. Blank means your main calendar.'],
  ['Stale after (days)', '14', 'An Active task left untouched for this long is proposed for Archived at check-in.'],
  ['Prio window (days)', '2', 'A task due within this many days is shown as Prio.'],
  ['Done history (days)', '90', 'Finished and dropped tasks newer than this stay on the phone.'],
  ['Reminders list', 'Reminders', 'Apple Reminders list that timed tasks are mirrored to.'],
  ['Buy list', 'Buy', 'Apple Reminders list that Buy items are mirrored to.'],
  ['Block colours', '', 'Google Calendar colour IDs (1 to 11) for calendar blocks and the app\'s row bars: Where or Domain names with an ID, such as Out=1, Work=2. The first name that fits a task wins. Blank means no colours.'],
  ['Core', '', 'Items done in order each day, separated by commas. An item written "Name @ Place" is an outing to that place. Blank hides the core.'],
  ['Core divider', '', 'A label shown after the core. Blank shows none.'],
  ['Any time today', '', 'Items to do once at any time of the day, separated by commas.'],
  ['Core days', 'Daily', 'Days the core shows: Daily, or day names such as Mon-Sat or Mon, Wed, Fri.'],
  ['Top section (tasks)', '3', 'How many tasks the top of Today shows.']
];
var PROTECT_NOTE_ = 'Used by the app. Sort and filter in the Browse tab; add tasks in the Inbox tab and change them in the Edits tab.';

function s_(v) { return String(v == null ? '' : v).trim(); }
function yes_(v) { return /^(yes|y|true|1)$/i.test(s_(v)); }
function flag_(b) { return b ? 'Yes' : ''; }
// The Buy column: Yes for the Buy list, Wish for the wish list (still a Buy item, never planned), blank for a task.
function wishy_(v) { return /^wish$/i.test(s_(v)); }
function buyCell_(t) { return t.buy ? (t.wish ? 'Wish' : 'Yes') : ''; }
function pick_(v, list, fallback) {
  var x = s_(v).toLowerCase();
  for (var i = 0; i < list.length; i++) { if (list[i].toLowerCase() === x) return list[i]; }
  return fallback;
}
function now_() { return new Date().toISOString(); }
function newId_() { return 'T' + new Date().getTime().toString(36) + Math.floor(Math.random() * 46656).toString(36); }
function tz_() { return Session.getScriptTimeZone(); }
function ymd_(d) { return Utilities.formatDate(d, tz_(), 'yyyy-MM-dd'); }
function hm_(d) { return Utilities.formatDate(d, tz_(), 'HH:mm'); }
function dateOk_(v) { return /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : ''; }
function timeOk_(v) { var m = /^(\d{1,2}):(\d{2})/.exec(v); return m && +m[1] < 24 && +m[2] < 60 ? ('0' + m[1]).slice(-2) + ':' + m[2] : ''; }
// A cell that Sheets turned into a date or a time (when a column lost its text format) still reads as the text the app expects.
function cellDate_(v) { return v instanceof Date ? ymd_(v) : dateOk_(s_(v)); }
function cellTime_(v) { return v instanceof Date ? hm_(v) : timeOk_(s_(v)); }
// Target week is the Monday of a week. Any day of that week is taken and moved back to its Monday, so a Wednesday written by mistake still names the right week.
function monday_(ymd) { if (!ymd) return ''; var p = ymd.split('-'), d = new Date(Date.UTC(+p[0], +p[1] - 1, +p[2])); return addDaysYmd_(ymd, -((d.getUTCDay() + 6) % 7)); }
function cellWeek_(v) { return monday_(cellDate_(v)); }

/* ---------- setup ---------- */

function ensureSheet_(ss, name, head, widths) {
  var sh = ss.getSheetByName(name) || ss.insertSheet(name);
  // A new tab has 26 columns; Tasks has more.
  if (sh.getMaxColumns() < head.length) sh.insertColumnsAfter(sh.getMaxColumns(), head.length - sh.getMaxColumns());
  sh.getRange(1, 1, 1, head.length).setValues([head]).setFontWeight('bold');
  sh.setFrozenRows(1);
  // Every column is plain text, so an ID, a date such as 2026-11-21, a time such as 09:30 or a note starting with = stays as typed.
  sh.getRange(1, 1, sh.getMaxRows(), head.length).setNumberFormat('@');
  return sh;
}
// A tab added after 1.5.0 is made on first use, so pasting a newer Code.gs is enough.
function tab_(name, head) { var ss = SpreadsheetApp.getActiveSpreadsheet(); return ss.getSheetByName(name) || ensureSheet_(ss, name, head); }
function sheet_(name) {
  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(name);
  if (!sh) throw new Error('The "' + name + '" tab is missing. Run setup() again.');
  return sh;
}
function ensureRows_(sh, lastNeeded) { if (lastNeeded > sh.getMaxRows()) sh.insertRowsAfter(sh.getMaxRows(), lastNeeded - sh.getMaxRows() + 200); }
function protect_(sh) {
  var has = sh.getProtections(SpreadsheetApp.ProtectionType.SHEET).some(function (p) { return p.getDescription() === PROTECT_NOTE_; });
  if (!has) sh.protect().setDescription(PROTECT_NOTE_).setWarningOnly(true);
}

/** Creates or upgrades the tabs, makes the connection key, and starts the ten-minute timer. Safe to run again; it never deletes data. */
function setup() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var props = PropertiesService.getScriptProperties();
  protect_(ensureSheet_(ss, 'Tasks', TASK_HEAD_));
  ensureSheet_(ss, 'Routines', ROUTINE_HEAD_);
  ensureSheet_(ss, 'Rules', RULE_HEAD_);
  ensureSheet_(ss, 'Inbox', INBOX_HEAD_);
  var ed = ensureSheet_(ss, 'Edits', EDIT_HEAD_);
  ed.getRange(2, 2, ed.getMaxRows() - 1, 1).setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(Object.keys(EDIT_FIELDS_), true).setAllowInvalid(true).build());
  var st = ensureSheet_(ss, 'Settings', SET_HEAD_);
  var have = {};
  var last = st.getLastRow();
  if (last > 1) st.getRange(2, 1, last - 1, 1).getValues().forEach(function (r) { have[s_(r[0])] = true; });
  SETTINGS_.forEach(function (row) { if (!have[row[0]]) { last = Math.max(last, 1) + 1; st.getRange(last, 1, 1, 3).setValues([row]); } });
  ensureSheet_(ss, 'Browse', BROWSE_HEAD_);
  ensureSheet_(ss, 'Order', ORDER_HEAD_);
  ensureSheet_(ss, 'Index', INDEX_HEAD_);
  ensureSheet_(ss, 'Changes', CHANGE_HEAD_);
  ensureSheet_(ss, 'Events', EVENT_HEAD_);
  ensureSheet_(ss, 'Day', DAY_HEAD_);
  ensureSheet_(ss, 'Method', METHOD_HEAD_);   // free-form notes; the script never reads it
  // A copied spreadsheet brings its script properties along; a copy must not answer to the original's key.
  var id = ss.getId();
  if (props.getProperty('SHEET_ID') && props.getProperty('SHEET_ID') !== id) { props.deleteProperty('KEY'); Logger.log('This sheet is a copy: a new key was made.'); }
  props.setProperty('SHEET_ID', id);
  if (!props.getProperty('KEY')) props.setProperty('KEY', Utilities.getUuid().replace(/-/g, ''));
  try {
    ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'tick') ScriptApp.deleteTrigger(t); });
    ScriptApp.newTrigger('tick').timeBased().everyMinutes(10).create();
  } catch (err) { Logger.log('The ten-minute timer was not started: ' + err); }
  locked_(function () { fillRoutineIds_(); var l = readTasks_().list; writeBrowse_(l); writeIndex_(l); });
  Logger.log('Docket is set up. Version ' + VERSION_ + '.');
}

function onOpen() {
  SpreadsheetApp.getUi().createMenu('Docket').addItem('Set up or upgrade this sheet', 'setupFromMenu').addItem('Show connection code', 'showCode').addToUi();
}
function setupFromMenu() {
  setup();
  dialog_('Docket is set up', '<p>Next:</p><ol><li>Deploy &gt; New deployment &gt; Web app. Execute as: Me. Who has access: Anyone. '
    + 'After pasting a newer Code.gs, use Deploy &gt; Manage deployments &gt; edit &gt; New version instead.</li>'
    + '<li>Docket &gt; Show connection code, then paste the code into the app\'s Settings.</li></ol>');
}
function showCode() {
  var key = PropertiesService.getScriptProperties().getProperty('KEY');
  if (!key) { dialog_('Run setup first', '<p>Use Docket &gt; Set up or upgrade this sheet.</p>'); return; }
  // The address comes from the deployment itself. ScriptApp.getService().getUrl() can name a different deployment
  // that answers nobody, so it is never used to build the code.
  Logger.log('Key: ' + key);
  dialog_('Connection code', '<p>The code has two parts joined by <b>#</b>.</p>' +
    '<ol><li>In Extensions &gt; Apps Script choose Deploy &gt; Manage deployments and copy the <b>Web app URL</b>. It ends in /exec. ' +
    'No deployment yet? Deploy &gt; New deployment &gt; Web app, Execute as Me, Who has access Anyone.</li>' +
    '<li>Add <b>#</b> and this key right after it:</li></ol>' +
    '<textarea readonly style="width:100%;height:44px" onfocus="this.select()">#' + key + '</textarea>' +
    '<p>Paste the result into the app: the status button, then Save and sync.</p>');
}
function dialog_(title, html) {
  try { SpreadsheetApp.getUi().showModalDialog(HtmlService.createHtmlOutput('<div style="font:14px Arial">' + html + '</div>').setWidth(460).setHeight(300), title); }
  catch (err) { Logger.log(title + ': ' + html.replace(/<[^>]+>/g, ' ')); }
}

/* ---------- requests ---------- */

function locked_(fn) {
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try { return fn(); } finally { lock.releaseLock(); }
}
function out_(obj) { return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON); }
function doGet() { return out_({ ok: true, data: { app: 'Docket', version: VERSION_ } }); }
function doPost(e) {
  var body;
  try { body = JSON.parse(e.postData.contents); } catch (err) { return out_({ ok: false, error: 'Bad request' }); }
  var key = PropertiesService.getScriptProperties().getProperty('KEY');
  if (!key || body.key !== key) return out_({ ok: false, error: 'Wrong key', auth: true });
  var lock = LockService.getScriptLock();
  try { lock.waitLock(20000); } catch (err) { return out_({ ok: false, error: 'The sheet is busy, try again' }); }
  try {
    switch (body.action) {
      case 'ping': return out_({ ok: true, data: { version: VERSION_ } });
      case 'sync': return out_({ ok: true, data: sync_(body) });
      default: return out_({ ok: false, error: 'Unknown action' });
    }
  } catch (err) {
    return out_({ ok: false, error: String(err && err.message ? err.message : err) });
  } finally {
    lock.releaseLock();
  }
}
/** Runs every ten minutes: applies what the assistant or the owner typed into Inbox, Edits and Order, and keeps Day, Events and Changes current, so the sheet is right even when no phone syncs. */
function tick() {
  locked_(function () {
    var warn = [], state = readTasks_(), touched = {};
    applyInbox_(state, touched, warn);
    applyEdits_(state, touched, warn);
    applyOrder_(state, touched, warn);
    if (Object.keys(touched).length) calendar_(state, touched, warn);
    dayStep_(null, state);
    if (Object.keys(touched).length) { writeTasks_(state, touched); writeBrowse_(state.list); writeIndex_(state.list); }
    trackEvents_(events_(state, warn));
    writeChanges_(state.list);
  });
}

/* ---------- tasks ---------- */

function taskOf_(v, row) {
  return { id: s_(v[0]), t: s_(v[1]), status: pick_(v[2], STATUSES_, 'Open').toLowerCase(), tier: pick_(v[3], TIERS_, 'Active'), dom: pick_(v[4], DOMAINS_, 'Personal'),
    wh: pick_(v[5], WHERES_, 'Phone'), place: s_(v[6]), buy: yes_(v[7]) || wishy_(v[7]), wish: wishy_(v[7]), label: s_(v[8]), chain: s_(v[9]), after: s_(v[10]), date: cellDate_(v[11]), time: cellTime_(v[12]),
    cal: yes_(v[13]), dur: Number(v[14]) || 60, eventId: s_(v[15]), remId: s_(v[16]), notes: String(v[17] == null ? '' : v[17]), guessed: yes_(v[18]), src: s_(v[19]),
    routine: s_(v[20]), created: s_(v[21]), updated: s_(v[22]), doneAt: s_(v[23]),
    pos: s_(v[24]), why: s_(v[25]), pair: s_(v[26]), soft: cellDate_(v[27]), lead: s_(v[28]), assessed: s_(v[29]), pick: cellDate_(v[30]),
    from: cellDate_(v[31]), week: cellWeek_(v[32]), _row: row };
}
function rowOf_(t) {
  return [t.id, t.t, t.status === 'done' ? 'Done' : t.status === 'dropped' ? 'Dropped' : 'Open', t.tier, t.dom, t.wh, t.place, buyCell_(t), t.label, t.chain, t.after, t.date, t.time,
    flag_(t.cal), t.cal ? String(t.dur || 60) : '', t.eventId, t.remId, t.notes, flag_(t.guessed), t.src, t.routine, t.created, t.updated, t.doneAt,
    t.pos, t.why, t.pair, t.soft, t.lead, t.assessed, t.pick, t.from, t.week];
}
/** Every task in the tab, by ID. A second row with an ID already seen is ignored and reported. */
function readTasks_() {
  var sh = sheet_('Tasks'), last = sh.getLastRow(), list = [], byId = {}, dup = [];
  // A tab made before 1.7.0 has 24 columns; the seven order columns are added here, so pasting a newer Code.gs is enough.
  if (s_(sh.getRange(1, 25).getValue()) !== TASK_HEAD_[24]) {
    if (sh.getMaxColumns() < TASK_HEAD_.length) sh.insertColumnsAfter(sh.getMaxColumns(), TASK_HEAD_.length - sh.getMaxColumns());
    sh.getRange(1, 25, 1, TASK_HEAD_.length - 24).setValues([TASK_HEAD_.slice(24)]).setFontWeight('bold');
    sh.getRange(1, 25, sh.getMaxRows(), TASK_HEAD_.length - 24).setNumberFormat('@');
  }
  // A tab made before 1.16.1 has 31 columns; Show from and Target week are added here the same way.
  if (s_(sh.getRange(1, 32).getValue()) !== TASK_HEAD_[31]) {
    if (sh.getMaxColumns() < TASK_HEAD_.length) sh.insertColumnsAfter(sh.getMaxColumns(), TASK_HEAD_.length - sh.getMaxColumns());
    sh.getRange(1, 32, 1, TASK_HEAD_.length - 31).setValues([TASK_HEAD_.slice(31)]).setFontWeight('bold');
    sh.getRange(1, 32, sh.getMaxRows(), TASK_HEAD_.length - 31).setNumberFormat('@');
  }
  if (last > 1) {
    sh.getRange(2, 1, last - 1, TASK_HEAD_.length).getValues().forEach(function (v, i) {
      var t = taskOf_(v, i + 2);
      if (!t.id) return;
      if (byId[t.id]) { dup.push(t.id); return; }
      byId[t.id] = t; list.push(t);
    });
  }
  return { sh: sh, list: list, byId: byId, last: Math.max(last, 1), dup: dup };
}
/** Writes the touched tasks back: changed rows in place, new rows appended. Rows are found by ID, so sorting the tab is harmless. */
function writeTasks_(state, touched) {
  var fresh = [];
  Object.keys(touched).forEach(function (id) {
    var t = state.byId[id];
    if (!t) return;
    if (t._row) state.sh.getRange(t._row, 1, 1, TASK_HEAD_.length).setValues([rowOf_(t)]);
    else fresh.push(t);
  });
  if (fresh.length) {
    ensureRows_(state.sh, state.last + fresh.length);
    state.sh.getRange(state.last + 1, 1, fresh.length, TASK_HEAD_.length).setValues(fresh.map(rowOf_));
    fresh.forEach(function (t, i) { t._row = state.last + 1 + i; });
    state.last += fresh.length;
  }
}
function text_(v, max) { return String(v == null ? '' : v).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').slice(0, max); }
/** A task from a request, with every field checked. Returns null when it has no usable ID or title. */
function cleanTask_(x) {
  if (!x || !/^[A-Za-z0-9_-]{3,40}$/.test(s_(x.id)) || !s_(x.t)) return null;
  var status = pick_(x.status, STATUSES_, 'Open').toLowerCase();
  var date = dateOk_(s_(x.date)), time = date ? timeOk_(s_(x.time)) : '';
  return { id: s_(x.id), t: text_(x.t, 300).trim(), status: status, tier: pick_(x.tier, TIERS_, 'Active'), dom: pick_(x.dom, DOMAINS_, 'Personal'), wh: pick_(x.wh, WHERES_, 'Phone'),
    place: text_(x.place, 120).trim(), buy: !!x.buy, wish: x.wish == null ? null : !!x.wish && !!x.buy, label: text_(x.label, 60).trim(), chain: text_(x.chain, 80).trim(), after: /^[A-Za-z0-9_-]{3,40}$/.test(s_(x.after)) ? s_(x.after) : '',
    date: date, time: time, cal: !!x.cal && !!date && !!time, dur: [30, 60, 120].indexOf(Number(x.dur)) >= 0 ? Number(x.dur) : 60, eventId: text_(x.eventId, 200).trim(),
    remId: text_(x.remId, 200).trim(), notes: text_(x.notes, 4000), guessed: !!x.guessed, src: text_(x.src, 20).trim() || 'app', routine: text_(x.routine, 40).trim(),
    created: text_(x.created, 30).trim() || now_(), updated: text_(x.updated, 30).trim() || now_(), doneAt: status === 'open' ? '' : (text_(x.doneAt, 30).trim() || now_()),
    pick: x.pick == null ? null : dateOk_(s_(x.pick)),   // null: an older copy of the app sent no pick, so upsert_ keeps the stored one
    from: x.from == null ? null : dateOk_(s_(x.from)), week: x.week == null ? null : monday_(dateOk_(s_(x.week))) };   // null, as for pick: kept from the row
}
/** True when making `id` wait for `after` would close a loop. */
function loops_(byId, id, after) {
  var seen = {}, cur = after;
  while (cur && !seen[cur]) { if (cur === id) return true; seen[cur] = true; cur = byId[cur] ? byId[cur].after : ''; }
  return false;
}
/** Tasks from a phone: the newer copy of each task wins, by its Updated stamp. */
function upsert_(state, incoming, touched, warn) {
  (incoming || []).forEach(function (x) {
    var t = cleanTask_(x);
    if (!t) { warn.push('A task without an ID or a title was skipped.'); return; }
    var have = state.byId[t.id];
    if (have && have.updated > t.updated) return;
    // Only Order rows write these six; whatever a phone sends for them is dropped.
    ['pos', 'why', 'pair', 'soft', 'lead', 'assessed'].forEach(function (k) { t[k] = have ? have[k] : ''; });
    if (t.pick === null) t.pick = have ? have.pick : '';
    // A copy of the app from before 1.17.0 sends neither Show from nor Target week: the stored ones stay.
    if (t.from === null) t.from = have ? have.from : '';
    if (t.week === null) t.week = have ? have.week : '';
    // A copy of the app from before 1.14.0 sends no wish: a Buy item keeps the list it was on.
    if (t.wish === null) t.wish = !!(have && have.wish) && t.buy;
    if (t.after && (t.after === t.id || loops_(state.byId, t.id, t.after))) { t.after = ''; warn.push('"' + t.t + '" would have waited on itself, so its waits-for link was removed.'); }
    if (have) { t._row = have._row; t.eventId = t.eventId || have.eventId; t.created = have.created || t.created; state.list[state.list.indexOf(have)] = t; }
    else state.list.push(t);
    state.byId[t.id] = t;
    touched[t.id] = true;
  });
}

/* ---------- Inbox and Edits: how the assistant and the owner write without the app ---------- */

function applyInbox_(state, touched, warn) {
  var sh = sheet_('Inbox'), last = sh.getLastRow();
  if (last < 2) return;
  // A sheet set up before 1.3.0 gets the Task ID, Calendar block and Block length columns here, so pasting a newer Code.gs is enough.
  if (sh.getMaxColumns() < INBOX_HEAD_.length) sh.insertColumnsAfter(sh.getMaxColumns(), INBOX_HEAD_.length - sh.getMaxColumns());
  // A sheet set up before 1.16.1 gets Show from and Target week the same way.
  if (s_(sh.getRange(1, 16).getValue()) !== 'Task ID' || s_(sh.getRange(1, 19).getValue()) !== 'Show from') {
    sh.getRange(1, 1, 1, INBOX_HEAD_.length).setValues([INBOX_HEAD_]).setFontWeight('bold');
    sh.getRange(1, 16, sh.getMaxRows(), INBOX_HEAD_.length - 15).setNumberFormat('@');
  }
  var rows = sh.getRange(2, 1, last - 1, INBOX_HEAD_.length).getValues(), made = {}, pending = [];
  rows.forEach(function (v, i) {
    if (!s_(v[1]) || s_(v[14])) return;
    var date = cellDate_(v[10]), stamp = now_(), mins = Number(s_(v[17]));
    var t = { id: newId_(), t: text_(v[1], 300).trim(), status: 'open', tier: pick_(v[2], TIERS_, 'Active'), dom: pick_(v[3], DOMAINS_, 'Personal'), wh: pick_(v[4], WHERES_, 'Phone'),
      place: text_(v[5], 120).trim(), buy: yes_(v[6]) || wishy_(v[6]), wish: wishy_(v[6]), label: text_(v[7], 60).trim(), chain: text_(v[8], 80).trim(), after: '', date: date, time: date ? cellTime_(v[11]) : '',
      cal: false, dur: [30, 60, 120].indexOf(mins) >= 0 ? mins : 60, eventId: '', remId: '', notes: text_(v[12], 4000), guessed: yes_(v[13]) || !s_(v[3]) || !s_(v[4]), src: s_(v[3]) && s_(v[4]) ? 'Claude' : 'Inbox:' + (s_(v[3]) ? '' : 'd') + (s_(v[4]) ? '' : 'w'), routine: '', created: stamp, updated: stamp, doneAt: '', pos: '', why: '', pair: '', soft: '', lead: '', assessed: '', pick: '',
      from: cellDate_(v[18]), week: cellWeek_(v[19]) };
    if (s_(v[18]) && !t.from) warn.push('Inbox: "' + t.t + '" has a Show from that is not YYYY-MM-DD, so it shows at once.');
    if (s_(v[19]) && !t.week) warn.push('Inbox: "' + t.t + '" has a Target week that is not YYYY-MM-DD, so it has none.');
    t.cal = yes_(v[16]) && !!t.date && !!t.time;   // a block needs a day and a time
    while (state.byId[t.id]) t.id = newId_();
    state.byId[t.id] = t; state.list.push(t); touched[t.id] = true;
    made[t.t.toLowerCase()] = t.id;
    pending.push({ t: t, after: s_(v[9]), row: i + 2 });
  });
  // "After" names the step this one waits for: a row of the same batch first, then an open task, by title or by ID.
  pending.forEach(function (p) {
    if (p.after) {
      var key = p.after.toLowerCase(), hit = made[key] || (state.byId[p.after] ? p.after : '');
      if (!hit) state.list.some(function (o) { if (o.status === 'open' && o.t.toLowerCase() === key) { hit = o.id; return true; } return false; });
      if (hit && hit !== p.t.id && !loops_(state.byId, p.t.id, hit)) p.t.after = hit;
      else warn.push('Inbox: "' + p.t.t + '" names "' + p.after + '" to wait for, which was not found.');
    }
    sh.getRange(p.row, 15, 1, 2).setValues([['Done', p.t.id]]);   // the new task's ID, so the next step can address it through Edits
  });
}
function applyEdits_(state, touched, warn) {
  var sh = sheet_('Edits'), last = sh.getLastRow();
  if (last < 2) return;
  sh.getRange(2, 1, last - 1, EDIT_HEAD_.length).getValues().forEach(function (v, i) {
    if ((!s_(v[0]) && !s_(v[1])) || s_(v[3])) return;
    var refuse = function (why) { sh.getRange(i + 2, 4, 1, 2).setValues([['Refused', why]]); };
    if (/^core$/i.test(s_(v[0]))) { var why = coreEdit_(s_(v[1]), s_(v[2])); if (why) return refuse(why); sh.getRange(i + 2, 4, 1, 2).setValues([['Done', '']]); return; }
    var t = state.byId[s_(v[0])], key = EDIT_FIELDS_[pick_(v[1], Object.keys(EDIT_FIELDS_), '')], val = String(v[2] == null ? '' : v[2]);
    if (!t) return refuse('No task has this ID.');
    if (!key) return refuse('Field must be one of: ' + Object.keys(EDIT_FIELDS_).join(', ') + '.');
    var x = s_(val), next;
    switch (key) {
      case 't': if (!x) return refuse('A title cannot be blank.'); next = text_(x, 300); break;
      case 'status': next = pick_(x, STATUSES_, ''); if (!next) return refuse('Status must be Open, Done or Dropped.'); next = next.toLowerCase(); break;
      case 'tier': next = pick_(x, TIERS_, ''); if (!next) return refuse('Tier must be Prio, Active or Archived.'); break;
      case 'dom': next = pick_(x, DOMAINS_, ''); if (!next) return refuse('Domain must be Work, Health, Studies, Admin or Personal.'); break;
      case 'wh': next = pick_(x, WHERES_, ''); if (!next) return refuse('Where must be Phone, Desk, Home or Out.'); break;
      case 'buy': if (x && !yes_(x) && !wishy_(x) && !/^(no|n|false|0)$/i.test(x)) return refuse('Buy must be Yes, Wish or No.'); t.wish = wishy_(x); next = yes_(x) || t.wish; break;
      case 'cal': case 'guessed': next = yes_(x); break;
      case 'date': case 'from': next = v[2] instanceof Date ? ymd_(v[2]) : dateOk_(x); if (x && !next) return refuse('A date is written YYYY-MM-DD.'); break;
      case 'week': next = monday_(v[2] instanceof Date ? ymd_(v[2]) : dateOk_(x)); if (x && !next) return refuse('Target week is the Monday of the week, written YYYY-MM-DD.'); break;
      case 'time': next = v[2] instanceof Date ? hm_(v[2]) : timeOk_(x); if (x && !next) return refuse('A time is written HH:MM.'); break;
      case 'dur': next = Number(x); if ([30, 60, 120].indexOf(next) < 0) return refuse('Block length is 30, 60 or 120 minutes.'); break;
      case 'after':
        next = '';
        if (x) {
          next = state.byId[x] ? x : '';
          if (!next) state.list.some(function (o) { if (o.status === 'open' && o.t.toLowerCase() === x.toLowerCase()) { next = o.id; return true; } return false; });
          if (!next) return refuse('No open task has this ID or title.');
          if (next === t.id || loops_(state.byId, t.id, next)) return refuse('That would make the task wait on itself.');
        }
        break;
      case 'notes': next = text_(val, 4000); break;
      default: next = text_(x, 200);
    }
    t[key] = next;
    if (key === 'status') t.doneAt = next === 'open' ? '' : now_();
    if (key === 'date' && !next) { t.time = ''; t.cal = false; }
    if ((key === 'time' || key === 'cal') && !(t.date && t.time)) t.cal = false;
    if (key === 'dom' || key === 'wh') t.guessed = false;
    t.updated = now_();
    touched[t.id] = true;
    sh.getRange(i + 2, 4, 1, 2).setValues([['Done', '']]);
  });
}

/**
 * An Edits row whose Task ID is Core ticks or unticks an item of today's core, so a "done" said in a chat reaches the sheet like a tick in the app.
 * Field is Tick or Untick; New value is the item as Settings lists it (with or without its " @ Place"), or its code (c0, a0).
 * The tick joins today's ticks with a fresh stamp, so the app takes it at its next sync. Returns the reason for a refusal, or ''.
 */
function coreEdit_(field, value) {
  var on = /^tick$/i.test(field), off = /^untick$/i.test(field);
  if (!on && !off) return 'For Core, Field must be Tick or Untick.';
  var set = readSettings_(), x = value.toLowerCase(), code = '', m = /^([ca])([0-9]{1,2})$/.exec(x);
  if (m && +m[2] < (m[1] === 'c' ? set.core.length : set.anytime.length)) code = m[1] + Number(m[2]);
  set.core.forEach(function (c, i) { if (!code && (c.t.toLowerCase() === x || (c.place && (c.t + ' @ ' + c.place).toLowerCase() === x))) code = 'c' + i; });
  set.anytime.forEach(function (a, i) { if (!code && a.toLowerCase() === x) code = 'a' + i; });
  if (!code) return 'No item of the core or of Any time today is called "' + value + '".';
  var row = dayRow_(ymd_(new Date())), ticks = row.v[1] ? row.v[1].split(',') : [], k = ticks.indexOf(code);
  if (on && k < 0) ticks.push(code);
  if (off && k >= 0) ticks.splice(k, 1);
  row.v[1] = ticks.join(','); row.v[5] = now_(); saveDay_(row);
  return '';
}

/**
 * The assistant's ranked order, one row per task in the Order tab. Only these rows write Position, Reason, Pairs with, Soft date, Lead days and Assessed at.
 * A blank cell keeps the stored value and a single hyphen clears it. A bad value refuses the whole row and changes nothing.
 * The row "Outline" names the day's sequence in its Reason cell: task IDs and core codes in the order to do them, after an optional date. Applying a row never changes Updated, so it is not an edit by the owner.
 */
function applyOrder_(state, touched, warn) {
  var sh = tab_('Order', ORDER_HEAD_), last = sh.getLastRow();
  if (last < 2) return;
  sh.getRange(2, 1, last - 1, ORDER_HEAD_.length).getValues().forEach(function (v, i) {
    var id = s_(v[0]);
    if (!id || s_(v[6])) return;
    var finish = function (status, note) { sh.getRange(i + 2, 7, 1, 2).setValues([[status, note]]); };
    var refuse = function (why) { finish('Refused', why); };
    if (id.toLowerCase() === 'outline') {
      // The Reason may open with the date it is for; a code of the core or of Any time today (c0, a1) keeps its place among the task IDs, so the day reads as one sequence.
      var keep = [], seen = {}, words = String(v[2] == null ? '' : v[2]).split(/[\s,]+/).filter(Boolean), date = ymd_(new Date()), set = null;
      if (words.length && dateOk_(words[0])) date = words.shift();
      words.forEach(function (x) {
        var m = /^([ca])([0-9]{1,2})$/i.exec(x), ok = !!state.byId[x];
        if (!ok && m) { set = set || readSettings_(); x = m[1].toLowerCase() + Number(m[2]); ok = +m[2] < (m[1].toLowerCase() === 'c' ? set.core.length : set.anytime.length); }
        if (ok && !seen[x]) { seen[x] = true; keep.push(x); }
      });
      var day = dayRow_(date);
      day.v[4] = keep.join(',');
      saveDay_(day);
      return finish('Done', '');
    }
    var t = state.byId[id];
    if (!t || t.status !== 'open') return refuse('No open task has this ID.');
    var next = { pos: t.pos, why: t.why, pair: t.pair, soft: t.soft, lead: t.lead };
    var pos = s_(v[1]), why = s_(v[2]), pair = s_(v[3]), soft = v[4] instanceof Date ? ymd_(v[4]) : s_(v[4]), lead = s_(v[5]);
    if (pos === '-') next.pos = '';
    else if (pos) {
      var n = Number(pos);
      if (!isFinite(n) || n < 0) return refuse('Position must be a number, 0 or more.');
      next.pos = String(n);
    }
    if (why === '-') next.why = ''; else if (why) next.why = text_(why, 300).trim();
    if (pair === '-') next.pair = ''; else if (pair) next.pair = text_(pair, 120).trim();
    if (soft === '-') next.soft = '';
    else if (soft) { next.soft = dateOk_(soft); if (!next.soft) return refuse('Soft date is written YYYY-MM-DD.'); }
    if (lead === '-') next.lead = '';
    else if (lead) {
      if (!/^\d{1,2}$/.test(lead) || Number(lead) > 60) return refuse('Lead days is a whole number from 0 to 60.');
      next.lead = String(Number(lead));
    }
    if (soft === '-') next.lead = '';   // a lead time means nothing without its date
    Object.keys(next).forEach(function (k) { t[k] = next[k]; });
    t.assessed = now_();
    touched[t.id] = true;
    PropertiesService.getScriptProperties().setProperty('ORDER_MARK', now_());
    finish('Done', '');
  });
}

/* ---------- routines, rules, settings ---------- */

function fillRoutineIds_() {
  var sh = sheet_('Routines'), last = sh.getLastRow();
  if (last < 2) return;
  var rows = sh.getRange(2, 1, last - 1, 2).getValues(), used = {}, n = 0;
  rows.forEach(function (r) { var m = /^R(\d+)$/.exec(s_(r[0])); if (m) { used[s_(r[0])] = true; n = Math.max(n, +m[1]); } });
  rows.forEach(function (r, i) { if (s_(r[1]) && !s_(r[0])) { n++; sh.getRange(i + 2, 1).setValue('R' + n); } });
}
function readRoutines_() {
  fillRoutineIds_();
  var sh = sheet_('Routines'), last = sh.getLastRow(), out = [];
  if (last < 2) return out;
  sh.getRange(2, 1, last - 1, ROUTINE_HEAD_.length).getValues().forEach(function (v, i) {
    if (!s_(v[0]) || !s_(v[1])) return;
    out.push({ id: s_(v[0]), t: s_(v[1]), steps: String(v[2] == null ? '' : v[2]), tier: pick_(v[3], TIERS_, 'Active'), dom: pick_(v[4], DOMAINS_, 'Admin'), wh: pick_(v[5], WHERES_, 'Home'),
      place: s_(v[6]), cadence: /^a/i.test(s_(v[7])) ? 'After' : 'Fixed', every: s_(v[8]), next: cellDate_(v[9]), on: !/^(no|n|off|false|0)$/i.test(s_(v[10])), _row: i + 2 });
  });
  return out;
}
/** The phone moves a routine's Next due when the owner accepts or skips it, or finishes the task it made. */
function saveRoutines_(list, changes) {
  var sh = sheet_('Routines'), byId = {};
  list.forEach(function (r) { byId[r.id] = r; });
  (changes || []).forEach(function (c) {
    var r = byId[s_(c && c.id)], next = dateOk_(s_(c && c.next));
    if (!r || !next) return;
    r.next = next;
    sh.getRange(r._row, 10).setValue(next);
  });
}
function readRules_() {
  // Rows with a Match are the guesser's words and travel apart (`words`), so a page that predates them never reads them as rules.
  var sh = sheet_('Rules'), last = sh.getLastRow(), out = { rules: [], words: [] };
  if (last < 2) return out;
  sh.getRange(2, 1, last - 1, RULE_HEAD_.length).getValues().forEach(function (v, i) {
    var trait = pick_(v[1], RULE_TRAITS_, ''), k = s_(v[0]).toLowerCase(), val = s_(v[2]), m = pick_(v[4], MATCHES_, '');
    if (!k || !trait || (s_(v[4]) && !m)) return;   // an unknown Match is skipped, never read as a rule
    if (trait === 'Domain') val = pick_(val, DOMAINS_, '');
    if (trait === 'Where') val = pick_(val, WHERES_, '');
    if (trait === 'Buy') val = yes_(val) ? 'Yes' : 'No';
    if (!val) return;
    if (m) out.words.push({ k: k, trait: trait, value: val, m: m });
    else out.rules.push({ k: k, trait: trait, value: val, _row: i + 2 });
  });
  return out;
}
/** A correction made on a phone becomes a rule, so the same title is guessed right next time. The newest value for a keyword and trait wins. */
function saveRules_(have, fresh) {
  var sh = sheet_('Rules'), last = Math.max(sh.getLastRow(), 1);
  (fresh || []).forEach(function (x) {
    var k = text_(x && x.k, 120).trim().toLowerCase(), trait = pick_(x && x.trait, RULE_TRAITS_, ''), val = s_(x && x.value);
    if (!k || !trait) return;
    val = trait === 'Domain' ? pick_(val, DOMAINS_, '') : trait === 'Where' ? pick_(val, WHERES_, '') : (yes_(val) ? 'Yes' : 'No');
    if (!val) return;
    var hit = null;
    have.forEach(function (r) { if (r.k === k && r.trait === trait) hit = r; });
    if (hit) { if (hit.value !== val) { hit.value = val; sh.getRange(hit._row, 3).setValue(val); } return; }
    last++;
    ensureRows_(sh, last);
    sh.getRange(last, 1, 1, 4).setValues([[k, trait, val, 'correction']]);
    have.push({ k: k, trait: trait, value: val, _row: last });
  });
}
function readSettings_() {
  var sh = sheet_('Settings'), last = sh.getLastRow(), map = {};
  if (last > 1) sh.getRange(2, 1, last - 1, 2).getValues().forEach(function (v) { map[s_(v[0])] = s_(v[1]); });
  var n = function (name, d) { var x = Number(map[name]); return x > 0 ? Math.round(x) : d; };
  var list = function (name, max) { return s_(map[name]).split(',').map(s_).filter(function (x) { return x; }).slice(0, max); };
  return { calShow: map['Calendars to show'] || '', calBlock: map['Block calendar'] || '', stale: n('Stale after (days)', 14), prio: n('Prio window (days)', 2),
    history: n('Done history (days)', 90), remList: map['Reminders list'] || 'Reminders', buyList: map['Buy list'] || 'Buy', colors: colors_(map['Block colours']),
    // "Name @ Place" is an outing: the text before the first " @ " and the place after it.
    core: list('Core', 12).map(function (x) { var k = x.indexOf(' @ '); return k < 0 ? { t: x, place: '' } : { t: s_(x.slice(0, k)), place: s_(x.slice(k + 3)) }; }),
    divider: map['Core divider'] || '', anytime: list('Any time today', 6), coreDays: map['Core days'] || 'Daily', top: n('Top section (tasks)', 3) };
}
// "Out=1, Work=2" becomes [['Out', '1'], ['Work', '2']]: Where or Domain names, each with a Google Calendar colour ID. Anything else is skipped.
function colors_(v) {
  var out = [];
  s_(v).split(',').forEach(function (p) {
    var m = /^\s*([A-Za-z]+)\s*=\s*(\d{1,2})\s*$/.exec(p), name = m ? pick_(m[1], WHERES_.concat(DOMAINS_), '') : '';
    if (name && +m[2] >= 1 && +m[2] <= 11) out.push([name, String(+m[2])]);
  });
  return out;
}

/* ---------- calendar ---------- */

function calById_(id) { return id ? CalendarApp.getCalendarById(id) : CalendarApp.getDefaultCalendar(); }
// A block's Google Calendar colour ID: the first name in the Settings row Block colours that is the task's Where or Domain; '' for none.
// The app's row bars use the same rule (colorOf in index.html).
function blockColor_(t, colors) {
  for (var i = 0; i < colors.length; i++) if (colors[i][0] === t.wh || colors[i][0] === t.dom) return colors[i][1];
  return '';
}
function startOf_(t) { var d = t.date.split('-'), h = t.time.split(':'); return new Date(+d[0], +d[1] - 1, +d[2], +h[0], +h[1], 0); }
/**
 * Keeps calendar blocks and tasks in step. A task with Calendar block on, a date and a time owns one event.
 * A task changed in this request is written to its event; otherwise an event moved or deleted in Google Calendar is read back into the task.
 * A finished task keeps its event as a record; a dropped one loses it.
 */
function calendar_(state, touched, warn) {
  var set = readSettings_(), cal = null, tried = false, hues = {};
  set.colors.forEach(function (c) { hues[c[1]] = true; });
  var colorOf = function (t) { return blockColor_(t, set.colors); };
  var theCal = function () { if (!tried) { tried = true; try { cal = calById_(set.calBlock); } catch (err) { cal = null; } if (!cal) warn.push('The block calendar was not found, so calendar blocks were not updated.'); } return cal; };
  state.list.forEach(function (t) {
    var want = t.status === 'open' && t.cal && !!t.date && !!t.time;
    if (!want && !t.eventId) return;
    var done = t.status === 'done';
    if (done && !touched[t.id]) return;
    try {
      var c = theCal();
      if (!c) return;
      var ev = t.eventId ? c.getEventById(t.eventId) : null;
      // A finished task keeps its event as a record, and an edit to its title, day or time still reaches that event.
      if (done) {
        if (ev && t.date && t.time) {
          var ds = startOf_(t), de = new Date(ds.getTime() + (t.dur || 60) * 60000);
          if (ev.getStartTime().getTime() !== ds.getTime() || ev.getEndTime().getTime() !== de.getTime()) ev.setTime(ds, de);
          if (ev.getTitle() !== t.t) ev.setTitle(t.t);
        }
        return;
      }
      var touch = function () { t.updated = now_(); touched[t.id] = true; };
      if (!want) { if (ev) ev.deleteEvent(); t.eventId = ''; touch(); return; }
      var start = startOf_(t), end = new Date(start.getTime() + (t.dur || 60) * 60000);
      if (!ev) {
        if (t.eventId && !touched[t.id]) { t.eventId = ''; t.cal = false; t.date = ''; t.time = ''; touch(); return; }   // deleted in Google Calendar
        var made = c.createEvent(t.t, start, end, { description: 'From Docket' });
        if (colorOf(t)) made.setColor(colorOf(t));
        t.eventId = made.getId(); touch(); return;
      }
      if (touched[t.id]) {
        if (ev.getStartTime().getTime() !== start.getTime() || ev.getEndTime().getTime() !== end.getTime()) ev.setTime(start, end);
        if (ev.getTitle() !== t.t) ev.setTitle(t.t);
        // Traits may have changed. A colour outside the listed IDs was picked by hand in Google Calendar and is kept.
        var hue = ev.getColor(), fit = colorOf(t);
        if (fit && hue !== fit && (!hue || hues[hue])) ev.setColor(fit);
        return;
      }
      if (!ev.getColor() && colorOf(t)) ev.setColor(colorOf(t));   // a block that never got a colour; one picked by hand in Google Calendar is kept
      if (ev.getStartTime().getTime() !== start.getTime() || ev.getEndTime().getTime() !== end.getTime()) {
        var mins = Math.round((ev.getEndTime().getTime() - ev.getStartTime().getTime()) / 60000);
        t.date = ymd_(ev.getStartTime()); t.time = hm_(ev.getStartTime()); t.dur = [30, 60, 120].indexOf(mins) >= 0 ? mins : t.dur; touch();   // moved in Google Calendar
      }
    } catch (err) { warn.push('Calendar block for "' + t.t + '": ' + (err && err.message ? err.message : err)); }
  });
}
/**
 * Changes the owner made to a calendar event in the app: its title, its day and its times. Only the fields that were sent change,
 * and a new start keeps the event's length. Only calendars named in Settings can be changed.
 *
 * A repeating event is changed in one of two ways. scope "one" changes the single occurrence that started on x.od at x.ot.
 * scope "all" renames the whole series, and moves the times of every occurrence when the Google Calendar API advanced service
 * is added to this script (Services in the editor); the day of a whole series is changed in Google Calendar.
 */
function occurrence_(c, id, date, time) {
  var p = date.split('-'), from = new Date(+p[0], +p[1] - 1, +p[2]), hit = null;
  c.getEvents(from, new Date(from.getTime() + 86400000)).some(function (e) {
    if (e.getId() !== id) return false;
    if (!time || e.isAllDayEvent() || hm_(e.getStartTime()) === time) { hit = e; return true; }
    return false;
  });
  return hit;
}
function addDaysYmd_(ymd, n) { var p = ymd.split('-'), d = new Date(Date.UTC(+p[0], +p[1] - 1, +p[2] + n)); return d.toISOString().slice(0, 10); }
function seriesEdit_(calId, ev, x, title, has, warn) {
  var name = ev.getTitle();
  if (has('t') && title && title !== name) ev.getEventSeries().setTitle(title);
  if (has('date')) warn.push('"' + name + '": the day of every occurrence is changed in Google Calendar.');
  if ((!has('time') && !has('end')) || ev.isAllDayEvent()) return;
  if (typeof Calendar === 'undefined' || !Calendar.Events) {
    warn.push('"' + name + '": moving every occurrence needs the Google Calendar API service. In the script editor choose Services, add Google Calendar API, then publish a new version.');
    return;
  }
  var apiCal = calId || 'primary', apiId = ev.getId().split('@')[0], res = Calendar.Events.get(apiCal, apiId);
  if (!res || !res.start || !res.start.dateTime) return;
  var tz = res.start.timeZone || tz_(), s0 = new Date(res.start.dateTime), e0 = new Date(res.end.dateTime);
  var day = Utilities.formatDate(s0, tz, 'yyyy-MM-dd'), mins = Math.round((e0.getTime() - s0.getTime()) / 60000);
  var time = has('time') ? timeOk_(s_(x.time)) : Utilities.formatDate(s0, tz, 'HH:mm'), end = has('end') ? timeOk_(s_(x.end)) : '';
  if (!time) return;
  var m = function (hm) { var q = hm.split(':'); return (+q[0]) * 60 + (+q[1]); }, two = function (n) { return ('0' + n).slice(-2); };
  var endTotal = end && end > time ? m(end) : m(time) + mins, endDay = addDaysYmd_(day, Math.floor(endTotal / 1440)), endMin = endTotal % 1440;
  Calendar.Events.patch({
    start: { dateTime: day + 'T' + time + ':00', timeZone: tz },
    end: { dateTime: endDay + 'T' + two(Math.floor(endMin / 60)) + ':' + two(endMin % 60) + ':00', timeZone: tz }
  }, apiCal, apiId);
}
function applyEvents_(edits, warn) {
  if (!edits || !edits.length) return;
  var set = readSettings_(), allowed = set.calShow ? set.calShow.split(',').map(s_).filter(function (x) { return x; }) : [''];
  edits.slice(0, 50).forEach(function (x) {
    var name = s_(x && x.t) || 'An event';
    try {
      var calId = s_(x.calId), id = s_(x.id), od = dateOk_(s_(x.od)), ot = timeOk_(s_(x.ot)), has = function (k) { return x[k] != null; };
      var c = allowed.indexOf(calId) >= 0 ? calById_(calId) : null;
      var ev = c ? ((od && occurrence_(c, id, od, ot)) || c.getEventById(id)) : null;
      if (!ev) { warn.push('"' + name + '" was not found on a calendar shown in Docket, so it was not changed.'); return; }
      var title = text_(x.t, 300).trim();
      if (ev.isRecurringEvent()) {
        if (!od) { warn.push('"' + ev.getTitle() + '" repeats; update the app to change it from here.'); return; }
        if (s_(x.scope) === 'all') { seriesEdit_(calId, ev, x, title, has, warn); return; }
      }
      if (has('t') && title && title !== ev.getTitle()) ev.setTitle(title);
      if (!has('date') && !has('time') && !has('end')) return;
      var all = ev.isAllDayEvent();
      var date = has('date') ? dateOk_(s_(x.date)) : ymd_(all ? ev.getAllDayStartDate() : ev.getStartTime());
      var time = has('time') ? timeOk_(s_(x.time)) : (all ? '' : hm_(ev.getStartTime()));
      if (!date) return;
      if (!time) { var p = date.split('-'); ev.setAllDayDate(new Date(+p[0], +p[1] - 1, +p[2])); return; }
      var a = startOf_({ date: date, time: time }), mins = all ? 60 : Math.round((ev.getEndTime().getTime() - ev.getStartTime().getTime()) / 60000);
      var b = new Date(a.getTime() + mins * 60000), end = has('end') ? timeOk_(s_(x.end)) : '';
      if (end && end > time) b = startOf_({ date: date, time: end });
      ev.setTime(a, b);
    } catch (err) { warn.push('Event "' + name + '": ' + (err && err.message ? err.message : err)); }
  });
}
/**
 * The tasks a calendar event stands for: a line "Docket: <ID>, <ID>" in its description links them, so the event is one more view of those tasks
 * and ticking it in the app closes them. IDs that name no task are left out.
 */
function linked_(ev, byId) {
  var text = String((ev.getDescription && ev.getDescription()) || '').replace(/<br\s*\/?>|<\/(p|div|li)>/gi, '\n').replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ');
  var m = /(^|\n)\s*Docket:\s*([^\n]*)/i.exec(text), out = [];
  if (m) m[2].split(/[\s,;]+/).forEach(function (x) { if (x && byId[x] && out.indexOf(x) < 0 && out.length < 20) out.push(x); });
  return out;
}
/** Events of the next seven days from the calendars in Settings, without the ones that are a task's own block. */
function events_(state, warn) {
  var set = readSettings_(), out = [], own = {};
  state.list.forEach(function (t) { if (t.eventId) own[t.eventId] = true; });
  var from = new Date(); from.setHours(0, 0, 0, 0);
  var to = new Date(from.getTime() + 7 * 86400000);
  var ids = set.calShow ? set.calShow.split(',').map(s_).filter(function (x) { return x; }) : [''];
  ids.forEach(function (id) {
    try {
      var c = calById_(id);
      if (!c) { out.failed = true; warn.push('Calendar "' + id + '" was not found.'); return; }
      c.getEvents(from, to).forEach(function (ev) {
        if (own[ev.getId()]) return;
        var all = ev.isAllDayEvent();
        out.push({ id: ev.getId(), calId: id, tasks: linked_(ev, state.byId), t: ev.getTitle(), date: ymd_(all ? ev.getAllDayStartDate() : ev.getStartTime()), time: all ? '' : hm_(ev.getStartTime()), end: all ? '' : hm_(ev.getEndTime()), cal: c.getName(), rec: !!ev.isRecurringEvent(), color: ev.getColor() || '', loc: text_(ev.getLocation(), 200).trim(), made: ev.getDateCreated() ? ev.getDateCreated().toISOString() : '' });
      });
    } catch (err) { out.failed = true; warn.push('Calendar "' + (id || 'main') + '": ' + (err && err.message ? err.message : err)); }
  });
  out.sort(function (a, b) { return (a.date + ' ' + (a.time || '00:00')) < (b.date + ' ' + (b.time || '00:00')) ? -1 : 1; });
  return out;
}

/* ---------- Browse and Index: copies of the open tasks ---------- */

// The open task that `t` waits for, following the chain past finished steps; null when nothing open is in the way.
function waiter_(list) {
  var byId = {};
  list.forEach(function (t) { byId[t.id] = t; });
  return function (t) { var seen = {}, cur = byId[t.after]; while (cur && !seen[cur.id]) { if (cur.status === 'open') return cur; seen[cur.id] = true; cur = byId[cur.after]; } return null; };
}
// A script-written tab with an older head gets the current one when it is rewritten.
function head_(sh, head) {
  if (sh.getRange(1, 1, 1, head.length).getValues()[0].map(s_).join('|') === head.join('|')) return;
  if (sh.getMaxColumns() < head.length) sh.insertColumnsAfter(sh.getMaxColumns(), head.length - sh.getMaxColumns());
  sh.getRange(1, 1, 1, head.length).setValues([head]).setFontWeight('bold');
  sh.getRange(1, 1, sh.getMaxRows(), head.length).setNumberFormat('@');
}
// Replaces rows 2 onward of a script-written tab.
function fill_(sh, width, rows) {
  var last = sh.getLastRow();
  if (last > 1) sh.getRange(2, 1, last - 1, width).clearContent();
  if (rows.length) { ensureRows_(sh, rows.length + 1); sh.getRange(2, 1, rows.length, width).setValues(rows); }
}
function writeBrowse_(list) {
  var sh = tab_('Browse', BROWSE_HEAD_), set = readSettings_(), waits = waiter_(list);
  var limit = ymd_(new Date(new Date().getTime() + set.prio * 86400000));
  var rows = list.filter(function (t) { return t.status === 'open'; }).map(function (t) {
    var w = waits(t), shown = t.date && t.date <= limit ? 'Prio' : t.tier;
    return [t.id, t.t, shown, t.tier, t.dom, t.wh, t.wh === 'Phone' || t.wh === 'Desk' ? 'Online' : 'Physical', t.place, buyCell_(t), t.label, t.chain, w ? w.t : '', w ? 'Waiting' : 'Yes',
      t.date, t.time, flag_(t.cal), t.notes, flag_(t.guessed), t.src, t.created, t.updated, t.from, t.week];
  });
  head_(sh, BROWSE_HEAD_);
  fill_(sh, BROWSE_HEAD_.length, rows);
}
/** What the assistant reads: open tasks in its own order, without notes. Placed tasks come first by Position; the rest follow, oldest first. Wish items are never planned, so they stay out. */
function writeIndex_(list) {
  var sh = tab_('Index', INDEX_HEAD_), waits = waiter_(list);
  head_(sh, INDEX_HEAD_);
  var open = list.filter(function (t) { return t.status === 'open' && !t.wish; }).sort(function (a, b) {
    var pa = a.pos !== '', pb = b.pos !== '';
    if (pa !== pb) return pa ? -1 : 1;
    if (pa && Number(a.pos) !== Number(b.pos)) return Number(a.pos) - Number(b.pos);
    return a.created < b.created ? -1 : a.created > b.created ? 1 : 0;
  });
  fill_(sh, INDEX_HEAD_.length, open.map(function (t) {
    return [t.id, t.t, t.tier, t.dom, t.wh, t.place, buyCell_(t), t.label, waits(t) ? 'Waiting' : 'Yes', t.date, t.time, t.pos, t.pair, t.soft, t.lead, t.assessed, t.from, t.week];
  }));
}

/* ---------- Events, Changes and Day: what the assistant reads about the week ---------- */

/**
 * Keeps the Events tab as a snapshot of the next seven days and marks what changed since the last run: Added, Moved (with Was) or Cancelled.
 * An event is Cancelled only when it is gone: one moved past the seven days keeps its row under its new day, and one day of a repeating event
 * moved to another day shown is Moved there. The first fill marks nothing. Rows dated before today are dropped. A run where a calendar could not be read cancels nothing.
 */
function trackEvents_(events) {
  var sh = tab_('Events', EVENT_HEAD_), last = sh.getLastRow(), today = ymd_(new Date()), stamp = now_(), byKey = {}, old = [];
  if (last > 1) sh.getRange(2, 1, last - 1, EVENT_HEAD_.length).getValues().forEach(function (v) {
    if (!s_(v[0])) return;
    var r = { key: s_(v[0]), t: s_(v[1]), date: cellDate_(v[2]), time: s_(v[3]), end: s_(v[4]), cal: s_(v[5]), loc: s_(v[6]), change: s_(v[7]), at: s_(v[8]), was: s_(v[9]) };
    byKey[r.key] = r; old.push(r);
  });
  // An event that only rolled into the window is not a change: it is Added only when it was made after the previous run.
  var props = PropertiesService.getScriptProperties(), prev = props.getProperty('EVENTS_SEEN') || '';
  var first = !old.length || !prev, rows = [], seen = {}, covered = prev ? ymd_(new Date(new Date(prev).getTime() + 6 * 86400000)) : '';
  events.forEach(function (ev) {
    var key = ev.rec ? ev.id + '|' + ev.date : ev.id;
    if (seen[key]) return;
    seen[key] = true;
    var had = byKey[key], r = { key: key, t: ev.t, date: ev.date, time: ev.time, end: ev.end, cal: ev.cal, loc: ev.loc || '', change: '', at: '', was: '' };
    if (!first) {
      if (!had && !(ev.made > prev)) { r.change = ''; }
      else if (!had || had.change === 'Cancelled') { r.change = 'Added'; r.at = stamp; }   // a cancelled event that came back counts as added again
      else if (had.t !== r.t || had.date !== r.date || had.time !== r.time || had.end !== r.end) { r.change = 'Moved'; r.at = stamp; r.was = had.date + ' ' + had.time + '-' + had.end + ' ' + had.t; }
      else { r.change = had.change; r.at = had.at; r.was = had.was; }
    }
    rows.push(r);
  });
  old.forEach(function (had) {
    if (seen[had.key] || had.date < today) return;
    if (!events.failed && had.change !== 'Cancelled') {
      var bar = had.key.indexOf('|'), was = had.date + ' ' + had.time + '-' + had.end + ' ' + had.t;
      if (bar > 0) {
        // The day it went to: one of the same event that was not listed before, among the days the previous run already covered.
        var to = rows.filter(function (r) { return r.key.indexOf(had.key.slice(0, bar + 1)) === 0 && !byKey[r.key] && !r.was && r.date <= covered; })[0];
        if (to) { to.change = 'Moved'; to.at = stamp; to.was = was; return; }
      } else {
        var now = later_(had.key);
        if (now) {
          if (now.date !== had.date || now.time !== had.time || now.end !== had.end || now.t !== had.t) { ['t', 'date', 'time', 'end'].forEach(function (k) { had[k] = now[k]; }); had.change = 'Moved'; had.at = stamp; had.was = was; }
          rows.push(had);
          return;
        }
      }
      had.change = 'Cancelled'; had.at = stamp;
    }
    rows.push(had);
  });
  rows.sort(function (a, b) { var x = a.date + ' ' + (a.time || '00:00') + ' ' + a.key, y = b.date + ' ' + (b.time || '00:00') + ' ' + b.key; return x < y ? -1 : x > y ? 1 : 0; });
  fill_(sh, EVENT_HEAD_.length, rows.map(function (r) { return [r.key, r.t, r.date, r.time, r.end, r.cal, r.loc, r.change, r.at, r.was]; }));
  if (!events.failed) props.setProperty('EVENTS_SEEN', stamp);
}
/** An event that is not among the next seven days but still ahead, read from the calendars in Settings by its ID; null when it is gone or past. */
function later_(id) {
  var set = readSettings_(), ids = set.calShow ? set.calShow.split(',').map(s_).filter(function (x) { return x; }) : [''], out = null;
  ids.forEach(function (c) {
    if (out) return;
    try {
      var ev = calById_(c).getEventById(id), all = ev && ev.isAllDayEvent(), date = ev ? ymd_(all ? ev.getAllDayStartDate() : ev.getStartTime()) : '';
      if (date > ymd_(new Date(new Date().getTime() + 6 * 86400000))) out = { t: ev.getTitle(), date: date, time: all ? '' : hm_(ev.getStartTime()), end: all ? '' : hm_(ev.getEndTime()) };
    } catch (err) { /* a calendar without this event */ }
  });
  return out;
}
/** What happened since the assistant last saved an order (script property ORDER_MARK), for it to read. Rewritten on every sync and tick. */
function writeChanges_(list) {
  var sh = tab_('Changes', CHANGE_HEAD_), ev = tab_('Events', EVENT_HEAD_), mark = PropertiesService.getScriptProperties().getProperty('ORDER_MARK') || '';
  var byId = {}, waits = waiter_(list), made = { New: [], Edited: [], Unblocked: [], Closed: [], Events: [] }, today = ymd_(new Date());
  list.forEach(function (t) { byId[t.id] = t; });
  var row = function (kind, t, when) { var w = waits(t); return [kind, t.id, t.t, t.tier, t.dom, t.wh, t.place, t.label, w ? w.t : '', t.date, t.notes, when]; };
  list.forEach(function (t) {
    if (t.status === 'open' && t.wish) return;   // a wish item waits for the owner, not for the assistant
    if (t.status === 'open') {
      var prev = byId[t.after];
      if (!t.assessed) made.New.push(row('New', t, t.updated));
      else if (t.updated > t.assessed) made.Edited.push(row('Edited', t, t.updated));
      else if (prev && prev.status !== 'open' && prev.doneAt > t.assessed) made.Unblocked.push(row('Unblocked', t, t.updated));
      // A task held back by Show from comes back on that date by itself; it is Unblocked when it was last ranked before it came back.
      else if (t.from && t.from <= today && !isNaN(Date.parse(t.assessed)) && t.from > ymd_(new Date(t.assessed))) made.Unblocked.push(row('Unblocked', t, t.from));
    } else if (mark && t.doneAt > mark) made.Closed.push(row('Closed', t, t.doneAt));
  });
  var last = ev.getLastRow();
  if (last > 1) ev.getRange(2, 1, last - 1, EVENT_HEAD_.length).getValues().forEach(function (v) {
    var change = s_(v[7]), at = s_(v[8]);
    if (!s_(v[0]) || !change || (mark && at <= mark)) return;
    var notes = (s_(v[3]) ? s_(v[3]) + '-' + s_(v[4]) : 'all day') + ', ' + s_(v[5]) + (change === 'Moved' ? ', was ' + s_(v[9]) : '');
    made.Events.push(['Event ' + change.toLowerCase(), s_(v[0]), s_(v[1]), '', '', '', '', '', '', cellDate_(v[2]), notes, at]);
  });
  fill_(sh, CHANGE_HEAD_.length, made.New.concat(made.Edited, made.Unblocked, made.Closed, made.Events));
}
// The Day row for a date, made when missing. `v` holds its six cells as text; saveDay_ writes them back.
function dayRow_(date) {
  var sh = tab_('Day', DAY_HEAD_), last = sh.getLastRow(), r = 0, fresh = false;
  if (last > 1) sh.getRange(2, 1, last - 1, 1).getValues().some(function (v, i) { if (cellDate_(v[0]) === date) { r = i + 2; return true; } return false; });
  if (!r) { r = Math.max(last, 1) + 1; ensureRows_(sh, r); sh.getRange(r, 1, 1, DAY_HEAD_.length).setValues([[date, '', '', '', '', '']]); fresh = true; }
  return { sh: sh, r: r, fresh: fresh, v: sh.getRange(r, 1, 1, DAY_HEAD_.length).getValues()[0].map(s_) };
}
function saveDay_(d) { d.sh.getRange(d.r, 1, 1, DAY_HEAD_.length).setValues([d.v]); }
/**
 * The phone's ticks for a date replace the row's when their stamp is the latest seen; older ones only add ticks. Today's row also lists the tasks picked for today and those finished today.
 * Returns today's row as the sync reply carries it.
 */
function dayStep_(incoming, state) {
  var today = ymd_(new Date()), date = incoming ? dateOk_(s_(incoming.date)) : '';
  if (date) {
    var ticks = [], stamp = text_(incoming.stamp, 30).trim(), row = dayRow_(date);
    (Array.isArray(incoming.ticks) ? incoming.ticks : []).forEach(function (x) { x = s_(x); if (/^[a-z][0-9]{1,2}$/.test(x) && ticks.indexOf(x) < 0 && ticks.length < 20) ticks.push(x); });
    if (row.fresh || stamp > row.v[5]) { row.v[1] = ticks.join(','); row.v[5] = stamp; saveDay_(row); }
    else {
      // Older than what the sheet holds (a tick sent through the Edits tab, or another device): its ticks join the row and unticks wait for a newer stamp.
      var have = row.v[1] ? row.v[1].split(',') : [], add = ticks.filter(function (x) { return have.indexOf(x) < 0; });
      if (add.length) { row.v[1] = have.concat(add).join(','); saveDay_(row); }
    }
  }
  var day = dayRow_(today), picked = [], finished = [];
  state.list.forEach(function (t) {
    if (t.pick === today) picked.push(t.id);
    if (t.status === 'done' && t.doneAt && ymd_(new Date(t.doneAt)) === today) finished.push(t.id);
  });
  if (day.v[2] !== picked.join(',') || day.v[3] !== finished.join(',')) { day.v[2] = picked.join(','); day.v[3] = finished.join(','); saveDay_(day); }
  return { date: today, ticks: day.v[1] ? day.v[1].split(',') : [], stamp: day.v[5], named: day.v[4] ? day.v[4].split(',') : [] };
}

/**
 * The owner's own order for a day, dragged on a device, so it follows him to his other devices. It is kept in the script's properties, outside the sheet's cells,
 * by date, for yesterday, today and tomorrow of this script's clock only (devices near midnight or in another time zone may be a day apart); older dates are dropped.
 * Each request works on its own date alone, list by list: each list (due, core, any, next, fits, home) carries its own stamp, a later stamp replaces that list,
 * an earlier one is ignored, a list the request does not name is kept, and null ids mean the list went back to no order of its own.
 * A stamp must be an ISO time in UTC no more than a day ahead of this clock. When the stored value would grow past one property, the oldest other date goes first;
 * a list that cannot fit even then is refused. It never touches a task or the saved order.
 * Returns the order for the request's date (today when it names none), and in `seen` the stamp of every list processed against that date, whatever became of it.
 */
var STAMP_ = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
function orderStep_(incoming) {
  var props = PropertiesService.getScriptProperties(), today = ymd_(new Date()), lo = addDaysYmd_(today, -1), hi = addDaysYmd_(today, 1), raw = null, dates = {}, seen = {};
  var name = /^[a-z]{1,12}$/, bytes = function (o) { return unescape(encodeURIComponent(JSON.stringify(o))).length; }, MAX = 8500;
  try { raw = JSON.parse(props.getProperty('DAY_ORDER') || 'null'); } catch (err) { raw = null; }
  // The stored value is { dates: { yyyy-mm-dd: { lists } } }; a value from one date alone, { date, lists }, reads as that date's entry.
  var stored = {};
  if (raw && typeof raw === 'object') { if (raw.dates && typeof raw.dates === 'object') stored = raw.dates; else if (dateOk_(s_(raw.date))) stored[s_(raw.date)] = raw; }
  Object.keys(stored).forEach(function (d) {
    var e = stored[d], lists = {};
    if (!dateOk_(d) || d < lo || d > hi || !e || !e.lists || typeof e.lists !== 'object') return;
    Object.keys(e.lists).forEach(function (k) { var x = e.lists[k]; if (name.test(k) && x && typeof x === 'object' && STAMP_.test(s_(x.stamp)) && (x.ids === null || Array.isArray(x.ids))) lists[k] = { stamp: s_(x.stamp), ids: x.ids }; });
    dates[d] = { lists: lists };
  });
  var asked = incoming && typeof incoming === 'object' ? dateOk_(s_(incoming.date)) : '', date = asked || today;
  var src = asked && incoming.lists && typeof incoming.lists === 'object' && !Array.isArray(incoming.lists) ? incoming.lists : {};
  var limit = new Date().getTime() + 86400000, changed = false, day = { lists: {} };
  if (date >= lo && date <= hi) {
    day = dates[date] || { lists: {} };
    Object.keys(src).slice(0, 12).forEach(function (k) {
      var x = src[k], stamp = x && typeof x === 'object' ? text_(x.stamp, 30) : '';
      if (!name.test(k)) return;
      seen[k] = stamp;
      if (!STAMP_.test(stamp) || !(Date.parse(stamp) <= limit) || (x.ids !== null && !Array.isArray(x.ids))) return;
      var was = day.lists[k];
      if (was && !(stamp > was.stamp)) return;
      day.lists[k] = { stamp: stamp, ids: x.ids === null ? null : x.ids.slice(0, 300).map(function (y) { return text_(y, 120); }) };
      var alone = {}; alone[date] = day;
      // A list that cannot fit even with this date alone stays on its device; otherwise the oldest other dates make room.
      if (bytes({ dates: alone }) > MAX) { if (was) day.lists[k] = was; else delete day.lists[k]; return; }
      dates[date] = day;
      var others = Object.keys(dates).filter(function (d) { return d !== date; }).sort();
      while (bytes({ dates: dates }) > MAX && others.length) delete dates[others.shift()];
      changed = true;
    });
  }
  if (changed || (raw && JSON.stringify(raw) !== JSON.stringify({ dates: dates }))) props.setProperty('DAY_ORDER', JSON.stringify({ dates: dates }));
  return { date: date, lists: day.lists, seen: seen };
}

/* ---------- sync ---------- */

/**
 * One request does everything: it applies Inbox, Edits and Order, takes the phone's changed tasks (the newer copy of a task wins),
 * moves routines, saves new rules, reconciles calendar blocks, records the day and the owner's order for it, refreshes Index, Events and Changes,
 * and answers with the whole current state.
 */
function sync_(body) {
  var warn = [], state = readTasks_(), touched = {};
  state.dup.forEach(function (id) { warn.push('Task ID ' + id + ' appears on more than one row; the first row is used.'); });
  applyInbox_(state, touched, warn);
  applyEdits_(state, touched, warn);
  applyOrder_(state, touched, warn);
  upsert_(state, body.tasks, touched, warn);
  var routines = readRoutines_();
  saveRoutines_(routines, body.routines);
  var rules = readRules_();
  saveRules_(rules.rules, body.rules);
  calendar_(state, touched, warn);
  applyEvents_(body.events, warn);
  var day = dayStep_(body.day, state);
  var order;
  // The order is a convenience: a fault in it must not cost the rest of the sync, whose reply then carries no order.
  try { order = orderStep_(body.order); } catch (err) { order = undefined; }
  if (Object.keys(touched).length) { writeTasks_(state, touched); writeBrowse_(state.list); writeIndex_(state.list); }
  var events = events_(state, warn);
  trackEvents_(events);
  writeChanges_(state.list);
  var set = readSettings_();
  var cut = new Date(new Date().getTime() - set.history * 86400000).toISOString();
  var strip = function (o) { var c = {}; Object.keys(o).forEach(function (k) { if (k.charAt(0) !== '_') c[k] = o[k]; }); return c; };
  return {
    version: VERSION_, now: now_(), today: ymd_(new Date()),
    tasks: state.list.filter(function (t) { return t.status === 'open' || (t.doneAt || t.updated) >= cut; }).map(strip),
    routines: routines.map(strip), rules: rules.rules.map(strip), words: rules.words, settings: set, events: events, day: day, order: order, warn: warn
  };
}
