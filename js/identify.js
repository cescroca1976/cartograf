// Identifica una imatge pujada a mà per poder-ne escriure el peu, sense gastar crèdits:
//  1) còpia exacta a Wikimedia Commons (empremta SHA-1 del fitxer) → fitxa completa de Commons
//  2) Gemini amb la clau gratuïta de l'usuari (si n'hi ha), que mira la imatge i cerca a Google
//  3) cerca a Commons pel nom del fitxer
import { getKey, runGemini, DEFAULT_MODEL } from './analyzer/gemini.js';

const API = 'https://commons.wikimedia.org/w/api.php?format=json&origin=*&action=query&';
const words = s => String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\.[a-z0-9]{2,4}$/, '').split(/[^a-z0-9]+/).filter(w => w.length > 2 && !/^\d+(px)?$/.test(w) && !/^(img|dsc|jpg|jpeg|png|file|image|imatge|foto|photo|wikipedia|commons|scaled|copy|edit)$/.test(w));

/** Empremta SHA-1 del fitxer original (es calcula en pujar-lo; la cerca es fa més tard). */
export async function sha1Of(file) {
  const buf = await file.arrayBuffer();
  return [...new Uint8Array(await crypto.subtle.digest('SHA-1', buf))].map(b => b.toString(16).padStart(2, '0')).join('');
}

async function bySha1(hex) {
  if (!hex) return null;
  const j = await (await fetch(API + 'list=allimages&aiprop=&aisha1=' + hex)).json();
  const t = j?.query?.allimages?.[0]?.name || j?.query?.allimages?.[0]?.title;
  return t ? { file: t.replace(/^File:/, '').replace(/_/g, ' '), how: 'commons' } : null;
}

async function byName(name) {
  const w = words(name || '');
  if (w.length < 2) return null;
  const j = await (await fetch(API + 'list=search&srnamespace=6&srlimit=5&srsearch=' + encodeURIComponent(w.join(' ')))).json();
  for (const r of j?.query?.search || []) {
    const tw = new Set(words(r.title.replace(/^File:/, '')));
    const hit = w.filter(x => tw.has(x)).length / w.length;
    if (hit >= 0.6) return { file: r.title.replace(/^File:/, ''), how: 'nom' };
  }
  return null;
}

async function byGemini(dataUrl, { context = '', kind = '' } = {}) {
  const key = getKey();
  if (!key) return null;
  const prompt = `Aquesta imatge il·lustra un documental històric. Frase que s'estava llegint: «${context.slice(0, 400)}».
Identifica què mostra la imatge (busca-ho a internet si cal) i respon NOMÉS amb un JSON en català:
{"obra": true/false (és una obra d'art: pintura, escultura, gravat, mosaic, manuscrit…),
 "titol": "títol de l'obra o nom del monument/objecte (si es coneix)",
 "autor": "autor (si es coneix)",
 "data": "data de creació o de construcció, amb aC/dC si cal",
 "museu": "museu o lloc on es troba ara (si és una obra)",
 "personatge": "nom del personatge històric representat, si n'hi ha un de principal",
 "naixement": "any de naixement del personatge", "mort": "any de mort del personatge",
 "descripcio": "una frase curta que expliqui què s'hi veu"}
Deixa buit ("") el que no sàpigues amb seguretat. No inventis res.`;
  const { text } = await runGemini(prompt, { key, model: localStorage.getItem('gemini-model') || DEFAULT_MODEL, search: true, maxOut: 2048, image: dataUrl });
  const m = text.match(/\{[\s\S]*\}/);
  if (!m) return null;
  const g = JSON.parse(m[0]);
  const meta = {
    artwork: !!g.obra, title: g.titol || '', artist: g.autor || '', date: g.data || '', museum: g.museu || '', desc: g.descripcio || '',
    person: g.personatge || '', born: g.naixement || '', died: g.mort || '',
  };
  if (kind === 'person') meta.person = '';
  return Object.values(meta).some(v => v && v !== true) ? { meta, how: 'gemini' } : null;
}

/** p = {sha1, name, dataUrl, context, kind}. Retorna {file} (fitxa de Commons) o {meta} (fitxa feta per Gemini), o null. Mai llença error. */
export async function identifyImage(p) {
  for (const step of [() => bySha1(p.sha1), () => byGemini(p.dataUrl, p), () => byName(p.name)]) {
    try { const r = await step(); if (r) return r; } catch (e) { console.warn('identifyImage', e); }
  }
  return null;
}
