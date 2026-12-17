// Narració: API neuronal de Gemini TTS (mateixa clau gratuïta de Gemini) amb:
// - Generació agrupada de tot el text en 1 sola sol·licitud (o grans blocs de ~3.500 caràcters)
//   i tall automàtic als silencis entre frases per mantenir la sincronització amb el mapa.
// - Descobriment i rotació automàtica entre tots els models «-tts» disponibles a la clau.
// - Memòria cau persistent a IndexedDB (no torna a gastar quota en repetir).
// - Reproducció nativa via Android AudioTrack a Chromecast (o Web Audio API al navegador)
//   i fallback automàtic a TextToSpeech natiu d'Android / Web Speech API.
import { speechText } from './speechtext.js';
import { getKey } from './analyzer/gemini.js';

const BASE = 'https://generativelanguage.googleapis.com/v1beta';
const LANGS = { ca: 'ca-ES', es: 'es-ES', en: 'en-GB', fr: 'fr-FR', it: 'it-IT', pt: 'pt-PT', de: 'de-DE' };
const LANG_NAMES = { ca: 'Catalan', es: 'Spanish', en: 'English', fr: 'French', it: 'Italian', pt: 'Portuguese', de: 'German' };

const DEFAULT_TTS_MODELS = [
  'gemini-2.5-flash-preview-tts',
  'gemini-2.5-pro-preview-tts',
];

const LOCAL_TTS_URL_DEFAULT = 'http://127.0.0.1:8799';
const LOCAL_TTS_VOICES = [
  { id: 'local:matxa:grau',      label: '💻 Grau · Matxa v2 (Català Central, Home)' },
  { id: 'local:styletts2:grau',  label: '💻 Grau · StyleTTS2 (Català Central, Home)' },
  { id: 'local:styletts2:enric', label: '💻 Enric · StyleTTS2 (Català Central, Home)' },
  { id: 'local:styletts2:quim',  label: '💻 Quim · StyleTTS2 (Balear, Home)' },
  { id: 'local:styletts2:pere',  label: '💻 Pere · StyleTTS2 (Nord-occidental, Home)' },
  { id: 'local:styletts2:lluc',  label: '💻 Lluc · StyleTTS2 (Valencià, Home)' },
  { id: 'local:matxa:quim',      label: '💻 Quim · Matxa v2 (Balear, Home)' },
  { id: 'local:matxa:pere',      label: '💻 Pere · Matxa v2 (Nord-occidental, Home)' },
  { id: 'local:matxa:lluc',      label: '💻 Lluc · Matxa v2 (Valencià, Home)' },
  { id: 'local:matxa:elia',      label: '💻 Elia · Matxa v2 (Català Central, Dona)' },
];

const GEMINI_VOICES = [
  { id: 'Orus',      label: 'Gemini · Orus (masculina, documental)' },
  { id: 'Charon',    label: 'Gemini · Charon (masculina, greu)' },
  { id: 'Puck',      label: 'Gemini · Puck (masculina, àgil)' },
  { id: 'Fenrir',    label: 'Gemini · Fenrir (masculina, potent)' },
  { id: 'Enceladus', label: 'Gemini · Enceladus (masculina, suau)' },
  { id: 'Kore',      label: 'Gemini · Kore (femenina, clara)' },
  { id: 'Aoede',     label: 'Gemini · Aoede (femenina, càlida)' },
];

// ---------- utilitats PCM / base64 ----------
function base64ToInt16(b64) {
  const bin = atob(b64);
  const n = Math.floor(bin.length / 2);
  const out = new Int16Array(n);
  for (let i = 0; i < n; i++) {
    let s = (bin.charCodeAt(i * 2 + 1) << 8) | bin.charCodeAt(i * 2);
    if (s >= 0x8000) s -= 0x10000;
    out[i] = s;
  }
  return out;
}

function int16ToBase64(pcm) {
  const bytes = new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  let bin = '';
  const CH = 0x8000;
  for (let i = 0; i < bytes.length; i += CH) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CH));
  }
  return btoa(bin);
}

function pcmBase64ToFloat32(b64) {
  const i16 = base64ToInt16(b64);
  const out = new Float32Array(i16.length);
  for (let i = 0; i < i16.length; i++) out[i] = i16[i] / 32768;
  return out;
}

/** Extreu sampleRate i Int16Array PCM d'un ArrayBuffer WAV (PCM_16 mono). */
function parseWavBuffer(ab) {
  const dv = new DataView(ab);
  const sampleRate = dv.byteLength >= 28 ? dv.getUint32(24, true) : 22050;
  let off = 12;
  while (off + 8 <= dv.byteLength) {
    const id = String.fromCharCode(dv.getUint8(off), dv.getUint8(off + 1), dv.getUint8(off + 2), dv.getUint8(off + 3));
    const size = dv.getUint32(off + 4, true);
    if (id === 'data') {
      const start = off + 8;
      const len = Math.min(size, dv.byteLength - start);
      const n = Math.floor(len / 2);
      const pcm = new Int16Array(n);
      for (let i = 0; i < n; i++) pcm[i] = dv.getInt16(start + i * 2, true);
      return { pcm, sampleRate };
    }
    off += 8 + size + (size % 2);
  }
  return null;
}

/**
 * Talla un PCM continu (generat amb 1 sola crida per a múltiples frases) en segments per frase,
 * ajustant cada punt de tall al silenci de mínima energia més proper (±1,3 s) amb marge suau
 * per evitar tallar paraules entre paràgrafs.
 */
