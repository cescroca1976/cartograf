// Narració: API neuronal de Gemini TTS (mateixa clau gratuïta de Gemini) amb veu masculina
// per defecte (Orus), reproducció nativa via Android AudioTrack a Chromecast (o Web Audio API al navegador),
// i fallback automàtic a TextToSpeech natiu d'Android / Web Speech API si s'assoleix la quota.
import { speechText } from './speechtext.js';
import { getKey } from './analyzer/gemini.js';

const LANGS = { ca: 'ca-ES', es: 'es-ES', en: 'en-GB', fr: 'fr-FR', it: 'it-IT', pt: 'pt-PT', de: 'de-DE' };
const LANG_NAMES = { ca: 'Catalan', es: 'Spanish', en: 'English', fr: 'French', it: 'Italian', pt: 'Portuguese', de: 'German' };

const GEMINI_TTS_MODEL = 'gemini-2.5-flash-preview-tts';
const GEMINI_TTS_URL = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_TTS_MODEL}:generateContent`;

const GEMINI_VOICES = [
  { id: 'Orus',      label: 'Gemini · Orus (masculina, documental)' },
  { id: 'Charon',    label: 'Gemini · Charon (masculina, greu)' },
  { id: 'Puck',      label: 'Gemini · Puck (masculina, àgil)' },
  { id: 'Fenrir',    label: 'Gemini · Fenrir (masculina, potent)' },
  { id: 'Enceladus', label: 'Gemini · Enceladus (masculina, suau)' },
  { id: 'Kore',      label: 'Gemini · Kore (femenina, clara)' },
  { id: 'Aoede',     label: 'Gemini · Aoede (femenina, càlida)' },
];

/** Descodifica base64 PCM 16-bit LE mono (24 kHz) a Float32Array per a Web Audio API. */
function pcmBase64ToFloat32(b64) {
  const bin = atob(b64);
  const samples = Math.floor(bin.length / 2);
  const out = new Float32Array(samples);
  for (let i = 0; i < samples; i++) {
    const lo = bin.charCodeAt(i * 2);
    const hi = bin.charCodeAt(i * 2 + 1);
    let s = (hi << 8) | lo;
    if (s >= 0x8000) s -= 0x10000;
    out[i] = s / 32768;
  }
  return out;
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
    this._cache = new Map();          // clau -> { b64, sampleRate } (màx. 40 clips)
    this._geminiDisabledUntil = 0;
    if (this.synth) {
      const load = () => { this.voices = this.synth.getVoices(); this.onvoices?.(this.voices); };
      load();
      this.synth.addEventListener?.('voiceschanged', load);
    }
    window.addEventListener('cartograf:gemini-key', () => this.onvoices?.(this.voices));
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

  /** Genera i reprodueix un fragment amb l'API de Gemini TTS (Android AudioTrack o Web Audio API). */
  async _speakGemini(spoken, lang, voiceName, token, { onprogress } = {}) {
    const key = getKey();
    if (!key) return false;

    const cacheKey = `${voiceName}|${lang}|${spoken}`;
    let clip = this._cache.get(cacheKey);

    if (!clip) {
      const ctrl = new AbortController();
      this._abort = ctrl;
      const langName = LANG_NAMES[lang] || 'Catalan';
      const prompt = `Say in natural ${langName} with a warm, clear historical documentary narrator voice:\n\n${spoken}`;
      const payload = JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: {
          responseModalities: ['AUDIO'],
          speechConfig: {
            voiceConfig: { prebuiltVoiceConfig: { voiceName } },
          },
        },
      });

      try {
        let r = null;
        for (let attempt = 0; attempt < 2; attempt++) {
          r = await fetch(GEMINI_TTS_URL, {
            method: 'POST',
            signal: ctrl.signal,
            headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
            body: payload,
          });
          if (r.ok || (r.status !== 503 && r.status !== 500) || attempt === 1) break;
          await new Promise(res => setTimeout(res, 3000));
          if (this.token !== token) return false;
        }
        if (this.token !== token) return false;
        if (!r.ok) {
          let errMsg = `HTTP ${r.status}`;
          try { errMsg = (await r.json()).error?.message || errMsg; } catch { /* res */ }
          console.warn('Gemini TTS HTTP error:', r.status, errMsg);
          if (r.status === 429 || r.status === 403) {
            this._geminiDisabledUntil = Date.now() + 3 * 60 * 1000;
          }
          this.onstatus?.(`Veu Gemini API (${r.status}): ${errMsg.slice(0, 110)}`);
          return false;
        }
        const j = await r.json();
        const parts = j.candidates?.[0]?.content?.parts || [];
        const inline = parts.map(p => p.inlineData || p.inline_data).find(d => d?.data);
        if (!inline?.data) {
          console.warn('Gemini TTS: resposta sense inlineData');
          this.onstatus?.('Veu Gemini API no ha retornat àudio.');
          return false;
        }
        const mime = inline.mimeType || inline.mime_type || 'audio/L16;rate=24000';
        const rateMatch = String(mime).match(/rate=(\d+)/);
        const sampleRate = rateMatch ? Number(rateMatch[1]) : 24000;

        clip = { b64: inline.data, sampleRate };
        this._cache.set(cacheKey, clip);
        if (this._cache.size > 40) {
          this._cache.delete(this._cache.keys().next().value);
        }
      } catch (e) {
        if (e?.name === 'AbortError') return false;
        console.warn('Gemini TTS network error:', e);
        this.onstatus?.('Error de xarxa amb Veu Gemini API: ' + (e?.message || e));
        return false;
      } finally {
        if (this._abort === ctrl) this._abort = null;
      }
    }

    if (this.token !== token) return false;

    // 1a. Reproducció nativa directa via Android AudioTrack (Chromecast TV: sense bloquejos d'autoplay)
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

    // 1. Intenta primer la veu neuronal de Gemini per API si és la seleccionada o per defecte
    const preferred = this.bestVoice(lang);
    if (preferred?.isGemini && this._canUseGemini()) {
      const ok = await this._speakGemini(spoken, lang, preferred.geminiId, token, { onprogress });
      if (ok || this.token !== token) return ok;
    }

    // 2. Fallback natiu d'Android TV TextToSpeech (quan s'executa dins Cartògraf Lite al Chromecast)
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
