// Stockage local : IndexedDB (billets + photos) et réglages dans localStorage
const DB_NAME = 'billets-du-monde';
let dbp = null;

function open() {
  if (dbp) return dbp;
  dbp = new Promise((res, rej) => {
    const r = indexedDB.open(DB_NAME, 1);
    r.onupgradeneeded = () => {
      const db = r.result;
      if (!db.objectStoreNames.contains('notes')) db.createObjectStore('notes', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('images')) db.createObjectStore('images', { keyPath: 'id' });
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  return dbp;
}

async function tx(store, mode, fn) {
  const db = await open();
  return new Promise((res, rej) => {
    const t = db.transaction(store, mode);
    const s = t.objectStore(store);
    let out;
    Promise.resolve(fn(s)).then(v => { out = v; });
    t.oncomplete = () => res(out);
    t.onerror = () => rej(t.error);
    t.onabort = () => rej(t.error);
  });
}
const req = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

export const db = {
  allNotes: () => tx('notes', 'readonly', s => req(s.getAll())),
  putNote: n => tx('notes', 'readwrite', s => req(s.put(n))),
  delNote: id => tx('notes', 'readwrite', s => req(s.delete(id))),
  getImage: async id => id ? (await tx('images', 'readonly', s => req(s.get(id))))?.blob : null,
  putImage: (id, blob) => tx('images', 'readwrite', s => req(s.put({ id, blob }))),
  delImage: id => tx('images', 'readwrite', s => req(s.delete(id))),
  async clear() { await tx('notes', 'readwrite', s => req(s.clear())); await tx('images', 'readwrite', s => req(s.clear())); },
};

export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

const DEFAULTS = {
  theme: 'gravure', autoCrop: true, ref: 'onu_obs', noOwn: false, former: false, union: false, fantasy: false,
  mapMode: 'all', geminiKey: '', geminiModel: 'gemini-3.8-flash',
};
export const settings = Object.assign({}, DEFAULTS, JSON.parse(localStorage.getItem('bdm-settings') || '{}'));
export function saveSettings() { localStorage.setItem('bdm-settings', JSON.stringify(settings)); }

// --- images : redimensionnement + vignette
export function loadImage(file) {
  return new Promise((res, rej) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { res(img); setTimeout(() => URL.revokeObjectURL(url), 1000); };
    img.onerror = rej;
    img.src = url;
  });
}
export function resize(img, max, q = 0.85, type = 'image/jpeg') {
  const s = Math.min(1, max / Math.max(img.naturalWidth || img.width, img.naturalHeight || img.height));
  const c = document.createElement('canvas');
  c.width = Math.round((img.naturalWidth || img.width) * s);
  c.height = Math.round((img.naturalHeight || img.height) * s);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  return { canvas: c, blob: () => new Promise(r => c.toBlob(r, type, q)), dataURL: () => c.toDataURL(type, q) };
}
export const blobToDataURL = b => new Promise(r => { const f = new FileReader(); f.onload = () => r(f.result); f.readAsDataURL(b); });
export const dataURLToBlob = async d => (await fetch(d)).blob();
