// Edicions manuals del documental (text, imatges, moment d'entrada de les escenes).
// Es guarden al navegador (IndexedDB), de manera que es mantenen si tanques la pàgina.
const DB = 'cartograf', STORE = 'edits';

function open() {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
async function tx(mode, fn) {
  const db = await open();
  return new Promise((res, rej) => {
    const t = db.transaction(STORE, mode);
    const req = fn(t.objectStore(STORE));
    t.oncomplete = () => res(req?.result);
    t.onerror = () => rej(t.error);
  });
}
export const loadEdited = key => tx('readonly', s => s.get(key)).catch(() => null);
export const saveEdited = (key, story) => tx('readwrite', s => s.put(JSON.parse(JSON.stringify(story)), key)).catch(e => console.warn('No s\'han pogut desar les edicions', e));
export const dropEdited = key => tx('readwrite', s => s.delete(key)).catch(() => {});

export function editKey(story, src) { return 'edit:' + (src || story?.title || 'història'); }

/** Comptador de canvis fets (es desa dins la mateixa història). */
export function countEdit(story, kind) {
  story.edits ||= { text: 0, image: 0, scene: 0, date: 0 };
  story.edits[kind] = (story.edits[kind] || 0) + 1;
  return story.edits;
}
export function editSummary(story) {
  const e = story.edits || {};
  const parts = [];
  if (e.text) parts.push(`${e.text} ${e.text === 1 ? 'canvi' : 'canvis'} de text`);
  if (e.image) parts.push(`${e.image} ${e.image === 1 ? 'imatge canviada' : 'imatges canviades'}`);
  if (e.scene) parts.push(`${e.scene} ${e.scene === 1 ? 'escena moguda' : 'escenes mogudes'}`);
  if (e.date) parts.push(`${e.date} ${e.date === 1 ? 'data editada' : 'dates editades'}`);
  return parts.join(', ');
}
export const editTotal = story => Object.values(story.edits || {}).reduce((a, b) => a + b, 0);

/** Llegeix una imatge de l'ordinador i la redueix (com a molt 2000 px) perquè la història no pesi massa. */
export function readImageFile(file, max = 2000) {
  return new Promise((res, rej) => {
    const fr = new FileReader();
    fr.onerror = () => rej(fr.error);
    fr.onload = () => {
      const img = new Image();
      img.onerror = () => rej(new Error('No és una imatge vàlida'));
      img.onload = () => {
        const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
        if (k === 1 && file.size < 1.5e6) return res(fr.result);
        const c = document.createElement('canvas');
        c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        res(c.toDataURL('image/jpeg', 0.9));
      };
      img.src = fr.result;
    };
    fr.readAsDataURL(file);
  });
}
