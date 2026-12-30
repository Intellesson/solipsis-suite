// The title card, shown from the moment the app starts: the name, the tagline
// (brand.js) and the logo. The app's own window
// stays hidden until its three seconds are up, however soon it is ready. Its artwork (art.svg, 208 x 400), logo and font are in splash/.

const { BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');
const brand = require('./brand');

const LEAST = 3000;   // ms it stays, at least
const data = (file, type) => `url("data:${type};base64,${fs.readFileSync(path.join(__dirname, 'splash', file)).toString('base64')}")`;
const text = (s) => String(s).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

// Everything is inside the page, so it needs no files and no scripts of its own.
function card() {
  const [first, ...rest] = brand.name.split(' '), second = rest.join(' ');
  const size = Math.min(38, 271 / Math.max(1, second.length));   // a long name goes smaller, no wider than the first word
  return `<!DOCTYPE html><meta charset="utf-8"><title>${text(brand.name)}</title>
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:">
<style>
@font-face{font-family:Card;font-weight:100 700;font-display:block;src:${data('JosefinSans.ttf', 'font/ttf')}}
html,body{margin:0;height:100%;background:transparent;overflow:hidden;user-select:none;cursor:default}
.card{position:fixed;inset:0;box-sizing:border-box;border-radius:16px;overflow:hidden;background:#1d1a25;border:1px solid rgba(255,255,255,.06);font-family:Card,system-ui,sans-serif;text-transform:uppercase}
.left{position:absolute;inset:0 auto 0 0;width:34.7%;background:#16121e ${data('art.svg', 'image/svg+xml')} center/cover}
.right{position:absolute;inset:0 0 0 34.7%}
.right>*{position:absolute;left:50%;transform:translate(-50%,-50%);white-space:nowrap}
.logo{top:25%;display:flex;align-items:center;gap:15px}
.logo i{width:78px;height:78px;background:${data('logo.svg', 'image/svg+xml')} center/contain no-repeat}
.logo div{font-size:38px;line-height:36px;padding-top:7px;letter-spacing:.045em;color:#fff}
.logo b{display:block;font-size:${size}px;line-height:${size - 2}px;font-weight:600;color:transparent;background:linear-gradient(90deg,#f2c35b,#e65a8c 24%,#8f5cf0 48%,#4a7cf0 64%,#35c6d4 82%,#7fd88f);background-clip:text}
.right>.tagline{top:46%;width:92%;white-space:normal;text-align:center;text-wrap:balance;line-height:1.32;color:#ececef;font-weight:600;font-size:16px;letter-spacing:.2em;text-indent:.2em}
.can{position:absolute;left:50%;top:69%;transform:translate(-50%,-50%);display:grid;grid-template-columns:auto auto;gap:.55em .7em;margin:0;padding:0;list-style:none;white-space:nowrap;font-weight:700;font-size:14px;line-height:1.1;letter-spacing:.14em;text-transform:uppercase}
.can li{display:contents}.can b{text-align:right;margin-right:-.14em;color:#fff}
.can span{color:transparent;background:linear-gradient(90deg,#f2c35b,#f0679a,#a37bf5,#5b8cf5,#35c6d4,#7fd88f,#f2c35b) 0 0/20em 100%;background-clip:text;animation:run 8s linear infinite}
.can li:nth-child(2) span{animation-delay:-2.67s}.can li:nth-child(3) span{animation-delay:-5.33s}@keyframes run{to{background-position:-20em 0}}
.copyright{top:93%;color:#9596a0;font-size:9.2px;letter-spacing:.18em;text-indent:.18em}
</style><div class="card"><div class="left"></div><div class="right">
<div class="logo"><i></i><div>${text(first)}<b>${text(second)}</b></div></div>
<div class="tagline">${text(brand.tagline)}</div>
${brand.can ? `<ul class="can">${brand.can.map(([a, b]) => `<li><b>${text(a)}</b><span>${text(b)}</span></li>`).join('')}</ul>` : ''}
<div class="copyright">&copy; ${new Date().getFullYear()} ${text(brand.publisher)}</div></div></div>`;
}

let splash = null, shown = 0, opening = null, timer = 0;

function show() {
  const w = splash = new BrowserWindow({
    width: 600, height: 400, frame: false, transparent: true, resizable: false, movable: false, maximizable: false, minimizable: false, center: true,
    show: false, alwaysOnTop: true, skipTaskbar: true,   // on top, as Narrative's
    title: brand.name, backgroundColor: '#00000000',
    webPreferences: { sandbox: true, contextIsolation: true, javascript: false },
  });
  w.once('ready-to-show', () => { if (splash === w) { w.show(); shown = Date.now(); if (opening) wait(); } });
  w.on('closed', () => { if (splash === w) close(); });
  w.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(card())}`).catch(() => {});
}

// Its time counts from when it can be seen, which a busy computer puts off; one that
// never comes doesn't hold the app up for long.
function wait() {
  clearTimeout(timer);
  timer = setTimeout(close, shown ? Math.max(0, LEAST - (Date.now() - shown)) : 2 * LEAST);
}

// The app is ready: open() shows its window once the card has had its time. At once
// when there is no card.
function done(open) {
  opening = open;
  if (splash) wait(); else close();
}

function close() {
  clearTimeout(timer);
  const w = splash, open = opening;
  splash = opening = null;
  if (open) open();
  if (w && !w.isDestroyed()) w.destroy();
}

module.exports = { show, done, close, card };
