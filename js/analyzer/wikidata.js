// Cerca gratuïta a Wikidata (sense clau): coordenades de llocs, dates d'esdeveniments
// i tipus d'entitat (persona, estat, batalla…). Resultats en memòria cau local.
const API = 'https://www.wikidata.org/w/api.php';
const LANGS = 'ca|es|en|fr|it|pt|de';
const CACHE_KEY = 'wd-cache-v1';
let cache = {};
try { cache = JSON.parse(localStorage.getItem(CACHE_KEY) || '{}'); } catch { cache = {}; }
const save = () => { try { localStorage.setItem(CACHE_KEY, JSON.stringify(cache)); } catch { /* ple */ } };

// Tipus (P31) que ens interessen
const T = {
  human: ['Q5'],
  polity: ['Q3024240', 'Q6256', 'Q7275', 'Q417175', 'Q48349', 'Q1250464', 'Q28171280', 'Q1763527', 'Q15634554', 'Q164142', 'Q131401', 'Q12759805', 'Q3624078', 'Q154547', 'Q1371288', 'Q20181813', 'Q2577883', 'Q133442', 'Q1048835', 'Q50068795', 'Q7270', 'Q11514315'],
  event: ['Q178561', 'Q188055', 'Q131569', 'Q198', 'Q124734', 'Q1261499', 'Q180684', 'Q645883', 'Q273120', 'Q1190554', 'Q7278', 'Q2001676', 'Q625994', 'Q1656682', 'Q93288', 'Q175331', 'Q3839081', 'Q8065', 'Q2223653', 'Q17633526', 'Q831663', 'Q350604'],
  island: ['Q23442', 'Q1402592', 'Q33837'],
  region: ['Q82794', 'Q10864048', 'Q1620908', 'Q107390', 'Q35657', 'Q15284', 'Q83057'],
};

export const online = { ok: true, error: null };

async function api(params) {
  const url = API + '?' + new URLSearchParams({ ...params, format: 'json', origin: '*' });
  const r = await fetch(url);
  if (!r.ok) throw new Error('Wikidata HTTP ' + r.status);
  return r.json();
}

/** Cerca una entitat pel nom. Retorna {id, label, coord, types, kind, date, labels} o null. */
export async function lookup(name, lang = 'ca', { prefer } = {}) {
  const key = lang + ':' + name.toLowerCase() + ':' + (prefer || '');
  if (key in cache) return cache[key];
  try {
    const s = await api({ action: 'wbsearchentities', search: name, language: lang, uselang: lang, type: 'item', limit: 6 });
    let hits = s.search || [];
    if (!hits.length && lang !== 'en') hits = (await api({ action: 'wbsearchentities', search: name, language: 'en', type: 'item', limit: 6 })).search || [];
    if (!hits.length) { cache[key] = null; save(); return null; }
    const ents = await getEntities(hits.map(h => h.id));
    let best = null, bestScore = -Infinity;
    const alts = [];
    hits.forEach((h, rank) => {
      const e = ents[h.id];
      if (!e) return;
      if (e.coord && !/disambiguation|desambiguació|desambiguación/i.test(h.description || '')) alts.push({ coord: e.coord, label: e.label, kind: e.kind, date: e.date, id: e.id, labels: e.labels });
      let sc = 6 - rank;
      if (e.coord) sc += 4;
      if (e.kind === 'event' && e.date) sc += prefer === 'event' ? 8 : 3;
      if (e.kind === 'polity') sc += prefer === 'polity' ? 6 : 2;
      if (e.kind === 'human') sc += prefer === 'person' ? 6 : 0;
      if (e.kind === 'other' && !e.coord) sc -= 4;
      if (/disambiguation|desambiguació|desambiguación/i.test(h.description || '')) sc -= 20;
      if ((h.label || '').toLowerCase() === name.toLowerCase()) sc += 2;
      if (sc > bestScore) { bestScore = sc; best = { ...e, description: h.description || '' }; }
    });
    // per a persones: estat al qual pertanyien (P27), útil per assignar-les a un regne
    if (best?.kind === 'human' && best.citizenship) {
      const pe = (await getEntities([best.citizenship]))[best.citizenship];
      if (pe) best.polity = pe.labels?.[lang] || pe.label;
    }
    if (best) best.alts = alts.length > 1 ? alts : [];
    online.ok = true;
    cache[key] = best; save();
    return best;
  } catch (err) {
    online.ok = false; online.error = err.message;
    return null;
  }
}

async function getEntities(ids) {
  const out = {};
  const need = ids.filter(id => !cache['E:' + id]);
  for (let i = 0; i < need.length; i += 40) {
    const r = await api({ action: 'wbgetentities', ids: need.slice(i, i + 40).join('|'), props: 'labels|claims', languages: LANGS });
    for (const [id, e] of Object.entries(r.entities || {})) cache['E:' + id] = parseEntity(id, e);
  }
  for (const id of ids) out[id] = cache['E:' + id];
  return out;
}

function parseEntity(id, e) {
  const c = e.claims || {};
  const val = p => c[p]?.find(x => x.rank !== 'deprecated')?.mainsnak?.datavalue?.value;
  const types = (c.P31 || []).map(x => x.mainsnak?.datavalue?.value?.id).filter(Boolean);
  const coordV = val('P625');
  const coord = coordV && coordV.globe?.endsWith('Q2') !== false ? [round(coordV.longitude), round(coordV.latitude)] : null;
  const date = parseTime(val('P585')) || parseTime(val('P580')) || parseTime(val('P571'));
  const end = parseTime(val('P582')) || parseTime(val('P576'));
  const labels = Object.fromEntries(Object.entries(e.labels || {}).map(([k, v]) => [k, v.value]));
  const has = list => types.some(t => list.includes(t));
  const kind = has(T.human) ? 'human' : has(T.event) ? 'event' : has(T.polity) ? 'polity' : has(T.island) ? 'island' : has(T.region) ? 'region' : coord ? 'place' : 'other';
  // per a persones: anys de vida (útil per estimar dates)
  const birth = parseTime(val('P569')), death = parseTime(val('P570'));
  const citizenship = (c.P27 || []).map(x => x.mainsnak?.datavalue?.value?.id).filter(Boolean).pop() || null;
  return { id, types, coord, date, end, labels, kind, birth, death, citizenship, label: labels.ca || labels.es || labels.en || Object.values(labels)[0] || id };
}

function parseTime(v) {
  if (!v?.time) return null;
  const m = v.time.match(/^([+-])(\d+)-(\d\d)-(\d\d)/);
  if (!m) return null;
  const year = (m[1] === '-' ? -1 : 1) * Number(m[2]);
  const precision = v.precision >= 11 ? 'day' : v.precision === 10 ? 'month' : v.precision === 9 ? 'year' : v.precision === 8 ? 'decade' : 'century';
  return { year, month: Number(m[3]) || undefined, day: Number(m[4]) || undefined, precision };
}

const round = x => Math.round(x * 1000) / 1000;

export function clearCache() { cache = {}; save(); }
