// Tests apps-script/Code.gs through the in-memory fake of Google's services. Run: node test/backend.test.js
const vm = require('vm');
const { load } = require('./mock-backend.js');

let fails = 0, count = 0;
function ok(cond, msg) { count++; if (!cond) { fails++; console.log('FAIL: ' + msg); } }
function eq(a, b, msg) { ok(JSON.stringify(a) === JSON.stringify(b), msg + ' (got ' + JSON.stringify(a) + ', wanted ' + JSON.stringify(b) + ')'); }

function post(sb, body) { sb.__e = { postData: { contents: JSON.stringify(body) } }; return JSON.parse(vm.runInContext('doPost(__e)', sb).text); }
function sync(sb, extra) { const r = post(sb, Object.assign({ key: sb.props.KEY, action: 'sync' }, extra || {})); if (!r.ok) throw new Error(r.error); return r.data; }
const tab = (sb, n) => sb.sheets.find(s => s.name === n);
const stamp = (min) => new Date(Date.now() + (min || 0) * 60000).toISOString();
const task = (id, t, more) => Object.assign({ id, t, status: 'open', tier: 'Active', dom: 'Personal', wh: 'Phone', created: stamp(-5), updated: stamp() }, more || {});
const pad = n => String(n).padStart(2, '0');
const localDay = (d) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const today = localDay(new Date());

// 1 setup
{
  const sb = load();
  eq(sb.sheets.map(s => s.name).filter(n => n !== 'Sheet1'), ['Tasks', 'Routines', 'Rules', 'Inbox', 'Edits', 'Settings', 'Browse', 'Order', 'Index', 'Changes', 'Events', 'Day', 'Method'], 'setup makes the thirteen tabs');
  ok(/^[0-9a-f]{32}$/.test(sb.props.KEY), 'setup makes a key');
  eq(sb.triggers.map(t => [t.fn, t.every]), [['tick', 10]], 'setup starts the ten-minute timer');
  eq(tab(sb, 'Settings').rowsOf().length, 13, 'Settings has its thirteen rows');
  const key = sb.props.KEY;
  tab(sb, 'Settings').getRange(4, 2).setValue('21');
  vm.runInContext('setup()', sb);
  ok(sb.props.KEY === key && sb.triggers.length === 1 && tab(sb, 'Settings').rowsOf().length === 13, 'running setup again keeps the key, one timer and the settings');
  eq(sync(sb).settings.stale, 21, 'a setting typed in the sheet is read');
  sb.ss.id = 'a-copy';
  vm.runInContext('setup()', sb);
  ok(sb.props.KEY !== key, 'a copied sheet gets a key of its own');
  ok(tab(sb, 'Tasks').protections.length === 1 && tab(sb, 'Tasks').protections[0].warn, 'Tasks carries one warning-only protection');
}

// 2 key
{
  const sb = load();
  const r = post(sb, { key: 'nope', action: 'sync' });
  ok(!r.ok && r.auth === true, 'a wrong key is refused');
  ok(post(sb, { key: sb.props.KEY, action: 'ping' }).data.version === sb.VERSION_, 'ping answers with the version');
  ok(!post(sb, { key: sb.props.KEY, action: 'nothing' }).ok, 'an unknown action is refused');
}

// 3 tasks travel between devices; the newer copy wins; rows are found by ID
{
  const sb = load();
  let d = sync(sb, { tasks: [task('Ta1', '=Item A', { buy: true, wh: 'Out', place: '-Place A', notes: '+Note A' }), task('Ta2', 'Task A')] });
  eq(d.tasks.map(t => t.t), ['=Item A', 'Task A'], 'both tasks come back, text starting with = kept as typed');
  eq(tab(sb, 'Tasks').rowsOf()[0].slice(0, 8), ['Ta1', '=Item A', 'Open', 'Active', 'Personal', 'Out', '-Place A', 'Yes'], 'the row is written in readable words');
  ok(sync(sb).tasks.length === 2, 'a second device receives them');
  d = sync(sb, { tasks: [task('Ta2', 'Task B', { updated: stamp(-60) })] });
  eq(d.tasks.find(t => t.id === 'Ta2').t, 'Task A', 'an older copy does not overwrite a newer one');
  d = sync(sb, { tasks: [task('Ta2', 'Task B', { updated: stamp(1) })] });
  eq(d.tasks.find(t => t.id === 'Ta2').t, 'Task B', 'a newer copy wins');
  const sh = tab(sb, 'Tasks'); sh.putRows(sh.rowsOf().reverse());
  sync(sb, { tasks: [task('Ta1', 'Item B', { buy: true, updated: stamp(2) })] });
  eq(sh.rowsOf().map(r => r[1]), ['Task B', 'Item B'], 'after the owner sorts the tab, the right row is still updated');
  d = sync(sb, { tasks: [{ id: '', t: 'Task Z' }, { id: 'Ta9', t: '   ' }] });
  ok(d.tasks.length === 2 && d.warn.length === 2, 'tasks without an ID or a title are skipped with a warning');
  d = sync(sb, { tasks: [task('Ta3', 'Task C', { tier: 'Urgent', dom: 'Play', wh: 'Moon', date: '21/11/2026', time: '9am', dur: 45 })] });
  const t3 = d.tasks.find(t => t.id === 'Ta3');
  eq([t3.tier, t3.dom, t3.wh, t3.date, t3.time, t3.dur], ['Active', 'Personal', 'Phone', '', '', 60], 'values outside the lists fall back to defaults');
}

// 4 waits-for loops are refused
{
  const sb = load();
  sync(sb, { tasks: [task('Ta1', 'Task A'), task('Ta2', 'Task B', { after: 'Ta1' })] });
  const d = sync(sb, { tasks: [task('Ta1', 'Task A', { after: 'Ta2', updated: stamp(1) })] });
  ok(d.tasks.find(t => t.id === 'Ta1').after === '' && /waited on itself/.test(d.warn.join(' ')), 'a link that closes a loop is removed and reported');
}

// 5 Inbox: the assistant adds tasks and chains
{
  const sb = load();
  sync(sb, { tasks: [task('Ta1', 'Task A')] });
  tab(sb, 'Inbox').append([
    [stamp(), 'Task B', 'Active', 'Admin', 'Out', 'Place A', '', '', 'Chain A', 'Task A', '', '', 'Note A', '', ''],
    [stamp(), 'Task C', '', 'Admin', 'Home', '', '', '', 'Chain A', 'Task B', '2026-12-01', '09:30', '', '', ''],
    [stamp(), 'Task D', '', '', '', '', 'yes', 'Label A', '', 'Task Z', '', '', '', '', ''],
    [stamp(), 'Task E', '', '', '', '', '', '', '', '', '', '', '', '', 'Dismissed'],
  ]);
  const d = sync(sb);
  const by = t => d.tasks.find(x => x.t === t);
  eq(d.tasks.length, 4, 'three waiting Inbox rows become tasks; a row with a Status is left alone');
  ok(by('Task B').after === 'Ta1' && by('Task C').after === by('Task B').id, 'After links a row to an open task and to a row of the same batch');
  eq([by('Task C').date, by('Task C').time, by('Task B').place, by('Task B').src], ['2026-12-01', '09:30', 'Place A', 'Claude'], 'date, time, place and source are kept');
  ok(by('Task D').guessed && by('Task D').buy && !by('Task B').guessed, 'a row without Domain or Where is marked as guessed');
  ok(/Task Z/.test(d.warn.join(' ')), 'an After that matches nothing is reported');
  eq(tab(sb, 'Inbox').rowsOf().map(r => r[14]), ['Done', 'Done', 'Done', 'Dismissed'], 'applied rows are marked Done');
  ok(sync(sb).tasks.length === 4, 'the rows are not applied twice');
  tab(sb, 'Inbox').append([[stamp(), 'Task F', '', 'Work', 'Desk']]);
  vm.runInContext('tick()', sb);
  ok(tab(sb, 'Tasks').rowsOf().some(r => r[1] === 'Task F'), 'the timer applies the Inbox without a phone');
}

// 6 Edits: changes by task ID
{
  const sb = load();
  sync(sb, { tasks: [task('Ta1', 'Task A', { guessed: true }), task('Ta2', 'Task B')] });
  tab(sb, 'Edits').append([
    ['Ta1', 'Where', 'desk', '', ''], ['Ta1', 'Due date', '2026-12-05', '', ''], ['Ta1', 'Due time', '14:00', '', ''], ['Ta1', 'Calendar block', 'Yes', '', ''],
    ['Ta2', 'Waits for', 'task a', '', ''], ['Ta2', 'Tier', 'Soon', '', ''], ['Zz9', 'Title', 'x', '', ''], ['Ta1', 'Waits for', 'Ta2', '', ''], ['Ta2', 'Status', 'Done', '', ''],
  ]);
  const d = sync(sb), t1 = d.tasks.find(t => t.id === 'Ta1'), t2 = d.tasks.find(t => t.id === 'Ta2');
  eq([t1.wh, t1.date, t1.time, t1.cal, t1.guessed], ['Desk', '2026-12-05', '14:00', true, false], 'edits change the fields, and setting Where confirms a guess');
  ok(t2.after === 'Ta1' && t2.status === 'done' && !!t2.doneAt, 'Waits for accepts a title, and Status Done stamps Done at');
  eq(tab(sb, 'Edits').rowsOf().map(r => r[3]), ['Done', 'Done', 'Done', 'Done', 'Done', 'Refused', 'Refused', 'Refused', 'Done'], 'each row is marked Done or Refused');
  ok(/Prio, Active or Archived/.test(tab(sb, 'Edits').rowsOf()[5][4]) && /wait on itself/.test(tab(sb, 'Edits').rowsOf()[7][4]), 'a refusal says why');
  ok(sb.cals[''].events.length === 1 && sb.cals[''].events[0].title === 'Task A', 'an edit that turns on the calendar block makes the event');
}

// 7 routines and rules
{
  const sb = load();
  tab(sb, 'Routines').append([['', 'Weekly routine A', '', 'Active', 'Admin', 'Desk', '', 'Fixed', 'Mon', '2026-11-23', ''], ['', 'Routine B', 'Step 1 > Step 2 > Step 3', '', 'Admin', 'Home', '', 'After', '30', '', 'No']]);
  let d = sync(sb);
  eq(d.routines.map(r => [r.id, r.cadence, r.every, r.next, r.on]), [['R1', 'Fixed', 'Mon', '2026-11-23', true], ['R2', 'After', '30', '', false]], 'routines get IDs and are read');
  d = sync(sb, { routines: [{ id: 'R1', next: '2026-11-30' }, { id: 'R7', next: '2026-11-30' }, { id: 'R2', next: 'soon' }] });
  eq(d.routines.map(r => r.next), ['2026-11-30', ''], 'the phone moves Next due; unknown routines and bad dates are ignored');
  d = sync(sb, { rules: [{ k: 'Keyword A', trait: 'Where', value: 'Phone' }, { k: 'keyword a', trait: 'Domain', value: 'Admin' }, { k: 'x', trait: 'Other', value: 'x' }] });
  eq(d.rules.map(r => [r.k, r.trait, r.value]), [['keyword a', 'Where', 'Phone'], ['keyword a', 'Domain', 'Admin']], 'corrections are saved as rules, lower-cased');
  d = sync(sb, { rules: [{ k: 'keyword a', trait: 'Where', value: 'Out' }] });
  ok(d.rules.length === 2 && d.rules[0].value === 'Out', 'a newer value for the same keyword and trait replaces the old one');
  tab(sb, 'Rules').append([['keyword b', 'Domain', 'Work', 'owner']]);
  ok(sync(sb).rules.some(r => r.k === 'keyword b' && r.value === 'Work'), 'a rule typed in the sheet reaches the phone');
  tab(sb, 'Rules').append([['Word A', 'Where', 'home', 'test', 'Word'], ['word b', 'Domain', 'Work', 'test', 'start'], ['word c', 'Where', 'Phone', 'test', 'buy'], ['word d', 'Where', 'Out', 'test', 'wrod']]);
  d = sync(sb);
  eq(d.words, [{ k: 'word a', trait: 'Where', value: 'Home', m: 'word' }, { k: 'word b', trait: 'Domain', value: 'Work', m: 'start' }, { k: 'word c', trait: 'Where', value: 'Phone', m: 'buy' }], 'rows with a Match travel as words; an unknown Match is skipped');
  ok(d.rules.length === 3 && d.rules.every(r => !/^word/.test(r.k) && !('m' in r)), 'a word is never sent as a rule');
  d = sync(sb, { rules: [{ k: 'word a', trait: 'Where', value: 'Desk' }] });
  ok(d.words[0].value === 'Home' && d.rules.some(r => r.k === 'word a' && r.value === 'Desk'), 'a correction with a word\'s keyword becomes a rule of its own and leaves the word as it was');
}

