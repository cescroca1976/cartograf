// Fitxa de cada imatge per al peu del visor: títol de l'obra, autor, data, museu i descripció
// (Wikimedia Commons) o dates de naixement i mort (Wikidata) per als personatges.
// Tot amb les API públiques i gratuïtes de Wikimedia, des del navegador, i desat a la memòria cau local.
import { formatYear } from './story.js';

const TTL = 30 * 864e5;
const strip = h => String(h ?? '').replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/\s+/g, ' ').trim();
const clip = (s, n) => (s.length > n ? s.slice(0, n).replace(/\s+\S*$/, '') + '…' : s);

function cached(key) {
  try { const v = JSON.parse(localStorage.getItem(key) || 'null'); if (v && Date.now() - v.t < TTL) return v.d; } catch { /* res */ }
  return undefined;
}
function store(key, d) { try { localStorage.setItem(key, JSON.stringify({ t: Date.now(), d })); } catch { /* plena */ } }
const pending = new Map();
function once(key, fn) {
  const c = cached(key);
  if (c !== undefined) return Promise.resolve(c);
  if (!pending.has(key)) pending.set(key, fn().then(d => { store(key, d); return d; }).catch(() => null).finally(() => pending.delete(key)));
  return pending.get(key);
}

/** Nom del fitxer de Commons a partir de l'element (camp file o URL d'upload/thumb). */
export function commonsFile(it) {
  if (it?.file) return it.file.replace(/_/g, ' ');
  const u = String(it?.full || it?.src || '');
  const m = u.match(/upload\.wikimedia\.org\/wikipedia\/commons\/(?:thumb\/)?[0-9a-f]\/[0-9a-f]{2}\/([^/?#]+)/i);
  return m ? decodeURIComponent(m[1]).replace(/_/g, ' ') : null;
}

// --- paràmetres de les plantilles {{Artwork}}, {{Painting}}, {{Information}}… del text de la fitxa ---
function param(wt, names) {
  for (const n of names) {
    const re = new RegExp('\\n\\s*\\|\\s*' + n + '\\s*=([\\s\\S]*?)(?=\\n\\s*\\||\\n\\s*\\}\\})', 'i');
    const m = wt.match(re);
    if (m && m[1].trim()) return m[1].trim();
  }
  return '';
}
const LANGS = ['ca', 'es', 'en', 'fr', 'it', 'de'];
function wikiClean(v) {
  if (!v) return '';
  // {{ca|...}} / {{en|1=...}}: preferim català, castellà, anglès…
  for (const l of LANGS) {
    const m = v.match(new RegExp('\\{\\{\\s*' + l + '\\s*\\|\\s*(?:1\\s*=\\s*)?([^{}]*)\\}\\}', 'i'));
    if (m) { v = m[1]; break; }
  }
  return v
    .replace(/\{\{\s*Institution\s*:\s*([^}|]+)[^}]*\}\}/gi, '$1')
    .replace(/\{\{\s*(?:other date|otherdate)\s*\|\s*([^|}]*)\|?([^|}]*)\|?([^}]*)\}\}/gi, (_, a, b, c) => ({ circa: 'c. ' + b, ca: 'c. ' + b, between: b + '–' + c, before: 'abans de ' + b, after: 'després de ' + b, '-': b + '–' + c, century: 'segle ' + b, decade: 'dècada de ' + b }[a.trim().toLowerCase()] || [b, c].filter(Boolean).join('–')))
    .replace(/\{\{\s*circa\s*\|\s*([^}|]+)[^}]*\}\}/gi, 'c. $1')
    .replace(/\{\{\s*(?:creator|artist)\s*:\s*([^}|]+)[^}]*\}\}/gi, '$1')
    .replace(/\{\{\s*(?:Q\d+|wikidata\|[^}]*)\}\}/gi, '')
    .replace(/\{\{[^{}]*\}\}/g, '')
    .replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, '$1')
    .replace(/\[https?:\S+\s([^\]]*)\]/g, '$1')
    .replace(/'''?/g, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ').trim();
}

/** Fitxa d'una imatge de Commons: {title, artist, date, museum, desc, artwork}. */
export function imageMeta(file) {
  if (!file) return Promise.resolve(null);
  return once('imeta:' + file, async () => {
    const u = 'https://commons.wikimedia.org/w/api.php?action=query&format=json&origin=*&prop=imageinfo|revisions&iiprop=extmetadata&iiextmetadatalanguage=ca&rvprop=content&rvslots=main&titles=' + encodeURIComponent('File:' + file);
    const j = await (await fetch(u)).json();
    const pg = Object.values(j?.query?.pages || {})[0];
    if (!pg || pg.missing !== undefined) return null;
    const em = pg.imageinfo?.[0]?.extmetadata || {};
    const wt = '\n' + (pg.revisions?.[0]?.slots?.main?.['*'] || pg.revisions?.[0]?.['*'] || '');
    const artwork = /\{\{\s*(artwork|painting|art photo|blason|sculpture|museum photo)/i.test(wt);
    const museum = wikiClean(param(wt, ['institution', 'museum', 'gallery', 'repository'])) || '';
    let location = wikiClean(param(wt, ['location', 'current location']));
    if (location && museum && location.includes(museum)) location = '';
    const title = wikiClean(param(wt, ['title'])) || (artwork ? strip(em.ObjectName?.value) : '');
    const date = wikiClean(param(wt, ['date'])) || strip(em.DateTimeOriginal?.value);
    const artist = wikiClean(param(wt, ['artist', 'author'])) || strip(em.Artist?.value);
    const desc = strip(em.ImageDescription?.value) || wikiClean(param(wt, ['description']));
    return {
      artwork: artwork || !!museum,
      title: clip(title, 120), date: clip(date.replace(/\b(\d{4})-\d\d-\d\d.*$/, '$1'), 60),
      artist: clip(artist.replace(/\bUnknown( author| artist)?\b/i, 'Autor desconegut'), 70),
      museum: clip(museum || location, 90), desc: clip(desc, 240),
    };
  });
}

// --- personatges: naixement i mort (Wikidata P569 / P570) ---
function wdYear(claim) {
  const v = claim?.[0]?.mainsnak?.datavalue?.value;
  if (!v?.time) return null;
  const m = v.time.match(/^([+-])0*(\d+)/);
  if (!m) return null;
  let y = +m[2] * (m[1] === '-' ? -1 : 1);
  const p = v.precision ?? 9;
  if (p <= 7) { // segle
    const c = Math.ceil(Math.abs(y) / 100) || 1;
    return `segle ${roman(c)} ${y < 0 ? 'aC' : 'dC'}`;
  }
  const circa = p < 9 || claim?.[0]?.qualifiers?.P1480;
  return (circa ? 'c. ' : '') + formatYear(y);
}
function roman(n) { return [['M', 1000], ['CM', 900], ['D', 500], ['CD', 400], ['C', 100], ['XC', 90], ['L', 50], ['XL', 40], ['X', 10], ['IX', 9], ['V', 5], ['IV', 4], ['I', 1]].reduce((s, [r, v]) => { while (n >= v) { s += r; n -= v; } return s; }, ''); }

/** {born, died, desc} d'un personatge (p.wiki = títol a la Viquipèdia anglesa, o el nom a la catalana). */
export function personMeta(p) {
  const key = p?.wikidata || p?.wiki || p?.name;
  if (!key) return Promise.resolve(null);
  return once('pmeta:' + key, async () => {
    const base = 'https://www.wikidata.org/w/api.php?action=wbgetentities&format=json&origin=*&props=claims|descriptions&languages=ca|es|en&';
    const tries = p.wikidata ? [base + 'ids=' + p.wikidata] : [
      p.wiki && base + 'sites=enwiki&titles=' + encodeURIComponent(p.wiki),
      p.wiki && base + 'sites=cawiki&titles=' + encodeURIComponent(p.wiki),
      base + 'sites=cawiki&titles=' + encodeURIComponent(p.name),
    ].filter(Boolean);
    for (const u of tries) {
      const j = await (await fetch(u)).json();
      const e = Object.values(j?.entities || {}).find(x => x.claims);
      if (!e) continue;
      const d = e.descriptions || {};
      return { born: wdYear(e.claims.P569), died: wdYear(e.claims.P570), desc: (d.ca || d.es || d.en)?.value || '' };
    }
    return null;
  });
}

/** Text del peu per a un element del visor: {title, line, desc}. Primer el que ja se sap; després completa en línia. */
function metaCaption(m, base = {}) {
  const c = { title: base.title || '', line: base.line || '', desc: base.desc || '' };
  if (m.title) c.title = m.title;
  else if (m.person) c.title = m.person;
  const life = m.born || m.died ? `${m.born || '?'} – ${m.died || '?'}` : '';
  c.line = (m.artwork ? [m.artist, m.date, m.museum] : [life, m.date, m.museum]).filter(Boolean).join(' · ') || c.line;
  if (m.artwork && m.person && life) c.line += ` · ${m.person} (${life})`;
  if (m.desc) c.desc = m.desc;
  return c;
}

export function quickCaption(it) {
  if (it.meta) return metaCaption(it.meta, it.kind === 'person' ? { title: it.title, line: it.caption } : {});
  if (it.kind === 'doc') return { title: '', line: '', desc: it.caption || it.title || '' };
  if (it.kind === 'person') return { title: it.title || '', line: it.caption || '', desc: '' };
  return { title: it.title && !/\.(jpe?g|png|tiff?|svg|gif|webp)$|^[A-Z]?\d{5,}/i.test(it.title) ? it.title : '', line: '', desc: it.caption || '' };
}

export async function fullCaption(it, story) {
  const cap = quickCaption(it);
  if (it.meta) return cap;
  if (it.kind === 'doc' && !it.file) return cap;
  if (it.kind === 'person') {
    const p = story?.people?.find(x => x.id === it.ref?.id) || { name: it.title };
    const pm = await personMeta(p);
    if (pm && (pm.born || pm.died)) cap.line = `${pm.born || '?'} – ${pm.died || '?'}` + (cap.line ? ' · ' + cap.line : '');
    else if (pm?.desc && !cap.line) cap.line = pm.desc;
    return cap;
  }
  const f = commonsFile(it);
  if (!f) return cap;
  const im = await imageMeta(f);
  if (!im) return cap;
  if (it.kind === 'doc') cap.desc = '';
  if (im.artwork) {
    if (im.title) cap.title = im.title;
    cap.line = [im.artist, im.date, im.museum].filter(Boolean).join(' · ');
  } else {
    cap.line = [im.date, im.museum].filter(Boolean).join(' · ');
  }
  // la descripció curta del document (si n'hi ha) mana; si no, la de Commons
  if (!cap.desc && im.desc) cap.desc = im.desc;
  return cap;
}
