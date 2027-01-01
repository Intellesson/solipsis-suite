// Apps that aren't on this computer: where an installed one is, and getting one from
// its releases on GitHub. No Electron here (test/store.mjs). Only the list of releases
// and the installer are asked for; an installer runs only if it matches the SHA-256
// GitHub gives for it.
const { spawn, execFile } = require('child_process');
const crypto = require('crypto'), fs = require('fs'), path = require('path');

const STALL = 60000, exists = (f) => { try { return fs.statSync(f).isFile(); } catch { return false; } };

// Windows' list of installed programs: name -> its folder, wherever the user put it.
function listed() {
  if (process.platform !== 'win32') return Promise.resolve({});
  const script = `[Console]::OutputEncoding=[Text.Encoding]::UTF8;$o=@(foreach($r in 'HKCU:\\Software','HKLM:\\Software','HKLM:\\Software\\WOW6432Node'){Get-ItemProperty "$r\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*" -ErrorAction SilentlyContinue|Where-Object{$_.DisplayName -like 'Solipsis*' -and $_.UninstallString}|ForEach-Object{,@($_.DisplayName,$_.UninstallString)}});ConvertTo-Json @($o) -Compress`;
  return new Promise((done) => execFile('powershell', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true, timeout: 15000 }, (_e, out) => {
    const found = {};
    try {
      for (const [name, run] of JSON.parse(out)) { const exe = /^"([^"]+)"/.exec(run)?.[1] || run; found[name.replace(/ \d+\.\d+\.\d+\S*$/, '')] = path.dirname(exe); }
    } catch { /* none */ }
    done(found);
  }));
}
// name -> the installed program's file, for those there are.
async function installed(names) {
  const file = (dir, name) => path.join(dir, `${name}.exe`), out = {};
  for (const n of names) for (const root of [process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Programs'), process.env.ProgramFiles]) if (root && !out[n] && exists(file(path.join(root, n), n))) out[n] = file(path.join(root, n), n);
  if (names.some((n) => !out[n])) { const at = await listed(); for (const n of names) if (!out[n] && at[n] && exists(file(at[n], n))) out[n] = file(at[n], n); }
  return out;
}

// The version of an installed program, or ''. Read from its app.asar by hand: Electron's own way of
// looking inside one keeps the file open, and then the installer can't replace it.
function versionOf(exe) {
  let real = fs, fd = null;
  try { real = require('original-fs'); } catch { /* the tests, in Node */ }
  try {
    fd = real.openSync(path.join(path.dirname(exe), 'resources', 'app.asar'), 'r');
    const read = (n, at) => { const b = Buffer.alloc(n); real.readSync(fd, b, 0, n, at); return b; };
    const head = read(16, 0), size = head.readUInt32LE(4), { files } = JSON.parse(read(head.readUInt32LE(12), 16).toString('utf8')), at = files['package.json'];
    const { version } = JSON.parse(read(at.size, 8 + size + Number(at.offset)).toString('utf8'));
    return /^\d+\.\d+\.\d+(-[\w.]+)?$/.test(version) ? version : '';
  } catch { return ''; } finally { if (fd !== null) real.closeSync(fd); }
}
// Whether a program of one of these names is running.
const running = (names) => Promise.all(names.map((n) => new Promise((done) => execFile('tasklist', ['/NH', '/FO', 'CSV', '/FI', `IMAGENAME eq ${n}`], { windowsHide: true, timeout: 15000 }, (_e, out) => done(String(out).toLowerCase().includes(`"${n.toLowerCase()}"`)))))).then((l) => l.some(Boolean));
// Whether a program is open: 'open' with a window, 'hidden' without one (starting, or closing), or ''. The way in for
// agents (mcp-stdio.js) is the same program with no window, kept running by the agent's own: it isn't the app.
const OPEN = `$all = @(Get-CimInstance Win32_Process -Filter ("Name='" + $env:OPEN_NAME + ".exe'") -ErrorAction Stop | Where-Object { $_.CommandLine -notmatch 'mcp-stdio\\.js' -and $_.CommandLine -notmatch ' --type=' })
if (-not $all.Count) { 'none' } elseif (@(Get-Process -Id $all.ProcessId -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 }).Count) { 'open' } else { 'hidden' }`;
const open = async (name) => {
  if (!await running([`${name}.exe`])) return '';
  const said = await new Promise((done) => execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(OPEN, 'utf16le').toString('base64')], { windowsHide: true, timeout: 20000, env: { ...process.env, OPEN_NAME: name } }, (_e, out) => done(String(out).trim())));
  return said === 'none' ? '' : said === 'hidden' ? 'hidden' : 'open';   // not known counts as open
};