// 8 calendar blocks and events
{
  const sb = load();
  const at = (h, m) => { const x = new Date(); x.setHours(h, m, 0, 0); return x; };
  let d = sync(sb, { tasks: [task('Ta1', 'Task A', { date: today, time: '15:00', cal: true, dur: 120 }), task('Ta2', 'Task B', { date: today, time: '16:00' })] });
  const main = sb.cals[''];
  eq(main.events.map(e => [e.title, e.start.getHours(), (e.end - e.start) / 60000]), [['Task A', 15, 120]], 'a task with a calendar block gets one event of its length; a timed task without one gets none');
  ok(main.events[0].color === undefined, 'with Block colours blank, a block keeps the calendar\'s own colour');
  ok(!!d.tasks.find(t => t.id === 'Ta1').eventId, 'the event ID comes back to the phone');
  sync(sb, { tasks: [task('Ta1', 'Task C', { date: today, time: '16:30', cal: true, dur: 60, updated: stamp(1) })] });
  eq([main.events.length, main.events[0].title, main.events[0].start.getHours(), main.events[0].start.getMinutes()], [1, 'Task C', 16, 30], 'changing the task moves and renames its event');
  main.events[0].setTime(at(9, 0), at(11, 0));
  d = sync(sb);
  eq([d.tasks.find(t => t.id === 'Ta1').time, d.tasks.find(t => t.id === 'Ta1').dur], ['09:00', 120], 'moving the event in the calendar moves the task');
  main.createEvent('Event A', at(13, 0), at(14, 0)); main.createAllDayEvent('Event B', at(0, 0));
  sb.cals['b@example.test'].createEvent('Event C', at(10, 0), at(10, 15));
  d = sync(sb);
  eq(d.events.map(e => [e.t, e.time]), [['Event B', ''], ['Event A', '13:00']], 'events of the main calendar are listed without the task\'s own block');
  const den = d.events.find(e => e.t === 'Event A'), denEv = main.events.find(e => e.id === den.id);
  ok(den.calId === '' && den.rec === false, 'each event names its calendar and says whether it repeats');
  denEv.setColor('11');
  eq(sync(sb).events.map(e => [e.t, e.color]), [['Event B', ''], ['Event A', '11']], 'each event returns its colour ID, empty for the calendar default');
  denEv.setColor('');
  sync(sb, { events: [{ id: den.id, calId: '', t: 'Event A, moved', time: '15:30' }] });
  eq([denEv.title, denEv.start.getHours(), denEv.start.getMinutes(), (denEv.end - denEv.start) / 60000], ['Event A, moved', 15, 30, 60], 'an event changed in the app is renamed and moved, keeping its length');
  sync(sb, { events: [{ id: den.id, calId: '', end: '17:00' }] });
  eq([denEv.title, denEv.start.getHours(), (denEv.end - denEv.start) / 60000], ['Event A, moved', 15, 90], 'sending only a new end changes the length and nothing else');
  denEv.rec = true;
  d = sync(sb, { events: [{ id: den.id, calId: '', t: 'Event A, renamed' }] });
  ok(denEv.title === 'Event A, moved' && /repeats/.test(d.warn.join(' ')), 'a repeating event is left alone and reported');
  denEv.rec = false;
  d = sync(sb, { events: [{ id: den.id, calId: 'b@example.test', t: 'Event A, renamed' }] });
  ok(denEv.title === 'Event A, moved' && /not found on a calendar shown/.test(d.warn.join(' ')), 'a calendar that Settings does not show cannot be changed');
  denEv.setTitle('Event A'); denEv.setTime(at(13, 0), at(14, 0));
  d = sync(sb);
  // a repeating event: two occurrences that share one ID
  const day2 = (h, m) => new Date(at(h, m).getTime() + 86400000);
  const o1 = main.createEvent('Event C', at(16, 0), at(16, 30)), o2 = main.createEvent('Event C', day2(16, 0), day2(16, 30));
  o1.id = o2.id = 'series1@mock'; o1.rec = o2.rec = true;
  const tomorrowYmd = (() => { const x = day2(0, 0); return x.getFullYear() + '-' + pad(x.getMonth() + 1) + '-' + pad(x.getDate()); })();
  d = sync(sb, { events: [{ id: 'series1@mock', calId: '', scope: 'one', od: tomorrowYmd, ot: '16:00', t: 'Event C (moved)', time: '17:00' }] });
  eq([o1.title, o1.start.getHours(), o2.title, o2.start.getHours(), (o2.end - o2.start) / 60000], ['Event C', 16, 'Event C (moved)', 17, 30], 'changing one occurrence of a repeating event leaves the others alone');
  d = sync(sb, { events: [{ id: 'series1@mock', calId: '', scope: 'all', od: today, ot: '16:00', t: 'Event C, daily' }] });
  eq([o1.title, o2.title], ['Event C, daily', 'Event C, daily'], 'renaming all occurrences renames the series');
  d = sync(sb, { events: [{ id: 'series1@mock', calId: '', scope: 'all', od: today, ot: '16:00', time: '15:00' }] });
  ok(o1.start.getHours() === 16 && /Google Calendar API service/.test(d.warn.join(' ')), 'moving all occurrences without the Calendar API service is refused with the step that enables it');
  main.events.splice(main.events.indexOf(o1), 1); main.events.splice(main.events.indexOf(o2), 1);
  d = sync(sb);
  tab(sb, 'Settings').getRange(2, 2).setValue(', b@example.test, missing@example.test');
  d = sync(sb);
  ok(d.events.length === 1 && d.events[0].t === 'Event C' && d.events[0].cal === 'Calendar B' && /missing@example.test/.test(d.warn.join(' ')), 'Calendars to show picks the calendars; one that is not found is reported');
  main.events.find(e => e.title === 'Task C').deleteEvent();
  d = sync(sb);
  const t1 = d.tasks.find(t => t.id === 'Ta1');
  eq([t1.cal, t1.date, t1.time, t1.eventId], [false, '', '', ''], 'deleting the event in the calendar unschedules the task');
  sync(sb, { tasks: [task('Ta3', 'Task D', { date: today, time: '18:00', cal: true }), task('Ta4', 'Task E', { date: today, time: '19:00', cal: true })] });
  eq(main.events.filter(e => /Task [DE]/.test(e.title)).length, 2, 'two more blocks are made');
  sync(sb, { tasks: [task('Ta3', 'Task D', { status: 'dropped', date: today, time: '18:00', cal: true, updated: stamp(1) }), task('Ta4', 'Task E', { status: 'done', date: today, time: '19:00', cal: true, updated: stamp(1) })] });
  eq(main.events.filter(e => /Task [DE]/.test(e.title)).map(e => e.title), ['Task E'], 'a dropped task loses its event; a finished task keeps it as a record');
  sync(sb, { tasks: [task('Ta5', 'Task F', { date: today, time: '20:00', cal: true })] });
  sync(sb, { tasks: [task('Ta5', 'Task F', { date: today, time: '20:00', cal: false, updated: stamp(1) })] });
  ok(!main.events.some(e => e.title === 'Task F'), 'turning the block off removes the event');
}

// 9 history window and Browse
{
  const sb = load();
  const old = new Date(Date.now() - 120 * 86400000).toISOString();
  const d = sync(sb, { tasks: [task('Ta1', 'Task A', { status: 'done', doneAt: old, updated: old }), task('Ta2', 'Task B', { status: 'done' }), task('Ta3', 'Task C'), task('Ta4', 'Task D', { after: 'Ta3', date: today })] });
  eq(d.tasks.map(t => t.t), ['Task B', 'Task C', 'Task D'], 'finished tasks older than the history window stay in the sheet only');
  eq(tab(sb, 'Tasks').rowsOf().length, 4, 'the sheet keeps every task');
  eq(tab(sb, 'Browse').rowsOf().map(r => [r[1], r[2], r[11], r[12]]), [['Task C', 'Active', '', 'Yes'], ['Task D', 'Prio', 'Task C', 'Waiting']], 'Browse lists open tasks with the shown tier and what each waits for');
}

// 10 block colours, edits to a finished task's block, and Inbox rows that ask for a block
{
  const sb = load();
  const main = sb.cals[''];
  const evOf = (id) => main.getEventById(sync(sb).tasks.find(t => t.id === id).eventId);
  const st = tab(sb, 'Settings');
  st.getRange(st.rowsOf().findIndex(r => r[0] === 'Block colours') + 2, 2).setValue('Out=1, Work=2, Home=3, Admin=5, Personal=8');
  sync(sb, { tasks: [
    task('Tc1', 'Task A', { dom: 'Work', wh: 'Phone', date: today, time: '09:00', cal: true }),
    task('Tc2', 'Task B', { dom: 'Admin', wh: 'Out', date: today, time: '10:00', cal: true }),
    task('Tc3', 'Task C', { dom: 'Admin', wh: 'Home', date: today, time: '11:00', cal: true }),
    task('Tc4', 'Task D', { dom: 'Admin', wh: 'Desk', date: today, time: '12:00', cal: true }),
    task('Tc5', 'Task E', { dom: 'Personal', wh: 'Phone', date: today, time: '13:00', cal: true }),
    task('Tc6', 'Task F', { dom: 'Personal', wh: 'Home', date: today, time: '14:00', cal: true }),
  ] });
  eq(['Tc1', 'Tc2', 'Tc3', 'Tc4', 'Tc5', 'Tc6'].map(id => evOf(id).getColor()), ['2', '1', '3', '5', '8', '3'], 'a new block takes the colour of the first name in Block colours that fits it');
  sync(sb, { tasks: [task('Tc7', 'Task G', { dom: 'Work', wh: 'Out', date: today, time: '15:00', cal: true })] });
  eq(evOf('Tc7').getColor(), '1', 'a Work task that is Out takes Out\'s colour, the earlier name');
  sync(sb, { tasks: [task('Tc5', 'Task E', { dom: 'Work', wh: 'Phone', date: today, time: '13:00', cal: true, updated: stamp(1) })] });
  eq(evOf('Tc5').getColor(), '2', 'changing a trait recolours the block');
  evOf('Tc6').setColor('11');
  sync(sb, { tasks: [task('Tc6', 'Task F', { dom: 'Admin', wh: 'Home', date: today, time: '14:30', cal: true, updated: stamp(2) })] });
  eq([evOf('Tc6').getColor(), evOf('Tc6').start.getMinutes()], ['11', 30], 'a colour picked by hand in Google Calendar is kept when the task changes');
  evOf('Tc4').color = '';
  sync(sb);
  eq(evOf('Tc4').getColor(), '5', 'a block left without a colour gets one at the next sync');

  // a finished task keeps its block, and an edit to it still moves the block
  sync(sb, { tasks: [task('Tc3', 'Task C', { status: 'done', dom: 'Admin', wh: 'Home', date: today, time: '11:00', cal: true, updated: stamp(3) })] });
  tab(sb, 'Edits').append([['Tc3', 'Due time', '08:15'], ['Tc3', 'Title', 'Task C (done early)']]);
  sync(sb);
  const done = main.events.find(e => /Task C/.test(e.title));
  eq([done.title, done.start.getHours(), done.start.getMinutes()], ['Task C (done early)', 8, 15], 'an edit to a finished task reaches its block');

  // Inbox: Calendar block and Block length, and the new task's ID written back
  tab(sb, 'Inbox').append([
    [stamp(), 'Task H', '', 'Admin', 'Out', 'Place A', '', '', 'Chain A', '', today, '15:00', '', '', '', '', 'Yes', '30'],
    [stamp(), 'Task I', '', 'Admin', 'Out', 'Place A', '', '', 'Chain A', 'Task H', today, '17:00', '', '', '', '', 'yes', ''],
    [stamp(), 'Task J', '', 'Personal', 'Home', '', '', '', '', '', today, '', '', '', '', '', 'Yes', '60'],
    [stamp(), 'Task K', '', 'Personal', 'Phone', '', '', '', '', '', today, '18:00', '', '', ''],
  ]);
  const d = sync(sb);
  const by = t => d.tasks.find(x => x.t === t);
  const rows = tab(sb, 'Inbox').rowsOf();
  eq(rows.map(r => [r[14], r[15]]), ['Task H', 'Task I', 'Task J', 'Task K'].map(t => ['Done', by(t).id]), 'each applied Inbox row gets the new task\'s ID');
  eq([by('Task H').cal, by('Task H').dur, by('Task I').cal, by('Task I').dur, by('Task J').cal, by('Task K').cal],
    [true, 30, true, 60, false, false], 'an Inbox row can switch the block on with a length; a block needs a time');
  const drop = main.getEventById(by('Task H').eventId);
  eq([drop.start.getHours(), (drop.end - drop.start) / 60000, drop.getColor()], [15, 30, '1'], 'the Inbox block is made in the same sync, with its colour');
  eq(tab(sb, 'Inbox').getRange(1, 16, 1, 3).getValues()[0], ['Task ID', 'Calendar block', 'Block length'], 'the Inbox header names the three new columns');
}

// 11 an Inbox tab made by an older version gains the new columns by itself
{
  const sb = load();
  const inbox = tab(sb, 'Inbox');
  delete inbox.cells['1,16']; delete inbox.cells['1,17']; delete inbox.cells['1,18'];
  inbox.append([[stamp(), 'Task A', '', 'Admin', 'Home', '', '', '', '', '', '', '', '', '', '']]);
  const d = sync(sb);
  ok(d.tasks.some(t => t.t === 'Task A'), 'a 15-column Inbox row still becomes a task');
  eq(inbox.getRange(1, 16).getValue(), 'Task ID', 'the header is upgraded without running setup');
}

// 12 a Tasks tab made before 1.7.0 gains the order columns by itself, with its data
{
  const sb = load();
  const tasks = tab(sb, 'Tasks');
  for (let c = 25; c <= 31; c++) delete tasks.cells['1,' + c];
  tasks.append([['Ta1', 'Task A', 'Open', 'Active', 'Admin', 'Home', 'Place A', '', 'Label A', '', '', '2026-12-01', '09:30', '', '', '', '', 'Note A', '', 'app', '', '2026-11-01T00:00:00.000Z', '2026-11-02T00:00:00.000Z', '']]);
  const d = sync(sb);
  const t = d.tasks.find(x => x.id === 'Ta1');
  eq([t.t, t.dom, t.place, t.date, t.time, t.notes], ['Task A', 'Admin', 'Place A', '2026-12-01', '09:30', 'Note A'], 'the data of an older Tasks tab is kept');
  eq([t.pos, t.why, t.pair, t.soft, t.lead, t.assessed, t.pick], ['', '', '', '', '', '', ''], 'the new fields start blank');
  eq(tasks.getRange(1, 25, 1, 7).getValues()[0], ['Position', 'Reason', 'Pairs with', 'Soft date', 'Lead days', 'Assessed at', 'Picked on'], 'the seven headers are added without running setup');
  ok(tasks.textCols.has(25) && tasks.textCols.has(31), 'the new columns are plain text');
}

