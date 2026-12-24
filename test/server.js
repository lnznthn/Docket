// One local https server that plays every host the browser asks for (Chrome is told to send all names here), so a test can
// never reach the real sheet: app.test serves this folder, script.google.com is the fake sheet, other.test is a stranger's page.
const https = require('https'), fs = require('fs'), path = require('path'), os = require('os');
const { execFileSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.woff2': 'font/woff2' };

function start() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'docket-test-')), key = path.join(dir, 'k'), crt = path.join(dir, 'c');
  try { execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=app.test', '-keyout', key, '-out', crt], { stdio: 'ignore' }); }
  catch (e) { throw new Error('The app tests need openssl, for a throwaway certificate'); }
  const tls = { key: fs.readFileSync(key), cert: fs.readFileSync(crt) }; fs.rmSync(dir, { recursive: true });
  /* What a test can change. sheet: what answers (see app.test.js). down: nothing answers, as with no connection.
     fault: 'lost' does the work and drops the reply, 'page' answers with a web page, 'hold' waits for release().
     strays: what was asked of any other site.
     change: (path, text) => text, to serve a changed file. */
  const ctl = { sheet: null, down: false, fault: null, waiting: [], strays: [], change: null, release() { ctl.fault = null; ctl.waiting.splice(0).forEach(f => f()); } };
  const replies = {}; let n = 0;
  const server = https.createServer(tls, (req, res) => {
    const host = (req.headers.host || '').split(':')[0], url = new URL(req.url, 'https://' + host);
    if (ctl.down) { req.socket.destroy(); return; }
    const send = (code, type, body, more) => { res.writeHead(code, Object.assign({ 'Content-Type': type, 'Access-Control-Allow-Origin': '*' }, more)); res.end(body); };
    if (host === 'script.google.com') {
      let body = ''; req.on('data', d => body += d);
      req.on('end', () => {
        const answer = () => {
          const out = JSON.stringify(ctl.sheet.call(body));
          if (ctl.fault === 'lost') { req.socket.destroy(); return; }
          // Google answers a web app request by sending the browser on to a second address, which holds the reply.
          replies[++n] = out; send(302, 'text/html', '', { Location: 'https://script.googleusercontent.com/macros/echo?id=' + n });
        };
        if (ctl.fault === 'page') send(200, 'text/html', '<!doctype html><p>Sign in</p>');
        else if (ctl.fault === 'hold') ctl.waiting.push(answer);
        else answer();
      });
      return;
    }
    if (host === 'script.googleusercontent.com') { send(200, 'application/json', replies[url.searchParams.get('id')]); return; }
    if (host !== 'app.test') ctl.strays.push(host + url.pathname);
    if (url.pathname === '/frame.html') { send(200, 'text/html', '<!doctype html><iframe src="https://app.test/index.html" width="390" height="700"></iframe>'); return; }
    const file = path.normalize(url.pathname === '/' ? '/index.html' : url.pathname), full = path.join(ROOT, file);
    if (host !== 'app.test' || !fs.existsSync(full) || !fs.statSync(full).isFile()) { send(404, 'text/plain', 'Not found'); return; }
    let data = fs.readFileSync(full);
    if (ctl.change && /\.(html|js)$/.test(file)) data = ctl.change(file, data.toString());
    send(200, TYPES[path.extname(file)] || 'application/octet-stream', data);
  });
  return new Promise(r => server.listen(0, '127.0.0.1', () => r({ ctl, port: server.address().port, stop: () => { server.closeAllConnections(); server.close(); } })));
}
module.exports = { start };
