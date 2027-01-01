// Getting an app from the hub: a copy of it, off screen, against a pretend GitHub and
// a pretend installer that puts a pretend app in a Programs folder of the test's own.
// Nothing is sent and nothing on the computer changes. Windows only.
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), PORT = 9831, WEB = 47561, base = `http://127.0.0.1:${WEB}/`;
const { pick } = createRequire(import.meta.url)('../store.js'), wait = (ms) => new Promise((r) => setTimeout(r, ms));
let bad = 0;
const ok = (name, v, got) => { if (!v) bad++; console.log(v ? 'ok  ' : 'FAIL', name, v ? '' : JSON.stringify(got)); };

// ---------- which release ----------
const release = (tag, more = {}, asset = {}) => ({ tag_name: tag, assets: [{ name: 'App.Setup.exe', digest: `sha256:${'a'.repeat(64)}`, size: 1, browser_download_url: `${base}x.exe`, ...asset }], ...more });
const best = (...list) => pick(list, { tag: 'one-', from: base })?.version;
ok('the newest', best(release('one-v1.2.0'), release('one-v1.10.0'), release('one-v1.9.0')) === '1.10.0');
ok('only this app\'s', best(release('two-v9.0.0'), release('one-v1.0.0')) === '1.0.0');
ok('a beta only while there is nothing else', best(release('one-v2.0.0-beta.1'), release('one-v1.0.0')) === '1.0.0' && best(release('one-v2.0.0-beta.9'), release('one-v2.0.0-beta.10')) === '2.0.0-beta.10');
ok('no draft, nothing unchecked, nothing from elsewhere', !best(release('one-v1.0.0', { draft: true }), release('one-v1.0.0', {}, { digest: null }), release('one-v1.0.0', {}, { browser_download_url: 'https://example.com/x.exe' })));

// ---------- the hub ----------
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-')), local = path.join(dir, 'Local');
fs.mkdirSync(local);
const cs = path.join(dir, 'a.cs'), exe = path.join(dir, 'setup.exe');
fs.writeFileSync(cs, `using System; using System.IO; using System.Threading; using System.Windows.Forms; class F : Form { protected override bool ShowWithoutActivation { get { return true; } } } class A { [STAThread] static int Main(string[] a) {
  string me = System.Reflection.Assembly.GetExecutingAssembly().Location, to = Path.Combine(Environment.GetEnvironmentVariable("LOCALAPPDATA"), "Programs", "Solipsis One");
  if (a.Length > 0 && a[0].EndsWith("mcp-stdio.js")) { Thread.Sleep(90000); return 0; }
  if (Path.GetFileName(me) == "Solipsis One.exe") { if (File.Exists(Path.Combine(to, "slow.txt"))) Thread.Sleep(7000); File.WriteAllText(Path.Combine(to, "opened.txt"), string.Join(" ", a) + "."); var f = new F { Text = "One", StartPosition = FormStartPosition.Manual, Location = new System.Drawing.Point(9000, 9000), Width = 200, Height = 100 }; string u = Path.Combine(to, "unsaved.txt"), l = Path.Combine(to, "stay.txt");
    f.FormClosing += (s, e) => { if (File.Exists(u)) { File.Delete(u); File.WriteAllText(Path.Combine(to, "asked.txt"), "1"); e.Cancel = true; } };
    if (!File.Exists(l)) { var t = new System.Windows.Forms.Timer { Interval = 6000 }; t.Tick += (s, e) => { File.Delete(u); Environment.Exit(0); }; t.Start(); } Application.Run(f); return 0; }
  if (Path.GetFileName(me).StartsWith("Uninstall")) { if (string.Join(" ", a) != "/currentuser /S") return 4; Thread.Sleep(800); File.Delete(Path.Combine(to, "Solipsis One.exe")); return 0; }
  if (a.Length != 1 || a[0] != "/S") return 3;
  foreach (var q in System.Diagnostics.Process.GetProcessesByName("Solipsis One")) { q.Kill(); q.WaitForExit(); } Thread.Sleep(1200); Directory.CreateDirectory(Path.Combine(to, "resources")); File.Copy(me, Path.Combine(to, "Solipsis One.exe"), true); string v = Path.Combine(to, "resources", "app.asar"), n = File.Exists(v) ? "2.0.0" : "1.0.0"; string h = "{\\"files\\":{\\"package.json\\":{\\"size\\":19,\\"offset\\":\\"0\\"}}}"; byte[] j = System.Text.Encoding.ASCII.GetBytes(h.PadRight((h.Length + 3) / 4 * 4)); using (var w = new BinaryWriter(File.Create(v))) { w.Write(4); w.Write(j.Length + 8); w.Write(j.Length + 4); w.Write(h.Length); w.Write(j); w.Write(System.Text.Encoding.ASCII.GetBytes("{\\"version\\":\\"" + n + "\\"}")); } return 0; } }`);
