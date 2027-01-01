// The Solipsis hub: the apps, each opened from its card, and the files last opened
// in them; one that isn't on the computer is downloaded and installed from there
// (store.js). The apps are in apps.json (folder: its source, beside this one, opened
// before an installed copy; data: its folder in %APPDATA%, whose recent.json lists its
// files, only read here; releases: where its installers are; stage: how far
// along it is, Stable, Beta or Early Access, set by hand).
const { app, BrowserWindow, ipcMain, net, protocol } = require('electron');
const { spawn } = require('child_process');
const fs = require('fs'), path = require('path'), { pathToFileURL } = require('url');
const store = require('./store'), splash = require('./splash'), { createLibrary } = require('./ext-library');

const ID = 'solipsis.hub', ICON = path.join(__dirname, 'icon.ico');
// For the tests, from source only: --data-dir, --apps (another list), --releases-from, --updates-from and --library-from (a pretend GitHub).
const given = (name) => (app.isPackaged ? '' : process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) || '');
if (given('releases-from')) store.keepFor(300);
const apps = JSON.parse(fs.readFileSync(given('apps') || path.join(__dirname, 'apps.json'), 'utf8')).map((a) => ({ ...a, full: `Solipsis ${a.name}`, dir: path.resolve(__dirname, a.folder) }));
let win;
// The page's own files, so its modules load.
const PAGE = 'suite://hub/';
protocol.registerSchemesAsPrivileged([{ scheme: 'suite', privileges: { standard: true, secure: true } }]);

app.setPath('userData', given('data-dir') || path.join(app.getPath('appData'), 'solipsis-hub'));
app.setAppUserModelId(ID);
if (!app.requestSingleInstanceLock()) app.exit(0);
app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });

// The files last opened in the apps that are still there, newest first.
function files() {
  return apps.filter((a) => a.data).flatMap((a) => {
    try {
      return JSON.parse(fs.readFileSync(path.join(app.getPath('appData'), a.data, 'recent.json'), 'utf8'))
        .filter((f) => typeof f?.path === 'string' && fs.existsSync(f.path)).map((f) => ({ app: a.id, path: f.path, name: path.basename(f.path), opened: Number(f.opened) || 0 }));
    } catch { return []; }
  }).sort((x, y) => y.opened - x.opened).slice(0, 60);
}

