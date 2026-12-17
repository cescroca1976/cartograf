// Mode Gemini: crida l'API de Google Gemini amb la clau GRATUÏTA de l'usuari (Google AI Studio).
// La clau només es desa al navegador de l'usuari (localStorage) i només s'envia a Google.
// Atenció: al nivell gratuït, Google pot fer servir les dades enviades per millorar els seus productes.
const BASE = 'https://generativelanguage.googleapis.com/v1beta';
export const DEFAULT_MODEL = 'gemini-3.5-flash';   // model «flash» per defecte (evita gemini-flash-latest amb alta demanda)

// ---------- memòria cau per parts (IndexedDB) perquè un error a la part 4/5 no perdi les parts 1-3 ----------
const CACHE_DB = 'cartograf_gemini_parts', CACHE_STORE = 'parts', CACHE_TTL = 7 * 24 * 3600e3;
let _cacheDb = null;
function openPartDb() {
  return _cacheDb ||= new Promise((res, rej) => {
    try {
      const r = indexedDB.open(CACHE_DB, 1);
      r.onupgradeneeded = () => { if (!r.result.objectStoreNames.contains(CACHE_STORE)) r.result.createObjectStore(CACHE_STORE, { keyPath: 'k' }); };
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    } catch (e) { rej(e); }
  });
}
async function partHash(s) {
  try {
    const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
    return Array.from(new Uint8Array(b), x => x.toString(16).padStart(2, '0')).join('');
  } catch {
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
    return 'h' + (h >>> 0).toString(16) + '_' + s.length;
  }
}
async function getCachedPart(k) {
  try {
    const db = await openPartDb();
    return await new Promise(res => {
      const r = db.transaction(CACHE_STORE, 'readonly').objectStore(CACHE_STORE).get(k);
      r.onsuccess = () => res(r.result && Date.now() - (r.result.ts || 0) < CACHE_TTL ? r.result : null);
      r.onerror = () => res(null);
    });
  } catch { return null; }
}
async function putCachedPart(k, val) {
  try {
    const db = await openPartDb();
    await new Promise(res => {
      const tx = db.transaction(CACHE_STORE, 'readwrite');
      tx.objectStore(CACHE_STORE).put({ k, ...val, ts: Date.now() });
      tx.oncomplete = tx.onerror = () => res();
    });
  } catch { /* res */ }
}

export const getKey = () => localStorage.getItem('gemini-key') || '';
export const setKey = k => {
  const old = getKey();
  if (k) localStorage.setItem('gemini-key', k.trim()); else localStorage.removeItem('gemini-key');
  // perquè es pugui desar al Google Drive de qui l'ha escrita (js/cloudui.js)
  if (getKey() !== old) window.dispatchEvent(new CustomEvent('cartograf:gemini-key', { detail: getKey() }));
};
/** Desa el model triat (i l'envia al Drive, com la clau). */
export const setModel = m => {
  if (!m || localStorage.getItem('gemini-model') === m) return;
  localStorage.setItem('gemini-model', m);
  window.dispatchEvent(new CustomEvent('cartograf:gemini-model', { detail: m }));
};

