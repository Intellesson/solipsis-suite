// The official extension library: extensions people made that were looked over
// and taken in, on GitHub (library in brand.json: { repo: 'owner/name', folder:
// this app's folder in it }), for the user to choose from. The folder holds
// library.json, which says what there is, and a package (ext-package.js) each.
// The same file in all the apps. No Electron here (test/ext-library.mjs).
//
// Only the list and the packages chosen are ever asked for; nothing about the
// user is sent. A package counts only if it is exactly the one the list names
// (its size and SHA-256), so what was approved is what arrives. It then goes
// the way of any other package (sharing.js): read, scanned, and the user asked.

const crypto = require('crypto');

const MAX_LIST = 8 * 1048576, MAX_PACKAGE = 64 * 1048576, MAX_ENTRIES = 5000;
const ID = /^[a-z][a-z0-9-]{1,40}$/;
const str = (v, n) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, n) : '');
const plain = (message) => Object.assign(new Error(message), { plain: true });

// What the list says of one, or null for anything that won't do.
function cleanEntry(v) {
  if (!v || typeof v !== 'object' || !ID.test(v.id) || !/^[a-z][a-z0-9-]{1,60}\.[a-z]+$/.test(v.file) || !/^[0-9a-f]{64}$/.test(v.sha256)) return null;
  if (!Number.isInteger(v.size) || v.size < 1 || v.size > MAX_PACKAGE || !/^\d+\.\d+\.\d+(-[\w.]+)?$/.test(v.version)) return null;
  return {
    id: v.id, name: str(v.name, 80) || v.id, version: v.version, author: str(v.author, 80), description: str(v.description, 500),
    category: str(v.category, 30) || 'Other', features: (Array.isArray(v.features) ? v.features : []).map((f) => str(f, 120)).filter(Boolean).slice(0, 8),
    icon: typeof v.icon === 'string' && v.icon.length < 200000 && /^data:image\/(svg\+xml|png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(v.icon) ? v.icon : '',
    with: (Array.isArray(v.with) ? v.with : []).filter((x) => ID.test(x)).slice(0, 100),
    file: v.file, size: v.size, sha256: v.sha256,
  };
}
function cleanList(v) {
  if (v?.format !== 'extension-library' || !Array.isArray(v.extensions)) throw plain('The library couldn\'t be read.');
  if (v.version !== 1) throw plain('The library needs a newer version of the app.');
  const seen = new Set();
  return v.extensions.slice(0, MAX_ENTRIES).map(cleanEntry).filter((e) => e && !seen.has(e.id) && seen.add(e.id));
}

async function read(url, most, wait) {
  let r;
  try { r = await fetch(url, { headers: { 'user-agent': 'app-library' }, signal: AbortSignal.timeout(wait) }); } catch { throw plain('The library can\'t be reached. Are you online?'); }
  if (r.status === 404) return null;
  if (!r.ok || !r.body) throw plain(`The library can't be reached just now (${r.status}).`);
  const parts = [];
  let size = 0;
  try {
    for await (const p of r.body) { size += p.length; if (size > most) break; parts.push(p); }
  } catch { throw plain('The download stopped. Try again.'); }
  if (size > most) throw plain('That is larger than it should be, so it wasn\'t taken.');
  return Buffer.concat(parts);
}

// base: the folder's address, ending in /.
function createLibrary(base) {
  let last = [];
  return {
    // All there is; none while there is no list yet.
    async list() {
      const bytes = await read(`${base}library.json`, MAX_LIST, 20000);
      if (!bytes) { last = []; return last; }
      let v;
      try { v = JSON.parse(bytes.toString('utf8')); } catch { throw plain('The library couldn\'t be read.'); }
      last = cleanList(v);
      return last;
    },
    // One of them: { entry, bytes }.
    async get(id) {
      const entry = last.find((e) => e.id === id) || (await this.list()).find((e) => e.id === id);
      if (!entry) throw plain('That extension is no longer in the library.');
      const bytes = await read(base + entry.file, entry.size, 120000);
      if (!bytes) throw plain('That extension is no longer in the library.');
      // The list may have changed since it was read.
      if (bytes.length !== entry.size || crypto.createHash('sha256').update(bytes).digest('hex') !== entry.sha256) { last = []; throw plain('What came isn\'t what was approved, so it wasn\'t taken. Try again in a few minutes.'); }
      return { entry, bytes };
    },
  };
}

module.exports = { createLibrary, cleanList, cleanEntry };