// 1.0.0 > 1.0.0-beta.12 > 1.0.0-beta.9.
function newer(a, b) {
  const parts = (v) => { const [main, pre = ''] = v.split(/-(.*)/s); return [main.split('.').map(Number), pre ? pre.split('.') : null]; };
  const [x, p] = parts(a), [y, q] = parts(b);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  if (!p || !q) return !p && !!q;
  for (let i = 0; i < Math.max(p.length, q.length); i++) {
    if (p[i] === q[i]) continue;
    if (p[i] === undefined || q[i] === undefined) return q[i] === undefined;
    const n = /^\d+$/.test(p[i]), m = /^\d+$/.test(q[i]);
    return n && m ? Number(p[i]) > Number(q[i]) : n !== m ? m : p[i] > q[i];
  }
  return false;
}
// The newest version there is to get, or null: a beta only while there is nothing else.
function pick(releases, { tag = '', from = '' } = {}) {
  let best = null;
  for (const r of Array.isArray(releases) ? releases : []) {
    const name = String(r?.tag_name || ''), version = name.startsWith(tag) ? name.slice(tag.length).replace(/^v/, '') : '';
    if (r?.draft || !/^\d+\.\d+\.\d+(-[\w.]+)?$/.test(version)) continue;
    const beta = !!r.prerelease || version.includes('-');
    if (best && (beta !== best.beta ? beta : !newer(version, best.version))) continue;
    const a = (Array.isArray(r.assets) ? r.assets : []).find((x) => /setup.*\.exe$/i.test(x?.name || '') && /^sha256:[0-9a-f]{64}$/i.test(x.digest || '') && String(x.browser_download_url).startsWith(from));
    if (a) best = { version, beta, url: a.browser_download_url, size: Number(a.size) || 0, sha256: a.digest.slice(7).toLowerCase() };
  }
  return best;
}
// GitHub answers only so often in an hour, and the apps share a place: asked again after ten minutes.
let keep = 600000;            // the tests set their own
const keepFor = (ms) => { keep = ms; };
const asked = new Map();     // address -> { at, list }
function releasesOf(url) {
  const known = asked.get(url);
  if (known && Date.now() - known.at < keep) return known.list;
  const list = (async () => {
    const r = await fetch(url, { headers: { accept: 'application/vnd.github+json', 'user-agent': 'app-installer' }, signal: AbortSignal.timeout(15000) });
    if (r.status === 404) return [];
    if (!r.ok) throw new Error(`GitHub answered ${r.status}`);
    return r.json();
  })();
  asked.set(url, { at: Date.now(), list });
  list.catch(() => asked.delete(url));
  return list;
}
// app.releases: { repo, tag }. base: a pretend GitHub, for the tests.
async function latest({ repo, tag = '' }, base = '') {
  const list = await releasesOf(base ? `${base}${repo}/releases` : `https://api.github.com/repos/${repo}/releases?per_page=50`);
  return pick(list, { tag, from: base || `https://github.com/${repo}/` });
}