/** Llista els models disponibles per a la clau (només els que generen text). */
export async function listModels(key) {
  const out = [];
  let page = '';
  for (let i = 0; i < 5; i++) {
    const r = await fetch(`${BASE}/models?pageSize=100${page ? '&pageToken=' + encodeURIComponent(page) : ''}`, { headers: { 'x-goog-api-key': key } });
    if (!r.ok) throw new Error(await errText(r));
    const j = await r.json();
    for (const m of j.models || []) {
      const id = m.name.replace(/^models\//, '');
      if (!(m.supportedGenerationMethods || []).includes('generateContent')) continue;
      if (!/^gemini/.test(id) || /embedding|tts|image|audio|live|native/i.test(id) || retired().includes(id)) continue;
      out.push({ id, name: m.displayName || id, maxOut: m.outputTokenLimit || 8192 });
    }
    if (!j.nextPageToken) break;
    page = j.nextPageToken;
  }
  // primer els "flash" estables (més generosos al nivell gratuït)
  const score = m => (/flash/.test(m.id) ? 0 : 1) + (/preview|exp/.test(m.id) ? 0.5 : 0) + (/lite/.test(m.id) ? 0.3 : 0);
  out.sort((a, b) => score(a) - score(b) || b.id.localeCompare(a.id, 'en', { numeric: true }));
  // es guarda l'ordre per saber quins models provar si un esgota el límit gratuït
  try { localStorage.setItem('gemini-models', JSON.stringify(out.filter(m => /flash/.test(m.id)).map(m => m.id))); } catch { /* res */ }
  return out;
}

/**
 * Genera la història. Fa streaming (SSE) per poder mostrar el progrés.
 * search=true activa la cerca de Google (fonamentació) per trobar dates que falten;
 * aleshores no es pot forçar la sortida JSON i es demana per instruccions.
 */
export async function runGemini(prompt, { key, model = DEFAULT_MODEL, search = false, maxOut = 65536, onProgress = () => {}, signal, image } = {}) {
  const ckey = !image ? await partHash(prompt) : null;
  if (ckey) {
    const hit = await getCachedPart(ckey);
    if (hit?.text) {
      onProgress(hit.text.length);
      return { text: hit.text, truncated: !!hit.truncated, model: hit.model || model, noSearch: !!hit.noSearch, cached: true };
    }
  }
  const parts = [{ text: prompt }];
  // imatge opcional (dataURL): Gemini la pot mirar
  const im = image && String(image).match(/^data:([^;]+);base64,(.*)$/);
  if (im) parts.unshift({ inline_data: { mime_type: im[1], data: im[2] } });
  const body = {
    contents: [{ role: 'user', parts }],
    generationConfig: { temperature: 0.2, maxOutputTokens: Math.min(maxOut, 65536) },
  };
  if (search) body.tools = [{ google_search: {} }];
  else body.generationConfig.responseMimeType = 'application/json';

  let r = await postWithQuota(model, body, key, signal);
  let noSearch = false;
  if (r.status === 429 && body.tools) {
    // la «Cerca a Google» té una quota pròpia (al nivell gratuït pot ser molt petita o zero):
    // es torna a provar sense cerca, i Gemini fa servir el que ja sap
    console.warn('Gemini: quota de la Cerca a Google esgotada; es prova sense cerca');
    delete body.tools;
    body.generationConfig.responseMimeType = 'application/json';
    r = await postWithQuota(model, body, key, signal);
    noSearch = r.ok;
  }
  model = r.usedModel || model;
  if (r.status === 400 && body.generationConfig.responseMimeType) {
    // alguns models no admeten la sortida JSON forçada: es torna a provar sense
    delete body.generationConfig.responseMimeType;
    r = await post(model, body, key, signal);
  }
  if (r.status === 400 && body.generationConfig.maxOutputTokens > 8192) {
    body.generationConfig.maxOutputTokens = 8192;
    r = await post(model, body, key, signal);
  }
  if (!r.ok) throw new Error(await errText(r));

  const reader = r.body.getReader();
  const dec = new TextDecoder();
  let buf = '', out = '', finish = '';
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (!line.startsWith('data:')) continue;
      let j;
      try { j = JSON.parse(line.slice(5)); } catch { continue; }
      if (j.error) throw new Error(j.error.message || 'Error de Gemini');
      const c = j.candidates?.[0];
      for (const p of c?.content?.parts || []) if (p.text && !p.thought) out += p.text;
      if (c?.finishReason) finish = c.finishReason;
      onProgress(out.length);
    }
  }
  if (!out.trim()) throw new Error(finish === 'SAFETY' ? 'Gemini ha bloquejat la resposta (filtre de seguretat).' : 'Gemini no ha retornat cap text' + (finish ? ` (${finish})` : '') + '.');
  if (ckey && out.length > 40) await putCachedPart(ckey, { text: out, truncated: finish === 'MAX_TOKENS', model, noSearch });
  return { text: out, truncated: finish === 'MAX_TOKENS', model, noSearch };
}

// ---------- límits del nivell gratuït ----------
// Els límits van per projecte i per model: peticions per minut (RPM), tokens per minut (TPM) i
// peticions per dia (RPD, es reinicia a mitjanit de Califòrnia = 9:00 a Catalunya).
const EXH = 'gemini-exhausted2', GONE = 'gemini-retired';
const today = () => new Date(Date.now() - 8 * 3600e3).toISOString().slice(0, 10);   // dia del Pacífic (aprox.)
function exhausted() { try { const v = JSON.parse(localStorage.getItem(EXH) || '{}'); return v.day === today() ? v.models || [] : []; } catch { return []; } }
function markExhausted(model) { const m = [...new Set([...exhausted(), model])]; localStorage.setItem(EXH, JSON.stringify({ day: today(), models: m })); }
function retired() { try { return JSON.parse(localStorage.getItem(GONE) || '[]'); } catch { return []; } }
function markRetired(model) { localStorage.setItem(GONE, JSON.stringify([...new Set([...retired(), model])])); }
// models de reserva: els «flash» que la teva clau té disponibles (llista de «Carrega models»), més l'àlies de Google
const fallbacks = () => { let l = []; try { l = JSON.parse(localStorage.getItem('gemini-models') || '[]'); } catch { /* res */ } return [...new Set([...l, 'gemini-flash-latest', 'gemini-flash-lite-latest'])]; };
const usable = m => !exhausted().includes(m) && !retired().includes(m);