// 13 a phone cannot write the order fields; pick comes from the phone
{
  const sb = load();
  let d = sync(sb, { tasks: [task('Ta1', 'Task A', { pos: '5', why: 'Reason A', pair: 'Place A', soft: '2026-12-01', lead: '3', assessed: stamp(), pick: today })] });
  let t = d.tasks[0];
  eq([t.pos, t.why, t.pair, t.soft, t.lead, t.assessed, t.pick], ['', '', '', '', '', '', today], 'a new task from a phone starts with the six order fields blank; pick is kept');
  tab(sb, 'Order').append([['Ta1', '3', 'Reason B', 'Place B', '2026-12-02', '4']]);
  vm.runInContext('tick()', sb);
  d = sync(sb, { tasks: [task('Ta1', 'Task A2', { pos: '9', why: 'x', pair: 'y', soft: '2026-01-01', lead: '9', assessed: 'z', pick: today, updated: stamp(5) })] });
  t = d.tasks[0];
  eq([t.t, t.pos, t.why, t.pair, t.soft, t.lead], ['Task A2', '3', 'Reason B', 'Place B', '2026-12-02', '4'], 'a newer phone copy keeps the stored order fields');
  ok(/^\d{4}-/.test(t.assessed) && t.assessed !== 'z', 'Assessed at is the stamp of the Order row');
  d = sync(sb, { tasks: [{ id: 'Ta1', t: 'Task A3', status: 'open', updated: stamp(6) }] });
  eq([d.tasks[0].t, d.tasks[0].pick], ['Task A3', today], 'a phone that sends no pick keeps the stored one');
  d = sync(sb, { tasks: [task('Ta1', 'Task A3', { pick: '', updated: stamp(7) })] });
  eq(d.tasks[0].pick, '', 'a phone that sends an empty pick clears it');
  d = sync(sb, { tasks: [task('Ta1', 'Task A3', { pick: 'tomorrow', updated: stamp(8) })] });
  eq(d.tasks[0].pick, '', 'a pick that is not a date is dropped');
  eq(tab(sb, 'Tasks').rowsOf()[0].slice(24, 31), ['3', 'Reason B', 'Place B', '2026-12-02', '4', d.tasks[0].assessed, ''], 'the sheet row carries the seven columns');
}

// 14 Order rows: keep, clear, refuse
{
  const sb = load();
  sync(sb, { tasks: [task('Ta1', 'Task A'), task('Ta2', 'Task B'), task('Ta3', 'Task C'), task('Ta4', 'Task D', { status: 'done', doneAt: stamp() })] });
  const before = sync(sb).tasks.find(t => t.id === 'Ta1').updated;
  const ord = tab(sb, 'Order');
  ok(!sb.props.ORDER_MARK, 'no mark before the first Order row');
  ord.append([
    ['Ta1', '2.5', 'Reason A', 'Place A', '2026-12-05', '7'],
    ['Ta1', '', '-', '', '', ''],
    ['Ta1', '', '', 'Place C', '', ''],
    ['Ta2', '4', 'Reason B', '', '', ''],
    ['Ta2', '-', '', '-', '2026-12-06', '5'],
    ['Ta2', '', '', '', '-', '9'],
    ['Ta3', '', '', '', new Date(2026, 11, 5), ''],
    ['', '1'],
  ]);
  const d = sync(sb), by = id => d.tasks.find(t => t.id === id);
  eq([by('Ta1').pos, by('Ta1').why, by('Ta1').pair, by('Ta1').soft, by('Ta1').lead], ['2.5', '', 'Place C', '2026-12-05', '7'], 'a blank cell keeps the stored value, a hyphen clears it');
  eq([by('Ta2').pos, by('Ta2').why, by('Ta2').pair, by('Ta2').soft, by('Ta2').lead], ['', 'Reason B', '', '', ''], 'clearing the soft date clears the lead days');
  eq(by('Ta3').soft, '2026-12-05', 'a Date cell is accepted as the soft date');
  ok(by('Ta1').updated === before, 'an Order row does not change Updated');
  ok(!!by('Ta1').assessed && !!sb.props.ORDER_MARK, 'a row sets Assessed at and the mark');
  eq(ord.rowsOf().map(r => r[6]), ['Done', 'Done', 'Done', 'Done', 'Done', 'Done', 'Done', ''], 'applied rows end as Done; a row without a Task ID is left alone');
  ord.append([['Ta2', '-1'], ['Ta2', 'abc'], ['Ta2', '', '', '', '05/12/2026'], ['Ta2', '', '', '', '', '61'], ['Ta2', '', '', '', '', '2.5'], ['Ta2', '4', '', '', '', '99'], ['Zz9', '1'], ['Ta4', '1']]);
  const d2 = sync(sb), t2 = d2.tasks.find(t => t.id === 'Ta2');
  eq(ord.rowsOf().slice(8).map(r => r[6]), ['Refused', 'Refused', 'Refused', 'Refused', 'Refused', 'Refused', 'Refused', 'Refused'], 'a bad value, an unknown task or a finished task is refused');
  ok(ord.rowsOf()[13][7] !== '' && /No open task/.test(ord.rowsOf()[14][7]), 'a refusal says why');
  eq([t2.pos, t2.assessed], ['', by('Ta2').assessed], 'a refused row changes nothing, even when another cell was valid');
  ord.append([['Ta3', '1']]);
  vm.runInContext('tick()', sb);
  ok(tab(sb, 'Tasks').rowsOf().find(r => r[0] === 'Ta3')[24] === '1', 'the timer applies Order rows without a phone');
}

// 15 Index
{
  const sb = load();
  sync(sb, { tasks: [
    task('Ta1', 'Task A', { notes: 'Note A', buy: true, label: 'Label A' }), task('Ta2', 'Task B'), task('Ta3', 'Task C', { created: stamp(-20) }), task('Ta4', 'Task D', { created: stamp(-40) }),
    task('Ta5', 'Task E'), task('Ta6', 'Task F', { after: 'Ta1', created: stamp(-1) }), task('Ta7', 'Task G', { status: 'done', doneAt: stamp() }),
  ] });
  tab(sb, 'Order').append([['Ta1', '2', 'Reason A', 'Place A'], ['Ta2', '10'], ['Ta5', '0.5']]);
  sync(sb);
  const idx = tab(sb, 'Index');
  eq(idx.getRange(1, 1, 1, 16).getValues()[0], ['ID', 'Title', 'Tier', 'Domain', 'Where', 'Place', 'Buy', 'Label', 'Actionable', 'Due date', 'Due time', 'Position', 'Pairs with', 'Soft date', 'Lead days', 'Assessed at'], 'Index has its head');
  sync(sb, { tasks: [task('Ta2', 'Task B', { date: '2026-12-09', time: '08:30', updated: stamp(3) })] });
  eq(idx.rowsOf().find(r => r[0] === 'Ta2').slice(9, 11), ['2026-12-09', '08:30'], 'Index carries Due date and Due time');
  idx.putRows([]); for (let c = 11; c <= 16; c++) delete idx.cells['1,' + c];
  sync(sb, { tasks: [task('Ta2', 'Task B', { updated: stamp(4) })] });
  eq(idx.getRange(1, 16).getValue(), 'Assessed at', 'an Index with an older head gets the new head when rewritten');
  eq(idx.rowsOf().map(r => r[0]), ['Ta5', 'Ta1', 'Ta2', 'Ta4', 'Ta3', 'Ta6'], 'Index sorts by Position as numbers; unplaced tasks last, oldest first; finished tasks are left out');
  eq(idx.rowsOf().map(r => r[8]), ['Yes', 'Yes', 'Yes', 'Yes', 'Yes', 'Waiting'], 'Actionable follows the Browse rule');
  eq([idx.rowsOf()[1][6], idx.rowsOf()[1][7], idx.rowsOf()[1][12]], ['Yes', 'Label A', 'Place A'], 'Index carries Buy, Label and Pairs with, and no notes');
}

// 16 Changes: tasks
{
  const sb = load();
  sync(sb, { tasks: [task('Ta1', 'Task A'), task('Ta2', 'Task B', { tier: 'Prio', place: 'Place A', notes: 'Note A' }), task('Ta3', 'Task C', { after: 'Ta4' }), task('Ta4', 'Task D'), task('Ta6', 'Task F')] });
  tab(sb, 'Inbox').append([[stamp(), 'Task I', '', 'Admin', 'Home']]);
  const changes = tab(sb, 'Changes');
  sync(sb);
  eq(changes.getRange(1, 1, 1, 12).getValues()[0], ['Kind', 'ID', 'Title', 'Tier', 'Domain', 'Where', 'Place', 'Label', 'Waits for', 'Due date', 'Notes', 'When'], 'Changes has its head');
  eq(changes.rowsOf().map(r => [r[0], r[2]]), [['New', 'Task A'], ['New', 'Task B'], ['New', 'Task C'], ['New', 'Task D'], ['New', 'Task F'], ['New', 'Task I']], 'tasks never assessed are New, an Inbox task too');
  eq(changes.rowsOf()[1].slice(0, 11), ['New', 'Ta2', 'Task B', 'Prio', 'Personal', 'Phone', 'Place A', '', '', '', 'Note A'], 'a row carries the task\'s own columns');
  eq(changes.rowsOf()[2][8], 'Task D', 'Waits for names the open task in the way');
  tab(sb, 'Order').append([['Ta1', '1'], ['Ta2', '2'], ['Ta3', '3'], ['Ta4', '4'], ['Ta6', '5']]);
  sync(sb);
  eq(changes.rowsOf().map(r => r[2]), ['Task I'], 'after an order the assessed tasks leave Changes');
  sb.props.ORDER_MARK = stamp(-60);
  sync(sb, { tasks: [
    task('Ta1', 'Task A, renamed', { updated: stamp(5) }), task('Ta4', 'Task D', { status: 'done', doneAt: stamp(10), updated: stamp(10) }),
    task('Ta5', 'Task E'), task('Ta6', 'Task F', { status: 'dropped', doneAt: stamp(11), updated: stamp(11) }),
  ] });
  eq(changes.rowsOf().map(r => [r[0], r[2]]), [['New', 'Task I'], ['New', 'Task E'], ['Edited', 'Task A, renamed'], ['Unblocked', 'Task C'], ['Closed', 'Task D'], ['Closed', 'Task F']],
    'New, Edited, Unblocked and Closed rows, in that order');
  ok(changes.rowsOf()[4][11] > sb.props.ORDER_MARK, 'When is the stamp of the change');
  sb.props.ORDER_MARK = stamp(60);
  sync(sb);
  eq(changes.rowsOf().map(r => [r[0], r[2]]), [['New', 'Task I'], ['New', 'Task E'], ['Edited', 'Task A, renamed'], ['Unblocked', 'Task C']], 'Closed rows older than the mark are not listed');
}
{
  const sb = load();
  sync(sb, { tasks: [task('Ta1', 'Task A', { status: 'done', doneAt: stamp() })] });
  eq(tab(sb, 'Changes').rowsOf().length, 0, 'with no mark yet, a finished task is not listed as Closed');
}

// 17 Events: snapshot and changes
{
  const sb = load();
  const main = sb.cals[''];
  const at = (h, m, plus) => { const x = new Date(); x.setHours(h, m, 0, 0); return new Date(x.getTime() + (plus || 0) * 86400000); };
  const dayOf = (plus) => localDay(new Date(Date.now() + (plus || 0) * 86400000));
  const evs = tab(sb, 'Events'), changes = tab(sb, 'Changes');
  const a = main.createEvent('Event A', at(13, 0), at(14, 0)); a.location = 'Place A';
  const r1 = main.createEvent('Event C', at(16, 0), at(16, 30)), r2 = main.createEvent('Event C', at(16, 0, 1), at(16, 30, 1));
  r1.id = r2.id = 'series1@mock'; r1.rec = r2.rec = true;
  sync(sb);
  eq(evs.rowsOf().map(r => [r[0], r[1], r[2], r[3], r[4], r[5], r[6], r[7]]), [
    [a.id, 'Event A', today, '13:00', '14:00', 'Main', 'Place A', ''],
    ['series1@mock|' + today, 'Event C', today, '16:00', '16:30', 'Main', '', ''],
    ['series1@mock|' + dayOf(1), 'Event C', dayOf(1), '16:00', '16:30', 'Main', '', '']], 'the first fill writes every event with no change; a repeating event has one row per day');
  eq(changes.rowsOf().length, 0, 'the first fill is not a change');
  sync(sb);
  ok(evs.rowsOf().every(r => r[7] === ''), 'a run with nothing new changes nothing');

  const old = main.createEvent('Event Q', at(8, 0, 4), at(8, 30, 4)); old.created = new Date(2020, 0, 1);
  const b = main.createEvent('Event B', at(10, 0, 2), at(11, 0, 2)); b.created = new Date(Date.now() + 60000);
  sync(sb);
  eq(evs.rowsOf().find(r => r[0] === old.id).slice(7, 9), ['', ''], 'an event made before the last run that only rolled into the window is not a change');
  const rb = evs.rowsOf().find(r => r[0] === b.id);
  eq([rb[7], rb[9]], ['Added', ''], 'an event not seen before is Added');
  ok(/^\d{4}-/.test(rb[8]), 'Added carries Changed at');
  eq(changes.rowsOf().map(r => [r[0], r[1], r[2], r[9], r[10]]), [['Event added', b.id, 'Event B', dayOf(2), '10:00-11:00, Main']], 'Changes lists an added event');

  a.setTime(at(15, 0), at(16, 0)); a.setTitle('Event A, moved');
  sync(sb);
  const ra = evs.rowsOf().find(r => r[0] === a.id);
  eq([ra[1], ra[3], ra[4], ra[7], ra[9]], ['Event A, moved', '15:00', '16:00', 'Moved', today + ' 13:00-14:00 Event A'], 'a changed title or time is Moved, and Was keeps the old one');
  ok(changes.rowsOf().some(r => r[0] === 'Event moved' && r[10] === '15:00-16:00, Main, was ' + today + ' 13:00-14:00 Event A'), 'Changes lists a moved event with its old time');

  a.deleteEvent();
  sync(sb);
  const rc = evs.rowsOf().find(r => r[0] === a.id), at1 = rc[8];
  eq(rc[7], 'Cancelled', 'an event that is gone is Cancelled');
  sync(sb);
  eq(evs.rowsOf().find(r => r[0] === a.id)[8], at1, 'Cancelled is set once');
  ok(changes.rowsOf().some(r => r[0] === 'Event cancelled' && r[1] === a.id), 'Changes lists a cancelled event');

  sb.props.ORDER_MARK = stamp(60);
  sync(sb);
  eq(changes.rowsOf().length, 0, 'events changed before the mark are not listed');
  sb.props.ORDER_MARK = stamp(-60);
  sync(sb);
  eq(changes.rowsOf().map(r => r[0]).sort(), ['Event added', 'Event cancelled'], 'events changed after the mark are listed');

  evs.append([['old1', 'Event Z', '2020-01-01', '09:00', '10:00', 'Main', '', 'Added', stamp()], ['old2', 'Event Y', '2020-01-02', '09:00', '10:00', 'Main', '', 'Cancelled', stamp()]]);
  sync(sb);
  ok(!evs.rowsOf().some(r => /^old/.test(r[0])), 'rows dated before today are removed, a cancelled one too');
  ok(evs.rowsOf().some(r => r[0] === a.id), 'a cancelled row dated today stays until its date has passed');

  tab(sb, 'Settings').getRange(2, 2).setValue('missing@example.test');
  sync(sb);
  ok(!evs.rowsOf().some(r => r[7] === 'Cancelled' && r[0] !== a.id), 'a calendar that could not be read cancels nothing');
  tab(sb, 'Settings').getRange(2, 2).setValue('');
  const e = main.createEvent('Event D', at(9, 0, 3), at(9, 30, 3)); e.created = new Date(Date.now() + 60000);
  vm.runInContext('tick()', sb);
  ok(evs.rowsOf().some(r => r[0] === e.getId() && r[7] === 'Added'), 'the timer reads the calendars and tracks events');
}

