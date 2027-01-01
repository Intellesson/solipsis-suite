// New versions, as VS Code does it: looked for on GitHub at start and every few
// hours, downloaded quietly, and put in when the app is restarted or next
// closed. The same file in all the apps. No Electron here (test/updater.mjs):
// createUpdater() is handed what it needs. Only a list of releases and the
// installer are ever asked for; nothing about the user is sent.
//
// A download counts only if it matches the SHA-256 GitHub gives for it. The
// installer ends every copy of the app that is running, so it is never
// started while another window (a process of its own) is open.

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const EVERY = 6 * 3600 * 1000, FIRST = 20000, STALL = 60000;

// 1.0.0 > 1.0.0-beta.12 > 1.0.0-beta.9.
function compareVersions(a, b) {
  const parse = (v) => { const [main, pre = ''] = String(v).split('+')[0].split(/-(.*)/s); return { main: main.split('.').map((n) => parseInt(n, 10) || 0), pre: pre ? pre.split('.') : [] }; };
  const x = parse(a), y = parse(b);
  for (let i = 0; i < 3; i++) { const d = (x.main[i] || 0) - (y.main[i] || 0); if (d) return Math.sign(d); }
  if (!x.pre.length || !y.pre.length) return Math.sign(y.pre.length - x.pre.length);
  for (let i = 0; i < Math.max(x.pre.length, y.pre.length); i++) {
    const p = x.pre[i], q = y.pre[i];
    if (p === undefined) return -1;
    if (q === undefined) return 1;
    const pn = /^\d+$/.test(p), qn = /^\d+$/.test(q);
    if (pn && qn) { if (Number(p) !== Number(q)) return Math.sign(Number(p) - Number(q)); } else if (pn !== qn) return pn ? -1 : 1; else if (p !== q) return p < q ? -1 : 1;
  }
  return 0;
}

// The newest release after current with an installer we can check, or null.
// tag: what this app's tags start with, where several apps share a place
// ('pen-v1.2.0'). Betas are only for those who have one. from: where the
// installer's address must begin.
function pickRelease(releases, current, { tag = '', from = '' } = {}) {
  let best = null;
  for (const r of Array.isArray(releases) ? releases : []) {
    const name = String(r?.tag_name || '');
    if (!r || r.draft || !name.startsWith(tag)) continue;
    const version = name.slice(tag.length).replace(/^v/, '');
    if (!/^\d+\.\d+\.\d+(-[\w.]+)?$/.test(version) || compareVersions(version, best?.version || current) <= 0) continue;
    if ((r.prerelease || /-/.test(version)) && !/-/.test(current)) continue;
    const a = (Array.isArray(r.assets) ? r.assets : []).find((x) => /setup.*\.exe$/i.test(x?.name || '') && /^sha256:[0-9a-f]{64}$/i.test(x.digest || '') && String(x.browser_download_url).startsWith(from));
    if (a) best = { version, notes: String(r.body || '').trim().slice(0, 4000), url: a.browser_download_url, size: Number(a.size) || 0, sha256: a.digest.slice(7).toLowerCase() };
  }
  return best;
}

const hashOf = (file) => new Promise((done, no) => { const h = crypto.createHash('sha256'); fs.createReadStream(file).on('data', (d) => h.update(d)).on('error', no).on('end', () => done(h.digest('hex'))); });

