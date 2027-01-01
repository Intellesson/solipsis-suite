const $ = (q) => document.querySelector(q), all = (q) => [...document.querySelectorAll(q)];
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
const logo = (id, className = '') => el('img', { src: `logos/${id}.png`, alt: '', className });
let apps = [], files = [], only = '', quiet = 0;

function say(text, good = false) {
  clearTimeout(quiet);
  $('#said').textContent = text;
  $('#said').classList.toggle('good', good);
  $('#said').hidden = !text;
  if (text) quiet = setTimeout(() => say(''), 9000);
}
function show(page) {
  for (const s of all('section')) s.hidden = s.dataset.page !== page;
  for (const b of all('nav button[data-page]')) b.classList.toggle('on', b.dataset.page === page);
}
for (const b of all('button[data-page]')) b.addEventListener('click', () => { only = ''; drawFiles(); show(b.dataset.page); });

// Opens an app, or a file in it, its card showing that it is on its way.
async function open(app, file, extension) {
  const card = $(`.app[data-id="${app.id}"]`);
  if (card.classList.contains('opening')) return;
  say('');
  card.classList.add('opening');
  const wrong = await hub.open(app.id, file, extension).catch((e) => e.message);
  card.classList.remove('opening');
  if (wrong) say(`${app.name}: ${wrong}`);
}
// The button is Download for an app that isn't on the computer, then how far that is.
async function get(a) {
  say('');
  const wrong = await hub.get(a.id).catch((e) => e.message);
  if (wrong) say(`${a.name}: ${wrong}`);
}
const mb = (n) => `${Math.max(1, Math.round(n / 1048576))} MB`;
function drawButtons() {
  drawUpdateAll();
  for (const a of apps) {
    const go = $(`.app[data-id="${a.id}"] .go`), going = a.state === 'downloading';
    if (!go) continue;
    const [text, label, title] = { get: ['Download', `Download ${a.name}`, a.size ? mb(a.size) : ''], none: ['Coming Soon', `${a.name} is coming soon`, ''], downloading: [`${Math.floor(a.part * 100)}%`, `Cancel downloading ${a.name}`, 'Cancel'], installing: ['Installing…', `Installing ${a.name}`, ''] }[a.state] || ['Open', `Open ${a.name}`, ''];
    go.textContent = text;
    go.title = title;
    go.setAttribute('aria-label', label);
    go.disabled = a.state === 'none' || a.state === 'installing';
    if (a.state === 'waiting') { go.textContent = 'Close and Update'; go.title = `${a.name} is open. It asks about unsaved work, and opens again afterwards`; go.setAttribute('aria-label', `Close and update ${a.name}`); }
    if (a.state === 'closing') { go.textContent = 'Closing…'; go.disabled = true; }
    if (a.state === 'settling') { go.textContent = 'One Moment…'; go.disabled = true; }
    go.closest('.app').querySelector('.bin').hidden = !a.installed || a.state !== 'here';
    // Whether it is up to date; pressing Update Available puts the new version in.
    const line = go.closest('.app').querySelector('.standing');
    line.hidden = !a.standing || a.state !== 'here';
    line.textContent = a.standing === 'update' ? 'Update Available' : 'Up to Date';
    line.dataset.standing = a.standing;
    line.disabled = a.standing !== 'update' || a.own;
    if (a.state === 'waiting') { line.hidden = line.disabled = false; line.textContent = 'Not Now'; line.dataset.standing = 'wait'; }
    if (a.state === 'removing') { go.textContent = 'Uninstalling…'; go.disabled = true; }
    go.classList.toggle('going', going);
    go.style.setProperty('--part', `${going ? a.part * 100 : 0}%`);
    go.closest('.app').classList.toggle('away', !a.installed && a.state !== 'here');
  }
}
// Uninstall, in the corner of an installed app's card. Asked about first.
function sure(a) {
  const box = $('#sure');
  box.querySelector('h2').textContent = `Uninstall ${a.name}?`;
  box.returnValue = '';
  box.onclick = (e) => { if (e.target === box) box.close(); else if (e.target.value) box.close(e.target.value); };
  box.showModal();
  return new Promise((done) => { box.onclose = () => done(box.returnValue === 'yes'); });
}
async function remove(a) {
  if (!await sure(a)) return;
  say('');
  const wrong = await hub.remove(a.id).catch((e) => e.message);
  if (wrong) say(`${a.name}: ${wrong}`);
}
function card(a) {
  const go = el('button', { type: 'button', className: 'go' });
  const c = el('div', { className: 'app' },
    el('div', { className: 'art' }, logo(a.id, 'back'), logo(a.id, 'logo'), a.stage ? el('span', { className: 'stage', textContent: a.stage }) : ''),
   
    el('div', { className: 'about' }, el('div', {}, el('h3', { textContent: a.name }), el('p', { textContent: a.for }), el('button', { type: 'button', className: 'standing', hidden: true })), go));
  const bin = el('button', { type: 'button', className: 'bin', title: `Uninstall ${a.name}`, hidden: true });
  bin.innerHTML = '<svg viewBox="0 0 20 20"><path d="M4 5.500h12M8 5.500V3.500h4v2M5.500 5.500l.7 11h7.600l.7-11M8.500 8.500v5M11.500 8.500v5"/></svg>';
  bin.addEventListener('click', (e) => { e.stopPropagation(); remove(apps.find((x) => x.id === a.id)); });
  c.querySelector('.art').append(bin);
  c.dataset.id = a.id;
  c.dataset.stage = a.stage;
  c.querySelector('.standing').addEventListener('click', (e) => { e.stopPropagation(); const now = apps.find((x) => x.id === a.id); if (now.state === 'waiting') hub.cancel(now.id); else get(now); });
  // The card shows the app's files; its button opens the app.
  const into = () => { only = a.id; drawFiles(); show('files'); };
  c.tabIndex = 0;
  c.addEventListener('click', into);
  c.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target === c) into(); });
  go.addEventListener('click', (e) => {
    e.stopPropagation();
    const now = apps.find((x) => x.id === a.id);
    if (now.state === 'here') open(now); else if (now.state === 'get') get(now); else if (now.state === 'waiting') hub.closeFor(now.id); else if (now.state === 'downloading') hub.cancel(now.id);
  });
  return c;
}