// 18 Day
{
  const sb = load();
  const row = (date) => tab(sb, 'Day').rowsOf().find(r => r[0] === date);
  const yesterday = localDay(new Date(Date.now() - 86400000));
  sync(sb, { tasks: [task('Ta1', 'Task A'), task('Ta2', 'Task B', { pick: today }), task('Ta3', 'Task C', { status: 'done', doneAt: stamp(), pick: today }),
    task('Ta4', 'Task D', { status: 'done', doneAt: new Date(Date.now() - 3 * 86400000).toISOString() }), task('Ta5', 'Task E', { status: 'done', doneAt: stamp() })] });
  eq(tab(sb, 'Day').getRange(1, 1, 1, 6).getValues()[0], ['Date', 'Ticks', 'Picked', 'Finished', 'Named', 'Stamp'], 'Day has its head');
  eq([row(today)[2], row(today)[3]], ['Ta2,Ta3', 'Ta3,Ta5'], 'today\'s row lists the tasks picked for today and those finished today');
  let d = sync(sb, { day: { date: today, ticks: ['a1', 'b2', 'a1', 'X9', 'c333', 'd12'], stamp: '2026-11-30T10:00:00.000Z' } });
  eq([d.day.date, d.day.ticks, d.day.stamp], [today, ['a1', 'b2', 'd12'], '2026-11-30T10:00:00.000Z'], 'ticks are checked, duplicates dropped, and sent back with the stamp');
  d = sync(sb, { day: { date: today, ticks: ['z9'], stamp: '2026-11-30T09:00:00.000Z' } });
  eq([d.day.ticks, d.day.stamp], [['a1', 'b2', 'd12', 'z9'], '2026-11-30T10:00:00.000Z'], 'an older stamp adds its ticks and removes none');
  d = sync(sb, { day: { date: today, ticks: ['z9'], stamp: '2026-11-30T11:00:00.000Z' } });
  eq(d.day.ticks, ['z9'], 'a later stamp replaces the ticks');
  d = sync(sb, { day: { date: today, ticks: 'a1' } });
  eq(d.day.ticks, ['z9'], 'ticks that are not a list are ignored');
  const many = 'abcdefghijklmnopqrstuvwxy'.split('').map(c => c + '1');
  d = sync(sb, { day: { date: today, ticks: many, stamp: '2026-11-30T12:00:00.000Z' } });
  eq(d.day.ticks.length, 20, 'at most 20 ticks are kept');
  sync(sb, { day: { date: yesterday, ticks: ['a1'], stamp: '2026-11-29T12:00:00.000Z' } });
  eq(row(yesterday)[1], 'a1', 'a row for another date is made');
  sync(sb, { day: { date: 'someday', ticks: ['a1'], stamp: 'x' } });
  eq(tab(sb, 'Day').rowsOf().length, 2, 'a date that is not a date is ignored');
  eq(sync(sb).day.ticks.length, 20, 'a sync without a day still returns today\'s row');

  tab(sb, 'Order').append([['Outline', '', 'Ta1, Ta2 Zz9 Ta1']]);
  sync(sb);
  eq([row(today)[4], tab(sb, 'Order').rowsOf()[0][6]], ['Ta1,Ta2', 'Done'], 'an Outline row keeps the IDs of existing tasks in Named');
  sync(sb);
  eq([row(today)[4], row(today)[2]], ['Ta1,Ta2', 'Ta2,Ta3'], 'Named survives the next sync');
  tab(sb, 'Order').append([['OUTLINE', '', 'Ta2']]);
  sync(sb);
  eq(row(today)[4], 'Ta2', 'a later Outline row replaces Named');
  eq(row(today)[1], many.slice(0, 20).join(','), 'Named and Picked do not disturb the ticks');
  tab(sb, 'Settings').append([['Core', 'Item A, Item B'], ['Any time today', 'Item C']]);
  tab(sb, 'Order').append([['Outline', '', today + ' plan: Ta2, C1 c0 c7 a0 a3 Zz9 c1']]);
  d = sync(sb);
  eq(row(today)[4], 'Ta2,c1,c0,a0', 'an Outline row keeps the codes of the core and of Any time today in their place, after a date, and drops what it does not know');
  eq(d.day.named, ['Ta2', 'c1', 'c0', 'a0'], 'the sync reply carries today\'s sequence');
  tab(sb, 'Order').append([['Outline', '', yesterday + ' Ta1']]);
  sync(sb);
  eq([row(yesterday)[4], row(today)[4]], ['Ta1', 'Ta2,c1,c0,a0'], 'an Outline row for another date writes that date\'s row');
  tab(sb, 'Edits').append([['Ta1', 'Status', 'Done']]);
  vm.runInContext('tick()', sb);
  eq(row(today)[3], 'Ta1,Ta3,Ta5', 'the timer records what was finished today');
}

// 19 the new settings
{
  const sb = load();
  const st = tab(sb, 'Settings'), put = (name, v) => st.getRange(st.rowsOf().findIndex(r => r[0] === name) + 2, 2).setValue(v);
  let set = sync(sb).settings;
  eq([set.core, set.divider, set.anytime, set.coreDays, set.top], [[], '', [], 'Daily', 3], 'the new settings have their defaults');
  ok(!st.rowsOf().some(r => r[0] === 'Evening default'), 'there is no evening default setting');
  put('Core', 'Item A, Item B @ Place A, , Item C @ Place B @ Place C');
  put('Core divider', 'Label A'); put('Any time today', 'Item D, Item E'); put('Core days', 'Mon-Sat'); put('Top section (tasks)', '5');
  set = sync(sb).settings;
  eq(set.core, [{ t: 'Item A', place: '' }, { t: 'Item B', place: 'Place A' }, { t: 'Item C', place: 'Place B @ Place C' }], 'the core splits on commas and on the first " @ "');
  eq([set.divider, set.anytime, set.coreDays, set.top], ['Label A', ['Item D', 'Item E'], 'Mon-Sat', 5], 'divider, any-time items, days and top count are read');
  put('Core', 'abcdefghijklmnop'.split('').join(', ')); put('Any time today', 'abcdefghi'.split('').join(', ')); put('Top section (tasks)', 'many');
  set = sync(sb).settings;
  eq([set.core.length, set.anytime.length, set.top], [12, 6, 3], 'the core holds at most 12 items and any-time at most 6; a bad count falls back');
  st.putRows(st.rowsOf().slice(0, 8));
  vm.runInContext('setup()', sb);
  eq(st.rowsOf().length, 13, 'setup adds the missing settings to an older sheet');
}

// 20 a done said in a chat: core ticks through the Edits tab
{
  const sb = load();
  const st = tab(sb, 'Settings'), put = (name, v) => st.getRange(st.rowsOf().findIndex(r => r[0] === name) + 2, 2).setValue(v);
  put('Core', 'Item A @ Place A, Item B, Item C'); put('Any time today', 'Item D');
  const row = () => tab(sb, 'Day').rowsOf().find(r => r[0] === today) || [];
  const edits = (rows) => { const from = tab(sb, 'Edits').rowsOf().length; tab(sb, 'Edits').append(rows); return () => tab(sb, 'Edits').rowsOf().slice(from).map(r => [r[3], r[4]]); };
  let back = edits([['Core', 'Tick', 'Item A'], ['core', 'tick', 'item b'], ['Core', 'Tick', 'a0'], ['Core', 'Tick', 'Item A @ Place A']]);
  let d = sync(sb);
  eq(d.day.ticks, ['c0', 'c1', 'a0'], 'Core rows tick items by name, with or without the place, or by code');
  eq(back().map(r => r[0]), ['Done', 'Done', 'Done', 'Done'], 'each Core row is marked Done');
  ok(d.day.stamp > '2026-01-01', 'a Core tick stamps the row, so the app takes it');
  back = edits([['Core', 'Untick', 'Item B'], ['Core', 'Tick', 'Item Z'], ['Core', 'Done', 'Item A'], ['Core', 'Tick', 'c9']]);
  vm.runInContext('tick()', sb);
  eq(row()[1], 'c0,a0', 'the timer applies an Untick');
  eq(back(), [['Done', ''], ['Refused', 'No item of the core or of Any time today is called "Item Z".'], ['Refused', 'For Core, Field must be Tick or Untick.'], ['Refused', 'No item of the core or of Any time today is called "c9".']], 'an unknown item, field or code is refused with a reason');
  d = sync(sb, { day: { date: today, ticks: ['c2'], stamp: '2026-01-01T00:00:00.000Z' } });
  eq(d.day.ticks, ['c0', 'a0', 'c2'], 'a phone that ticked before the chat did keeps its tick');
}

// 21 calendar events that stand for tasks
{
  const sb = load();
  sync(sb, { tasks: [task('Ta1', 'Task A'), task('Ta2', 'Task B'), task('Ta3', 'Task C')] });
  const c = sb.cals[''], at = (h) => { const x = new Date(); x.setHours(h, 0, 0, 0); return x; };
  c.createEvent('Event A', at(9), at(10), { description: 'Docket: Ta1' });
  c.createEvent('Event B', at(10), at(11), { description: 'Plan<br>Docket: Ta2, Ta3; Zz9, Ta2<br>more' });
  c.createEvent('Event C', at(11), at(12), { description: 'Docket notes, nothing linked' });
  const evs = sync(sb).events, by = (t) => evs.find(e => e.t === t);
  eq([by('Event A').tasks, by('Event B').tasks, by('Event C').tasks], [['Ta1'], ['Ta2', 'Ta3'], []], 'a "Docket:" line links tasks; unknown IDs and repeats are left out');
  sync(sb, { tasks: [task('Ta2', 'Task B', { status: 'done', doneAt: stamp(1), updated: stamp(1) })] });
  const t = tab(sb, 'Tasks').rowsOf();
  eq([t.find(r => r[0] === 'Ta2')[2], t.find(r => r[0] === 'Ta3')[2]], ['Done', 'Open'], 'closing one task of a block leaves the others open');
}