// o: { on() (is the extension on), version, api (the releases' address), from, tag, dir (a folder of our
// own), told(state), run(file, args) }.
function createUpdater(o) {
  let state = { state: 'idle' }, busy = null, ready = null, restart = false, timers = [];
  const set = (s) => { state = s; try { o.told?.(status()); } catch (err) { console.error(err); } };
  const file = (v) => path.join(o.dir, `setup-${v}.exe`), settings = () => path.join(o.dir, 'settings.json');
  const wanted = () => o.on?.() !== false;
  const auto = () => { try { return JSON.parse(fs.readFileSync(settings(), 'utf8')).auto !== false; } catch { return true; } };
  const status = () => ({ ...state, current: o.version, auto: auto() });

  // Each running copy leaves its number here while it runs.
  const running = path.join(o.dir, 'running'), mine = path.join(running, String(process.pid));
  // One that crashed leaves its number behind, which Windows may have given to another program since.
  const ours = (pid) => {
    if (process.platform !== 'win32') return true;
    try { return require('child_process').execFileSync('tasklist', ['/NH', '/FO', 'CSV', '/FI', `PID eq ${pid}`], { windowsHide: true, timeout: 5000 }).toString().toLowerCase().includes(`"${path.basename(process.execPath).toLowerCase()}"`); } catch { return true; }
  };
  function others() {
    let n = 0;
    try {
      for (const f of fs.readdirSync(running)) {
        const pid = Number(f);
        if (!pid || pid === process.pid) continue;
        // Left from before the computer was last started.
        if (fs.statSync(path.join(running, f)).mtimeMs < Date.now() - os.uptime() * 1000) { fs.rmSync(path.join(running, f), { force: true }); continue; }
        try { process.kill(pid, 0); } catch (err) { if (err.code !== 'EPERM') { fs.rmSync(path.join(running, f), { force: true }); continue; } }
        if (ours(pid)) n++; else fs.rmSync(path.join(running, f), { force: true });
      }
    } catch { /* none */ }
    return n;
  }

  async function get(latest) {
    const to = file(latest.version), part = `${to}.${process.pid}.part`;
    if (fs.existsSync(to) && await hashOf(to) === latest.sha256) return to;
    for (const f of fs.readdirSync(o.dir)) if (/^setup-/.test(f) && !f.endsWith('.part')) fs.rmSync(path.join(o.dir, f), { force: true });
    const stop = new AbortController();
    let stall = setTimeout(() => stop.abort(), STALL), told = 0, received = 0;
    const hash = crypto.createHash('sha256'), out = fs.createWriteStream(part);
    const wrote = new Promise((done, no) => { out.on('error', no); out.on('close', done); });
    wrote.catch(() => stop.abort());
    try {
      const r = await fetch(latest.url, { signal: stop.signal });
      if (!r.ok || !r.body) throw new Error(`The download failed (${r.status}).`);
      for await (const chunk of r.body) {
        clearTimeout(stall); stall = setTimeout(() => stop.abort(), STALL);
        hash.update(chunk); received += chunk.length;
        if (!out.write(chunk)) await new Promise((done) => { out.once('drain', done); out.once('close', done); });
        if (Date.now() - told > 500) { told = Date.now(); set({ state: 'downloading', version: latest.version, received, total: latest.size }); }
      }
      out.end(); await wrote;
      if (hash.digest('hex') !== latest.sha256) throw new Error('The download was damaged. It will be tried again later.');
      fs.renameSync(part, to);
      return to;
    } catch (err) {
      out.destroy(); await wrote.catch(() => {});
      fs.rmSync(part, { force: true });
      throw stop.signal.aborted ? new Error('The download stopped. It will be tried again later.') : err;
    } finally { clearTimeout(stall); }
  }

  // Looks, and downloads what it finds. Resolves the state it ends in.
  function check() {
    busy ||= (async () => {
      const before = ready;
      try {
        if (!ready) set({ state: 'checking' });
        const r = await fetch(o.api, { headers: { accept: 'application/vnd.github+json', 'user-agent': 'app-updater' }, signal: AbortSignal.timeout(15000) });
        if (!r.ok) throw new Error(`GitHub answered ${r.status}.`);
        const latest = pickRelease(await r.json(), ready?.version || o.version, { tag: o.tag, from: o.from });
        if (latest) {
          if (!ready) set({ state: 'downloading', version: latest.version, received: 0, total: latest.size });
          ready = { ...latest, file: await get(latest) };
        }
        set(ready ? { state: 'ready', version: ready.version, notes: ready.notes } : { state: 'latest' });
      } catch (err) {
        // One already downloaded still goes in.
        ready = before && fs.existsSync(before.file) ? before : null;
        set(ready ? { state: 'ready', version: ready.version, notes: ready.notes } : { state: 'error', error: String(err.message || err) });
      }
      return status();
    })().finally(() => { busy = null; });
    return busy;
  }

  return {
    status, check,
    start() {
      fs.mkdirSync(running, { recursive: true });
      fs.writeFileSync(mine, '');
      const go = () => { if (wanted() && auto()) check().catch((err) => console.error(err)); };
      timers = [setTimeout(go, o.first ?? FIRST), setInterval(go, EVERY)];
      for (const t of timers) t.unref?.();
    },
    setAuto(on) { fs.writeFileSync(settings(), JSON.stringify({ auto: !!on })); set(state); if (on && !ready) check(); return status(); },
    // Asked for by the user: { ok } to close the app now, or { others } windows are in the way.
    restart() { const n = others(); if (!ready) return { ok: false }; if (n) return { ok: false, others: n }; restart = true; return { ok: true }; },
    // The user stayed after all.
    stay() { restart = false; },
    // As the app ends. The installer waits for it, puts itself in the same
    // folder and, after a restart, opens the app again.
    quit() {
      for (const t of timers) clearTimeout(t);
      fs.rmSync(mine, { force: true });
      if (!ready || !wanted() || others() || (!restart && !auto())) return false;
      o.run(ready.file, ['--updated', '/S', ...(restart ? ['--force-run'] : [])]);
      return true;
    },
  };
}

