// Goes into an app under test before its own code (electron -r): every window stays on
// the second monitor (past the edge of the screen with only one) and never takes the focus, nothing reaches the internet, the browser or
// the clipboard, and no box waits for an answer. What was tried is written down for the test.
const fs = require('node:fs'), net = require('node:net'), Module = require('node:module');
const electron = require('electron');

const note = (what, more) => fs.appendFileSync(process.env.PRETEND_LOG, `${JSON.stringify({ what, more })}\n`);
// Electron would say it in a box.
process.on('uncaughtException', (err) => { note('crash', String(err && err.stack)); process.stderr.write(`${err && err.stack}\n`); process.exit(1); });
if (process.env.PRETEND_USER_DATA) electron.app.setPath('userData', process.env.PRETEND_USER_DATA);

const place = () => {
  const all = electron.screen.getAllDisplays(), other = all.find((d) => d.id !== electron.screen.getPrimaryDisplay().id);
  return other ? [other.workArea.x + 20, other.workArea.y + 20] : [Math.min(...all.map((d) => d.bounds.x)) - 6000, 100];
};
class Aside extends electron.BrowserWindow {
  constructor(o = {}) {
    const [x, y] = place();
    super({ ...o, show: false, center: false, fullscreen: false, x, y, focusable: false, alwaysOnTop: false, skipTaskbar: true, webPreferences: { ...o.webPreferences, backgroundThrottling: false } });
    if (o.show !== false) this.show();
  }
  show() { super.setPosition(...place()); super.showInactive(); }
  showInactive() { this.show(); }
  setBounds(b) { const is = super.getBounds(); super.setBounds({ ...is, width: b.width || is.width, height: b.height || is.height }); }
  setPosition() {} center() {} maximize() {} restore() {} focus() {} moveTop() {} flashFrame() {} setFullScreen() {} setAlwaysOnTop() {} setFocusable() {} setSkipTaskbar() {}
}
const none = (o) => new Proxy(o, { get: (t, k) => (typeof t[k] === 'function' ? (...a) => { note(`dialog.${String(k)}`, a.find((x) => x && (x.message || x.title))); return Promise.resolve({ canceled: true, filePaths: [], response: 0 }); } : t[k]) });
const ours = {};
for (const k of Object.keys(electron)) Object.defineProperty(ours, k, { configurable: true, enumerable: true, get: () => electron[k] });
const put = (name, get) => Object.defineProperty(ours, name, { configurable: true, enumerable: true, get });
const shell = new Proxy(electron.shell, { get: (t, k) => (/^(open|show|beep|trash)/.test(String(k)) ? async (x) => { note(`shell.${String(k)}`, x); return ''; } : t[k]) });
const clipboard = new Proxy(electron.clipboard, { get: (t, k) => (/^(write|clear)/.test(String(k)) ? (x) => note('copied', x) : typeof t[k] === 'function' ? () => '' : t[k]) });
put('BrowserWindow', () => Aside); put('shell', () => shell); put('clipboard', () => clipboard);
let dialog; put('dialog', () => (dialog ||= none(electron.dialog)));
const load = Module._load;
Module._load = function (name, ...rest) { return name === 'electron' || name === 'electron/main' ? ours : load.call(this, name, ...rest); };

const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  const o = Array.isArray(args[0]) ? args[0][0] : args[0], host = (o && typeof o === 'object' ? o.host : typeof args[1] === 'string' ? args[1] : '') || '';
  if ((o && o.path) || !host || /^(localhost|127\.|::1$|\[::1\])/.test(host)) return connect.apply(this, args);
  note('network', host);
  process.nextTick(() => this.destroy(new Error('There is no internet in this test.')));
  return this;
};