// 22 the owner's own order for the day travels between devices, list by list; the later stamp wins per list; it lasts one day
{
  const sb = load();
  const yesterday = localDay(new Date(Date.now() - 86400000)), tomorrow = localDay(new Date(Date.now() + 86400000)), later = localDay(new Date(Date.now() + 3 * 86400000));
  const base = Date.now() - 600 * 60000, at = (min) => new Date(base + min * 60000).toISOString();
  const send = (lists, date) => sync(sb, { order: { date: date || today, lists: lists } }).order;
  const ids = (o, k) => o.lists[k] && o.lists[k].ids;
  let o = sync(sb).order;
  eq(o, { date: today, lists: {}, seen: {} }, 'with no order saved the reply carries an empty one for today');
  sync(sb, { tasks: [task('Ta1', 'Task A'), task('Ta2', 'Task B'), task('Ta3', 'Task C')] });
  const before = JSON.stringify(tab(sb, 'Tasks').rowsOf()), dayRows = JSON.stringify(tab(sb, 'Day').rowsOf());
  o = send({ core: { stamp: at(1), ids: ['c1', 'c0'] } });
  eq([ids(o, 'core'), o.seen], [['c1', 'c0'], { core: at(1) }], 'device A sends its core order; the reply holds it and says it was seen');
  eq(ids(sync(sb).order, 'core'), ['c1', 'c0'], 'device B receives it at its next sync');
  o = send({ next: { stamp: at(2), ids: ['Ta2', 'Ta1'] } });
  eq([ids(o, 'core'), ids(o, 'next')], [['c1', 'c0'], ['Ta2', 'Ta1']], 'a device that sends only its next order keeps the other device\'s core order');
  ok(JSON.stringify(tab(sb, 'Tasks').rowsOf()) === before && JSON.stringify(tab(sb, 'Day').rowsOf()) === dayRows, 'the order changes no task, no saved position and no Day row');
  ok(!tab(sb, 'Order').rowsOf().length && sb.sheets.length === 14, 'it adds no row to the Order tab and no tab');
  o = send({ next: { stamp: at(1), ids: ['Ta1', 'Ta2'] }, core: { stamp: at(3), ids: ['c0', 'c1'] } });
  eq([ids(o, 'next'), ids(o, 'core'), o.seen], [['Ta2', 'Ta1'], ['c0', 'c1'], { next: at(1), core: at(3) }], 'per list, an older order is ignored and a later one wins; both are reported seen');
  o = send({ next: { stamp: at(4), ids: null } });
  eq(o.lists.next, { stamp: at(4), ids: null }, 'an Undo back to no order of its own is kept as null and beats the older order');
  eq(ids(o, 'core'), ['c0', 'c1'], 'and leaves the other lists alone');
  o = send({ next: { stamp: at(3), ids: ['Ta3'] } });
  eq(o.lists.next.ids, null, 'an older order does not undo the Undo');
  o = send({ 'Bad key': { stamp: at(5), ids: ['Ta1'] }, fits: { stamp: at(5), ids: 'Ta1' }, due: { stamp: at(5), ids: [3, 'Ta2'] } });
  eq([o.lists.fits, ids(o, 'due'), Object.keys(o.seen)], [undefined, ['3', 'Ta2'], ['fits', 'due']], 'odd list names and ids that are not a list are dropped');
  o = send({ due: { stamp: 'zzzz', ids: ['Ta1'] }, any: { stamp: '2026-11-30 10:00', ids: ['a0'] }, fits: { ids: ['Ta1'] } });
  eq([ids(o, 'due'), o.lists.any, o.lists.fits, o.seen], [['3', 'Ta2'], undefined, undefined, { due: 'zzzz', any: '2026-11-30 10:00', fits: '' }], 'a stamp that is not an ISO time in UTC is refused, and reported seen');
  const far = new Date(Date.now() + 2 * 86400000).toISOString(), near = new Date(Date.now() + 3600000).toISOString();
  o = send({ due: { stamp: far, ids: ['Ta1'] } });
  eq(ids(o, 'due'), ['3', 'Ta2'], 'a stamp more than a day ahead of the script is refused');
  o = send({ due: { stamp: near, ids: ['Ta1'] } });
  eq(ids(o, 'due'), ['Ta1'], 'a stamp a little ahead, from a fast clock, is taken');
  o = send({ home: { stamp: at(6), ids: Array.from({ length: 300 }, (x, i) => 'Task id ' + i + ' '.repeat(40)) } });
  eq([o.lists.home, o.seen], [undefined, { home: at(6) }], 'a list too long to keep is refused, and still reported seen');
  eq(ids(o, 'core'), ['c0', 'c1'], 'and the lists already kept stay');
  // dates: each request works on its own date; one date never hides or removes another's
  const todayBefore = JSON.stringify(sync(sb).order.lists);
  o = send({ next: { stamp: at(7), ids: ['Ta1'] } }, later);
  eq([o.date, o.lists, o.seen], [later, {}, {}], 'a date more than a day from the script\'s is not processed and nothing is reported seen');
  o = send({ core: { stamp: at(8), ids: ['c1', 'c0'] } });
  eq(ids(o, 'core'), ['c1', 'c0'], 'device A, dated today, reorders the core');
  o = send({ next: { stamp: at(9), ids: ['Ta3'] } }, tomorrow);
  eq([o.date, ids(o, 'next'), o.seen], [tomorrow, ['Ta3'], { next: at(9) }], 'device B, whose date is already tomorrow, keeps an order of its own for tomorrow');
  o = send({ core: { stamp: at(10), ids: ['c0', 'c1'] } });
  eq([o.date, ids(o, 'core'), ids(o, 'next'), o.seen], [today, ['c0', 'c1'], null, { core: at(10) }], 'a later drag dated today is still taken, and today\'s other lists are intact');
  eq(ids(send({}, tomorrow), 'next'), ['Ta3'], 'and tomorrow\'s order is intact too');
  o = send({ fits: { stamp: at(11), ids: ['Ta2'] } }, yesterday);
  eq([o.date, ids(o, 'fits'), ids(sync(sb).order, 'core')], [yesterday, ['Ta2'], ['c0', 'c1']], 'a device still on yesterday keeps its own order, and today\'s is untouched');
  eq(Object.keys(sync(sb).order.lists).sort(), ['core', 'due', 'next'], 'a sync that names no date answers with today\'s order');
  ok(todayBefore !== JSON.stringify(sync(sb).order.lists), 'today\'s order moved only through today\'s requests');
  // the stored value keeps yesterday, today and tomorrow only, and reads the shape of one date alone
  const old = localDay(new Date(Date.now() - 2 * 86400000));
  const stored = () => JSON.parse(sb.props.DAY_ORDER);
  sb.props.DAY_ORDER = JSON.stringify({ dates: Object.assign(stored().dates, { [old]: { lists: { next: { stamp: at(1), ids: ['Ta1'] } } } }) });
  send({ any: { stamp: at(12), ids: ['a0'] } });
  eq(Object.keys(stored().dates).sort(), [yesterday, today, tomorrow].sort(), 'a date older than yesterday is dropped when the order is written');
  sb.props.DAY_ORDER = JSON.stringify({ date: yesterday, lists: { next: { stamp: at(1), ids: ['Ta2'] }, bad: ['x'] } });
  eq([sync(sb).order.lists, ids(send({}, yesterday), 'next')], [{}, ['Ta2']], 'a value stored for one date alone reads as that date\'s order, not today\'s');
  o = send({ next: { stamp: at(0), ids: ['Ta1', 'Ta2'] } });
  eq(ids(o, 'next'), ['Ta1', 'Ta2'], 'the first order of a new day is kept whatever its stamp');
  // when the stored value would grow too long, the oldest other date makes room before a list is refused
  const big = (n) => Array.from({ length: n }, (x, i) => 'Task id ' + i + ' '.repeat(20));
  send({ home: { stamp: at(13), ids: big(150) } }, yesterday);
  ok(stored().dates[yesterday].lists.home.ids.length === 150, 'yesterday holds a long order');
  o = send({ home: { stamp: at(14), ids: big(150) } });
  ok(o.lists.home && o.lists.home.ids.length === 150 && !stored().dates[yesterday] && unescape(encodeURIComponent(sb.props.DAY_ORDER)).length <= 8500, 'a long order for today makes room by dropping yesterday, and the value stays within the limit');
  sb.props.DAY_ORDER = '{not json';
  eq(sync(sb).order.lists, {}, 'a damaged stored order is read as none');
  eq(sync(sb, { order: 'x' }).order, { date: today, lists: {}, seen: {} }, 'an order that is not an object is ignored');
  // a fault in the order step costs nothing else
  vm.runInContext('var orderStepKept_ = orderStep_; orderStep_ = function () { throw new Error("Fault A"); };', sb);
  const r = post(sb, { key: sb.props.KEY, action: 'sync', tasks: [task('Ta4', 'Task D')], order: { date: today, lists: { next: { stamp: at(10), ids: ['Ta4'] } } } });
  ok(r.ok && r.data.order === undefined && r.data.tasks.some(t => t.id === 'Ta4') && tab(sb, 'Tasks').rowsOf().some(row => row[0] === 'Ta4'), 'an error in the order step leaves the rest of the sync intact, and the reply carries no order');
  vm.runInContext('orderStep_ = orderStepKept_;', sb);
}

// 23 wish list: a Buy item marked Wish keeps that list, stays out of the assistant's tabs, and moves through Inbox and Edits
{
  const sb = load();
  const row = (id) => tab(sb, 'Tasks').rowsOf().find(r => r[0] === id);
  let d = sync(sb, { tasks: [task('Tw1', 'Item A', { buy: true, wish: true, wh: 'Phone' }), task('Tw2', 'Item B', { buy: true, wh: 'Out' }), task('Tw3', 'Task A', { wish: true })] });
  eq([row('Tw1')[7], row('Tw2')[7], row('Tw3')[7]], ['Wish', 'Yes', ''], 'the Buy column reads Wish, Yes or blank, and a task cannot be a wish');
  eq(d.tasks.filter(t => t.wish).map(t => t.id), ['Tw1'], 'the reply carries the wish mark');
  d = sync(sb, { tasks: [task('Tw1', 'Item A (renamed)', { buy: true, wh: 'Phone', updated: stamp(1) })] });
  ok(d.tasks.find(t => t.id === 'Tw1').wish === true && row('Tw1')[7] === 'Wish', 'a copy of the app that sends no wish leaves the item on the wish list');
  d = sync(sb, { tasks: [task('Tw1', 'Item A (renamed)', { buy: true, wish: false, wh: 'Phone', updated: stamp(2) })] });
  ok(d.tasks.find(t => t.id === 'Tw1').wish === false && row('Tw1')[7] === 'Yes', 'the app moves an item from the wish list to the Buy list');
  tab(sb, 'Inbox').append([[stamp(), 'Item C', '', 'Personal', 'Phone', '', 'Wish'], [stamp(), 'Item D', '', 'Admin', 'Out', '', 'yes']]);
  tab(sb, 'Edits').append([['Tw2', 'Buy', 'Wish'], ['Tw1', 'Buy', 'Maybe'], ['Tw3', 'Buy', 'No']]);
  d = sync(sb);
  const byT = (t) => d.tasks.find(x => x.t === t);
  ok(byT('Item C').buy && byT('Item C').wish && !byT('Item D').wish && byT('Item D').buy, 'an Inbox row with Buy = Wish lands on the wish list');
  eq(tab(sb, 'Edits').rowsOf().map(r => r[3]), ['Done', 'Refused', 'Done'], 'Buy takes Yes, Wish or No');
  ok(/Yes, Wish or No/.test(tab(sb, 'Edits').rowsOf()[1][4]), 'a refused Buy value says why');
  ok(row('Tw2')[7] === 'Wish' && d.tasks.find(t => t.id === 'Tw2').wish, 'an Edits row moves an item to the wish list');
  eq(tab(sb, 'Browse').rowsOf().filter(r => r[8] === 'Wish').map(r => r[1]).sort(), ['Item B', 'Item C'], 'Browse shows wish items with Buy = Wish');
  eq(tab(sb, 'Index').rowsOf().filter(r => r[0]).map(r => r[1]).sort(), ['Item A (renamed)', 'Item D', 'Task A'], 'Index leaves wish items out');
  ok(!tab(sb, 'Changes').rowsOf().some(r => r[2] === 'Item B' || r[2] === 'Item C'), 'Changes leaves wish items out');
  tab(sb, 'Edits').append([['Tw2', 'Buy', 'Yes']]);
  sync(sb);
  ok(row('Tw2')[7] === 'Yes' && tab(sb, 'Index').rowsOf().some(r => r[0] === 'Tw2') && tab(sb, 'Changes').rowsOf().some(r => r[1] === 'Tw2'), 'back on the Buy list, an item reaches Index and Changes again');
}

// 24 five domains: Health and Studies travel through every way in, and an unknown domain still falls back
{
  const sb = load();
  eq(sb.DOMAINS_, ['Work', 'Health', 'Studies', 'Admin', 'Personal'], 'the domains are Work, Health, Studies, Admin and Personal, in that order');
  let d = sync(sb, { tasks: [task('Td1', 'Task A', { dom: 'Health' }), task('Td2', 'Task B', { dom: 'studies' }), task('Td3', 'Task C', { dom: 'Play' })] });
  const dom = (id) => d.tasks.find(t => t.id === id).dom;
  eq([dom('Td1'), dom('Td2'), dom('Td3')], ['Health', 'Studies', 'Personal'], 'a phone can send Health and Studies, in any case; an unknown domain falls back to Personal');
  eq(tab(sb, 'Tasks').rowsOf().map(r => r[4]), ['Health', 'Studies', 'Personal'], 'the Domain column is written in readable words');
  tab(sb, 'Inbox').append([[stamp(), 'Task D', '', 'Health', 'Out'], [stamp(), 'Task E', '', 'Studies', 'Desk']]);
  tab(sb, 'Edits').append([['Td3', 'Domain', 'Studies', '', ''], ['Td1', 'Domain', 'Play', '', '']]);
  tab(sb, 'Routines').append([['', 'Routine A', '', 'Active', 'Health', 'Out', '', 'After', '7', '', ''], ['', 'Routine B', '', 'Active', 'Play', 'Home', '', 'After', '7', '', '']]);
  tab(sb, 'Rules').append([['word e', 'Domain', 'health', 'test', 'word'], ['word f', 'Domain', 'Studies', 'test', 'word']]);
  d = sync(sb, { rules: [{ k: 'Keyword A', trait: 'Domain', value: 'Studies' }] });
  eq(['Task D', 'Task E'].map(t => d.tasks.find(x => x.t === t).dom), ['Health', 'Studies'], 'Inbox rows take Health and Studies');
  eq([dom('Td3'), dom('Td1')], ['Studies', 'Health'], 'an Edits row sets Studies; an unknown domain leaves the task as it was');
  eq(tab(sb, 'Edits').rowsOf().map(r => r[3]), ['Done', 'Refused'], 'the unknown domain is refused');
  ok(/Work, Health, Studies, Admin or Personal/.test(tab(sb, 'Edits').rowsOf()[1][4]), 'the refusal names the five domains');
  eq(d.routines.map(r => r.dom), ['Health', 'Admin'], 'a routine takes Health; an unknown domain falls back to Admin');
  eq(d.words.map(w => [w.k, w.value]), [['word e', 'Health'], ['word f', 'Studies']], 'guesser words can name Health and Studies');
  ok(d.rules.some(r => r.k === 'keyword a' && r.trait === 'Domain' && r.value === 'Studies'), 'a correction to Studies is saved as a rule');
  const st = tab(sb, 'Settings');
  st.getRange(st.rowsOf().findIndex(r => r[0] === 'Block colours') + 2, 2).setValue('Health=10, Studies=9, Out=1');
  eq(sync(sb).settings.colors, [['Health', '10'], ['Studies', '9'], ['Out', '1']], 'Block colours take Health and Studies');
  d = sync(sb, { tasks: [task('Td4', 'Task F', { dom: 'Health', wh: 'Out', date: today, time: '09:00', cal: true }), task('Td5', 'Task G', { dom: 'Studies', wh: 'Desk', date: today, time: '10:00', cal: true })] });
  eq(['Td4', 'Td5'].map(id => sb.cals[''].getEventById(d.tasks.find(t => t.id === id).eventId).getColor()), ['10', '9'], 'a Health or Studies block takes its colour');
}

