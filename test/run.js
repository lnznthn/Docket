// The quick tests, about 20 seconds: node test/run.js. Before a release, add every screen, about 5 minutes more: node test/run.js all
// One part only: node test/run.js files | backend | app | e2e
const { spawnSync } = require('child_process'), path = require('path');
const FILE = { files: 'files.test.js', backend: 'backend.test.js', app: 'app.test.js', e2e: 'e2e.js' }, want = process.argv[2];
const parts = want === 'all' ? Object.keys(FILE) : want ? [want].filter(p => FILE[p]) : ['files', 'backend', 'app'];
if (!parts.length) { console.log('Parts: ' + Object.keys(FILE).join(', ') + ', or all'); process.exit(2); }
const bad = parts.filter(p => spawnSync(process.execPath, [path.join(__dirname, FILE[p])], { stdio: 'inherit' }).status !== 0);
console.log(bad.length ? '\nNOT SAFE TO RELEASE: ' + bad.join(', ') + ' failed' : '\nALL TESTS PASS' + (want === 'all' ? '' : want ? ' (' + want + ' only)' : ' (quick; run "node test/run.js all" before a release)'));
process.exit(bad.length ? 1 : 0);
