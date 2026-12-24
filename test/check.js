// The smallest possible test helper: named checks, a count, and an exit code.
let fails = 0, count = 0;
const only = (process.argv[2] || '').toLowerCase();   // part of an area's name, to run that area alone
const ok = (cond, name, detail) => { count++; if (cond) return true; fails++; console.log('  FAIL  ' + name + (detail === undefined ? '' : '\n        ' + detail)); return false; };
/** Equal by value; a failure prints both sides. */
const same = (got, want, name) => { const g = JSON.stringify(got), w = JSON.stringify(want); return ok(g === w, name, 'got  ' + g + '\n        want ' + w); };
/** The call must throw, with a message that matches. */
const throws = (fn, re, name) => { try { fn(); } catch (e) { return ok(re.test(e.message), name, 'threw "' + e.message + '"'); } return ok(false, name, 'did not throw'); };
/** One area of the app. An error inside it is a failure of that area, and the areas after it still run. */
async function area(name, fn) {
  if (only && name !== 'No errors' && !name.toLowerCase().includes(only)) return;
  const f = fails, c = count, t = Date.now();
  try { await fn(); } catch (e) { count++; fails++; console.log('  FAIL  ' + name + ' stopped: ' + String(e && e.message || e).split('\n').slice(0, 4).join('\n        ')); }
  console.log((fails > f ? 'FAILED  ' : 'ok      ') + name + ' (' + (count - c) + ' checks, ' + ((Date.now() - t) / 1000).toFixed(1) + ' s)');
}
const finish = what => { console.log(fails ? fails + ' of ' + count + ' ' + what + ' checks failed' : 'all ' + count + ' ' + what + ' checks pass' + (only ? ' (only "' + only + '")' : '')); process.exit(fails ? 1 : 0); };
module.exports = { ok, same, throws, area, finish };