// 25 Show from and Target week: two task columns, through the phone, Inbox and Edits, onto Index and Browse; a held task that comes back is Unblocked in Changes
{
  const sb = load();
  const addD = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return localDay(d); };
  const mondayOf = (ymd) => { const p = ymd.split('-'), d = new Date(+p[0], +p[1] - 1, +p[2]); d.setDate(d.getDate() - (d.getDay() + 6) % 7); return localDay(d); };
  const tasks = tab(sb, 'Tasks');
  eq(tasks.getRange(1, 32, 1, 2).getValues()[0], ['Show from', 'Target week'], 'Tasks has Show from and Target week at the end');
  const later = addD(30), wk = mondayOf(today), wed = addD(((3 - new Date().getDay()) + 7) % 7);
  let d = sync(sb, { tasks: [task('Tf1', 'Task A', { from: later }), task('Tf2', 'Task B', { week: wed }), task('Tf3', 'Task C', { from: 'soon', week: 'next' })] });
  const get = (id) => d.tasks.find(t => t.id === id);
  eq([get('Tf1').from, get('Tf1').week], [later, ''], 'a phone sets Show from');
  eq(get('Tf2').week, mondayOf(wed), 'a Target week on any day of the week is kept as its Monday');
  eq([get('Tf3').from, get('Tf3').week], ['', ''], 'values that are not dates are dropped');
  eq(tasks.rowsOf().find(r => r[0] === 'Tf1').slice(31, 33), [later, ''], 'the row holds the two cells as text');
  d = sync(sb, { tasks: [{ id: 'Tf1', t: 'Task A2', status: 'open', updated: stamp(2) }] });
  eq([get('Tf1').t, get('Tf1').from], ['Task A2', later], 'a copy of the app that sends neither field keeps the stored ones');
  d = sync(sb, { tasks: [task('Tf1', 'Task A2', { from: '', updated: stamp(3) })] });
  eq(get('Tf1').from, '', 'a blank Show from from the app clears it');

  // Inbox: an older tab gains the columns; a bad value is reported and ignored
  const inbox = tab(sb, 'Inbox');
  delete inbox.cells['1,19']; delete inbox.cells['1,20'];
  inbox.append([[stamp(), 'Task D', '', 'Admin', 'Home', '', '', '', '', '', '', '', '', '', '', '', '', '', later, wed],
    [stamp(), 'Task E', '', 'Admin', 'Home', '', '', '', '', '', '', '', '', '', '', '', '', '', 'later', '']]);
  d = sync(sb);
  eq(inbox.getRange(1, 19, 1, 2).getValues()[0], ['Show from', 'Target week'], 'an older Inbox gains Show from and Target week');
  const td = d.tasks.find(t => t.t === 'Task D'), te = d.tasks.find(t => t.t === 'Task E');
  eq([td.from, td.week], [later, mondayOf(wed)], 'an Inbox row sets Show from and Target week');
  ok(te.from === '' && d.warn.some(w => /Task E.*Show from/.test(w)), 'an Inbox Show from that is not a date is reported and left blank');

  // Edits
  tab(sb, 'Edits').append([['Tf2', 'Show from', later, '', ''], ['Tf2', 'Target week', addD(7), '', ''], ['Tf2', 'Show from', '1 Jan', '', ''], ['Tf2', 'Target week', 'next', '', ''], [td.id, 'Target week', '', '', '']]);
  d = sync(sb);
  eq(tab(sb, 'Edits').rowsOf().map(r => r[3]), ['Done', 'Done', 'Refused', 'Refused', 'Done'], 'Edits take a date for either field and refuse anything else');
  eq([get('Tf2').from, get('Tf2').week, d.tasks.find(t => t.id === td.id).week], [later, mondayOf(addD(7)), ''], 'Edits set Show from, move a Target week to its Monday, and a blank clears');
  ok(/Monday/.test(tab(sb, 'Edits').rowsOf()[3][4]), 'the refusal says a Target week is a Monday');

  // Index and Browse carry both columns; an older Browse head is upgraded
  const idx = tab(sb, 'Index'), br = tab(sb, 'Browse');
  eq(idx.getRange(1, 17, 1, 2).getValues()[0], ['Show from', 'Target week'], 'Index ends with Show from and Target week');
  eq(idx.rowsOf().find(r => r[0] === 'Tf2').slice(16, 18), [later, mondayOf(addD(7))], 'Index carries both values');
  delete br.cells['1,22']; delete br.cells['1,23'];
  d = sync(sb, { tasks: [task('Tf4', 'Task F', { week: wk })] });
  eq(br.getRange(1, 22, 1, 2).getValues()[0], ['Show from', 'Target week'], 'an older Browse head gains the two columns');
  eq(br.rowsOf().find(r => r[0] === 'Tf4').slice(21, 23), ['', wk], 'Browse carries both values');

  // Changes: a task held back by Show from is Unblocked on the day it comes back, once, if it was ranked before that day
  tab(sb, 'Order').append([['Tf4', '1'], ['Tf2', '2']]);
  sync(sb);
  const row = (id) => tasks.rowsOf().findIndex(r => r[0] === id) + 2;
  tasks.getRange(row('Tf4'), 30).setValue(new Date(Date.now() - 2 * 86400000).toISOString());   // ranked two days ago
  tasks.getRange(row('Tf4'), 23).setValue(new Date(Date.now() - 3 * 86400000).toISOString());   // edited before that
  tasks.getRange(row('Tf4'), 32).setValue(today);
  sync(sb);
  const ch = () => tab(sb, 'Changes').rowsOf().filter(r => r[1] === 'Tf4' || r[1] === 'Tf2').map(r => [r[0], r[1], r[11]]);
  eq(ch(), [['Unblocked', 'Tf4', today]], 'a task whose Show from is today and was ranked before is Unblocked; one still held back is not');
  tasks.getRange(row('Tf4'), 30).setValue(new Date().toISOString());
  sync(sb);
  eq(ch(), [], 'once ranked again it leaves Changes');

  // A Tasks tab from 1.15.0 gains the two columns with its data
  const sb2 = load(), t2 = tab(sb2, 'Tasks');
  delete t2.cells['1,32']; delete t2.cells['1,33'];
  t2.append([['Tg1', 'Task G', 'Open', 'Active', 'Admin', 'Home', '', '', '', '', '', '', '', '', '', '', '', '', '', 'app', '', '2026-11-01T00:00:00.000Z', '2026-11-02T00:00:00.000Z', '', '', '', '', '', '', '', today]]);
  const g = sync(sb2).tasks.find(t => t.id === 'Tg1');
  eq([g.t, g.pick, g.from, g.week], ['Task G', today, '', ''], 'an older Tasks tab keeps its data and the two fields start blank');
  ok(t2.getRange(1, 33).getValue() === 'Target week' && t2.textCols.has(32) && t2.textCols.has(33), 'the two columns are added as plain text');
}

// 26 one sync carries the day's sequence together with Show from and Target week
{
  const sb = load();
  const addD = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return localDay(d); };
  const mondayOf = (ymd) => { const p = ymd.split('-'), d = new Date(+p[0], +p[1] - 1, +p[2]); d.setDate(d.getDate() - (d.getDay() + 6) % 7); return localDay(d); };
  eq(sb.VERSION_, '1.16.2', 'the script is version 1.16.2');
  sync(sb, { tasks: [task('Ts1', 'Task A', { from: addD(10) }), task('Ts2', 'Task B', { week: today })] });
  tab(sb, 'Settings').append([['Core', 'Item A, Item B']]);
  tab(sb, 'Order').append([['Outline', '', today + ' Ts2 c1 Ts1 c0']]);
  const d = sync(sb);
  eq(d.day.named, ['Ts2', 'c1', 'Ts1', 'c0'], 'the reply carries the day\'s sequence from the Outline row');
  const a = d.tasks.find(t => t.id === 'Ts1'), b = d.tasks.find(t => t.id === 'Ts2');
  eq([a.from, a.week, b.from, b.week], [addD(10), '', '', mondayOf(today)], 'and the same reply carries Show from and Target week');
  eq(tab(sb, 'Index').getRange(1, 17, 1, 2).getValues()[0], ['Show from', 'Target week'], 'Index keeps both columns after the Outline row is applied');
}

// 27 the key is asked of every request, and the script's address alone gives nothing away
{
  const sb = load();
  const key = sb.props.KEY;
  const refused = (body) => { const r = post(sb, body); return !r.ok && r.auth === true && r.data === undefined; };
  ok(refused({ action: 'sync', tasks: [task('Ta1', 'Task A')] }), 'a request without a key is refused');
  ok(refused({ key: '', action: 'sync' }), 'an empty key is refused');
  ok(refused({ key: key.slice(0, 8), action: 'sync' }), 'the first part of the key is refused');
  eq(tab(sb, 'Tasks').rowsOf().length, 0, 'a refused request writes nothing');
  delete sb.props.KEY;
  ok(refused({ action: 'sync' }) && refused({ key: null, action: 'sync' }) && refused({ key: '', action: 'sync' }), 'with no key stored, every request is refused');
  const got = vm.runInContext('doGet()', sb).text;
  sb.props.KEY = key;
  ok(!vm.runInContext('doGet()', sb).text.includes(key) && !got.includes('key'), 'opening the address shows no key');
}

// 28 the lock: held while a request or the timer works, and let go afterwards, after an error too
{
  const sb = load();
  let held = false;
  sb.LockService = { getScriptLock: () => ({ waitLock() { if (held) throw new Error('locked'); held = true; }, releaseLock() { held = false; } }) };
  const seen = [];
  sb.look = () => seen.push(held);
  vm.runInContext('var syncKept_ = sync_; sync_ = function (b) { look(); return syncKept_(b); }; var dayKept_ = dayStep_; dayStep_ = function (a, b) { look(); return dayKept_(a, b); };', sb);
  sync(sb);
  eq([seen.every(x => x), seen.length > 0, held], [true, true, false], 'a sync works under the lock and lets it go');
  seen.length = 0;
  vm.runInContext('tick()', sb);
  eq([seen, held], [[true], false], 'the timer works under the lock and lets it go');
  held = true;
  const busy = post(sb, { key: sb.props.KEY, action: 'sync', tasks: [task('Ta1', 'Task A')] });
  ok(!busy.ok && /busy/.test(busy.error) && tab(sb, 'Tasks').rowsOf().length === 0, 'while another run holds the lock, a request is turned away and writes nothing');
  held = false;
  const inbox = tab(sb, 'Inbox');
  sb.sheets.splice(sb.sheets.indexOf(inbox), 1);
  const bad = post(sb, { key: sb.props.KEY, action: 'sync' });
  ok(!bad.ok && /"Inbox" tab is missing.*setup/.test(bad.error), 'a missing tab is reported by name, with what to run');
  ok(!held, 'the lock is let go after a request that failed');
  let threw = false;
  try { vm.runInContext('tick()', sb); } catch (err) { threw = true; }
  ok(threw && !held, 'the lock is let go after a timer run that failed');
}

// 29 what a phone sends is checked; the newer copy rule keeps what only the sheet knows
{
  const sb = load();
  const row = (id) => tab(sb, 'Tasks').rowsOf().find(r => r[0] === id);
  const same = stamp(), made = '2026-11-01T00:00:00.000Z';
  let d = sync(sb, { tasks: [task('Ta1', 'Task A', { created: made, updated: same, date: today, time: '9:05', cal: true, week: today })] });
  const get = (id) => d.tasks.find(t => t.id === id);
  eq(get('Ta1').time, '09:05', 'a time is kept as hh:mm');
  const eventId = get('Ta1').eventId, week = get('Ta1').week;
  d = sync(sb, { tasks: [{ id: 'Ta1', t: 'Task A', status: 'open', date: today, time: '09:05', cal: true, pick: today, updated: get('Ta1').updated }] });
  eq(get('Ta1').pick, today, 'a pick travels although it does not change Updated');
  eq([get('Ta1').created, get('Ta1').eventId, get('Ta1').week], [made, eventId, week], 'a copy without them keeps the stored Created, event and Target week');
  eq(sb.cals[''].events.length, 1, 'and no second block is made');
  d = sync(sb, { tasks: [task('Ta2', 'Task B', { date: today, time: '24:00' }), task('Ta3', 'Task C', { date: today, time: '10:60' }), task('Ta4', 'Task D', { time: '10:00' })] });
  eq([get('Ta2').time, get('Ta3').time, get('Ta4').time], ['', '', ''], 'an impossible time, and a time without a date, are dropped');
  d = sync(sb, { tasks: [task('a b', 'Task E'), task('<i>x', 'Task E'), task('Ta', 'Task E')] });
  ok(!d.tasks.some(t => t.t === 'Task E') && d.warn.length === 3, 'an ID that is not 3 to 40 letters, digits, - or _ is refused');
  d = sync(sb, { tasks: [task('Ta5', 'Task F\u0007' + 'x'.repeat(400), { notes: 'n\u0000' + 'y'.repeat(3999), status: 'done' }), task('Ta6', 'Task G', { doneAt: stamp() })] });
  eq([get('Ta5').t.length, get('Ta5').t.slice(0, 7), get('Ta5').notes.length], [300, 'Task Fx', 4000], 'control characters are removed; a title holds 300 characters and notes 4000');
  ok(/^\d{4}-/.test(get('Ta5').doneAt), 'a finished task sent without Done at gets one');
  eq(get('Ta6').doneAt, '', 'an open task has no Done at');
  const sh = tab(sb, 'Tasks'), copy = row('Ta6').slice(0, 33);
  copy[1] = 'Task H';
  sh.append([copy]);
  d = sync(sb);
  eq(d.tasks.filter(t => t.id === 'Ta6').map(t => t.t), ['Task G'], 'of two rows with one ID, the first is used');
  ok(/Ta6 appears on more than one row/.test(d.warn.join(' ')), 'and the second is reported');
}