const sourceOf = (a) => path.join(a.dir, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron');
const hasSource = (a) => !app.isPackaged && fs.existsSync(sourceOf(a)) && fs.existsSync(path.join(a.dir, 'package.json'));

// ---------- what is here, and getting what isn't ----------
let here = {};               // full name -> the installed program
let versions = {};           // app id -> the version installed
const readVersions = () => { versions = Object.fromEntries(apps.filter((a) => here[a.full]).map((a) => [a.id, store.versionOf(here[a.full])])); };
const jobs = new Map();      // app id -> { state, part, stop }
const out = new Map();       // app id -> its newest release, or null while there is none
const downloads = path.join(app.getPath('userData'), 'downloads');
const tell = () => { if (win && !win.isDestroyed()) win.webContents.send('apps', list()); };
// state: 'here', 'none' (nothing to download yet), 'get', 'downloading', 'waiting' (the app is open: Close and Update), 'closing', 'settling' (starting, closing, or next in turn), 'installing' or 'removing'.
// The newest version of an installed app that has one, or ''.
const newerOf = (a) => { const has = here[a.full] && !hasSource(a) && versions[a.id], to = out.get(a.id)?.version; return has && to && store.newer(to, has) ? to : ''; };
// Under each app here: 'update', 'latest', or '' while that isn't known. One run from its source goes by its package.json.
const sourceVersion = (a) => { try { return JSON.parse(fs.readFileSync(path.join(a.dir, 'package.json'), 'utf8')).version; } catch { return ''; } };
const standing = (a) => { const has = hasSource(a) ? sourceVersion(a) : versions[a.id], to = out.get(a.id)?.version; return !has || !to ? '' : store.newer(to, has) ? 'update' : 'latest'; };
const list = () => apps.map((a) => {
  const job = jobs.get(a.id);
  return { standing: standing(a), own: hasSource(a), id: a.id, name: a.name, for: a.for, stage: a.stage || '', state: job?.state || (hasSource(a) || here[a.full] ? 'here' : out.get(a.id) === null ? 'none' : 'get'), part: job?.part || 0, size: out.get(a.id)?.size || 0, installed: !!here[a.full] && !hasSource(a), update: newerOf(a) };
});
async function look() {
  here = await store.installed(apps.filter((a) => !hasSource(a)).map((a) => a.full));
  readVersions();
  tell();
  await Promise.all(apps.filter((a) => a.releases).map((a) => store.latest(a.releases, given('releases-from')).then((r) => out.set(a.id, r), () => out.delete(a.id))));
  tell();
  // Downloads are kept until they are in; what is no longer wanted goes.
  if (!jobs.size && apps.every((a) => !a.releases || out.has(a.id))) {
    const keep = apps.filter((a) => out.get(a.id) && (!here[a.full] || newerOf(a))).map((a) => store.nameOf(out.get(a.id)));
    try { for (const f of fs.readdirSync(downloads)) if (!keep.includes(f)) fs.rmSync(path.join(downloads, f), { force: true }); } catch { /* none, or in use */ }
  }
}
let looking = null;
const lookAgain = () => (looking ||= look().finally(() => { looking = null; }));
// Resolves to what went wrong, or ''.
async function get(id) {
  const a = apps.find((x) => x.id === id);
  if (!a?.releases || jobs.has(id)) return '';
  const stop = new AbortController(), job = { state: 'downloading', part: 0, stop };
  jobs.set(id, job);
  tell();
  let file = '', done = false;
  try {
    const release = await store.latest(a.releases, given('releases-from')).catch(() => { throw new Error('Can\'t reach GitHub'); });
    out.set(id, release);
    if (!release) return 'There is nothing to download yet';
    let told = 0;
    file = await store.download(release, downloads, (n, total) => { job.part = total ? n / total : 0; if (Date.now() - told > 200) { told = Date.now(); tell(); } }, stop.signal);
    // One at a time go in, and never one that is open; one that was open may have put the same version in by itself as it closed.
    for (;;) {
      if (here[a.full] && !await free(a, job, release.version)) return '';
      const before = turn;
      let over;
      turn = new Promise((r) => { over = r; });
      try {
        if (job.state !== 'installing') { job.state = 'settling'; tell(); }
        await before;
        if (here[a.full] && await store.open(a.full) && !job.leftover) continue;
        if (here[a.full] && store.versionOf(here[a.full]) === release.version) { done = true; return ''; }
        job.state = 'installing';
        tell();
        await store.install(file);
        break;
      } finally { over(); }
    }
    done = true;
    here = { ...here, ...await store.installed([a.full]) };
    if (versions[a.id] && store.versionOf(here[a.full] || '') === versions[a.id]) return 'It didn\'t update';
    return here[a.full] ? '' : 'It didn\'t install';
  } catch (err) {
    return err.cancelled ? '' : err.message;
  } finally {
    if (file && done) fs.rm(file, { force: true }, () => {});
    jobs.delete(id);
    readVersions();
    tell();
    if (job.reopen && here[a.full] && !await store.open(a.full)) open(id);
  }
}
// Waits until an installed app isn't open, its card saying how things stand. Only the user closes it (closeFor),
// and it then asks about unsaved work itself. Resolves to whether to go on, not if the user says Not Now.
async function free(a, job, version) {
  const show = (state) => { if (job.state !== state) { job.state = state; tell(); } };
  for (let hidden = 0, was = false; ; await new Promise((r) => setTimeout(r, 1000))) {
    if (job.stop.signal.aborted) return false;
    // Its own update, going in as it closed.
    if (await store.running([`setup-${version}.exe`])) { was = true; show('installing'); continue; }
    const now = await store.open(a.full);
    if (job.stop.signal.aborted) return false;
    if (!now) { if (!was) return true; was = false; continue; }   // looked at once more: its files are let go a moment later
    was = true;
    if (now === 'open') {
      hidden = 0;
      if (job.asked && Date.now() - job.asked > 6000) job.asked = 0;   // kept open
      show(job.asked ? 'closing' : 'waiting');
      continue;
    }
    // No window: it is starting or closing. One that stays so was left behind, and the installer ends it once the user has pressed Close and Update.
    hidden ||= Date.now();
    if (job.asked && Date.now() - Math.max(hidden, job.asked) > 30000) { job.leftover = true; return true; }
    show(job.asked ? 'closing' : Date.now() - hidden > 30000 ? 'waiting' : 'settling');
  }
}
let turn = Promise.resolve();   // the installer at work
// Close and Update: the open app is asked to close, and opened again once it is updated. If the user keeps
// it open (Cancel, when it asks about unsaved work), the button can be pressed again.
async function closeFor(id) {
  const a = apps.find((x) => x.id === id), job = jobs.get(id);
  if (job?.state !== 'waiting') return;
  job.state = 'closing';
  job.asked = Date.now();
  job.reopen = true;
  tell();
  await store.close(a.full);
  job.asked = Date.now();
}
// Takes an installed app off the computer. Its user's files and settings stay. Resolves to what went wrong, or ''.
async function remove(id) {
  const a = apps.find((x) => x.id === id), exe = a && !hasSource(a) && here[a.full];
  if (!exe || jobs.has(id)) return '';
  const job = { state: 'removing', part: 0, stop: new AbortController() };
  jobs.set(id, job);
  tell();
  try {
    for (let i = 0, now; (now = await store.open(a.full)); i++) { if (now === 'open' || i > 15) return `Close ${a.name} first`; await new Promise((r) => setTimeout(r, 1000)); }
    await store.uninstall(exe);
    return '';
  } catch (err) { return err.message; } finally {
    here = Object.fromEntries(Object.entries(here).filter(([name]) => name !== a.full));
    Object.assign(here, await store.installed([a.full]));
    jobs.delete(id);
    readVersions();
    tell();
  }
}
// Every installed app with a newer version: all are downloaded at once, open or not, and go in one after another. Resolves to how many went in and what went wrong.
let updating = null;
const updateAll = () => (updating ||= (async () => {
  await lookAgain();
  const wrong = [], left = apps.filter(newerOf);
  if (!left.length && apps.some((a) => here[a.full] && a.releases && !out.has(a.id))) wrong.push('Can\'t reach GitHub');
  let done = 0;
  await Promise.all(left.map(async (a) => { const w = await get(a.id); if (w) wrong.push(`${a.name}: ${w}`); else if (!newerOf(a)) done++; }));
  return { found: left.length, done, wrong };
})().finally(() => { updating = null; }));

// ---------- Verified Extensions ----------
// What the apps' official libraries hold (library in apps.json; ext-library.js is the apps' own file), and which
// version of each is in the app already. Only looked at here: the app shows it, asks and installs it.
const libraries = apps.filter((a) => a.library).map((a) => ({ a, from: createLibrary(`${given('library-from') || `https://raw.githubusercontent.com/${a.library.repo}/HEAD/`}${a.library.folder}/`) }));
function versionIn(a, id) {
  try { return String(JSON.parse(fs.readFileSync(path.join(app.getPath('appData'), a.data, 'workspace', 'extensions', id, 'extension.json'), 'utf8')).version || ''); } catch { return ''; }
}
async function extensions() {
  try {
    const all = await Promise.all(libraries.map(async ({ a, from }) => (await from.list()).map((e) => {
      const had = versionIn(a, e.id);
      return { app: a.id, id: e.id, name: e.name, version: e.version, author: e.author, category: e.category, description: e.description, icon: e.icon, state: !had ? 'new' : store.newer(e.version, had) ? 'update' : 'have' };
    })));
    return { list: all.flat().sort((x, y) => x.name.localeCompare(y.name)) };
  } catch (err) { return { error: err.plain ? err.message : 'The library couldn\'t be read.' }; }
}

// Opens an app, with a file of its list or at an extension of its library if one is given: from its source as `electron .` there does, else as installed.
// Resolves to what went wrong, or '' once it has been up for a few seconds.
async function open(id, file, extension) {
  const a = apps.find((x) => x.id === id);
  if (!a) return 'No such app';
  if (file && !files().some((f) => f.app === id && f.path === file)) return 'That file is no longer there';
  if (extension && !(a.library && /^[a-z][a-z0-9-]{1,40}$/.test(extension))) return 'No such extension';
  const source = hasSource(a);
  if (!source && !fs.existsSync(here[a.full] || '')) { await lookAgain(); if (!here[a.full]) return 'It isn\'t on this computer'; }
  const exe = source ? sourceOf(a) : here[a.full];
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  return new Promise((done) => {
    // It goes on after the hub is closed.
    const p = spawn(exe, [...(source ? [a.dir] : []), ...(file ? [file] : []), ...(extension ? [`--extension=${extension}`] : [])], { cwd: source ? a.dir : path.dirname(exe), env, detached: true, stdio: 'ignore' });
    p.on('error', (e) => done(e.message));
    p.on('exit', (code) => done(code ? `Closed as it was starting (${code})` : ''));
    p.unref();
    setTimeout(() => done(''), 4000);
  });
}

// New versions of the Suite itself: the apps' own files, as they do it. From source only the tests have it (see 'source').
require('./updates/updater').register({
  app, ipcMain, win: () => win, brand: { name: 'Solipsis Creative Suite', updates: { repo: 'charliolesen/solipsis-releases', tag: 'hub-' } },
  dir: path.join(app.getPath('userData'), 'updates'), on: () => true, test: given('updates-from'),
});

ipcMain.handle('apps', () => { lookAgain(); return list(); });
ipcMain.handle('get', (_e, id) => get(id));
ipcMain.handle('cancel', (_e, id) => { const j = jobs.get(id); if (j?.state === 'downloading' || j?.state === 'waiting') j.stop.abort(); });
ipcMain.handle('close-for', (_e, id) => closeFor(id));
ipcMain.handle('update-all', updateAll);
// Run from source there is nothing to download: Update starts the Suite again with its files as they are now,
// and glows once one of them is newer than this run of it. Null in an installed one.
const began = Date.now(), PARTS = ['.', 'updates', 'splash', 'logos'];
const changed = () => PARTS.some((d) => { try { return fs.readdirSync(path.join(__dirname, d), { withFileTypes: true }).some((f) => f.isFile() && /\.(js|html|css|json|svg|png|ico)$/.test(f.name) && fs.statSync(path.join(__dirname, d, f.name)).mtimeMs > began); } catch { return false; } });
ipcMain.handle('source', () => (app.isPackaged ? null : { changed: changed() }));
ipcMain.handle('again', () => { if (!app.isPackaged) { app.relaunch(); app.quit(); } });
ipcMain.handle('remove', (_e, id) => remove(id));
ipcMain.handle('files', files);
ipcMain.handle('extensions', extensions);
ipcMain.handle('open', (_e, id, file, extension) => open(id, file, extension));

app.whenReady().then(() => {
  protocol.handle('suite', (q) => {
    const file = path.join(__dirname, path.normalize(decodeURIComponent(new URL(q.url).pathname)));
    return file.startsWith(__dirname + path.sep) ? net.fetch(pathToFileURL(file).href) : new Response('', { status: 404 });
  });
  splash.show();
  win = new BrowserWindow({ width: 1040, height: 620, minWidth: 640, minHeight: 420, useContentSize: true, show: false,
    title: 'Solipsis Creative Suite', icon: ICON, backgroundColor: '#0b0716', webPreferences: { preload: path.join(__dirname, 'preload.js') } });
  win.removeMenu();
  if (process.platform === 'win32' && !app.isPackaged) win.setAppDetails({ appId: ID, appIconPath: ICON, appIconIndex: 0, relaunchCommand: `"${process.execPath}" "${__dirname}"`, relaunchDisplayName: 'Solipsis' });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.once('ready-to-show', () => splash.done(() => { if (!win.isDestroyed()) win.show(); }));
  setTimeout(splash.close, 20000);
  // One installed or removed meanwhile.
  win.on('focus', () => { lookAgain(); });
  win.loadURL(`${PAGE}index.html`);
});
app.on('window-all-closed', () => app.quit());
