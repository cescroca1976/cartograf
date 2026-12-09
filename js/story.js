// Model de dades d'una història i càlcul de l'estat territorial en cada moment.
import { resolveUnits } from './geo.js';

export const PALETTE = [
  '#c8553d', '#2a7f62', '#6b4c9a', '#d4a72c', '#2f6690', '#a23e48',
  '#4f772d', '#b56576', '#3a86a8', '#9c6644', '#5e548e', '#e07a5f',
];

export const ARROW_KINDS = {
  army: { ca: 'Exèrcit' },
  fleet: { ca: 'Flota' },
  migration: { ca: 'Migració / persones' },
  trade: { ca: 'Comerç / mercaderies' },
};

/** Normalitza una història (valors per defecte, ordre, ids). */
export function normalizeStory(s) {
  const story = structuredClone(s);
  story.lang ||= 'ca';
  story.realms ||= [];
  story.events ||= [];
  story.initial ||= {};
  story.realms.forEach((r, i) => { r.color ||= PALETTE[i % PALETTE.length]; r.id ||= slug(r.name); });
  story.events.forEach((e, i) => {
    e.id ||= 'e' + (i + 1);
    e.year = Number(e.year);
    e.places ||= [];
    e.arrows ||= [];
    e.territory ||= [];
  });
  // en mode documental l'ordre és el de la narració (paràgraf), no el cronològic
  if (story.doc?.blocks?.length) story.events.forEach((e, i) => { e.block = Math.max(0, Math.min(story.doc.blocks.length - 1, Math.round(Number(e.block ?? 0)) || 0)); e._o = i; });
  story.events.sort(story.doc?.blocks?.length ? (a, b) => a.block - b.block || a._o - b._o : (a, b) => a.year - b.year || (a.order ?? 0) - (b.order ?? 0));
  const years = story.events.map(e => e.year);
  story.start ??= years.length ? Math.min(...years) - 2 : 0;
  story.end ??= years.length ? Math.max(...years) + 2 : 10;
  return story;
}

export function slug(s = '') {
  return s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'r' + Math.random().toString(36).slice(2, 6);
}

/**
 * Estat territorial (unitat -> regne) just després d'aplicar tots els esdeveniments
 * amb índex < uptoIndex (o tots els d'any <= year si uptoIndex és null).
 */
export function territoryAt(story, { year = Infinity, uptoIndex = null } = {}) {
  const owner = new Map();
  for (const [realm, sels] of Object.entries(story.initial || {}))
    for (const u of resolveUnits(sels)) owner.set(u, realm);
  story.events.forEach((e, i) => {
    if (uptoIndex != null ? i >= uptoIndex : e.year > year) return;
    applyChanges(owner, e.territory);
  });
  return owner;
}

export function applyChanges(owner, changes = []) {
  const gained = [];
  for (const ch of changes) {
    for (const u of resolveUnits(ch.add || [])) { owner.set(u, ch.realm); gained.push(u); }
    for (const u of resolveUnits(ch.remove || [])) if (!ch.realm || owner.get(u) === ch.realm) owner.delete(u);
  }
  return gained;
}

/** Agrupa per regne: Map realm -> [unitats] */
export function groupByRealm(owner) {
  const g = new Map();
  for (const [u, r] of owner) {
    if (!g.has(r)) g.set(r, []);
    g.get(r).push(u);
  }
  return g;
}

export function realmById(story, id) {
  return story.realms.find(r => r.id === id) || { id, name: id, color: '#888' };
}

/** Coordenada d'un lloc (pot ser nom d'un lloc de l'esdeveniment o [lon,lat]). */
export function resolvePoint(story, ev, p) {
  if (Array.isArray(p)) return p;
  if (p && typeof p === 'object' && p.coord) return p.coord;
  if (typeof p === 'string') {
    const all = [ev, ...story.events];
    for (const e of all) {
      const f = e.places.find(x => x.name.toLowerCase() === p.toLowerCase());
      if (f) return f.coord;
    }
  }
  return null;
}