// 30 Inbox rows that are blank, odd or point at each other
{
  const sb = load();
  sync(sb, { tasks: [task('Ta1', 'Task A', { status: 'done', doneAt: stamp() }), task('Ta2', 'Task B')] });
  tab(sb, 'Inbox').append([
    [stamp(), '   '], [stamp(), '', '', 'Admin', 'Home'],
    [stamp(), 'Task C', 'Soon', 'Play', 'Moon', '', '', '', '', '', '', '10:00', '', '', '', '', '', '45'],
    [stamp(), 'Task D', '', 'Admin', ''], [stamp(), 'Task E', '', '', 'Home'], [stamp(), 'Task F'],
    [stamp(), 'Task B', '', 'Admin', 'Home'], [stamp(), 'Task G', '', 'Admin', 'Home', '', '', '', '', 'task b'],
    [stamp(), 'Task H', '', 'Admin', 'Home', '', '', '', '', 'Task A'],
    [stamp(), 'Task I', '', 'Admin', 'Home', '', '', '', '', 'Task J'], [stamp(), 'Task J', '', 'Admin', 'Home', '', '', '', '', 'Task I'],
    [stamp(), 'Task K', '', 'Admin', 'Home', '', '', '', '', '', '', '', '', '', '', '', '', '', '', 'soon'],
  ]);
  const d = sync(sb), by = (t) => d.tasks.find(x => x.t === t), bs = d.tasks.filter(x => x.t === 'Task B');
  eq(d.tasks.filter(t => t.status === 'open').length, 11, 'rows without a title make no task');
  eq([by('Task C').tier, by('Task C').dom, by('Task C').wh, by('Task C').time, by('Task C').dur], ['Active', 'Personal', 'Phone', '', 60], 'unknown values and a time without a date fall back to defaults');
  eq(['Task D', 'Task E', 'Task F'].map(t => [by(t).guessed, by(t).src]), [[true, 'Inbox:w'], [true, 'Inbox:d'], [true, 'Inbox:dw']], 'a blank Domain or Where is marked as guessed, and Source says which');
  eq(by('Task G').after, bs.find(x => x.id !== 'Ta2').id, 'After takes a row of the same batch before an open task with that title');
  eq(by('Task H').after, '', 'After by title does not take a finished task');
  ok(!(by('Task I').after === by('Task J').id && by('Task J').after === by('Task I').id), 'two rows that wait for each other do not make a loop');
  ok(d.warn.some(w => /Task K.*Target week/.test(w)), 'an Inbox Target week that is not a date is reported');
}

// 31 Edits: what is refused changes nothing; clearing a value clears what hangs on it
{
  const sb = load();
  sync(sb, { tasks: [task('Ta1', 'Task A', { date: today, time: '10:00', cal: true, guessed: true }), task('Ta2', 'Task B', { after: 'Ta1' }),
    task('Ta3', 'Task C', { status: 'done', doneAt: stamp() }), task('Ta4', 'Task D', { date: today, time: '11:00', cal: true }), task('Ta5', 'Task E')] });
  const before = sync(sb).tasks, was = (id) => before.find(t => t.id === id);
  const run = (rows) => { const from = tab(sb, 'Edits').rowsOf().length; tab(sb, 'Edits').append(rows); const d = sync(sb);
    return { d, status: tab(sb, 'Edits').rowsOf().slice(from).map(r => r[3]), get: (id) => d.tasks.find(t => t.id === id) }; };
  let r = run([['Ta2', 'Title', ''], ['Ta2', 'Status', 'Finished'], ['Ta2', 'Where', 'Moon'], ['Ta2', 'Due time', '25:00'], ['Ta2', 'Block length', '45'],
    ['Ta2', 'Waits for', 'Ta2'], ['Ta2', 'Waits for', 'Task Z']]);
  eq(r.status, Array(7).fill('Refused'), 'a blank title, an unknown value, a bad time or length, and a wait on itself or on nothing are refused');
  eq(r.get('Ta2'), was('Ta2'), 'and the task is as it was');
  r = run([['Ta2', 'Waits for', ''], ['Ta3', 'Status', 'Open'], ['Ta1', 'Due date', ''], ['Ta4', 'Due time', ''], ['Ta5', 'Calendar block', 'Yes'], ['Ta1', 'Domain', 'Work']]);
  eq(r.status, Array(6).fill('Done'), 'clearing and reopening are applied');
  eq(r.get('Ta2').after, '', 'a blank Waits for removes the link');
  eq([r.get('Ta3').status, r.get('Ta3').doneAt], ['open', ''], 'reopening a task clears Done at');
  eq([r.get('Ta1').date, r.get('Ta1').time, r.get('Ta1').cal], ['', '', false], 'clearing the date clears the time and the block');
  eq([r.get('Ta4').cal, r.get('Ta5').cal], [false, false], 'a block needs a date and a time');
  eq(r.get('Ta1').guessed, false, 'setting Domain confirms a guess');
  ok(r.get('Ta2').updated > was('Ta2').updated, 'an edit moves Updated, so an older copy on a phone cannot undo it');
}

// 32 core ticks: only what is ticked can be unticked, and only items that exist
{
  const sb = load();
  const st = tab(sb, 'Settings');
  st.getRange(st.rowsOf().findIndex(r => r[0] === 'Core') + 2, 2).setValue('Item A, Item B');
  tab(sb, 'Edits').append([['Core', 'Tick', 'c0'], ['Core', 'Untick', 'c1'], ['Core', 'Tick', 'c2'], ['Core', 'Tick', 'a0']]);
  const d = sync(sb);
  eq(d.day.ticks, ['c0'], 'unticking an item that is not ticked leaves the others');
  eq(tab(sb, 'Edits').rowsOf().map(r => r[3]), ['Done', 'Done', 'Refused', 'Refused'], 'a code past the last item is refused');
}

// 33 waits-for: a task cannot wait on itself; a link to nothing does not block; an open step further back does
{
  const sb = load();
  const d = sync(sb, { tasks: [task('Ta1', 'Task A', { after: 'Ta1' }), task('Ta2', 'Task B', { after: 'Zz9' }), task('Ta3', 'Task C'),
    task('Ta4', 'Task D', { after: 'Ta3', status: 'done', doneAt: stamp() }), task('Ta5', 'Task E', { after: 'Ta4' })] });
  eq(d.tasks.find(t => t.id === 'Ta1').after, '', 'a task sent as waiting on itself loses the link');
  const br = (name) => tab(sb, 'Browse').rowsOf().find(r => r[1] === name).slice(11, 13);
  eq(br('Task B'), ['', 'Yes'], 'a link that points at no task blocks nothing');
  eq(br('Task E'), ['Task C', 'Waiting'], 'a finished step does not hide an open step before it');
}

// 34 finished and dropped tasks and the history window
{
  const sb = load();
  const st = tab(sb, 'Settings');
  st.getRange(st.rowsOf().findIndex(r => r[0] === 'Done history (days)') + 2, 2).setValue('10');
  const ago = (n) => new Date(Date.now() - n * 86400000).toISOString();
  tab(sb, 'Tasks').append([['Ta5', 'Task E', 'Done', 'Active', 'Admin', 'Home', '', '', '', '', '', '', '', '', '', '', '', '', '', 'app', '', ago(40), ago(30), '']]);
  const d = sync(sb, { tasks: [task('Ta1', 'Task A', { status: 'dropped', doneAt: ago(2), updated: ago(2) }), task('Ta2', 'Task B', { status: 'done', doneAt: ago(20), updated: ago(20) }),
    task('Ta3', 'Task C', { status: 'dropped', doneAt: ago(20), updated: ago(20) })] });
  eq(d.tasks.map(t => [t.t, t.status]), [['Task A', 'dropped']], 'a dropped task comes back inside the history window of Settings, older finished and dropped tasks do not, with or without Done at');
}

// 35 calendar blocks against hand changes in Google Calendar
{
  const sb = load();
  const main = sb.cals[''], at = (h, m) => { const x = new Date(); x.setHours(h, m || 0, 0, 0); return x; };
  let d = sync(sb, { tasks: [task('Ta1', 'Task A', { date: today, time: '09:00', cal: true }), task('Ta2', 'Task B', { date: today, time: '11:00', cal: true })] });
  const get = (id) => d.tasks.find(t => t.id === id), ev = (id) => main.getEventById(get(id).eventId), was = get('Ta1').updated, e1 = ev('Ta1');
  e1.setTime(at(14), at(14, 45));
  while (new Date().toISOString() <= was) { /* a later millisecond */ }
  d = sync(sb);
  eq([get('Ta1').time, get('Ta1').dur], ['14:00', 60], 'a moved block of an odd length moves the task and leaves its block length');
  ok(get('Ta1').updated > was, 'and moves Updated, so the phone\'s older copy cannot move it back');
  d = sync(sb, { tasks: [task('Ta2', 'Task B', { status: 'done', date: today, time: '11:00', cal: true, updated: stamp(1) })] });
  const e2 = ev('Ta2');
  e2.setTime(at(16), at(17)); e2.setTitle('Task B, as it went');
  d = sync(sb);
  eq([e2.start.getHours(), e2.title], [16, 'Task B, as it went'], 'a finished task that was not edited leaves its record alone');
  main.events.splice(main.events.indexOf(e1), 1);
  d = sync(sb, { tasks: [task('Ta1', 'Task A', { date: today, time: '10:00', cal: true, updated: stamp(2) })] });
  eq([main.events.filter(e => e.title === 'Task A').map(e => e.start.getHours()), get('Ta1').cal, get('Ta1').time], [[10], true, '10:00'], 'a task changed on the phone after its event was deleted gets a new one');
  tab(sb, 'Tasks').append([['Ta3', 'Task C', 'Open', 'Active', 'Admin', 'Home', '', '', '', '', '', today, '', 'Yes', '60']]);
  d = sync(sb);
  eq([main.events.filter(e => e.title === 'Task C').length, d.warn], [0, []], 'a row switched to a block without a time gets no event');
  const st = tab(sb, 'Settings'), put = (name, v) => st.getRange(st.rowsOf().findIndex(r => r[0] === name) + 2, 2).setValue(v);
  put('Block colours', 'Home=12, Home=0, Home=11');
  eq(sync(sb).settings.colors, [['Home', '11']], 'a colour ID outside 1 to 11 is skipped');
  put('Block calendar', 'b@example.test');
  sync(sb, { tasks: [task('Ta4', 'Task D', { date: today, time: '18:00', cal: true })] });
  eq(sb.cals['b@example.test'].events.map(e => e.title), ['Task D'], 'a new block goes to the block calendar of Settings');
  put('Block calendar', 'missing@example.test');
  d = sync(sb, { tasks: [task('Ta5', 'Task E', { date: today, time: '19:00', cal: true })] });
  ok(d.warn.some(w => /block calendar was not found/.test(w)), 'a block calendar that is not found is reported');
}

// 36 events changed in the app: days, all-day events, occurrences and series
{
  const sb = load();
  const main = sb.cals[''], at = (h, m, plus) => { const x = new Date(); x.setDate(x.getDate() + (plus || 0)); x.setHours(h, m || 0, 0, 0); return x; };
  const next = localDay(at(0, 0, 2));
  const a = main.createEvent('Event A', at(13), at(13, 30));
  const send = (ev, more) => sync(sb, { events: [Object.assign({ id: ev.id, calId: '' }, more)] });
  send(a, { date: next });
  eq([localDay(a.start), a.start.getHours(), (a.end - a.start) / 60000], [next, 13, 30], 'a new day keeps the time and the length');
  send(a, { end: '12:00' });
  eq([a.start.getHours(), (a.end - a.start) / 60000], [13, 30], 'an end before the start is not taken');
  send(a, { time: '' });
  eq([a.allDay, localDay(a.start)], [true, next], 'clearing the time makes the event all day');
  const o1 = main.createEvent('Event B', at(9), at(9, 30)), o2 = main.createEvent('Event B', at(16), at(16, 30));
  o1.id = o2.id = 'series2@mock'; o1.rec = o2.rec = true;
  send(o2, { scope: 'one', od: today, ot: '16:00', time: '17:00' });
  eq([o1.start.getHours(), o2.start.getHours()], [9, 17], 'of two occurrences on one day, the one at the time named is changed');
  send(o2, { od: today, ot: '17:00', t: 'Event B (one)' });
  eq([o1.title, o2.title], ['Event B', 'Event B (one)'], 'without a scope, only one occurrence is changed');
  const patches = [];
  sb.Calendar = { Events: { get: () => ({ start: { dateTime: at(16).toISOString() }, end: { dateTime: at(16, 30).toISOString() } }), patch: (body, cal, id) => patches.push([cal, id, body.start.dateTime, body.end.dateTime]) } };
  let d = send(o1, { scope: 'all', od: today, ot: '09:00', time: '23:45' });
  send(o1, { scope: 'all', od: today, ot: '09:00', end: '18:00' });
  eq(patches, [['primary', 'series2', today + 'T23:45:00', localDay(at(0, 0, 1)) + 'T00:15:00'], ['primary', 'series2', today + 'T16:00:00', today + 'T18:00:00']],
    'moving a series keeps its length, past midnight too; a new end alone keeps the start');
  eq(d.warn, [], 'with the Calendar API service there is no warning');
  d = send(o1, { scope: 'all', od: today, ot: '09:00', date: next });
  ok(d.warn.some(w => /day of every occurrence/.test(w)), 'the day of a whole series is left to Google Calendar, and the reply says so');
}