function slicePcmByTexts(pcm, sampleRate, texts) {
  if (texts.length <= 1) return [pcm];
  try {
    const cuts = alignCutsToPauses(pcm, sampleRate, texts);
    if (cuts) return texts.map((_, i) => pcm.subarray(cuts[i], cuts[i + 1]));
  } catch (e) { console.warn('alignCutsToPauses', e); }
  return slicePcmNearest(pcm, sampleRate, texts);
}

/**
 * Talls entre frases alineats amb les pauses reals de l'àudio: es busquen tots els silencis (≥ 140 ms) i es tria,
 * amb programació dinàmica, el conjunt de N−1 silencis en ordre que millor encaixa amb la llargada de cada frase
 * (preferint els silencis llargs, que són els finals de frase). Així el desfasament no s'acumula al llarg d'un
 * bloc de minuts i cada frase comença exactament on toca (les imatges i el mapa surten a la paraula justa).
 */
function alignCutsToPauses(pcm, sampleRate, texts) {
  const N = texts.length, fr = Math.max(1, Math.floor(sampleRate * 0.02)), nF = Math.floor(pcm.length / fr);
  if (nF < N * 10) return null;
  const e = new Float32Array(nF);
  for (let k = 0; k < nF; k++) { let a = 0; for (let j = k * fr, end = j + fr; j < end; j += 2) a += pcm[j] * pcm[j]; e[k] = a / (fr / 2); }
  const sorted = Float32Array.from(e).sort();
  const noise = sorted[Math.floor(nF * 0.08)], speech = sorted[Math.floor(nF * 0.6)];
  const thr = noise + (speech - noise) * 0.06;
  const cands = [];
  for (let k = 0; k < nF;) {
    if (e[k] > thr) { k++; continue; }
    let j = k; while (j < nF && e[j] <= thr) j++;
    if (j - k >= 7 && k > 0 && j < nF) cands.push({ pos: Math.floor((k + j) / 2) * fr, len: (j - k) * 0.02 });
    k = j;
  }
  if (cands.length < N - 1) return null;
  // cada frase dura més o menys el que li toca per la seva llargada (la veu no llegeix sempre igual de ràpid:
  // es compara la durada de cada tros, no la posició absoluta, perquè el desfasament no s'acumuli)
  const weights = texts.map(t => Math.max(10, t.length + 18)), totalW = weights.reduce((a, b) => a + b, 0);
  const rate = pcm.length / totalW, C = cands.length, INF = 1e18;
  const seg = (i, from, to) => { const r = (to - from) / (weights[i] * rate); if (r < 0.35 || r > 2.8) return INF; const d = Math.log(r) / 0.28; return d * d; };
  const bonus = c => -1.6 * Math.log(1 + cands[c].len * 6);
  let dp = new Float64Array(C).fill(INF);
  const back = [];
  for (let c = 0; c < C; c++) { const k = seg(0, 0, cands[c].pos); if (k < INF) dp[c] = k + bonus(c); }
  for (let i = 1; i < N - 1; i++) {
    const nd = new Float64Array(C).fill(INF), bk = new Int32Array(C).fill(-1);
    for (let c = 0; c < C; c++) {
      let best = INF, bi = -1;
      for (let q = c - 1; q >= 0; q--) {
        if (dp[q] >= INF) continue;
        const k = seg(i, cands[q].pos, cands[c].pos);
        if (k >= INF) { if (cands[c].pos - cands[q].pos > weights[i] * rate * 2.8) break; continue; }
        if (dp[q] + k < best) { best = dp[q] + k; bi = q; }
      }
      if (bi >= 0) { nd[c] = best + bonus(c); bk[c] = bi; }
    }
    back.push(bk); dp = nd;
  }
  let end = -1, bestV = INF;
  for (let c = 0; c < C; c++) { if (dp[c] >= INF) continue; const k = seg(N - 1, cands[c].pos, pcm.length); if (k < INF && dp[c] + k < bestV) { bestV = dp[c] + k; end = c; } }
  if (end < 0) return null;
  const pick = [end];
  for (let i = back.length - 1; i >= 0; i--) { end = back[i][end]; if (end < 0) return null; pick.unshift(end); }
  return [0, ...pick.map(c => cands[c].pos), pcm.length];
}

function slicePcmNearest(pcm, sampleRate, texts) {
  const weights = texts.map(t => Math.max(10, t.length + 18));
  const totalW = weights.reduce((a, b) => a + b, 0);
  const cuts = [0];
  let acc = 0;
  const searchRadius = Math.floor(sampleRate * 1.3);
  const win = Math.floor(sampleRate * 0.08); // finestra de 80 ms per detectar pauses reals entre frases

  for (let i = 0; i < texts.length - 1; i++) {
    acc += weights[i];
    const est = Math.floor((acc / totalW) * pcm.length);
    const prev = cuts[cuts.length - 1] + Math.floor(sampleRate * 0.25);
    const lo = Math.max(prev, est - searchRadius);
    const hi = Math.min(pcm.length - win - 1, est + searchRadius);
    let bestPos = Math.max(prev, Math.min(pcm.length - 1, est));
    let bestEnergy = Infinity;
    if (hi > lo) {
      const step = Math.max(1, Math.floor(win / 3));
      for (let p = lo; p <= hi; p += step) {
        let e = 0;
        for (let k = 0; k < win; k += 4) {
          const v = pcm[p + k];
          e += v * v;
        }
        if (e < bestEnergy) {
          bestEnergy = e;
          bestPos = p + Math.floor(win / 2);
        }
      }
    }
    cuts.push(bestPos);
  }
  cuts.push(pcm.length);

  const slices = [];
  for (let i = 0; i < texts.length; i++) {
    slices.push(pcm.subarray(cuts[i], cuts[i + 1]));
  }
  return slices;
}

