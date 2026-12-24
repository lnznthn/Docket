// The files as they would be published: nothing empty, versions in step, everything the offline copy needs in place.
const fs = require('fs'), path = require('path'), vm = require('vm'), crypto = require('crypto');
const { ok, same, area, finish } = require('./check');
const { wanted, written } = require('./policy');
const ROOT = path.join(__dirname, '..'), read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');

(async () => {
  const html = read('index.html'), sw = read('sw.js');
  const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)];

  await area('Files: release', () => {
    ok(sw.trim().length > 500, 'sw.js is not empty or cut short', sw.length + ' characters');
    for (const h of ['install', 'activate', 'fetch', 'message']) ok(sw.includes("addEventListener('" + h + "'"), 'sw.js handles ' + h);
    let parsed = true; try { new vm.Script(sw); scripts.forEach(s => new vm.Script(s[2])); } catch (e) { parsed = e.message; }
    same(parsed, true, 'the scripts in sw.js and index.html parse');
    const version = (/const VERSION = '([\d.]+)'/.exec(html) || [])[1], cache = (/const CACHE = 'docket-v([\d.]+)'/.exec(sw) || [])[1];
    ok(version && version === cache, 'VERSION in index.html and CACHE in sw.js carry the same version', version + ' and ' + cache);
    // The app has its own version number; BACKEND_MAJOR is the sheet script's major number that it expects.
    const expects = (/\bBACKEND_MAJOR = (\d+)/.exec(html) || [])[1], script = (/var VERSION_ = '(\d+)\./.exec(read('apps-script/Code.gs')) || [])[1];
    ok(expects && expects === script, 'BACKEND_MAJOR in index.html is the major number of VERSION_ in Code.gs', expects + ' and ' + script);
    ok(/<\/html>\s*$/.test(html), 'index.html is complete to its last tag');
  });

  await area('Files: offline list', () => {
    const shell = JSON.parse((/const SHELL = (\[[\s\S]*?\]);/.exec(sw) || [0, '[]'])[1].replace(/'/g, '"'));
    ok(shell.length > 0, 'sw.js has an offline list');
    same(shell.filter(f => !fs.existsSync(path.join(ROOT, f === './' ? 'index.html' : f)) || !fs.statSync(path.join(ROOT, f)).size), [], 'every file in the offline list exists and is not empty');
    const icons = JSON.parse(read('manifest.webmanifest')).icons.map(i => i.src);
    const used = [...html.matchAll(/url\((fonts\/[^)]+)\)|(?:href|src)="([^":#]+\.(?:woff2|png|webmanifest))"/g)].map(m => m[1] || m[2]).concat(icons).map(f => './' + f);
    ok(used.length > 5, 'the page names its fonts, icons and manifest');
    same([...new Set(used)].filter(f => !shell.includes(f)), [], 'every font, icon and manifest the page uses is in the offline list');
  });

  await area('Files: shared look and outside links', () => {
    const m = '/* end look 2 */', a = html.indexOf('/* Look 2'), b = html.indexOf(m) + m.length;
    same(crypto.createHash('sha256').update(html.slice(a, b)).digest('hex').slice(0, 16), '5b641e58832c98cd', 'the Look 2 block is the one Ledger carries (change both apps and both hashes together)');
    same([...html.matchAll(/<(?:script|link|img|iframe)\b[^>]*\b(?:src|href)="(?:https?:)?\/\/[^"]*"/g)].map(x => x[0]), [], 'the page loads nothing from another site');
  });

  await area('Files: security policy', () => {
    same(written(html), wanted(html), 'the policy names the script as it is now (if not, run node test/policy.js; until then the app does not start)');
    const at = html.indexOf('http-equiv="Content-Security-Policy"');
    ok(at > 0 && at < html.indexOf('<script'), 'the policy comes before the script');
    same((/connect-src ([^;"]*)/.exec(html) || [])[1], "'self' https://script.google.com https://script.googleusercontent.com", 'the app may talk to its own site and Apps Script, and to nowhere else');
  });
  finish('file');
})();