/** Llegeix el detall d'un error: quin límit (per minut o per dia), quant cal esperar, o si el model ja no existeix. */
async function errInfo(r) {
  let j = null;
  try { j = await r.clone().json(); } catch { /* res */ }
  const det = j?.error?.details || [];
  const ids = det.flatMap(d => (d.violations || []).map(v => v.quotaId || v.quotaMetric || '')).join(' ');
  const delay = det.map(d => d.retryDelay).find(Boolean);
  const msg = j?.error?.message || '';
  return { daily: /PerDay/i.test(ids), wait: delay ? parseFloat(delay) : 0, ids, msg,
    gone: r.status === 404 || /no longer available|not found|is not supported|deprecated|retired/i.test(msg) };
}

/**
 * Envia la petició amb el model triat. Si topa amb el límit per minut, espera i ho torna a provar.
 * Si el model ha gastat el límit del dia o Google l'ha retirat, prova un altre «flash».
 * Si no en funciona cap, es retorna l'error del model que havies triat.
 */
async function postWithQuota(model, body, key, signal) {
  const tried = new Set();
  let cur = model, first = null;
  for (let attempt = 0; attempt < 8 && cur; attempt++) {
    tried.add(cur);
    const r = await post(cur, body, key, signal);
    if (r.ok) { r.usedModel = cur; return r; }
    if ((r.status === 503 || r.status === 500 || r.status === 502 || r.status === 504) && attempt < 4) {
      await new Promise(res => setTimeout(res, (attempt + 1) * 5000));
      tried.delete(cur);
      continue;
    }
    if (r.status !== 429 && r.status !== 404 && r.status !== 400) { r.usedModel = cur; return r; }
    const q = await errInfo(r);
    if (r.status === 400 && !q.gone) { r.usedModel = cur; return r; }   // altres errors 400: ho decideix runGemini
    console.warn('Gemini', r.status, cur, q);
    r.quota = q;
    if (!first) { first = r; r.usedModel = cur; }
    if (q.gone) markRetired(cur);
    else if (!q.daily && q.wait && attempt < 2) { await new Promise(res => setTimeout(res, (Math.min(q.wait, 70) + 1) * 1000)); tried.delete(cur); continue; }
    else if (!q.daily && !q.wait) return first;   // sense temps d'espera: és una quota fixa, no val la pena insistir
    else if (q.daily) markExhausted(cur);
    cur = fallbacks().find(m => !tried.has(m) && usable(m));
  }
  return first;
}

function post(model, body, key, signal) {
  return fetch(`${BASE}/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`, {
    method: 'POST', signal,
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify(body),
  });
}

async function errText(r) {
  let msg = 'HTTP ' + r.status;
  try { const j = await r.json(); msg = j.error?.message || msg; } catch { /* res */ }
  if (r.status === 429) {
    const q = r.quota || {};
    msg = q.daily
      ? 'Avui ja has gastat les peticions gratuïtes de Gemini de tots els models «flash» que he provat. El límit gratuït és per dia i per model, no són crèdits, i es reinicia a les 9:00 del matí. (' + msg + ')'
      : q.wait
        ? 'Gemini diu que has superat el límit gratuït per minut (massa peticions o un text massa llarg de cop). Espera un minut i torna-hi, o analitza el text per capítols. (' + msg + ')'
        : 'Google diu que el projecte d\'aquesta clau no té quota per a aquest model ara mateix (ni amb cerca ni sense). Prova un altre model a «Carrega models» o espera uns minuts. (' + msg + ')';
  }
  if (r.status === 400 && /API key/i.test(msg)) msg = 'La clau de Gemini no és vàlida.';
  if (r.status === 403) msg = 'La clau no té permís per a aquest model (' + msg + ').';
  return (r.usedModel ? `[${r.usedModel}] ` : '') + msg;
}

/** Repara un JSON tallat per límit de sortida: tanca l'últim esdeveniment complet. */
export function repairTruncated(s) {
  const a = s.indexOf('{');
  if (a < 0) return s;
  s = s.slice(a);
  // talla després de l'últim "}," o "}" que tanca un esdeveniment dins de "events"
  const ev = s.indexOf('"events"');
  if (ev < 0) return s;
  let depth = 0, inStr = false, esc = false, lastGood = -1;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (inStr) { if (esc) esc = false; else if (ch === '\\') esc = true; else if (ch === '"') inStr = false; continue; }
    if (ch === '"') inStr = true;
    else if (ch === '{' || ch === '[') depth++;
    else if (ch === '}' || ch === ']') { depth--; if (ch === '}' && depth === 2 && i > ev) lastGood = i; }
  }
  if (lastGood < 0) return s;
  return s.slice(0, lastGood + 1) + ']}';
}