execFileSync(path.join(process.env.SystemRoot, 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'), ['/nologo', '/target:winexe', `/out:${exe}`, cs]);
const bytes = Buffer.concat([fs.readFileSync(exe), Buffer.alloc(3 << 20, 7)]), sha = crypto.createHash('sha256').update(bytes).digest('hex');
let damaged = false, out = '1.0.0', sent = 0;
const web = http.createServer(async (q, a) => {
  if (q.url === '/x/y/releases') return a.end(JSON.stringify([release(`one-v${out}`, {}, { digest: `sha256:${sha}`, size: bytes.length, browser_download_url: `${base}one.exe` })]));
  if (q.url === '/u/releases') return a.end(JSON.stringify([release('hub-v99.0.0', {}, { name: 'Suite.Setup.exe', digest: `sha256:${sha}`, size: bytes.length, browser_download_url: `${base}u/one.exe` })]));
  if (q.url === '/lib/library.json') return a.end(JSON.stringify({ format: 'extension-library', version: 1, extensions: [{ id: 'dots', name: 'Dots <b>', version: '1.2.0', category: 'Drawing', author: 'Ann <i>', description: 'Draws dots.', file: 'dots.solpex', size: 9, sha256: sha }, { id: 'BAD id', name: 'Bad', version: '1.0.0', file: 'x.y', size: 9, sha256: sha }] }));
  if (q.url !== '/one.exe' && q.url !== '/u/one.exe') { a.statusCode = 404; return a.end(); }
  sent++;
  for (let i = 0; i < bytes.length; i += 200000) { if (a.destroyed) return; a.write(damaged ? Buffer.alloc(Math.min(200000, bytes.length - i), 1) : bytes.subarray(i, i + 200000)); await wait(90); }
  a.end();
}).listen(WEB, '127.0.0.1');
fs.writeFileSync(path.join(dir, 'apps.json'), JSON.stringify([{ id: 'pen', name: 'One', for: 'Drawing', folder: './nowhere', library: { repo: 'x/y', folder: 'lib' }, releases: { repo: 'x/y', tag: 'one-' } }, { id: 'clip', name: 'Two', for: 'Video', folder: './nowhere', releases: { repo: 'x/y', tag: 'two-' } }]));
fs.writeFileSync(path.join(dir, 'off.cjs'), "const { BrowserWindow, app } = require('electron'); const show = BrowserWindow.prototype.showInactive; BrowserWindow.prototype.show = function () { this.setPosition(9000, 0); show.call(this); }; app.on('browser-window-created', (_e, w) => w.setPosition(9000, 0));");
const env = { ...process.env, LOCALAPPDATA: local };
delete env.ELECTRON_RUN_AS_NODE;
const p = spawn(path.join(root, 'node_modules/electron/dist/electron.exe'), ['-r', path.join(dir, 'off.cjs'), root, `--data-dir=${dir}/data`, `--apps=${dir}/apps.json`, `--releases-from=${base}`, `--library-from=${base}`, `--updates-from=${base}u/`, `--remote-debugging-port=${PORT}`], { env, stdio: 'ignore' });
try {
  let ws, n = 0;
  const calls = new Map();
  const send = (method, params = {}) => new Promise((r) => { const id = ++n; calls.set(id, r); ws.send(JSON.stringify({ id, method, params })); });
  const js = async (code) => (await send('Runtime.evaluate', { expression: `(async()=>{${code}})()`, awaitPromise: true, returnByValue: true })).result?.result?.value;
  const until = async (code, ms = 15000) => { for (const t = Date.now(); Date.now() - t < ms;) { const v = await js(code); if (v) return v; await wait(60); } return false; };
  const shot = async (name) => process.env.SHOTS && fs.writeFileSync(path.join(process.env.SHOTS, `${name}.png`), Buffer.from((await send('Page.captureScreenshot')).result.data, 'base64'));
  for (let i = 0; i < 60 && !ws; i++) { await wait(200); try { const t = (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()).find((x) => x.type === 'page' && /index\.html/.test(x.url)); if (t) { const s = new WebSocket(t.webSocketDebuggerUrl); await new Promise((r) => { s.onopen = r; }); s.onmessage = (e) => { const m = JSON.parse(e.data); calls.get(m.id)?.(m); }; ws = s; } } catch { /* not yet */ } }
  const text = (id) => `document.querySelector('.app[data-id="${id}"] .go')`, click = (id) => js(`${text(id)}.click()`), said = () => js("return document.getElementById('said').hidden ? '' : document.getElementById('said').textContent");
  ok('one to download', await until(`return ${text('pen')}?.textContent === 'Download' && ${text('pen')}.title === '3 MB'`), await js(`return ${text('pen')}?.outerHTML`));
  ok('one that isn\'t out', await until(`return ${text('clip')}.textContent === 'Coming Soon' && ${text('clip')}.disabled`));
  await shot('get');
  await js("document.querySelector('nav button[data-page=\"extensions\"]').click()");
  const ext = "document.querySelector('.ext[data-id=\"dots\"]')";
  ok('Verified Extensions lists the app\'s library, and nothing that won\'t do', await until(`return ${ext}?.querySelector('h3').textContent === 'Dots <b>' && ${ext}.querySelector('.by').textContent === 'Created by Ann <i>' && ${ext}.querySelector('.go').textContent === 'Get' && document.querySelectorAll('.ext').length === 1`), await js("return document.getElementById('extensions').innerHTML"));
  await js(`${ext}.querySelector('.go').click()`);
  ok('without the app it says so', /One isn't on this computer/.test(await said()) && await js("return !document.querySelector('section[data-page=\"apps\"]').hidden"), await said());
  await js("document.getElementById('said').hidden = true");
  await click('pen');
  ok('shows how far it is', await until(`return /^[1-9]\\d*%$/.test(${text('pen')}.textContent)`));
  await wait(400); await shot('downloading');
  await click('pen');
  ok('a click cancels', await until(`return ${text('pen')}.textContent === 'Download'`) && await said() === '' && !fs.readdirSync(path.join(dir, 'data/downloads')).length, await said());
  damaged = true; await click('pen');
  ok('a damaged one is never run', await until("return /damaged/.test(document.getElementById('said').textContent)") && !fs.existsSync(path.join(local, 'Programs')), await said());
  damaged = false; await click('pen');
  ok('installs', await until(`return ${text('pen')}.textContent === 'Installing…'`));
  await shot('installing');
  ok('and then opens', await until(`return ${text('pen')}.textContent === 'Open'`), [await said(), await js(`return ${text('pen')}.textContent`)]);
  await wait(300); ok('nothing left behind', !fs.readdirSync(path.join(dir, 'data/downloads')).length);
  await shot('here');
  await js(`${ext}.querySelector('.go').click()`);
  const started = async () => { for (let i = 0; i < 40; i++) { try { const t = fs.readFileSync(path.join(local, 'Programs/Solipsis One/opened.txt'), 'utf8'); if (t) return t; } catch { /* not yet */ } await wait(100); } return ''; };
  const how = await started(); ok('an extension opens its app at it', how === '--extension=dots.', how);
  fs.rmSync(path.join(local, 'Programs/Solipsis One/opened.txt')); await until(`return !document.querySelector('.app[data-id="pen"]').classList.contains('opening')`);
  await click('pen');
  ok('the installed one is opened', await (async () => { for (let i = 0; i < 40; i++) { if (fs.existsSync(path.join(local, 'Programs/Solipsis One/opened.txt'))) return true; await wait(100); } return false; })(), await said());
  // Update All: the installed app, once it has been closed.
  const all = "document.getElementById('update-all')";
  ok('nothing newer, no glow', await until(`return ${all}.dataset.state !== 'ready'`));
  ok('its card says it is up to date', await until("return [...document.querySelectorAll('.standing')].some((x) => !x.hidden && x.textContent === 'Up to Date')"));
  await js(`${all}.click()`); ok('and Update All says so', await until(`return ${all}.textContent.trim() === 'All Up to Date'`), await said());
  out = '2.0.0';
  ok('it glows once there is one', await until(`dispatchEvent(new Event('focus')); await hub.apps(); return ${all}.dataset.state === 'ready'`), await js(`return ${all}.outerHTML`));
  // Open, with unsaved work, until it is asked to close.
  const at = (f) => path.join(local, 'Programs/Solipsis One', f), isOpen = () => /Solipsis One/.test(execFileSync('tasklist', ['/NH', '/FI', 'IMAGENAME eq Solipsis One.exe']).toString()), shows = (t, ms = 25000) => until(`return ${text('pen')}.textContent === ${JSON.stringify(t)}`, ms), line = `document.querySelector('.app[data-id="pen"] .standing')`;
  for (let i = 0; i < 40 && isOpen(); i++) await wait(200);
  fs.writeFileSync(at('stay.txt'), ''); fs.writeFileSync(at('unsaved.txt'), ''); fs.writeFileSync(at('slow.txt'), ''); fs.rmSync(at('opened.txt'), { force: true });
  await click('pen'); await until(`return !document.querySelector('.app[data-id="pen"]').classList.contains('opening')`);
  sent = 0;
  await js(`${line}.click()`);
  ok('an app still starting isn\'t called open', await shows('One Moment…') && sent === 1, await js(`return ${text('pen')}.textContent`));
  ok('an app that is open is waited for, not closed', await shows('Close and Update') && isOpen() && sent === 1, [await js(`return ${text('pen')}.textContent`), sent]);
  await shot('waiting');
  await js(`${line}.click()`);
  ok('Not Now stops it, and keeps the download', await shows('Open') && fs.readdirSync(path.join(dir, 'data/downloads')).length === 1);
  await js(`${all}.click()`);
  ok('it is not downloaded again', await shows('Close and Update') && sent === 1 && await js(`return ${all}.textContent.trim() === 'Close and Update One' && !${all}.disabled`), [sent, await said(), await js(`return ${text('pen')}.textContent`), isOpen(), await js(`return ${all}.outerHTML`)]);
  await shot('waiting-all');
  await click('pen');
  ok('it may ask about unsaved work, and be kept open', await shows('Closing…') && await shows('Close and Update') && fs.existsSync(at('asked.txt')) && isOpen());
  fs.rmSync(at('stay.txt')); fs.rmSync(at('opened.txt')); fs.rmSync(at('slow.txt'));
  const agent = spawn(at('Solipsis One.exe'), ['C:\\x\\mcp-stdio.js'], { stdio: 'ignore' });   // an agent's way in, which outlives the app's window
  await js(`${all}.click()`);
  ok('then it is closed, updated and opened again', !!await until(`return ${text('pen')}.textContent === 'Installing…'`, 20000) && !!await until(`return ${text('pen')}.textContent === 'Open'`, 20000) && !!await started() && agent.exitCode !== null && !fs.readdirSync(path.join(dir, 'data/downloads')).length, await said());
  ok('and Update All is done', await until(`return ${all}.textContent.trim() === 'All Up to Date'`, 30000) && await js(`return ${all}.dataset.state !== 'ready'`), await said());
  // Uninstall: asked first, refused while it is open, and its own uninstaller does it.
  const bin = `document.querySelector('.app[data-id="pen"] .bin')`, prog = path.join(local, 'Programs/Solipsis One'), press = (v) => js(`document.querySelector('#sure button[value="${v}"]').click()`);
  fs.copyFileSync(exe, path.join(prog, 'Uninstall Solipsis One.exe'));
  await wait(6000); await js(`${bin}.click()`); await shot('sure'); await press('no'); await wait(300);
  ok('Cancel keeps it', fs.existsSync(path.join(prog, 'Solipsis One.exe')) && await js(`return ${text('pen')}.textContent`) === 'Open');
  await click('pen'); await wait(500); await js(`${bin}.click()`); await press('yes');
  ok('one that is open is not touched', await until("return /Close One first/.test(document.getElementById('said').textContent)") && fs.existsSync(path.join(prog, 'Solipsis One.exe')), await said());
  await wait(6500); await js(`${bin}.click()`); await press('yes');
  ok('it goes, and can be downloaded again', await until(`return ${text('pen')}.textContent === 'Download' && ${bin}.hidden`, 20000) && !fs.existsSync(path.join(prog, 'Solipsis One.exe')), await js(`return ${text('pen')}.textContent`));
  // The Suite itself: downloaded quietly, then put in as it closes.
  ok('Update glows once a new version is ready', await until("return document.getElementById('update').dataset.state === 'ready' && document.getElementById('update').textContent.trim() === 'Restart to Update'"), await js("return document.getElementById('update').outerHTML"));
  await shot('update');
  void js("document.getElementById('update').click()");
  let ran = null; for (let i = 0; i < 60 && !ran; i++) { await wait(100); try { ran = JSON.parse(fs.readFileSync(path.join(dir, 'data/updates/ran.json'), 'utf8')); } catch { /* not yet */ } }
  ok('and a click closes the Suite and puts it in', /setup-99\.0\.0\.exe$/.test(ran?.file) && ran.args.join(' ') === '--updated /S --force-run', ran);
} catch (err) { bad++; console.error(err); } finally {
  web.close(); web.closeAllConnections();
  spawnSync('taskkill', ['/pid', String(p.pid), '/t', '/f']);
  spawnSync('taskkill', ['/im', 'Solipsis One.exe', '/f']);   // the pretend app, if one is still open
  await wait(500);
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* still held */ }
}
console.log(bad ? `${bad} failed` : 'all passed');
process.exit(bad ? 1 : 0);