// 37 what a sync returns about events
{
  const sb = load();
  const main = sb.cals[''], at = (plus) => { const x = new Date(); x.setDate(x.getDate() + plus); x.setHours(10, 0, 0, 0); return x; };
  const ids = Array.from({ length: 22 }, (x, i) => 'Tx' + (100 + i));
  sync(sb, { tasks: ids.map((id, i) => task(id, 'Task ' + i)) });
  main.createEvent('Event A', at(6), at(6), { description: 'Docket: ' + ids.join(', ') });
  main.createEvent('Event A', new Date(at(6).getTime()), new Date(at(6).getTime() + 3600000), { description: 'Docket: ' + ids.join(', ') });
  main.createEvent('Event B', at(8), new Date(at(8).getTime() + 3600000));
  const evs = sync(sb).events;
  eq(evs.map(e => e.t).filter(t => t === 'Event B'), [], 'events past the next seven days are not listed');
  eq(evs.find(e => e.tasks.length).tasks.length, 20, 'an event links at most 20 tasks');
}

// 38 the day's ticks and order: a repeated stamp, another date, a dropped task, long lists
{
  const sb = load();
  const yesterday = localDay(new Date(Date.now() - 86400000)), at = '2026-11-30T10:00:00.000Z';
  sync(sb, { day: { date: today, ticks: ['a1'], stamp: at } });
  sync(sb, { day: { date: today, ticks: ['b1'], stamp: '2026-11-30T09:00:00.000Z' } });
  let d = sync(sb, { day: { date: today, ticks: ['a1'], stamp: at } });
  eq(d.day.ticks, ['a1', 'b1'], 'the same stamp sent again only adds, so a tick that joined since stays');
  d = sync(sb, { day: { date: yesterday, ticks: ['c1'], stamp: at }, tasks: [task('Ta1', 'Task A', { status: 'dropped', doneAt: stamp() })] });
  eq([d.day.date, d.day.ticks], [today, ['a1', 'b1']], 'the reply carries today\'s row, whatever date was sent');
  eq(tab(sb, 'Day').rowsOf().find(r => r[0] === today)[3], '', 'a dropped task is not counted as finished');
  const o = sync(sb, { order: { date: today, lists: { next: { stamp: new Date().toISOString(), ids: Array.from({ length: 320 }, (x, i) => 'i' + i) } } } }).order;
  eq(o.lists.next.ids.length, 300, 'a list keeps at most 300 ids');
}

// 39 Order rows: what a blank, a hyphen and the limits do
{
  const sb = load();
  sync(sb, { tasks: [task('Ta1', 'Task A')] });
  const ord = tab(sb, 'Order');
  const get = () => sync(sb).tasks[0];
  ord.append([['Ta1', '1', 'r'.repeat(400), 'Place A', '2026-12-05', '60']]);
  let t = get();
  eq([t.why.length, t.lead], [300, '60'], 'a reason holds 300 characters, and 60 lead days are allowed');
  ord.append([['Ta1', '2']]);
  t = get();
  eq([t.pos, t.pair, t.soft, t.lead], ['2', 'Place A', '2026-12-05', '60'], 'blank cells keep the pairing, the soft date and the lead days');
  ord.append([['Ta1', '', '', '-', '', '-']]);
  t = get();
  eq([t.pair, t.soft, t.lead], ['', '2026-12-05', ''], 'a hyphen clears the lead days and the pairing and leaves the soft date');
}

// 40 Browse, Changes and Events details
{
  const sb = load();
  const addD = (n) => { const x = new Date(); x.setDate(x.getDate() + n); return localDay(x); };
  sync(sb, { tasks: [task('Ta1', 'Task A', { date: addD(2), wh: 'Desk' }), task('Ta2', 'Task B', { date: addD(3), wh: 'Home' }), task('Ta3', 'Task C', { after: 'Ta4' }), task('Ta4', 'Task D', { status: 'done', doneAt: stamp(-60) })] });
  const br = tab(sb, 'Browse').rowsOf();
  eq(br.slice(0, 2).map(r => [r[2], r[6]]), [['Prio', 'Online'], ['Active', 'Physical']], 'a task due within the Prio window is shown as Prio; Desk is online, Home is physical');
  tab(sb, 'Order').append([['Ta3', '1']]);
  sync(sb);
  ok(!tab(sb, 'Changes').rowsOf().some(r => r[1] === 'Ta3'), 'a step finished before the ranking does not count as newly unblocked');

  const main = sb.cals[''], at = (h) => { const x = new Date(); x.setHours(h, 0, 0, 0); return x; };
  const ev = () => tab(sb, 'Events').rowsOf().find(r => r[1] === 'Event A');
  const a = main.createEvent('Event A', at(13), at(14));
  sync(sb);
  a.setTime(at(13), at(15));
  sync(sb);
  eq([ev()[4], ev()[7]], ['15:00', 'Moved'], 'a new end time alone counts as Moved');
  main.events.splice(main.events.indexOf(a), 1);
  sync(sb);
  main.events.push(a);
  sync(sb);
  eq(ev()[7], 'Added', 'a cancelled event that comes back is Added again');
}

// 41 the ten-minute timer does all the sheet work without a phone
{
  const sb = load();
  tab(sb, 'Inbox').append([[stamp(), 'Task A', '', 'Admin', 'Home', '', '', '', '', '', today, '15:00', '', '', '', '', 'Yes']]);
  vm.runInContext('tick()', sb);
  eq(sb.cals[''].events.map(e => e.title), ['Task A'], 'the timer makes a calendar block');
  eq(tab(sb, 'Changes').rowsOf().map(r => [r[0], r[2]]), [['New', 'Task A']], 'the timer rewrites Changes');
}

// 42 dates the way a person or Sheets may leave them
{
  const sb = load();
  sync(sb, { tasks: [task('Ta1', 'Task A', { week: '2026-12-06' })] });
  eq(tab(sb, 'Tasks').rowsOf()[0][32], '2026-11-30', 'a Sunday belongs to the week of the Monday before it');
  tab(sb, 'Tasks').append([['Ta2', 'Task B', 'Open', 'Active', 'Admin', 'Home', '', '', '', '', '', new Date(2026, 11, 1), new Date(2026, 11, 1, 9, 30)]]);
  const t = sync(sb).tasks.find(x => x.id === 'Ta2');
  eq([t.date, t.time], ['2026-12-01', '09:30'], 'a cell Sheets turned into a date or a time still reads as text');
}

// 43 routines and rules typed by hand
{
  const sb = load();
  tab(sb, 'Routines').append([['R4', 'Routine A', '', '', '', '', '', '', '', '', 'off'], ['', 'Routine B', '', '', '', '', '', '', '', '', 'FALSE'], ['', 'Routine C', '', '', '', '', '', '', '', '', '0']]);
  tab(sb, 'Rules').append([['Keyword A', 'Colour', 'Home'], ['Keyword B', 'Where', 'Moon'], ['Keyword C', 'Domain', 'Admin']]);
  const d = sync(sb, { rules: [{ k: 'keyword d', trait: 'Where', value: 'Moon' }] });
  eq(d.routines.map(r => [r.id, r.on]), [['R4', false], ['R5', false], ['R6', false]], 'a new routine is numbered after the highest ID; off, FALSE and 0 switch one off');
  eq(d.rules.map(r => r.k), ['keyword c'], 'a rule with an unknown trait or value is not read, and a keyword is read lower-cased');
  eq(tab(sb, 'Rules').rowsOf().length, 3, 'a correction with an unknown value is not saved');
}

// 44 setup run again loses nothing; an older, narrower Tasks tab is widened
{
  const sb = load();
  sync(sb, { tasks: [task('Ta1', 'Task A', { notes: 'Note A' })] });
  const before = JSON.stringify(sb.sheets.map(s => [s.name, s.rowsOf()])), key = sb.props.KEY;
  vm.runInContext('setup()', sb);
  eq([JSON.stringify(sb.sheets.map(s => [s.name, s.rowsOf()])) === before, sb.props.KEY === key, tab(sb, 'Tasks').protections.length], [true, true, 1], 'setup run twice keeps every row, the key and one protection');
  const sb2 = load(), t2 = tab(sb2, 'Tasks');
  for (let c = 25; c <= 33; c++) delete t2.cells['1,' + c];
  t2.maxCols = 24;
  const r = post(sb2, { key: sb2.props.KEY, action: 'sync', tasks: [task('Ta1', 'Task A')] });
  ok(r.ok && t2.getMaxColumns() === 33 && t2.getRange(1, 33).getValue() === 'Target week', 'a Tasks tab of 24 columns is widened without running setup');
}

// Events that moved: an event is Cancelled only when it is gone
{
  const at = (h, m, plus) => { const x = new Date(); x.setDate(x.getDate() + (plus || 0)); x.setHours(h, m, 0, 0); return x; }, dayOf = (plus) => localDay(at(12, 0, plus));
  const setup2 = () => { const sb = load(), cal = sb.cals['']; return { sb, cal, rows: () => tab(sb, 'Events').rowsOf().map(r => [r[1], r[2], r[3], r[7], r[9]]), kinds: () => tab(sb, 'Changes').rowsOf().map(r => r[0]) }; };
  const old = (e) => { e.created = new Date(2020, 0, 1); return e; };
  let x = setup2(), e = old(x.cal.createEvent('Event A', at(9, 0, 1), at(10, 0, 1))); sync(x.sb);
  e.setTime(at(11, 0, 12), at(12, 0, 12)); sync(x.sb);
  const far = [['Event A', dayOf(12), '11:00', 'Moved', dayOf(1) + ' 09:00-10:00 Event A']];
  eq(x.rows(), far, 'an event moved past the seven days shown is Moved to its new day, with the old one in Was');
  eq(x.kinds(), ['Event moved'], 'and Changes lists it as moved');
  const stampAt = tab(x.sb, 'Events').rowsOf()[0][8]; sync(x.sb); eq([x.rows(), tab(x.sb, 'Events').rowsOf()[0][8]], [far, stampAt], 'the next run leaves it alone');
  e.deleteEvent(); sync(x.sb); eq(x.rows().map(r => r[3]), ['Cancelled'], 'and once it is deleted it is Cancelled');

  x = setup2(); e = old(x.cal.createEvent('Event A', at(9, 0, 1), at(10, 0, 1))); sync(x.sb); e.setTime(at(9, 0, -3), at(10, 0, -3)); sync(x.sb);
  eq(x.rows().map(r => r[3]), ['Cancelled'], 'an event moved to a past day is no longer ahead, so it is Cancelled');

  const series = (n) => { const y = setup2(), list = []; for (let i = 0; i < n; i++) { const o = old(y.cal.createEvent('Event B', at(9, 0, 1 + i * 3), at(10, 0, 1 + i * 3))); o.id = 'series2@mock'; o.rec = true; list.push(o); } sync(y.sb); return Object.assign(y, { list }); };
  x = series(2); x.list[0].setTime(at(15, 0, 2), at(16, 0, 2)); sync(x.sb);
  eq(x.rows(), [['Event B', dayOf(2), '15:00', 'Moved', dayOf(1) + ' 09:00-10:00 Event B'], ['Event B', dayOf(4), '09:00', '', '']], 'one day of a repeating event moved to another day is Moved, once, and the other days are untouched');
  eq(x.kinds(), ['Event moved'], 'and Changes lists only the move');
  x = series(2); x.list[0].deleteEvent(); sync(x.sb);
  eq(x.rows().map(r => [r[1], r[3]]), [[dayOf(1), 'Cancelled'], [dayOf(4), '']], 'one day of a repeating event taken out is Cancelled');
  // A day that only came into view as the week rolled on is not where the missing one went.
  x = series(1); x.sb.props.EVENTS_SEEN = new Date(at(12, 0, -1)).toISOString(); x.list[0].deleteEvent(); const later = old(x.cal.createEvent('Event B', at(9, 0, 6), at(10, 0, 6))); later.id = 'series2@mock'; later.rec = true; sync(x.sb);
  eq(x.rows().map(r => [r[1], r[3]]), [[dayOf(1), 'Cancelled'], [dayOf(6), '']], 'a later day that has just come into view is not mistaken for the move');
}

// A core code with leading zeros is the same item
{
  const sb = load(), st = tab(sb, 'Settings'); st.getRange(st.rowsOf().findIndex(r => r[0] === 'Core') + 2, 2).setValue('Item A');
  tab(sb, 'Edits').append([['Core', 'Tick', 'c00']]); eq(sync(sb).day.ticks, ['c0'], 'Tick c00 ticks c0, under the code the app knows');
}

console.log(fails ? fails + ' of ' + count + ' checks failed' : 'all ' + count + ' back-end checks pass');
process.exit(fails ? 1 : 0);