const nameOf = (what) => `setup-${what.sha256.slice(0, 16)}.exe`;
const hashOf = (file) => new Promise((done) => { const h = crypto.createHash('sha256'); fs.createReadStream(file).on('data', (b) => h.update(b)).on('error', () => done('')).on('end', () => done(h.digest('hex'))); });
// Downloads an installer into dir, unless a whole one is there from before. told(received, total); signal cancels.
async function download(what, dir, told, signal) {
  const to = path.join(dir, nameOf(what)), stop = new AbortController(), cancel = () => stop.abort();
  fs.mkdirSync(dir, { recursive: true });
  if (fs.existsSync(to) && await hashOf(to) === what.sha256) { told?.(what.size, what.size); return to; }
  signal?.addEventListener('abort', cancel);
  let stall = setTimeout(cancel, STALL), received = 0, out = null;
  const hash = crypto.createHash('sha256');
  try {
    if (signal?.aborted) cancel();
    out = await fs.promises.open(to, 'w');
    const r = await fetch(what.url, { signal: stop.signal });
    if (!r.ok || !r.body) throw new Error(`The download failed (${r.status})`);
    for await (const chunk of r.body) {
      clearTimeout(stall); stall = setTimeout(cancel, STALL);
      hash.update(chunk); received += chunk.length;
      await out.write(chunk);
      told?.(received, what.size);
    }
    await out.close(); out = null;
    if (hash.digest('hex') !== what.sha256) throw new Error('The download was damaged');
    return to;
  } catch (err) {
    await out?.close().catch(() => {});
    fs.rmSync(to, { force: true });
    throw signal?.aborted ? Object.assign(new Error('Cancelled'), { cancelled: true }) : stop.signal.aborted ? new Error('The download stopped') : err instanceof TypeError ? new Error('Can\'t reach GitHub') : err;
  } finally { clearTimeout(stall); signal?.removeEventListener('abort', cancel); }
}
// Asks every window of a program to close, as its × does, so it still asks about unsaved work; each comes to
// the front first, for its question to be seen. Resolves once asked, not once closed.
const CLOSE = `Add-Type -Namespace W -Name U -MemberDefinition '[DllImport("user32.dll")] public static extern bool IsIconic(System.IntPtr h); [DllImport("user32.dll")] public static extern bool ShowWindow(System.IntPtr h, int n); [DllImport("user32.dll")] public static extern bool SetForegroundWindow(System.IntPtr h);'
Get-Process -Name $env:CLOSE_NAME -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | ForEach-Object { if ([W.U]::IsIconic($_.MainWindowHandle)) { [void][W.U]::ShowWindow($_.MainWindowHandle, 9) }; [void][W.U]::SetForegroundWindow($_.MainWindowHandle); [void]$_.CloseMainWindow() }`;
const close = (name) => new Promise((done) => execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(CLOSE, 'utf16le').toString('base64')], { windowsHide: true, timeout: 20000, env: { ...process.env, CLOSE_NAME: name } }, () => done()));

// Installs quietly, for this user only. It carries on if the hub is closed.
const install = (file) => new Promise((done, no) => {
  const p = spawn(file, ['/S'], { detached: true, stdio: 'ignore' });
  p.on('error', no);
  p.on('exit', (code) => (code ? no(new Error(`The installer stopped (${code})`)) : done()));
  p.unref();
});

// Takes an installed program off, quietly, by its own uninstaller; what its user made and set stays. The
// uninstaller goes on from a copy of itself, so it is done once the program's file has gone.
const uninstall = (exe) => new Promise((done, no) => {
  const p = spawn(path.join(path.dirname(exe), `Uninstall ${path.basename(exe)}`), ['/currentuser', '/S'], { detached: true, stdio: 'ignore' });
  p.on('error', () => no(new Error('It can be uninstalled in Windows\' settings, under Apps')));
  p.on('spawn', async () => {
    for (let i = 0; i < 240 && exists(exe); i++) await new Promise((r) => setTimeout(r, 500));
    if (exists(exe)) no(new Error('It didn\'t uninstall')); else setTimeout(done, 1500);
  });
  p.unref();
});

module.exports = { close, nameOf, uninstall, installed, versionOf, running, open, newer, pick, latest, keepFor, download, install };