// ---------- memòria cau persistent a IndexedDB ----------
const AUDIO_DB = 'cartograf_tts_audio', AUDIO_STORE = 'clips', AUDIO_TTL = 7 * 24 * 3600e3;
let _audioDb = null;
function openAudioDb() {
  return _audioDb ||= new Promise((res, rej) => {
    try {
      const r = indexedDB.open(AUDIO_DB, 1);
      r.onupgradeneeded = () => { if (!r.result.objectStoreNames.contains(AUDIO_STORE)) r.result.createObjectStore(AUDIO_STORE, { keyPath: 'k' }); };
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    } catch (e) { rej(e); }
  });
}
async function idbGetClip(k) {
  try {
    const db = await openAudioDb();
    return await new Promise(res => {
      const r = db.transaction(AUDIO_STORE, 'readonly').objectStore(AUDIO_STORE).get(k);
      r.onsuccess = () => res(r.result && Date.now() - (r.result.ts || 0) < AUDIO_TTL ? r.result : null);
      r.onerror = () => res(null);
    });
  } catch { return null; }
}
async function idbPutClip(k, clip) {
  try {
    const db = await openAudioDb();
    await new Promise(res => {
      const tx = db.transaction(AUDIO_STORE, 'readwrite');
      tx.objectStore(AUDIO_STORE).put({ k, b64: clip.b64, sampleRate: clip.sampleRate, ts: Date.now() });
      tx.oncomplete = tx.onerror = () => res();
    });
  } catch { /* res */ }
}
async function idbDeleteClipsMatching(spokenSet) {
  try {
    const db = await openAudioDb();
    await new Promise(res => {
      const tx = db.transaction(AUDIO_STORE, 'readwrite');
      const store = tx.objectStore(AUDIO_STORE);
      const req = store.openCursor();
      req.onsuccess = () => {
        const cur = req.result;
        if (!cur) return;
        const parts = String(cur.key || '').split('|');
        const txt = parts.slice(2).join('|');
        if (spokenSet.has(txt)) cur.delete();
        cur.continue();
      };
      tx.oncomplete = tx.onerror = () => res();
    });
  } catch { /* res */ }
}

// ---------- gestió de models TTS i quota diària ----------
const TTS_EXH_KEY = 'gemini-tts-exhausted';
const todayPT = () => new Date(Date.now() - 8 * 3600e3).toISOString().slice(0, 10);
function getExhaustedTts() {
  try {
    const v = JSON.parse(localStorage.getItem(TTS_EXH_KEY) || '{}');
    return v.day === todayPT() ? (v.models || []) : [];
  } catch { return []; }
}
function markTtsExhausted(model) {
  const list = [...new Set([...getExhaustedTts(), model])];
  try { localStorage.setItem(TTS_EXH_KEY, JSON.stringify({ day: todayPT(), models: list })); } catch { /* res */ }
}

let _androidAudioSeq = 1;
const _androidCallbacks = new Map();
window.__androidAudioEvent = function (ev, id, progress) {
  const cb = _androidCallbacks.get(id);
  if (!cb) return;
  if (ev === 'pcmStart' || ev === 'ttsStart') cb.onprogress?.(0, false);
  else if (ev === 'pcmProgress') cb.onprogress?.(progress, true);
  else if (ev === 'pcmEnd' || ev === 'ttsEnd') {
    _androidCallbacks.delete(id);
    cb.onprogress?.(1, true);
    cb.resolve(true);
  } else if (ev === 'pcmError' || ev === 'ttsError') {
    _androidCallbacks.delete(id);
    cb.resolve(false);
  }
};

export class Narrator {
  constructor() {
    this.enabled = true;
    this.rate = 1;
    this.voiceURI = localStorage.getItem('voiceURI') || '';
    this.synth = window.speechSynthesis || null;
    this.voices = [];
    this._ctx = null;
    this._src = null;
    this._raf = null;
    this._abort = null;
    this._cache = new Map();
    this._ttsModels = null;
    this._geminiDisabledUntil = 0;
    const qLocal = new URLSearchParams(location.search).get('localTts');
    if (qLocal) { try { localStorage.setItem('local-tts-url', qLocal); } catch { /* res */ } }
    this.localUrl = (qLocal || localStorage.getItem('local-tts-url') || LOCAL_TTS_URL_DEFAULT).replace(/\/+$/, '');
    this.localOnline = false;
    this._localCatalog = LOCAL_TTS_VOICES;
    if (this.synth) {
      const load = () => { this.voices = this.synth.getVoices(); this.onvoices?.(this.voices); };
      load();
      this.synth.addEventListener?.('voiceschanged', load);
    }
    window.addEventListener('cartograf:gemini-key', () => { this._ttsModels = null; this.onvoices?.(this.voices); });
    this.probeLocalServer();
  }

  get available() { return !!this.synth || !!getKey() || !!window.AndroidAudio || this.localOnline; }