// The app's own: its messages, and going in as it ends. o: { app, ipcMain,
// win(), brand, dir, on(), test (a pretend GitHub, only from source), seen(state),
// told each state too }. Gives { stay, status }: stay for when the user cancels
// closing, status null where the app isn't updated from GitHub.
function register({ app, ipcMain, win, brand, dir, on, test, seen }) {
  const at = brand.updates, from = app.isPackaged ? at?.repo && `https://github.com/${at.repo}/` : test;
  // From the Microsoft Store, the Store keeps it up to date.
  if (!from || process.windowsStore) { ipcMain.handle('updates:status', () => null); return { stay() {}, status: () => null }; }
  fs.mkdirSync(dir, { recursive: true });
  const run = app.isPackaged
    ? (file, args) => {
      const p = require('child_process').spawn(file, args, { detached: true, stdio: 'ignore' });
      p.on('error', (err) => console.error(err));
      p.unref();
      if (p.pid) require('./updating').installing(dir, p.pid);
    }
    : (file, args) => fs.writeFileSync(path.join(dir, 'ran.json'), JSON.stringify({ file, args }));
  const updater = createUpdater({
    version: app.getVersion(), api: app.isPackaged ? `https://api.github.com/repos/${at.repo}/releases?per_page=50` : `${test}releases`, from, tag: at?.tag || '',
    dir, on, run, first: app.isPackaged ? undefined : 1000, told: (s) => { const w = win(); if (w && !w.isDestroyed()) w.webContents.send('updates:state', s); seen?.(s); },
  });
  updater.start();
  ipcMain.handle('updates:status', () => updater.status());
  ipcMain.handle('updates:check', () => updater.check());
  ipcMain.handle('updates:auto', (_e, value) => updater.setAuto(!!value));
  // Restart to Update: as the window goes, another says so in its place until
  // the app is open again (updating.js), which takes a minute or more.
  let restarting = false;
  ipcMain.handle('updates:restart', async () => {
    const r = updater.restart(), w = win();
    if (!r.ok || !w || restarting) return r;
    restarting = true;
    if (app.isPackaged) {
      const b = require('electron').screen.dipToScreenRect(w, w.getBounds());
      let icon = null;
      try { icon = fs.readFileSync(path.join(__dirname, '..', 'build', 'icon.ico')); } catch { /* it does without */ }
      await require('./updating').show({ text: `Updating ${brand.name} to ${updater.status().version}`, app: process.execPath, x: b.x + b.width / 2, y: b.y + b.height / 2, icon, dir });
    }
    setImmediate(() => win()?.close());
    return r;
  });
  // Never while Windows is shutting down: it could end the installer half way.
  let ending = false;
  app.on('browser-window-created', (_e, w) => { for (const name of ['query-session-end', 'session-end']) w.on(name, () => { ending = true; }); });
  app.on('will-quit', () => { if (!ending) updater.quit(); });
  return { status: () => updater.status(), stay() { if (restarting) require('./updating').stay(); restarting = false; updater.stay(); } };
}

module.exports = { register, createUpdater, pickRelease, compareVersions };
