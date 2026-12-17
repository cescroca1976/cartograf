// Desat al núvol: Google Drive del compte que triïs, amb inici de sessió de Google al navegador.
// Gratuït: fa servir l'API de Google Drive amb el permís «drive.file», que només deixa veure
// i tocar els fitxers que crea aquesta mateixa web (no la resta del teu Drive).
import { GOOGLE_CLIENT_ID, GOOGLE_API_KEY } from './config.js';

const SCOPE = 'https://www.googleapis.com/auth/drive.file';
const API = 'https://www.googleapis.com/drive/v3';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
const ROOT_NAME = 'Cartògraf';
const FOLDER = 'application/vnd.google-apps.folder';

let token = null, tokenExp = 0, client = null, gisReady = null;
const idOfUrl = new Map();   // blob: URL d'una imatge baixada de Drive → id del fitxer (per no tornar-la a pujar)
const folderCache = new Map();

export const clientId = () => (localStorage.getItem('gd-client-id') || GOOGLE_CLIENT_ID || '').trim();
export const account = () => localStorage.getItem('gd-account') || '';
export const setAccount = v => v ? localStorage.setItem('gd-account', v.trim()) : localStorage.removeItem('gd-account');
export const configured = () => /\.apps\.googleusercontent\.com$/.test(clientId());
export const connected = () => !!token && Date.now() < tokenExp;
export const userEmail = () => localStorage.getItem('gd-email') || '';

// el permís dura una hora: es guarda a la pestanya perquè una recàrrega no torni a demanar-lo
try {
  const t = JSON.parse(sessionStorage.getItem('gd-token') || 'null');
  if (t && t.exp > Date.now() + 60e3) { token = t.token; tokenExp = t.exp; }
} catch { /* res */ }

function loadGIS() {
  gisReady ||= new Promise((res, rej) => {
    if (window.google?.accounts?.oauth2) return res();
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client'; s.async = true;
    s.onload = () => res(); s.onerror = () => { gisReady = null; rej(new Error('No s\'ha pogut carregar l\'inici de sessió de Google.')); };
    document.head.appendChild(s);
  });
  return gisReady;
}

/**
 * Inicia sessió amb Google. `choose` obre el selector de comptes; si no, fa servir el compte
 * preferit (camp «Compte de Google») o el que ja tinguis obert al navegador.
 */
export async function signIn({ choose = false } = {}) {
  if (!configured()) throw new Error('Falta l\'identificador de client de Google (⚙ → Google Drive).');
  await loadGIS();
  // a l'app de televisió, «Canvia de compte» oblida el compte desat i demana un codi nou
  if (choose && window.CARTOGRAF_TV) window.CartografTV.authSignOut();
  return new Promise((res, rej) => {
    client = google.accounts.oauth2.initTokenClient({
      client_id: clientId(),
      scope: SCOPE,
      callback: r => {
        if (r.error) return rej(new Error(r.error_description || r.error));
        token = r.access_token; tokenExp = Date.now() + (Number(r.expires_in) || 3600) * 1000 - 60e3;
        sessionStorage.setItem('gd-token', JSON.stringify({ token, exp: tokenExp }));
        whoAmI().then(e => { if (e) localStorage.setItem('gd-email', e); res(e); }).catch(() => res(''));
      },
      error_callback: e => rej(new Error(e?.type === 'popup_closed' ? 'Has tancat la finestra de Google.' : (e?.message || 'No s\'ha pogut iniciar la sessió.'))),
    });
    const hint = account();
    client.requestAccessToken({ prompt: choose || !hint ? 'select_account' : '', ...(hint && !choose ? { hint, login_hint: hint } : {}) });
  });
}

export function signOut() {
  if (token && window.google?.accounts?.oauth2) google.accounts.oauth2.revoke(token, () => {});
  token = null; tokenExp = 0; folderCache.clear();
  sessionStorage.removeItem('gd-token'); localStorage.removeItem('gd-email');
}

async function ensureToken() {
  if (connected()) return token;
  await signIn();
  return token;
}