function when(t) {
  const d = new Date(t), days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(t).setHours(0, 0, 0, 0)) / 864e5);
  if (days < 1) return d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  if (days < 2) return 'Yesterday';
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(d.getFullYear() !== new Date().getFullYear() && { year: 'numeric' }) });
}
function row(f) {
  const a = apps.find((x) => x.id === f.app);
  const b = el('button', { type: 'button', className: 'file', title: f.path }, logo(a.id), el('b', { textContent: f.name }), el('span', { textContent: a.name }), el('span', { textContent: when(f.opened) }));
  b.addEventListener('click', () => { if (apps.find((x) => x.id === a.id).state === 'here') open(a, f.path); else { say(`${a.name} isn't on this computer`); show('apps'); } });
  return b;
}
function drawFiles() {
  const list = files.filter((f) => !only || f.app === only);
  $('#lately').hidden = !files.length;
  $('#lately .files').replaceChildren(...files.slice(0, 5).map(row));
  $('#files').replaceChildren(...(list.length ? list.map(row) : [el('p', { className: 'none', textContent: 'No recent files' })]));
  $('#which').replaceChildren(...[{ id: '', name: 'All' }, ...apps].map((a) => {
    const b = el('button', { type: 'button', textContent: a.name, className: a.id === only ? 'on' : '' });
    b.addEventListener('click', () => { only = a.id; drawFiles(); });
    return b;
  }));
}
// The extensions in the apps' libraries. The button opens the app at that one, which asks and installs it.
function extension(e) {
  const a = apps.find((x) => x.id === e.app), go = el('button', { type: 'button', className: 'go', textContent: { new: 'Get', update: 'Update', have: 'Installed' }[e.state], title: `Open in ${a.name}` });
  go.setAttribute('aria-label', `${e.name}: ${go.textContent}, opens ${a.name}`);
  go.addEventListener('click', () => {
    if (apps.find((x) => x.id === a.id).state !== 'here') { say(`${a.name} isn't on this computer`); show('apps'); return; }
    go.disabled = true;
    open(a, '', e.id).finally(() => { go.disabled = false; });
  });
  const picture = e.icon ? el('img', { src: e.icon, alt: '', className: 'pic' }) : el('span', { className: 'pic', textContent: e.name[0].toUpperCase() });
  const c = el('div', { className: 'ext' }, el('div', { className: 'top' }, picture, el('div', {}, el('h3', { textContent: e.name }), el('p', { className: 'by', textContent: e.author ? `Created by ${e.author}` : 'No author given' }), el('p', { textContent: [e.category, `v${e.version}`].filter(Boolean).join(' · ') }))),
    el('p', { className: 'what', textContent: e.description }), el('div', { className: 'foot' }, logo(a.id), el('span', { textContent: a.name }), go));
  c.dataset.id = e.id;
  c.dataset.state = e.state;
  return c;
}
let asked = 0;
async function drawExtensions() {
  const mine = ++asked, box = $('#extensions');
  if (!box.children.length) box.replaceChildren(el('p', { className: 'none', textContent: 'Loading…' }));
  const { list = [], error } = await hub.extensions().catch(() => ({ error: 'The library couldn\'t be read.' }));
  if (mine !== asked) return;
  if (error && box.querySelector('.ext')) return;   // what was read before stays
  box.replaceChildren(...(list.length ? list.map(extension) : [el('p', { className: 'none', textContent: error || 'Nothing here yet' })]));
}
$('nav button[data-page="extensions"]').addEventListener('click', drawExtensions);

