// Mode Gemini: crida l'API de Google Gemini amb la clau GRATUÏTA de l'usuari (Google AI Studio).
// La clau només es desa al navegador de l'usuari (localStorage) i només s'envia a Google.
// Atenció: al nivell gratuït, Google pot fer servir les dades enviades per millorar els seus productes.
const BASE = 'https://generativelanguage.googleapis.com/v1beta';
export const DEFAULT_MODEL = 'gemini-2.5-flash';

export const getKey = () => localStorage.getItem('gemini-key') || '';
export const setKey = k => {
  const old = getKey();
  if (k) localStorage.setItem('gemini-key', k.trim()); else localStorage.removeItem('gemini-key');
  // perquè es pugui desar al Google Drive de qui l'ha escrita (js/cloudui.js)
  if (getKey() !== old) window.dispatchEvent(new CustomEvent('cartograf:gemini-key', { detail: getKey() }));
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
      if (!/^gemini/.test(id) || /embedding|tts|image|audio|live|native/i.test(id)) continue;
      out.push({ id, name: m.displayName || id, maxOut: m.outputTokenLimit || 8192 });
    }
    if (!j.nextPageToken) break;
    page = j.nextPageToken;
  }
  // primer els "flash" estables (més generosos al nivell gratuït)
  const score = m => (/flash/.test(m.id) ? 0 : 1) + (/preview|exp/.test(m.id) ? 0.5 : 0) + (/lite/.test(m.id) ? 0.3 : 0);
  return out.sort((a, b) => score(a) - score(b) || b.id.localeCompare(a.id));
}

/**
 * Genera la història. Fa streaming (SSE) per poder mostrar el progrés.
 * search=true activa la cerca de Google (fonamentació) per trobar dates que falten;
 * aleshores no es pot forçar la sortida JSON i es demana per instruccions.
 */
export async function runGemini(prompt, { key, model = DEFAULT_MODEL, search = false, maxOut = 65536, onProgress = () => {}, signal, image } = {}) {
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

  let r = await post(model, body, key, signal);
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
  return { text: out, truncated: finish === 'MAX_TOKENS' };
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
  if (r.status === 429) msg = 'Has arribat al límit gratuït de peticions de Gemini (' + msg + '). Espera un minut o prova un model "flash-lite".';
  if (r.status === 400 && /API key/i.test(msg)) msg = 'La clau de Gemini no és vàlida.';
  if (r.status === 403) msg = 'La clau no té permís per a aquest model (' + msg + ').';
  return msg;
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