  async probeLocalServer() {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 1500);
    try {
      const r = await fetch(`${this.localUrl}/health`, { signal: ctrl.signal });
      if (r.ok) {
        const j = await r.json();
        if (j?.ok) {
          this.localOnline = true;
          if (Array.isArray(j.voices) && j.voices.length) {
            this._localCatalog = j.voices.map(v => ({ id: v.id, label: v.name }));
          }
          this.onvoices?.(this.voices);
          return true;
        }
      }
    } catch { /* servidor local no arrencat */ }
    finally { clearTimeout(t); }
    this.localOnline = false;
    return false;
  }

  _localVoiceObjects(lang) {
    const short = (LANGS[lang] || lang || 'ca').slice(0, 2).toLowerCase();
    if (short !== 'ca') return [];
    return this._localCatalog.map(v => ({
      name: v.label,
      lang: 'ca-ES',
      voiceURI: v.id,
      localService: true,
      isLocal: true,
      localId: v.id,
    }));
  }

  _audioCtx() {
    if (!this._ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) this._ctx = new AC();
    }
    if (this._ctx && this._ctx.state === 'suspended') {
      this._ctx.resume().catch(() => {});
    }
    return this._ctx;
  }

  _geminiVoiceObjects(lang) {
    const tag = LANGS[lang] || lang || 'ca-ES';
    return GEMINI_VOICES.map(g => ({
      name: g.label,
      lang: tag,
      voiceURI: 'gemini:' + g.id,
      localService: false,
      isGemini: true,
      geminiId: g.id,
    }));
  }

  /** Descobreix tots els models «-tts» disponibles per a la clau de Gemini (per rotar si un esgota el límit). */
  async _discoverTtsModels(key) {
    if (this._ttsModels) return this._ttsModels;
    const found = [...DEFAULT_TTS_MODELS];
    try {
      const r = await fetch(`${BASE}/models?pageSize=100`, { headers: { 'x-goog-api-key': key } });
      if (r.ok) {
        const j = await r.json();
        const apiTts = (j.models || [])
          .filter(m => (m.supportedGenerationMethods || []).includes('generateContent'))
          .map(m => m.name.replace(/^models\//, ''))
          .filter(id => /gemini.*tts/i.test(id));
        // Primer els flash (més ràpids/generosos), després els pro
        apiTts.sort((a, b) => (/flash/i.test(a) ? 0 : 1) - (/flash/i.test(b) ? 0 : 1) || b.localeCompare(a, 'en', { numeric: true }));
        for (const id of apiTts) if (!found.includes(id)) found.unshift(id);
      }
    } catch { /* usa la llista per defecte */ }
    this._ttsModels = [...new Set(found)];
    return this._ttsModels;
  }

  _canUseGemini() {
    return !!getKey() && Date.now() >= this._geminiDisabledUntil;
  }

  bestVoice(lang) {
    const want = (LANGS[lang] || lang || 'ca-ES').toLowerCase();
    const short = want.slice(0, 2);
    const lVoices = this._localVoiceObjects(lang);
    const gVoices = this._geminiVoiceObjects(lang);

    if (this.voiceURI) {
      if (this.voiceURI.startsWith('local:')) {
        const lv = lVoices.find(v => v.voiceURI === this.voiceURI);
        if (lv) return lv;
      } else if (this.voiceURI.startsWith('gemini:')) {
        const gv = gVoices.find(v => v.voiceURI === this.voiceURI);
        if (gv && this._canUseGemini()) return gv;
      } else {
        const v = this.voices.find(v => v.voiceURI === this.voiceURI);
        if (v && v.lang.toLowerCase().startsWith(short)) return v;
      }
    }

    if (this.localOnline && lVoices.length) return lVoices[0];
    if (this._canUseGemini()) return gVoices[0];

    const cands = this.voices.filter(v => v.lang.toLowerCase().replace('_', '-').startsWith(short));
    const score = v => (/natural|neural|online/i.test(v.name) ? 40 : 0) + (/premium|enhanced|google/i.test(v.name) ? 20 : 0) +
      (v.lang.toLowerCase().replace('_', '-') === want ? 10 : 0) + (v.localService ? 0 : 3);
    cands.sort((a, b) => score(b) - score(a));
    return cands[0] || null;
  }

  voicesFor(lang) {
    const short = (LANGS[lang] || lang || 'ca').slice(0, 2).toLowerCase();
    const browserVoices = this.voices.filter(v => v.lang.toLowerCase().startsWith(short));
    return [...this._localVoiceObjects(lang), ...this._geminiVoiceObjects(lang), ...browserVoices];
  }

  setVoice(uri) {
    this.voiceURI = uri;
    localStorage.setItem('voiceURI', uri);
    if (uri && uri.startsWith('gemini:')) this._geminiDisabledUntil = 0;
  }

  waitVoices() {
    if (this.voices.length || !this.synth) return Promise.resolve();
    return new Promise(res => {
      const t0 = performance.now();
      const check = () => { this.voices = this.synth.getVoices(); if (this.voices.length || performance.now() - t0 > 3000) res(); else setTimeout(check, 100); };
      check();
    });
  }

  voiceFor(lang) {
    const v = this.bestVoice(lang);
    if (v) return { voice: v, fallback: false };
    if (lang === 'ca') { const e = this.bestVoice('es'); if (e) return { voice: e, fallback: true }; }
    return { voice: null, fallback: false };
  }

  /** Crida l'API de Gemini TTS rotant automàticament entre tots els models TTS disponibles. */
  async _fetchGeminiAudio(textToSpeak, lang, voiceName, signal) {
    const key = getKey();
    if (!key) return null;
    const allModels = await this._discoverTtsModels(key);
    const exhausted = getExhaustedTts();
    const candidates = allModels.filter(m => !exhausted.includes(m));
    if (!candidates.length) {
      this._geminiDisabledUntil = Date.now() + 5 * 60 * 1000;
      this.onstatus?.('Tots els models Gemini TTS han arribat al límit diari gratuït (es reinicia a les 9:00): s\'usa la veu local.');
      return null;
    }

    const langName = LANG_NAMES[lang] || 'Catalan';
    const prompt = `Read the following historical documentary narration in natural ${langName}, with a calm, clear, engaging narrator voice. Pause briefly at each blank line:\n\n${textToSpeak}`;
    const payload = JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: {
        responseModalities: ['AUDIO'],
        speechConfig: {
          voiceConfig: { prebuiltVoiceConfig: { voiceName } },
        },
      },
    });

    for (const model of candidates) {
      const url = `${BASE}/models/${encodeURIComponent(model)}:generateContent`;
      for (let attempt = 0; attempt < 2; attempt++) {
        let r;
        const tCtrl = new AbortController();
        const timer = setTimeout(() => tCtrl.abort(), 50000); // màx. 50 s perquè no es pengi mai
        const onExtAbort = () => tCtrl.abort();
        signal?.addEventListener?.('abort', onExtAbort, { once: true });
        try {
          r = await fetch(url, {
            method: 'POST',
            signal: tCtrl.signal,
            headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
            body: payload,
          });
        } catch (e) {
          clearTimeout(timer);
          signal?.removeEventListener?.('abort', onExtAbort);
          if (signal?.aborted) return null;
          console.warn('Gemini TTS timeout/network error:', model, e);
          break;
        }
        clearTimeout(timer);
        signal?.removeEventListener?.('abort', onExtAbort);
        if (r.ok) {
          const j = await r.json();
          const parts = j.candidates?.[0]?.content?.parts || [];
          const inline = parts.map(p => p.inlineData || p.inline_data).find(d => d?.data);
          if (inline?.data) {
            const mime = inline.mimeType || inline.mime_type || 'audio/L16;rate=24000';
            const rateMatch = String(mime).match(/rate=(\d+)/);
            return { b64: inline.data, sampleRate: rateMatch ? Number(rateMatch[1]) : 24000, model };
          }
          break;
        }
        let errMsg = `HTTP ${r.status}`;
        try { errMsg = (await r.json()).error?.message || errMsg; } catch { /* res */ }
        console.warn('Gemini TTS error:', model, r.status, errMsg);

        if (r.status === 503 || r.status === 500) {
          if (attempt === 0) { await new Promise(res => setTimeout(res, 3000)); continue; }
          break; // prova el següent model TTS
        }
        if (r.status === 429) {
          if (/per day|free_tier_requests|limit:\s*0/i.test(errMsg)) {
            markTtsExhausted(model);
          }
          break; // prova el següent model TTS
        }
        if (r.status === 404 || r.status === 403 || r.status === 400) {
          markTtsExhausted(model);
          break; // model no disponible per a aquesta clau: prova el següent
        }
        break;
      }
    }

    this._geminiDisabledUntil = Date.now() + 3 * 60 * 1000;
    this.onstatus?.('Cap model Gemini TTS té quota disponible ara mateix: s\'usa la veu local.');
    return null;
  }

  _cacheSet(k, clip) {
    if (this._cache.has(k)) this._cache.delete(k);
    this._cache.set(k, clip);
    // Límit estricte a RAM (màx. 6 clips, ~3 MB) per evitar OOM a Chromecast HD (1,5 GB RAM);
    // la resta continua desada a disc a IndexedDB.
    while (this._cache.size > 6) {
      const oldest = this._cache.keys().next().value;
      this._cache.delete(oldest);
    }
  }

  /** Crida el servidor local del PC (Matxa-TTS v2 / StyleTTS2 Catalan) i retorna { b64, sampleRate }. */
  async _fetchLocalAudio(textToSpeak, voiceId, signal) {
    const tCtrl = new AbortController();
    const timer = setTimeout(() => tCtrl.abort(), 120000);
    const onExtAbort = () => tCtrl.abort();
    signal?.addEventListener?.('abort', onExtAbort, { once: true });
    try {
      const r = await fetch(`${this.localUrl}/tts`, {
        method: 'POST',
        signal: tCtrl.signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: textToSpeak, voice: voiceId, rate: 1.0 }),
      });
      if (!r.ok) {
        let msg = `HTTP ${r.status}`;
        try { msg = (await r.json()).error || msg; } catch { /* res */ }
        this.onstatus?.(`⚠ Error del servidor TTS local: ${msg}`);
        return null;
      }
      const ab = await r.arrayBuffer();
      const parsed = parseWavBuffer(ab);
      if (!parsed?.pcm?.length) return null;
      this.localOnline = true;
      return { b64: int16ToBase64(parsed.pcm), sampleRate: parsed.sampleRate, model: voiceId };
    } catch (e) {
      if (signal?.aborted) return null;
      this.localOnline = false;
      this.onstatus?.('⚠ No es pot connectar amb el servidor TTS local (127.0.0.1:8799). Executa start_local_tts.bat al PC.');
      return null;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener?.('abort', onExtAbort);
    }
  }

  /**
   * Pre-genera tot el text d'un documental en blocs i desa cada segment a memòria cau i IndexedDB.
   * Suporta tant el servidor local gratuït (Matxa v2 / StyleTTS2) com l'API de Gemini TTS.
   */
  async prepareTexts(rawTexts, lang = 'ca', { forceAll = false } = {}) {
    if (!Array.isArray(rawTexts) || !rawTexts.length) return { ok: false, generated: 0, total: 0 };
    if (forceAll) {
      this._geminiDisabledUntil = 0;
      if (!this.voiceURI || (!this.voiceURI.startsWith('local:') && !this.voiceURI.startsWith('gemini:'))) {
        await this.probeLocalServer();
        this.setVoice(this.localOnline ? 'local:matxa:grau' : 'gemini:Orus');
      }
    }
    const preferred = this.bestVoice(lang);
    const isLocal = !!preferred?.isLocal;
    if (!isLocal) {
      if ((!this.enabled && !forceAll) || !this._canUseGemini()) return { ok: false, generated: 0, total: 0 };
      if (!preferred?.isGemini) return { ok: false, generated: 0, total: 0 };
    } else if (!this.enabled && !forceAll) {
      return { ok: false, generated: 0, total: 0 };
    }
    const voiceKey = isLocal ? ('v4:' + preferred.localId) : preferred.geminiId;
    const rawVoiceId = isLocal ? preferred.localId : preferred.geminiId;
    const voiceLabel = preferred.name;

    const spokenList = rawTexts.map(t => speechText(t, lang)).filter(Boolean);
    const missing = [];
    for (const s of spokenList) {
      const ck = `${voiceKey}|${lang}|${s}`;
      if (this._cache.has(ck)) continue;
      const fromDb = await idbGetClip(ck);
      if (fromDb?.b64) continue; // ja és a disc (IndexedDB), no cal carregar-lo tot a RAM!
      if (!missing.includes(s)) missing.push(s);
    }

    // Si falten clips i tenim sessió a Google Drive, comprova primer si ja hi ha un àudio desat a Cartògraf/Àudio
    const driveBundleName = this.storyTitle ? `${this.storyTitle} (${isLocal ? rawVoiceId : voiceKey})` : '';
    const saveBundleToDrive = async () => {
      if (!driveBundleName || !window.cartografCloud?.connected?.() || !window.cartografCloud?.saveAudioBundle) return;
      try {
        const clips = {};
        let count = 0;
        for (const s of spokenList) {
          const ck = `${voiceKey}|${lang}|${s}`;
          const c = this._cache.get(ck) || await idbGetClip(ck);
          if (c?.b64) { clips[s] = { b64: c.b64, sampleRate: c.sampleRate || 24000 }; count++; }
        }
        if (count > 0) {
          const ok = await window.cartografCloud.saveAudioBundle(driveBundleName, {
            title: this.storyTitle, voice: voiceKey, lang, updatedAt: Date.now(), clips,
          });
          if (ok) this.onstatus?.(`☁ Àudio desat a Google Drive (${count} clips) per reutilitzar-lo sense gastar crèdits!`);
        }
      } catch (e) { console.warn('saveBundleToDrive error:', e); }
    };

    if (missing.length && driveBundleName && window.cartografCloud?.connected?.() && window.cartografCloud?.loadAudioBundle) {
      this.onstatus?.('☁ Comprovant si l\'àudio ja existeix a Google Drive…');
      const found = await window.cartografCloud.loadAudioBundle(driveBundleName);
      if (found?.data?.clips) {
        let restored = 0;
        for (let i = missing.length - 1; i >= 0; i--) {
          const s = missing[i];
          const c = found.data.clips[s];
          if (c?.b64) {
            const ck = `${voiceKey}|${lang}|${s}`;
            const clip = { b64: c.b64, sampleRate: c.sampleRate || 24000 };
            if (i < 3) this._cacheSet(ck, clip);
            await idbPutClip(ck, clip);
            missing.splice(i, 1);
            restored++;
          }
        }
        if (restored > 0) {
          this.onstatus?.(missing.length === 0
            ? `✓ Àudio recuperat de Google Drive (${restored} clips, 0 crèdits gastats)!`
            : `☁ Recuperats ${restored} clips de Google Drive; generant només els ${missing.length} pendents…`);
        }
      }
    }

    if (!missing.length) {
      if (forceAll) this.onstatus?.(`✓ Tota la veu (${voiceLabel}) ja estava generada i desada!`);
      return { ok: true, generated: 0, total: 0, cached: true };
    }

    const firstAlreadyReady = this._cache.has(`${voiceKey}|${lang}|${spokenList[0]}`);
    if (!forceAll && firstAlreadyReady && this._bgRunning) return { ok: true, generated: 0, total: 0 };

    // En local generem frase per frase (o blocs petits sense límit de quota) per sincronització perfecta
    const batches = isLocal ? missing.map(s => [s]) : (() => {
      const MAX_CHARS = 3600, out = [];
      let cur = [], curLen = 0;
      for (const s of missing) {
        if (cur.length && curLen + s.length + 4 > MAX_CHARS) { out.push(cur); cur = []; curLen = 0; }
        cur.push(s); curLen += s.length + 4;
      }
      if (cur.length) out.push(cur);
      return out;
    })();

    const runBatch = async (bi) => {
      const batch = batches[bi];
      if (isLocal) {
        const res = await this._fetchLocalAudio(batch[0], rawVoiceId);
        if (!res?.b64) return false;
        const ck = `${voiceKey}|${lang}|${batch[0]}`;
        const clip = { b64: res.b64, sampleRate: res.sampleRate };
        if (!forceAll && bi < 3) this._cacheSet(ck, clip);
        await idbPutClip(ck, clip);
        return res.model;
      }
      if (!this._canUseGemini()) return false;
      const combined = batch.join('\n\n');
      const res = await this._fetchGeminiAudio(combined, lang, voiceKey);
      if (!res?.b64) return false;
      const fullPcm = base64ToInt16(res.b64);
      const slices = slicePcmByTexts(fullPcm, res.sampleRate, batch);
      for (let i = 0; i < batch.length; i++) {
        const ck = `${voiceKey}|${lang}|${batch[i]}`;
        const clip = { b64: int16ToBase64(slices[i]), sampleRate: res.sampleRate };
        if (!forceAll && bi === 0 && i < 3) this._cacheSet(ck, clip);
        await idbPutClip(ck, clip);
      }
      return res.model;
    };

    if (forceAll) {
      this._bgToken = Symbol();
      this._bgRunning = false;
      let done = 0, lastModel = '';
      for (let bi = 0; bi < batches.length; bi++) {
        this.onstatus?.(`🎙 Generant ${isLocal ? 'en local' : 'per API'} (${voiceLabel}): ${bi + 1} de ${batches.length}…`);
        if (!isLocal && bi > 0) await new Promise(res => setTimeout(res, 4000));
        const m = await runBatch(bi);
        if (!m) break;
        done++;
        lastModel = m;
      }
      if (done === batches.length) {
        this.onstatus?.(`✓ Tota la veu generada i desada (${done}/${batches.length}, ${voiceLabel}). Prem ▶ Reproduir!`);
        saveBundleToDrive();
      } else if (done > 0) {
        this.onstatus?.(`⚠ Generats ${done} de ${batches.length} blocs (els fets ja estan desats).`);
        saveBundleToDrive();
      }
      return { ok: done > 0, generated: done, total: batches.length, model: lastModel };
    }

    let startBgIdx = 0;
    if (!firstAlreadyReady) {
      this.onstatus?.(isLocal
        ? `💻 Generant àudio local (${voiceLabel})…`
        : (batches.length === 1 ? `Generant la veu completa (${voiceKey})…` : `Preparant l'inici de l'àudio (${voiceKey})…`));
      const m0 = await runBatch(0);
      if (!m0) return { ok: false, generated: 0, total: batches.length };
      startBgIdx = 1;
      this.onstatus?.(batches.length === 1
        ? `✓ Veu completa llesta (${voiceLabel}).`
        : `✓ Reproduint (${voiceLabel}) mentre es prepara la resta en segon pla…`);
    }

    if (startBgIdx < batches.length) {
      const bgToken = this._bgToken = Symbol();
      this._bgRunning = true;
      const maxBg = isLocal ? Math.min(batches.length, startBgIdx + 10) : batches.length;
      (async () => {
        try {
          for (let bi = startBgIdx; bi < maxBg; bi++) {
            if (this._bgToken !== bgToken || (!isLocal && !this._canUseGemini())) break;
            await new Promise(res => setTimeout(res, isLocal ? 1200 : 6000));
            if (this._bgToken !== bgToken || (!isLocal && !this._canUseGemini())) break;
            const ok = await runBatch(bi);
            if (!ok) break;
          }
          if (this._bgToken === bgToken) saveBundleToDrive();
        } finally {
          if (this._bgToken === bgToken) this._bgRunning = false;
        }
      })();
    }
    return { ok: true, generated: startBgIdx, total: batches.length };
  }

  /** Reprodueix un clip PCM (des de memòria cau, IndexedDB, servidor local o API Gemini). */
  async _speakCachedPcm(spoken, lang, voiceKey, isLocal, token, { onprogress } = {}) {
    const ckPrefix = isLocal ? ('v4:' + voiceKey) : voiceKey;
    const cacheKey = `${ckPrefix}|${lang}|${spoken}`;
    let clip = this._cache.get(cacheKey);
    if (!clip) {
      const fromDb = await idbGetClip(cacheKey);
      if (fromDb?.b64) {
        clip = { b64: fromDb.b64, sampleRate: fromDb.sampleRate || 24000 };
        this._cacheSet(cacheKey, clip);
      }
    }
    if (!clip) {
      const ctrl = new AbortController();
      this._abort = ctrl;
      try {
        const res = isLocal
          ? await this._fetchLocalAudio(spoken, voiceKey, ctrl.signal)
          : await this._fetchGeminiAudio(spoken, lang, voiceKey, ctrl.signal);
        if (!res?.b64 || this.token !== token) return false;
        clip = { b64: res.b64, sampleRate: res.sampleRate };
        this._cacheSet(cacheKey, clip);
        idbPutClip(cacheKey, clip);
      } finally {
        if (this._abort === ctrl) this._abort = null;
      }
    }

    if (this.token !== token) return false;

    // 1a. Reproducció nativa directa via Android AudioTrack (Chromecast TV)
    if (window.AndroidAudio?.playPcmBase64) {
      return new Promise(resolve => {
        const id = 'pcm_' + (_androidAudioSeq++);
        _androidCallbacks.set(id, { resolve, onprogress });
        window.AndroidAudio.playPcmBase64(id, clip.b64, clip.sampleRate, this.rate || 1);
      });
    }

    // 1b. Navegadors web: reproducció directa per Web Audio API
    const ctx = this._audioCtx();
    if (!ctx) return false;
    try {
      if (ctx.state === 'suspended') await ctx.resume();
      const pcm = pcmBase64ToFloat32(clip.b64);
      if (!pcm.length) return false;
      const buffer = ctx.createBuffer(1, pcm.length, clip.sampleRate);
      buffer.copyToChannel(pcm, 0);

      return await new Promise(resolve => {
        const src = ctx.createBufferSource();
        src.buffer = buffer;
        const rate = this.rate || 1;
        src.playbackRate.value = rate;
        src.connect(ctx.destination);
        this._src = src;

        const dur = buffer.duration / rate;
        const tStart = ctx.currentTime;
        let done = false;
        const finish = ok => {
          if (done) return;
          done = true;
          if (this._raf) { cancelAnimationFrame(this._raf); this._raf = null; }
          if (this._src === src) this._src = null;
          resolve(ok);
        };

        const tick = () => {
          if (done || this.token !== token) return;
          const elapsed = Math.max(0, ctx.currentTime - tStart);
          onprogress?.(Math.min(1, dur > 0 ? elapsed / dur : 1), true);
          this._raf = requestAnimationFrame(tick);
        };

        src.onended = () => {
          onprogress?.(1, true);
          finish(this.token === token);
        };
        onprogress?.(0, false);
        src.start(0);
        this._raf = requestAnimationFrame(tick);
      });
    } catch (e) {
      console.warn('Web Audio error:', e);
      return false;
    }
  }

  /** Llegeix el text. Retorna una promesa que es resol en acabar (o en cancel·lar). */
  async speak(text, lang = 'ca', { onboundary, onprogress } = {}) {
    this.cancel();
    if (!this.enabled || !text) return false;
    const token = this.token = Symbol();
    const spoken = speechText(text, lang);

    // 1. Servidor TTS local del PC (Matxa-TTS v2 / StyleTTS2 Catalan — gratuït i sense límits)
    const preferred = this.bestVoice(lang);
    if (preferred?.isLocal) {
      const ok = await this._speakCachedPcm(spoken, lang, preferred.localId, true, token, { onprogress });
      if (ok || this.token !== token) return ok;
    }

    // 2. Veu neuronal de Gemini per API (des de memòria cau pre-generada o petició individual)
    if (preferred?.isGemini && this._canUseGemini()) {
      const ok = await this._speakCachedPcm(spoken, lang, preferred.geminiId, false, token, { onprogress });
      if (ok || this.token !== token) return ok;
    }

    // 2. Fallback natiu d'Android TV TextToSpeech (dins Cartògraf Lite al Chromecast)
    if (window.AndroidAudio?.speakFallback) {
      return new Promise(resolve => {
        const id = 'tts_' + (_androidAudioSeq++);
        _androidCallbacks.set(id, { resolve, onprogress });
        window.AndroidAudio.speakFallback(id, spoken, LANGS[lang] || lang || 'ca-ES', this.rate || 1);
      });
    }

    // 3. Fallback Web Speech API del navegador
    if (!this.synth) return false;
    await this.waitVoices();
    if (this.token !== token) return false;

    let voice = null, fallback = false;
    if (preferred && !preferred.isGemini && !preferred.isLocal) {
      voice = preferred;
    } else {
      const prevDisabled = this._geminiDisabledUntil;
      this._geminiDisabledUntil = Date.now() + 1000;
      const res = this.voiceFor(lang);
      this._geminiDisabledUntil = prevDisabled;
      voice = res.voice; fallback = res.fallback;
    }

    this.onstatus?.(voice ? (fallback ? `Aquest navegador no té veu catalana: s'usa ${voice.name}.` : '') :
      `Aquest navegador no té cap veu per a l'idioma «${lang}».`);
    if (!voice) return false;

    const parts = spoken.match(/[^.!?;:]+[.!?;:]*\s*/g) || [spoken];
    const starts = []; let acc = 0;
    for (const p of parts) { starts.push(acc); acc += p.length; }
    const total = Math.max(1, acc);
    return new Promise(resolve => {
      let i = 0, done = false, started = false;
      const finish = ok => { if (!done) { done = true; resolve(ok); } };
      const next = () => {
        if (this.token !== token) return finish(false);
        if (i >= parts.length) return finish(true);
        const pi = i;
        const u = new SpeechSynthesisUtterance(parts[i++].trim());
        u.voice = voice;
        u.lang = voice.lang;
        u.rate = this.rate;
        u.onstart = () => { started = true; onprogress?.(starts[pi] / total, false); };
        u.onend = next;
        u.onerror = e => { if (e.error === 'interrupted' || e.error === 'canceled') finish(false); else next(); };
        u.onboundary = e => { onboundary?.(e); onprogress?.((starts[pi] + (e.charIndex || 0)) / total, true); };
        this.synth.speak(u);
      };
      next();
      setTimeout(() => { if (!started) finish(false); }, 8000);
    });
  }

  pause() {
    window.AndroidAudio?.pause?.();
    if (this._ctx && this._ctx.state === 'running') this._ctx.suspend().catch(() => {});
    this.synth?.pause();
  }

  resume() {
    window.AndroidAudio?.resume?.();
    if (this._ctx && this._ctx.state === 'suspended') { this._ctx.resume().catch(() => {}); return; }
    this.synth?.resume();
  }

  async clearAudioForTexts(rawTexts, lang = 'ca') {
    this.cancel();
    this._bgToken = Symbol();
    this._bgRunning = false;
    const spokenSet = new Set((rawTexts || []).map(t => speechText(t, lang)).filter(Boolean));
    for (const k of [...this._cache.keys()]) {
      const txt = k.split('|').slice(2).join('|');
      if (spokenSet.has(txt)) this._cache.delete(k);
    }
    await idbDeleteClipsMatching(spokenSet);
  }

  cancel() {
    this.token = null;
    try { this._abort?.abort(); } catch { /* res */ }
    this._abort = null;
    window.AndroidAudio?.stop?.();
    for (const [, cb] of _androidCallbacks) cb.resolve(false);
    _androidCallbacks.clear();
    if (this._raf) { cancelAnimationFrame(this._raf); this._raf = null; }
    if (this._src) {
      try { this._src.onended = null; this._src.stop(); this._src.disconnect(); } catch { /* res */ }
      this._src = null;
    }
    this.synth?.cancel();
  }
}

/** Durada estimada de lectura (ms) per mantenir el ritme si no hi ha veu. */
export function readingTime(text = '') {
  return Math.max(3500, text.split(/\s+/).length * 330);
}