async function call(url, opts = {}) {
  await ensureToken();
  const r = await fetch(url, { ...opts, headers: { Authorization: 'Bearer ' + token, ...(opts.headers || {}) } });
  if (r.status === 401) { token = null; sessionStorage.removeItem('gd-token'); throw new Error('La sessió de Google ha caducat. Torna-hi.'); }
  if (!r.ok) {
    let msg = 'Google Drive HTTP ' + r.status;
    try { msg = (await r.json()).error?.message || msg; } catch { /* res */ }
    throw new Error(msg);
  }
  return r;
}

async function whoAmI() {
  const r = await call(API + '/about?fields=user(emailAddress)');
  return (await r.json()).user?.emailAddress || '';
}

const q = s => s.replace(/\\/g, '\\\\').replace(/'/g, "\\'");

async function folder(name, parent = 'root') {
  const key = parent + '/' + name;
  if (folderCache.has(key)) return folderCache.get(key);
  const query = `name='${q(name)}' and mimeType='${FOLDER}' and '${parent}' in parents and trashed=false`;
  const r = await call(API + '/files?fields=files(id)&q=' + encodeURIComponent(query));
  let id = (await r.json()).files?.[0]?.id;
  if (!id) {
    const c = await call(API + '/files?fields=id', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, mimeType: FOLDER, parents: [parent] }) });
    id = (await c.json()).id;
  }
  folderCache.set(key, id);
  return id;
}
export const rootFolder = () => folder(ROOT_NAME);

/** Puja (o substitueix, si passes `id`) un fitxer petit o mitjà. */
async function upload(blob, meta, id) {
  const m = { ...meta };
  if (id) delete m.parents;
  const form = new FormData();
  form.append('metadata', new Blob([JSON.stringify(m)], { type: 'application/json' }));
  form.append('file', blob);
  const url = id ? `${UPLOAD}/files/${id}?uploadType=multipart&fields=id,name,webViewLink`
    : `${UPLOAD}/files?uploadType=multipart&fields=id,name,webViewLink`;
  const r = await call(url, { method: id ? 'PATCH' : 'POST', body: form });
  return r.json();
}

/** Pujada per trossos (vídeos grans), amb progrés. */
async function uploadLarge(blob, meta, onProgress = () => {}) {
  const init = await call(`${UPLOAD}/files?uploadType=resumable&fields=id,name,webViewLink`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': blob.type || 'application/octet-stream', 'X-Upload-Content-Length': String(blob.size) },
    body: JSON.stringify(meta),
  });
  const loc = init.headers.get('Location');
  if (!loc) return upload(blob, meta);   // si el navegador no deixa veure l'adreça, pujada normal
  const CH = 16 * 1024 * 1024;
  let start = 0;
  for (;;) {
    const end = Math.min(start + CH, blob.size);
    const r = await fetch(loc, { method: 'PUT', headers: { 'Content-Range': `bytes ${start}-${end - 1}/${blob.size}` }, body: blob.slice(start, end) });
    onProgress(end / blob.size);
    if (r.status === 200 || r.status === 201) return r.json();
    if (r.status !== 308) throw new Error('Pujada interrompuda (HTTP ' + r.status + ')');
    const rg = r.headers.get('Range');
    start = rg ? Number(rg.split('-')[1]) + 1 : end;
  }
}

