// Narració gratuïta amb la Web Speech API del navegador.
// Millors veus gratuïtes: Microsoft Edge ("Natural" en línia, p. ex. ca-ES Joana/Enric),
// Chrome (veus "Google"), Safari/macOS (veus "Premium/Enhanced" descarregables).
import { speechText } from './speechtext.js';
const LANGS = { ca: 'ca-ES', es: 'es-ES', en: 'en-GB', fr: 'fr-FR', it: 'it-IT', pt: 'pt-PT', de: 'de-DE' };

export class Narrator {
  constructor() {
    this.enabled = true;
    this.rate = 1;
    this.voiceURI = localStorage.getItem('voiceURI') || '';
    this.synth = window.speechSynthesis || null;
    this.voices = [];
    if (this.synth) {
      const load = () => { this.voices = this.synth.getVoices(); this.onvoices?.(this.voices); };
      load();
      this.synth.addEventListener?.('voiceschanged', load);
    }
  }

  get available() { return !!this.synth; }

  bestVoice(lang) {
    const want = (LANGS[lang] || lang || 'ca-ES').toLowerCase();
    const short = want.slice(0, 2);
    if (this.voiceURI) {
      const v = this.voices.find(v => v.voiceURI === this.voiceURI);
      if (v && v.lang.toLowerCase().startsWith(short)) return v;
    }
    const cands = this.voices.filter(v => v.lang.toLowerCase().replace('_', '-').startsWith(short));
    const score = v => (/natural|neural|online/i.test(v.name) ? 40 : 0) + (/premium|enhanced|google/i.test(v.name) ? 20 : 0) +
      (v.lang.toLowerCase().replace('_', '-') === want ? 10 : 0) + (v.localService ? 0 : 3);
    cands.sort((a, b) => score(b) - score(a));
    return cands[0] || null;
  }

  voicesFor(lang) {
    const short = (LANGS[lang] || lang || 'ca').slice(0, 2).toLowerCase();
    return this.voices.filter(v => v.lang.toLowerCase().startsWith(short));
  }

  setVoice(uri) { this.voiceURI = uri; localStorage.setItem('voiceURI', uri); }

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

  /** Llegeix el text. Retorna una promesa que es resol en acabar (o en cancel·lar). */
  async speak(text, lang = 'ca', { onboundary, onprogress } = {}) {
    this.cancel();
    if (!this.enabled || !this.synth || !text) return false;
    const token = this.token = Symbol();
    await this.waitVoices();
    if (this.token !== token) return false;
    const { voice, fallback } = this.voiceFor(lang);
    this.onstatus?.(voice ? (fallback ? `Aquest navegador no té veu catalana: s'usa ${voice.name}. Amb Microsoft Edge tindràs veus catalanes.` : '') :
      `Aquest navegador no té cap veu per a l'idioma «${lang}». Prova-ho amb Microsoft Edge.`);
    if (!voice) return false;
    const spoken = speechText(text, lang);
    // Chrome talla els textos llargs: es llegeix per frases, sempre amb la mateixa veu
    const parts = spoken.match(/[^.!?;:]+[.!?;:]*\s*/g) || [spoken];
    // posició de cada tros dins del text (per saber per on va la veu: 0..1)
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

  pause() { this.synth?.pause(); }
  resume() { this.synth?.resume(); }
  cancel() { this.token = null; this.synth?.cancel(); }
}

/** Durada estimada de lectura (ms) per mantenir el ritme si no hi ha veu. */
export function readingTime(text = '') {
  return Math.max(3500, text.split(/\s+/).length * 330);
}
