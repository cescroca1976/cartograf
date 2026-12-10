// Narració: API neuronal de Gemini TTS (mateixa clau gratuïta de Gemini) amb veu masculina
// per defecte (Orus), i fallback automàtic a la Web Speech API del navegador si no hi ha clau o quota.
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

/** Converteix PCM 16-bit mono (24 kHz) retornat per Gemini TTS en un Blob WAV reproduïble. */
function pcmToWavBlob(b64, sampleRate = 24000) {
  const bin = atob(b64);
  const len = bin.length;
  const buf = new ArrayBuffer(44 + len);
  const v = new DataView(buf);
  const w = (off, s) => { for (let i = 0; i < s.length; i++) v.setUint8(off + i, s.charCodeAt(i)); };
  w(0, 'RIFF');
  v.setUint32(4, 36 + len, true);
  w(8, 'WAVE');
  w(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);          // PCM
  v.setUint16(22, 1, true);          // mono
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  w(36, 'data');
  v.setUint32(40, len, true);
  const out = new Uint8Array(buf, 44);
  for (let i = 0; i < len; i++) out[i] = bin.charCodeAt(i);
  return new Blob([buf], { type: 'audio/wav' });
}

function base64ToBlob(b64, mime) {
  const m = String(mime || '').match(/rate=(\d+)/);
  if (/pcm|L16/i.test(mime || '') || !mime) return pcmToWavBlob(b64, m ? Number(m[1]) : 24000);
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

export class Narrator {
  constructor() {
    this.enabled = true;
    this.rate = 1;
    this.voiceURI = localStorage.getItem('voiceURI') || '';
    this.synth = window.speechSynthesis || null;
    this.voices = [];
    this._audio = null;
    this._abort = null;
    this._cache = new Map();          // clau -> objectURL (màx. 40 clips)
    this._geminiDisabledUntil = 0;    // pausa temporal si s'esgota la quota TTS
    if (this.synth) {
      const load = () => { this.voices = this.synth.getVoices(); this.onvoices?.(this.voices); };
      load();
      this.synth.addEventListener?.('voiceschanged', load);
    }
    window.addEventListener('cartograf:gemini-key', () => this.onvoices?.(this.voices));
  }

  get available() { return !!this.synth || !!getKey(); }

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

    // Per defecte: si hi ha clau de Gemini disponible, utilitza la veu masculina Orus via API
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

  /** Espera que el navegador hagi carregat la llista de veus (Chrome/Edge la carreguen tard). */
  waitVoices() {
    if (this.voices.length || !this.synth) return Promise.resolve();
    return new Promise(res => {
      const t0 = performance.now();
      const check = () => { this.voices = this.synth.getVoices(); if (this.voices.length || performance.now() - t0 > 3000) res(); else setTimeout(check, 100); };
      check();
    });
  }

  /** Veu per a l'idioma; per al català sense veu catalana, castellà com a últim recurs. Mai una veu d'un altre idioma. */
  voiceFor(lang) {
    const v = this.bestVoice(lang);
    if (v) return { voice: v, fallback: false };
    if (lang === 'ca') { const e = this.bestVoice('es'); if (e) return { voice: e, fallback: true }; }
    return { voice: null, fallback: false };
  }

  /** Genera i reprodueix un fragment amb l'API de Gemini TTS. Retorna true si s'ha reproduït, false per fer fallback. */
  async _speakGemini(spoken, lang, voiceName, token, { onprogress } = {}) {
    const key = getKey();
    if (!key) return false;
    const cacheKey = `${voiceName}|${lang}|${spoken}`;
    let url = this._cache.get(cacheKey);

    if (!url) {
      const ctrl = new AbortController();
      this._abort = ctrl;
      const langName = LANG_NAMES[lang] || 'Catalan';
      const prompt = `Read the following historical documentary narration in natural ${langName}, with a calm, clear, engaging narrator voice:\n\n${spoken}`;
      try {
        const r = await fetch(GEMINI_TTS_URL, {
          method: 'POST',
          signal: ctrl.signal,
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: {
              responseModalities: ['AUDIO'],
              speechConfig: {
                voiceConfig: { prebuiltVoiceConfig: { voiceName } },
              },
            },
          }),
        });
        if (this.token !== token) return false;
        if (!r.ok) {
          if (r.status === 429 || r.status === 403) {
            this._geminiDisabledUntil = Date.now() + 5 * 60 * 1000;
            this.onstatus?.('Límit de veu Gemini API assolit temporalment: s\'usa la veu del navegador.');
          }
          return false;
        }
        const j = await r.json();
        const part = j.candidates?.[0]?.content?.parts?.find(p => p.inlineData?.data);
        if (!part) return false;
        const blob = base64ToBlob(part.inlineData.data, part.inlineData.mimeType);
        url = URL.createObjectURL(blob);
        this._cache.set(cacheKey, url);
        if (this._cache.size > 40) {
          const oldest = this._cache.keys().next().value;
          URL.revokeObjectURL(this._cache.get(oldest));
          this._cache.delete(oldest);
        }
      } catch (e) {
        if (e?.name === 'AbortError') return false;
        console.warn('Gemini TTS error:', e);
        return false;
      } finally {
        if (this._abort === ctrl) this._abort = null;
      }
    }

    if (this.token !== token) return false;
    return new Promise(resolve => {
      const audio = new Audio(url);
      this._audio = audio;
      audio.playbackRate = this.rate || 1;
      let done = false;
      const finish = ok => {
        if (done) return;
        done = true;
        if (this._audio === audio) this._audio = null;
        resolve(ok);
      };
      audio.onplay = () => onprogress?.(0, false);
      audio.ontimeupdate = () => {
        if (audio.duration > 0) onprogress?.(Math.min(1, audio.currentTime / audio.duration), true);
      };
      audio.onended = () => { onprogress?.(1, true); finish(true); };
      audio.onerror = () => finish(false);
      audio.play().catch(() => finish(false));
    });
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
      // Si falla l'API TTS, continua automàticament amb la veu del navegador
    }

    if (!this.synth) return false;
    await this.waitVoices();
    if (this.token !== token) return false;

    // Si la veu seleccionada era de Gemini i ha fallat, busca la millor veu local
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

    // Chrome talla els textos llargs: es llegeix per frases, sempre amb la mateixa veu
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
      // seguretat: si el navegador no arrenca la veu en 8 s, es continua igualment
      setTimeout(() => { if (!started) finish(false); }, 8000);
    });
  }

  pause() {
    this._audio?.pause();
    this.synth?.pause();
  }

  resume() {
    if (this._audio) { this._audio.play().catch(() => {}); return; }
    this.synth?.resume();
  }

  cancel() {
    this.token = null;
    try { this._abort?.abort(); } catch { /* res */ }
    this._abort = null;
    if (this._audio) {
      try { this._audio.pause(); this._audio.src = ''; } catch { /* res */ }
      this._audio = null;
    }
    this.synth?.cancel();
  }
}

/** Durada estimada de lectura (ms) per mantenir el ritme si no hi ha veu. */
export function readingTime(text = '') {
  return Math.max(3500, text.split(/\s+/).length * 330);
}
