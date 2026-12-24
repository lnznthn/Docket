// The page's security policy allows one script: the exact text of the one in index.html, named by its hash. Any edit to that
// script changes the hash, and the browser then refuses to run the app. After an edit: node test/policy.js
const fs = require('fs'), path = require('path'), crypto = require('crypto'), FILE = path.join(__dirname, '..', 'index.html');
const HASH = /(script-src ')(sha256-[^']*)(')/;
const wanted = html => 'sha256-' + crypto.createHash('sha256').update(/<script>([\s\S]*)<\/script>/.exec(html)[1]).digest('base64');
const written = html => (HASH.exec(html) || [])[2];
if (require.main === module) {
  const html = fs.readFileSync(FILE, 'utf8'), h = wanted(html);
  if (!written(html)) { console.log('No script hash found in the policy'); process.exit(1); }
  if (written(html) === h) console.log('The policy already matches the script');
  else { fs.writeFileSync(FILE, html.replace(HASH, (m, a, b, c) => a + h + c)); console.log('Policy updated to ' + h); }
}
module.exports = { wanted, written };