export function arrowPath(story, ev, a) {
  if (a.path?.length >= 2) return a.path;
  const pts = [a.from, ...(a.via || []), a.to].map(p => resolvePoint(story, ev, p)).filter(Boolean);
  return pts.length >= 2 ? pts : null;
}

const ERA = { ca: ['aC', 'dC'], es: ['a. C.', 'd. C.'], en: ['BC', 'AD'], fr: ['av. J.-C.', 'apr. J.-C.'], it: ['a.C.', 'd.C.'], pt: ['a.C.', 'd.C.'] };
const ERA_RE = /\b(a\.?\s?C\.?|d\.?\s?C\.?|aC|dC|BC|BCE|AD|CE|av\.\s?J\.-C\.|apr\.\s?J\.-C\.)(?![\p{L}])/iu;

/** Any amb era sempre: «711 dC», «2000 aC». */
export function formatYear(y, lang = 'ca') {
  y = Math.round(y);
  const [bc, ad] = ERA[lang] || ERA.ca;
  if (y < 0) return `${-y} ${bc}`;
  return `${Math.max(1, y)} ${ad}`;
}

/** Afegeix aC/dC a una data escrita («Segle I», «Cap a l'any 800») si no en porta. */
export function withEra(text, year, lang = 'ca') {
  if (!text) return formatYear(year, lang);
  if (ERA_RE.test(text)) return text;
  if (!/\d|segle|siglo|century|siècle|secolo/i.test(text)) return text;
  const [bc, ad] = ERA[lang] || ERA.ca;
  return text.replace(/[.\s]+$/, '') + ' ' + (year < 0 ? bc : ad);
}

/**
 * Personatges: story.people = [{id, name, wiki, aliases:[], image, homes:[{from, to, coord, place}]}].
 * Retorna on era (o vivia) el personatge l'any donat: la residència que el conté o, si no, la més propera en el temps.
 */
export function personHome(person, year) {
  const homes = (person?.homes || []).filter(h => Array.isArray(h.coord));
  if (!homes.length) return null;
  let best = null, bd = Infinity;
  for (const h of homes) {
    const from = h.from ?? -Infinity, to = h.to ?? from ?? Infinity;
    const d = year < from ? from - year : year > to ? year - to : 0;
    if (d < bd) { bd = d; best = h; }
  }
  return best;
}

/** Personatges citats en un text, amb la posició (0..1) on surt el nom. Els noms llargs tenen prioritat. */
export function peopleIn(story, text, year = null) {
  if (!story.people?.length || !text) return [];
  const T = ' ' + fold(text) + ' ';
  const pats = [];
  for (const p of story.people) {
    // noms ambigus (p. ex. «Al-Mansur»): només compten dins la finestra d'anys del personatge
    if (year != null && Array.isArray(p.match) && (year < p.match[0] || year > p.match[1])) continue;
    for (const a of [p.name, ...(p.aliases || [])]) if (a) pats.push({ p, a: fold(a) });
  }
  pats.sort((x, y) => y.a.length - x.a.length);
  const taken = [], found = new Map();
  for (const { p, a } of pats) {
    let from = 0, i;
    while ((i = T.indexOf(a, from)) >= 0) {
      from = i + 1;
      const end = i + a.length;
      if (/[\p{L}\p{N}]/u.test(T[i - 1]) || /[\p{L}\p{N}]/u.test(T[end])) continue;
      if (taken.some(([s, e]) => i < e && end > s)) continue;
      taken.push([i, end]);
      if (!found.has(p.id) || found.get(p.id).i > i) found.set(p.id, { person: p, i });
    }
  }
  return [...found.values()].sort((a, b) => a.i - b.i).map(x => ({ person: x.person, f: Math.max(0, (x.i - 1) / T.length) }));
}

function fold(s) { return String(s).normalize('NFC').toLowerCase().replace(/[’']/g, "'").replace(/\s+/g, ' '); }