// Update Suite and Update All Apps: a bar runs along the button while it works, then the button says how it went.
const update = $('#update'), updateAll = $('#update-all');
const pause = (ms) => new Promise((done) => setTimeout(done, ms));
// words: what the button says; part: how far along it is, or null while that isn't known.
function busy(b, words, part = null) {
  clearTimeout(b.back);
  b.dataset.state = 'busy';
  b.disabled = true;
  b.classList.toggle('known', part !== null);
  b.style.setProperty('--part', `${(part || 0) * 100}%`);
  b.querySelector('span').textContent = words;
}
// How it went, for a few seconds, then what the button always says.
function rest(b, words, then) {
  b.dataset.state = 'done';
  b.disabled = false;
  b.querySelector('span').textContent = words;
  clearTimeout(b.back);
  b.back = setTimeout(then, 4000);
}
function plain(b, words, ready) {
  if (b.dataset.state === 'busy' || (b.dataset.state === 'done' && !ready)) return;
  clearTimeout(b.back);
  b.dataset.state = ready ? 'ready' : '';
  b.disabled = false;
  b.querySelector('span').textContent = words;
}

// The Suite. Run from its source (source), an update is its files having changed, and it starts again with them.
let source = null, pressed = false;
const settle = (words) => rest(update, words, () => { update.dataset.state = ''; look(); });
function drawUpdate(s) {
  if (!s) return;
  if (s.state === 'downloading') { busy(update, 'Downloading…', s.total ? s.received / s.total : 0); return; }
  if (pressed) return;
  if (update.dataset.state === 'busy') update.dataset.state = '';
  plain(update, s.state === 'ready' ? 'Restart to Update' : 'Update Suite', s.state === 'ready');
  update.title = `Version ${s.state === 'ready' ? s.version : s.current}`;
}
async function look() {
  const s = await hub.updates.status();
  if (s) { drawUpdate(s); return; }
  source = await hub.source();
  if (!pressed) plain(update, 'Update Suite', !!source?.changed);
}
look();
addEventListener('focus', look);
setInterval(look, 20000);
hub.updates.onState(drawUpdate);
update.addEventListener('click', async () => {
  say('');
  if (apps.some((a) => ['downloading', 'closing', 'settling', 'installing', 'removing'].includes(a.state))) { say('An app is still being installed'); return; }
  for (const a of apps) if (a.state === 'waiting') hub.cancel(a.id);
  const ready = update.dataset.state === 'ready';
  pressed = true;
  try {
    busy(update, ready ? 'Updating…' : 'Checking…');
    if (source) {
      const [now] = await Promise.all([hub.source(), pause(900)]);
      if (!now.changed) settle('Up to Date'); else { busy(update, 'Updating…'); await hub.again(); }
      return;
    }
    if (ready) { await hub.updates.restart(); return; }
    const [s] = await Promise.all([hub.updates.check(), pause(900)]);
    if (s.state === 'latest') settle('Up to Date');
    else if (s.state === 'error') { settle('Update Suite'); say('Can\'t reach GitHub'); }
    else { pressed = false; update.dataset.state = ''; drawUpdate(s); }
  } finally { pressed = false; }
});

// The apps on this computer. It glows while there is something to put in.
let every = false;
function drawUpdateAll() {
  if (!every) { plain(updateAll, 'Update All Apps', apps.some((a) => a.update)); return; }
  const at = (...states) => apps.find((x) => states.includes(x.state)), a = at('installing') || at('downloading', 'closing', 'settling') || at('waiting');
  if (a?.state === 'waiting') { busy(updateAll, `Close and Update ${a.name}`); updateAll.disabled = false; updateAll.dataset.state = 'ready'; return; }
  if (a) busy(updateAll, `Updating ${a.name}…`, a.state === 'downloading' ? a.part : null);
}
updateAll.addEventListener('click', async () => {
  say('');
  if (every) { const a = apps.find((x) => x.state === 'waiting'); if (a) hub.closeFor(a.id); return; }
  every = true;
  busy(updateAll, 'Checking…');
  show('apps');
  const [r] = await Promise.all([hub.updateAll().catch((e) => ({ wrong: [e.message] })), pause(900)]);
  every = false;
  rest(updateAll, r.wrong.length ? 'Update All Apps' : 'All Up to Date', () => { updateAll.dataset.state = ''; drawUpdateAll(); });
  if (r.wrong.length) say(r.wrong.join('. '));
});

const refresh = async () => { files = await hub.files(); drawFiles(); };
hub.apps().then(async (list) => { apps = list; $('#apps').replaceChildren(...apps.map(card)); drawButtons(); await refresh(); });
hub.onApps((list) => { if (apps.length) { apps = list; drawButtons(); } });
// Ctrl+A is for a field; nothing else here is to be highlighted.
addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a' && !e.target.closest('input, textarea')) e.preventDefault(); });
// Files opened meanwhile.
addEventListener('focus', () => { refresh(); if (!$('section[data-page="extensions"]').hidden) drawExtensions(); });
