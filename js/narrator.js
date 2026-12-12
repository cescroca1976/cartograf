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

/**
 * Talla un PCM continu (generat amb 1 sola crida per a múltiples frases) en segments per frase,
 * ajustant cada punt de tall al silenci de mínima energia més proper (±1,3 s) amb marge suau
 * per evitar tallar paraules entre paràgrafs.
 */
function slicePcmByTexts(pcm, sampleRate, texts) {
  if (texts.length <= 1) return [pcm];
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
    if (this.synth) {
      const load = () => { this.voices = this.synth.getVoices(); this.onvoices?.(this.voices); };
      load();
      this.synth.addEventListener?.('voiceschanged', load);
    }
    window.addEventListener('cartograf:gemini-key', () => { this._ttsModels = null; this.onvoices?.(this.voices); });
  }

  get available() { return !!this.synth || !!getKey() || !!window.AndroidAudio; }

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
    const gVoices = this._geminiVoiceObjects(lang);

    if (this.voiceURI) {
      if (this.voiceURI.startsWith('gemini:')) {
        const gv = gVoices.find(v => v.voiceURI === this.voiceURI);
        if (gv && this._canUseGemini()) return gv;
      } else {
        const v = this.voices.find(v => v.voiceURI === this.voiceURI);
        if (v && v.lang.toLowerCase().startsWith(short)) return v;
      }
    }

    if (this._canUseGemini()) return gVoices[0];

    const cands = this.voices.filter(v => v.lang.toLowerCase().replace('_', '-').startsWith(short));
    const score = v => (/natural|neural|online/i.test(v.name) ? 40 : 0) + (/premium|enhanced|google/i.test(v.name) ? 20 : 0) +
      (v.lang.toLowerCase().replace('_', '-') === want ? 10 : 0) + (v.localService ? 0 : 3);
    cands.sort((a, b) => score(b) - score(a));
    return cands[0] || null;
  }

  voicesFor(lang) {
    const short = (LANGS[lang] || lang || 'ca').slice(0, 2).toLowerCase();
    const local = this.voices.filter(v => v.lang.toLowerCase().startsWith(short));
    return [...this._geminiVoiceObjects(lang), ...local];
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

  /**
   * Pre-genera tot el text d'un documental en blocs i desa cada segment a memòria cau i IndexedDB.
   * Si `forceAll = true` (botó manual «Genera veu API»), genera tots els blocs pendents en primer pla informant del progrés.
   */
  async prepareTexts(rawTexts, lang = 'ca', { forceAll = false } = {}) {
    if (!Array.isArray(rawTexts) || !rawTexts.length) return { ok: false, generated: 0, total: 0 };
    if (forceAll) {
      this._geminiDisabledUntil = 0;
      if (!this.voiceURI || !this.voiceURI.startsWith('gemini:')) {
        this.setVoice('gemini:Orus');
      }
    }
    if ((!this.enabled && !forceAll) || !this._canUseGemini()) return { ok: false, generated: 0, total: 0 };
    const preferred = this.bestVoice(lang);
    if (!preferred?.isGemini) return { ok: false, generated: 0, total: 0 };
    const voiceName = preferred.geminiId;

    const spokenList = rawTexts.map(t => speechText(t, lang)).filter(Boolean);
    const missing = [];
    for (const s of spokenList) {
      const ck = `${voiceName}|${lang}|${s}`;
      if (this._cache.has(ck)) continue;
      const fromDb = await idbGetClip(ck);
      if (fromDb?.b64) {
        this._cache.set(ck, { b64: fromDb.b64, sampleRate: fromDb.sampleRate || 24000 });
        continue;
      }
      if (!missing.includes(s)) missing.push(s);
    }
    if (!missing.length) {
      if (forceAll) this.onstatus?.(`✓ Tota la veu API (${voiceName}) ja estava generada i desada a la memòria cau!`);
      return { ok: true, generated: 0, total: 0, cached: true };
    }

    const firstAlreadyReady = this._cache.has(`${voiceName}|${lang}|${spokenList[0]}`);
    if (!forceAll && firstAlreadyReady && this._bgRunning) return { ok: true, generated: 0, total: 0 };

    const MAX_CHARS = 3600;
    const batches = [];
    let cur = [], curLen = 0;
    for (const s of missing) {
      if (cur.length && curLen + s.length + 4 > MAX_CHARS) {
        batches.push(cur);
        cur = []; curLen = 0;
      }
      cur.push(s);
      curLen += s.length + 4;
    }
    if (cur.length) batches.push(cur);

    const runBatch = async (bi) => {
      if (!this._canUseGemini()) return false;
      const batch = batches[bi];
      const combined = batch.join('\n\n');
      const res = await this._fetchGeminiAudio(combined, lang, voiceName);
      if (!res?.b64) return false;
      const fullPcm = base64ToInt16(res.b64);
      const slices = slicePcmByTexts(fullPcm, res.sampleRate, batch);
      for (let i = 0; i < batch.length; i++) {
        const ck = `${voiceName}|${lang}|${batch[i]}`;
        const clip = { b64: int16ToBase64(slices[i]), sampleRate: res.sampleRate };
        this._cache.set(ck, clip);
        idbPutClip(ck, clip);
      }
      return res.model;
    };

    if (forceAll) {
      // Mode manual: genera tots els blocs amb progrés visible i pausa breu entre crides
      this._bgToken = Symbol();
      this._bgRunning = false;
      let done = 0, lastModel = '';
      for (let bi = 0; bi < batches.length; bi++) {
        this.onstatus?.(`🎙 Generant veu API (${voiceName}): bloc ${bi + 1} de ${batches.length}…`);
        if (bi > 0) await new Promise(res => setTimeout(res, 4000));
        const m = await runBatch(bi);
        if (!m) break;
        done++;
        lastModel = m;
      }
      if (done === batches.length) {
        this.onstatus?.(`✓ Tota la veu API generada i desada (${done}/${batches.length} blocs, ${lastModel}). Prem ▶ Reproduir!`);
      } else if (done > 0) {
        this.onstatus?.(`⚠ Generats ${done} de ${batches.length} blocs (els fets ja estan desats; la resta usarà veu local o pots reintentar després).`);
      }
      return { ok: done > 0, generated: done, total: batches.length, model: lastModel };
    }

    let startBgIdx = 0;
    if (!firstAlreadyReady) {
      this.onstatus?.(batches.length === 1
        ? `Generant la veu completa (${voiceName})…`
        : `Preparant l'inici de l'àudio (${voiceName})…`);
      const m0 = await runBatch(0);
      if (!m0) return { ok: false, generated: 0, total: batches.length };
      startBgIdx = 1;
      this.onstatus?.(batches.length === 1
        ? `✓ Veu completa llesta (${m0}).`
        : `✓ Reproduint (${m0}) mentre es prepara la resta en segon pla…`);
    }

    if (startBgIdx < batches.length) {
      const bgToken = this._bgToken = Symbol();
      this._bgRunning = true;
      (async () => {
        try {
          for (let bi = startBgIdx; bi < batches.length; bi++) {
            if (this._bgToken !== bgToken || !this._canUseGemini()) break;
            await new Promise(res => setTimeout(res, 6000));
            if (this._bgToken !== bgToken || !this._canUseGemini()) break;
            const ok = await runBatch(bi);
            if (!ok) break;
          }
        } finally {
          if (this._bgToken === bgToken) this._bgRunning = false;
        }
      })();
    }
    return { ok: true, generated: startBgIdx, total: batches.length };
  }

  /** Reprodueix un clip PCM (des de memòria cau, IndexedDB o API Gemini). */
  async _speakGemini(spoken, lang, voiceName, token, { onprogress } = {}) {
    const cacheKey = `${voiceName}|${lang}|${spoken}`;
    let clip = this._cache.get(cacheKey);
    if (!clip) {
      const fromDb = await idbGetClip(cacheKey);
      if (fromDb?.b64) {
        clip = { b64: fromDb.b64, sampleRate: fromDb.sampleRate || 24000 };
        this._cache.set(cacheKey, clip);
      }
    }
    if (!clip) {
      const ctrl = new AbortController();
      this._abort = ctrl;
      try {
        const res = await this._fetchGeminiAudio(spoken, lang, voiceName, ctrl.signal);
        if (!res?.b64 || this.token !== token) return false;
        clip = { b64: res.b64, sampleRate: res.sampleRate };
        this._cache.set(cacheKey, clip);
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

    // 1. Veu neuronal de Gemini per API (des de memòria cau pre-generada o petició individual)
    const preferred = this.bestVoice(lang);
    if (preferred?.isGemini && this._canUseGemini()) {
      const ok = await this._speakGemini(spoken, lang, preferred.geminiId, token, { onprogress });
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
    if (preferred && !preferred.isGemini) {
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