const safeName = s => (s || 'Història').replace(/[\\/:*?"<>|]+/g, '').trim().slice(0, 120) || 'Història';

/** Llocs on una història guarda imatges. */
function imageSlots(story) {
  const out = [];
  for (const im of story.doc?.images || []) out.push(im);
  for (const e of story.events || []) for (const im of e.images || []) if (im) out.push(im);
  for (const p of story.people || []) if (p.image) out.push(p.image);
  return out;
}

async function srcToBlob(src) {
  const r = await fetch(src);
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.blob();
}

/**
 * Desa una història a Drive (carpeta «Cartògraf»). Les imatges que no són d'internet
 * (Word, del teu ordinador, retallades) es pugen a la subcarpeta «<títol> · imatges».
 * Retorna { id, name, webViewLink }.
 */
export async function saveStory(story, { id = null, onProgress = () => {} } = {}) {
  const root = await rootFolder();
  const out = structuredClone(story);
  const slots = imageSlots(out).filter(im => im.src && !/^https?:/i.test(im.src) && !/^gdrive:/.test(im.src));
  let imgFolder = null, n = 0;
  for (const im of slots) {
    for (const key of ['src', 'full']) {
      const src = im[key];
      if (!src || /^https?:|^gdrive:/i.test(src)) continue;
      if (idOfUrl.has(src)) { im[key] = 'gdrive:' + idOfUrl.get(src); continue; }
      // imatge que ja era a Drive (la pestanya s'ha recarregat i l'adreça temporal ja no serveix)
      if (/^blob:/.test(src) && im.gdrive?.[key]) { im[key] = 'gdrive:' + im.gdrive[key]; continue; }
      try {
        const blob = await srcToBlob(src);
        imgFolder ||= await folder(safeName(story.title) + ' · imatges', root);
        const ext = (blob.type.split('/')[1] || 'jpg').replace('jpeg', 'jpg').replace('svg+xml', 'svg');
        const f = await upload(blob, { name: `imatge-${Date.now()}-${n}.${ext}`, parents: [imgFolder] });
        idOfUrl.set(src, f.id);
        im[key] = 'gdrive:' + f.id;
        (im.gdrive ||= {})[key] = f.id;
      } catch (e) { console.warn('No s\'ha pogut pujar la imatge', src.slice(0, 80), e); }
    }
    onProgress(`Pujant imatges a Drive… ${++n}/${slots.length}`);
  }
  onProgress('Desant la història a Drive…');
  const blob = new Blob([JSON.stringify(out)], { type: 'application/json' });
  const f = await upload(blob, { name: safeName(story.title) + '.cartograf.json', mimeType: 'application/json', parents: [root] }, id);
  return f;
}

/** Llista les històries desades a Drive per aquesta web. */
export async function listStories() {
  const root = await rootFolder();
  const query = `'${root}' in parents and trashed=false and name contains '.cartograf.json'`;
  const r = await call(API + '/files?orderBy=modifiedTime desc&pageSize=100&fields=files(id,name,modifiedTime,size)&q=' + encodeURIComponent(query));
  return (await r.json()).files || [];
}

/** Obre una història de Drive i converteix les seves imatges de Drive en adreces que el navegador pot mostrar. */
export async function openStory(id, { onProgress = () => {} } = {}) {
  const r = await call(`${API}/files/${id}?alt=media`);
  return resolveImages(await r.json(), { onProgress });
}

/**
 * Baixa les imatges de Drive d'una història (camps «gdrive:ID», o imatges que en recorden l'id
 * a `gdrive` després d'una recàrrega de la pàgina) i les converteix en adreces locals.
 */
export async function resolveImages(story, { onProgress = () => {} } = {}) {
  let n = 0;
  const cache = new Map();
  for (const im of imageSlots(story)) for (const key of ['src', 'full']) {
    const src = im[key] || '';
    const fid = /^gdrive:/.test(src) ? src.slice(7) : (/^blob:/.test(src) && im.gdrive?.[key]) || null;
    if (!fid) continue;
    if (!cache.has(fid)) {
      try {
        const b = await (await call(`${API}/files/${fid}?alt=media`)).blob();
        const url = URL.createObjectURL(b);
        idOfUrl.set(url, fid); cache.set(fid, url);
      } catch (e) { console.warn('Imatge de Drive no trobada', fid, e); cache.set(fid, ''); }
      onProgress(`Baixant imatges de Drive… ${++n}`);
    }
    (im.gdrive ||= {})[key] = fid;
    im[key] = cache.get(fid);
  }
  return story;
}

/** Puja un vídeo gravat a «Cartògraf/Vídeos». */
export async function saveVideo(blob, name, onProgress) {
  const root = await rootFolder();
  const vf = await folder('Vídeos', root);
  return uploadLarge(blob, { name, parents: [vf] }, onProgress);
}

/** Configuració personal (p. ex. la clau de Gemini) desada a «Cartògraf/configuracio.json» del teu Drive. */
export async function loadSettings() {
  const root = await rootFolder();
  const query = `name='configuracio.json' and '${root}' in parents and trashed=false`;
  const r = await call(API + '/files?fields=files(id)&q=' + encodeURIComponent(query));
  const id = (await r.json()).files?.[0]?.id;
  if (!id) return { id: null, data: {} };
  try { return { id, data: await (await call(`${API}/files/${id}?alt=media`)).json() }; }
  catch { return { id, data: {} }; }
}
export async function saveSettings(patch) {
  const { id, data } = await loadSettings();
  const next = { ...data, ...patch };
  const blob = new Blob([JSON.stringify(next)], { type: 'application/json' });
  await upload(blob, { name: 'configuracio.json', mimeType: 'application/json', parents: [await rootFolder()] }, id);
  return next;
}

// ---------- triar fitxers del teu Drive (selector de Google) ----------
// Amb el permís «drive.file», la web només pot obrir els fitxers que tu tries en aquest selector.
let pickerReady = null;
function loadPicker() {
  pickerReady ||= new Promise((res, rej) => {
    const go = () => window.gapi.load('picker', { callback: res, onerror: () => rej(new Error('No s\'ha pogut carregar el selector de Google Drive.')) });
    if (window.gapi) return go();
    const s = document.createElement('script');
    s.src = 'https://apis.google.com/js/api.js'; s.async = true;
    s.onload = go; s.onerror = () => { pickerReady = null; rej(new Error('No s\'ha pogut carregar el selector de Google Drive.')); };
    document.head.appendChild(s);
  });
  return pickerReady;
}

const GDOC = 'application/vnd.google-apps.document';
const MIMES = {
  image: 'image/jpeg,image/png,image/webp,image/gif',
  doc: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.oasis.opendocument.text,text/plain,text/markdown,' + GDOC,
};

/** Fitxers del Drive que el Cartògraf ja pot obrir (creats o triats abans amb el selector, des de qualsevol aparell). */
async function listPickable(kind) {
  const types = MIMES[kind === 'image' ? 'image' : 'doc'].split(',');
  const query = 'trashed=false and (' + types.map(t => `mimeType='${t}'`).join(' or ') + ')';
  const r = await call(API + '/files?orderBy=modifiedTime desc&pageSize=60&fields=files(id,name,mimeType,modifiedTime)&q=' + encodeURIComponent(query));
  return (await r.json()).files || [];
}

/** Selector de Google Drive (cal haver iniciat sessió). */
async function googlePicker(kind, multiple) {
  await loadPicker();
  const P = google.picker;
  const view = new P.DocsView(P.ViewId.DOCS).setIncludeFolders(true).setSelectFolderEnabled(false);
  view.setMimeTypes(MIMES[kind === 'image' ? 'image' : 'doc']);
  return new Promise((res, rej) => {
    const b = new P.PickerBuilder()
      .addView(view)
      .setOAuthToken(token)
      .setAppId(clientId().split('-')[0])
      .setLocale('ca')
      .setTitle(kind === 'image' ? 'Tria imatges del teu Drive' : 'Tria un document del teu Drive')
      .setCallback(d => {
        if (d[P.Response.ACTION] === P.Action.PICKED) res(d[P.Response.DOCUMENTS] || []);
        else if (d[P.Response.ACTION] === P.Action.CANCEL) res([]);
      });
    const devKey = (localStorage.getItem('gd-api-key') || GOOGLE_API_KEY || '').trim();
    // ?pickernokey a l'adreça: prova el selector sense clau (per diagnosticar problemes amb la clau)
    if (devKey && !new URLSearchParams(location.search).has('pickernokey')) b.setDeveloperKey(devKey);
    if (multiple) b.enableFeature(P.Feature.MULTISELECT_ENABLED);
    try { b.build().setVisible(true); } catch (e) { rej(e); }
  });
}

/**
 * Obre el selector de Google Drive i retorna els fitxers triats com a File (com si venissin de l'ordinador).
 * kind: 'doc' (Word, OpenDocument, text, Google Docs) o 'image'.
 */
export async function pickFiles({ kind = 'doc', multiple = false, onProgress = () => {} } = {}) {
  await ensureToken();
  let picked;
  if (window.CARTOGRAF_TV) {
    // televisió: llista per triar amb el comandament (el selector de Google gairebé no es pot fer servir sense ratolí)
    const files = await listPickable(kind);
    const v = await window.cartografTV.choose({
      title: kind === 'image' ? 'Tria una imatge del teu Drive' : 'Tria un document del teu Drive',
      items: files.map(f => ({ label: f.name, sub: new Date(f.modifiedTime).toLocaleDateString('ca') + (f.mimeType === GDOC ? ' · Google Docs' : ''), value: f })),
      extra: [{ label: 'Selector de Google Drive…', value: 'picker' }],
      empty: 'Encara no hi ha cap fitxer que el Cartògraf pugui veure. Obre\'l un cop des de l\'ordinador (☁ Del meu Drive) o prova el selector de Google.',
    });
    if (!v) return [];
    picked = v === 'picker' ? await googlePicker(kind, multiple) : [v];
  } else picked = await googlePicker(kind, multiple);
  const out = [];
  for (const d of picked) {
    onProgress(`Baixant «${d.name}» del Drive…`);
    const gdoc = d.mimeType === GDOC;
    // els Google Docs s'exporten a Word perquè es llegeixin igual (amb imatges)
    const url = gdoc ? `${API}/files/${d.id}/export?mimeType=${encodeURIComponent('application/vnd.openxmlformats-officedocument.wordprocessingml.document')}` : `${API}/files/${d.id}?alt=media`;
    const blob = await (await call(url)).blob();
    const name = gdoc ? d.name + '.docx' : d.name;
    const f = new File([blob], name, { type: blob.type || d.mimeType });
    f.driveId = d.id;
    out.push(f);
  }
  return out;
}

export const folderLink = async () => 'https://drive.google.com/drive/folders/' + await rootFolder();

// ---------- desat i recuperació d'àudios TTS a Google Drive (Cartògraf/Àudio) ----------
const audioFolder = () => rootFolder().then(p => folder('Àudio', p));

/** Cerca un paquet d'àudio ja generat al Drive per no tornar a consumir crèdits d'API. */
export async function loadAudioBundle(keyName) {
  if (!connected() || !keyName) return null;
  try {
    const parent = await audioFolder();
    const fname = safeName(keyName) + '.audio.json';
    const query = `name='${q(fname)}' and '${parent}' in parents and trashed=false`;
    const r = await call(API + '/files?fields=files(id)&q=' + encodeURIComponent(query));
    const id = (await r.json()).files?.[0]?.id;
    if (!id) return null;
    const data = await (await call(`${API}/files/${id}?alt=media`)).json();
    return data && data.clips ? { id, data } : null;
  } catch (e) {
    console.warn('loadAudioBundle error:', e);
    return null;
  }
}

/** Desa o actualitza un paquet d'àudio TTS a Cartògraf/Àudio dins del teu Google Drive. */
export async function saveAudioBundle(keyName, payload) {
  if (!connected() || !keyName || !payload?.clips) return false;
  try {
    const parent = await audioFolder();
    const fname = safeName(keyName) + '.audio.json';
    const query = `name='${q(fname)}' and '${parent}' in parents and trashed=false`;
    const r = await call(API + '/files?fields=files(id)&q=' + encodeURIComponent(query));
    const existingId = (await r.json()).files?.[0]?.id;
    const blob = new Blob([JSON.stringify(payload)], { type: 'application/json' });
    const meta = { name: fname, mimeType: 'application/json', parents: [parent] };
    if (blob.size > 4 * 1024 * 1024 && !existingId) {
      await uploadLarge(blob, meta);
    } else {
      await upload(blob, meta, existingId);
    }
    return true;
  } catch (e) {
    console.warn('saveAudioBundle error:', e);
    return false;
  }
}
