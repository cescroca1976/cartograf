// Mode assistit (gratuït): es genera unes instruccions perquè l'usuari les enganxi al seu
// xat d'IA (Claude.ai, ChatGPT, Gemini… amb el seu compte),
// i després s'enganxa la resposta JSON a l'eina. No consumeix cap crèdit d'API.
import { geo } from '../geo.js';
import { localLookup } from './gazetteer.js';
import { splitSentences } from './extract.js';

const LANG_NAMES = { ca: 'Catalan', es: 'Spanish', en: 'English', fr: 'French', it: 'Italian', pt: 'Portuguese', de: 'German' };

/** Escenes mínimes: 5 per minut de narració (la veu llegeix unes 150 paraules per minut). */
export const WORDS_PER_MIN = 150, EVENTS_PER_MIN = 5;
export const wordCount = t => (String(t).match(/\S+/g) || []).length;
export const eventsTarget = words => Math.max(5, Math.ceil(words / WORDS_PER_MIN * EVENTS_PER_MIN));

/**
 * Divideix un text llarg en parts de com a molt ~maxWords paraules (per paràgrafs), perquè cada
 * resposta de Gemini hi càpiga sencera i no se superi el límit de tokens per minut.
 * Amb `blocks` (mode documental) cada part porta els paràgrafs amb el seu número global.
 */
export function planParts(text, blocks = null, maxWords = 1800) {
  const items = blocks ? blocks.map((b, i) => ({ i, text: b.text })) : text.split(/\n+/).map(t => t.trim()).filter(Boolean).map((t, i) => ({ i, text: t }));
  const parts = [];
  let cur = [], w = 0;
  for (const it of items) {
    const n = wordCount(it.text);
    if (cur.length && w + n > maxWords) { parts.push(cur); cur = []; w = 0; }
    cur.push(it); w += n;
  }
  if (cur.length) parts.push(cur);
  return parts.map(p => ({ items: p, words: p.reduce((a, it) => a + wordCount(it.text), 0), text: p.map(it => it.text).join('\n') }));
}

/** Ajunta les històries de cada part en una de sola (regnes i personatges sense repetir). */
export function mergeStories(list) {
  const out = { ...list[0], realms: [], people: [], events: [] };
  const R = new Map(), P = new Map();
  for (const s of list) {
    for (const r of s.realms || []) if (r?.id && !R.has(r.id)) R.set(r.id, r);
    for (const p of s.people || []) {
      if (!p?.id) continue;
      const o = P.get(p.id);
      if (!o) P.set(p.id, { ...p, homes: [...(p.homes || [])] });
      else { o.homes.push(...(p.homes || [])); o.aliases = [...new Set([...(o.aliases || []), ...(p.aliases || [])])]; }
    }
    out.events.push(...(s.events || []));
    if (Array.isArray(s.silent)) out.silent = [...new Set([...(out.silent || []), ...s.silent.map(Number).filter(Number.isFinite)])];
    for (const [k, v] of Object.entries(s.initial || {})) if (!(out.initial ||= {})[k]) out.initial[k] = v;
  }
  out.realms = [...R.values()]; out.people = [...P.values()];
  return out;
}

export function buildPrompt(text, lang = 'ca', { blocks = null, minEvents = null, part = null, known = null } = {}) {
  const words = wordCount(blocks ? blocks.map(b => b.text).join(' ') : text);
  minEvents ||= eventsTarget(words);
  const mins = Math.max(1, Math.round(words / WORDS_PER_MIN));
  // països probables segons els noms de lloc que el nomenclàtor local reconeix
  const countries = new Map();
  const names = text.match(/\p{Lu}[\p{L}·'-]+(?:\s+(?:de|d'|del|of)?\s*\p{Lu}[\p{L}·'-]+)*/gu) || [];
  for (const n of new Set(names)) {
    const l = localLookup(n);
    if (!l?.coord) continue;
    const u = l.unit ? geo.units.find(x => x.id === l.unit) : null;
    const c = u?.c || nearestCountry(l.coord);
    if (c) countries.set(c, (countries.get(c) || 0) + 1);
  }
  const top = [...countries.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([c]) => c);
  const catalog = top.map(c => {
    const regions = [...new Set(geo.units.filter(u => u.c === c && u.r).map(u => u.r))];
    return regions.length ? `- ${c}: regions → ${regions.slice(0, 40).join(' | ')}` : '';
  }).filter(Boolean).join('\n');

  return `You are a historian and cartographer. Turn the historical text below into a JSON "story" for an animated map tool.

RULES
- Create AT LEAST ${minEvents} events. The narration of this text lasts about ${mins} minute(s) and the film needs at least ${EVENTS_PER_MIN} map scenes per minute (one every ~${Math.round(WORDS_PER_MIN / EVENTS_PER_MIN)} words). Split long episodes into several events: each step of a campaign, each place mentioned, each person introduced, each date. Keep chronological order (except in documentary mode, see below).
- EVERY event must be shown on the map: at least one entry in "places" with real coordinates, plus a "camera" framing it. If the text gives no place, use the place where it happened according to history (or the seat of the realm/person involved).
- Every event needs a year (negative for BC). If the text does not give a date, use your historical knowledge to supply the most accurate one and set "dateSource": "estimated" (use "text" when the text states it).
- Places: real coordinates [longitude, latitude] with 3 decimals. Use the place names as they appear in the text.
- AMBIGUOUS NAMES: many names exist in several countries (Granada, Córdoba, León, Valencia, Mérida, Toledo, Santiago, Cartagena, Barcelona…). Always choose the location consistent with the historical context and region of the text (e.g. a medieval European text means Granada in Spain, never Nicaragua). Never place an event on a continent the text is not talking about. When a place is doubtful, decide it from the surrounding sentences of the same paragraph (the other places, people and events it mentions).
- COORDINATES MUST BE ON LAND for every city, region or country (only seas, gulfs, straits and naval battles may be at sea). Double-check the sign of the longitude (east of Greenwich is positive) and never swap [lon, lat]. Example: Occitània/Occitania is in southern France [2.0, 43.8], never in the Atlantic; Septimània [3.3, 43.5]; Narbona [3.0, 43.18].
- If the text is an essay or argument rather than a chronicle, still extract the concrete, datable, locatable facts it mentions (births, marriages, battles, foundations, journeys, councils, coronations, treaties, migrations) and ignore abstract reasoning.
- Each event may have "camera": {"center": [lon,lat], "zoom": 1-11} framing its places and arrows (zoom 1.5 = the whole globe for movements between continents, 3 = a continent, 5 = a country, 7 = a region, 10-11 = a single city when the scene happens inside one city). The top-level "camera" must frame the area where the story starts.
- Keep "text" factual; when the text presents a debatable thesis, attribute it ("according to the author…", written in the output language) instead of stating it as fact.
- Movements of armies, fleets, peoples or goods become "arrows" with a "path" of [lon,lat] points from origin to destination. For fleets, add intermediate sea points so the path never crosses land.
- Border changes go in "territory": [{"realm": "<realm id>", "add": [selectors]}] or "remove". Use these selectors for territories (they are combined from modern administrative units):
    "c:ISO3"             a whole modern country (e.g. "c:FRA")
    "r:ISO3:Region"      a first-level region, exact name from the catalog below (e.g. "r:ITA:Sicily")
    "n:ISO3:Name"        a province/state by its name (e.g. "n:ESP:Valencia")
    "p:lon,lat"          the province that contains that point (most flexible: use several points to approximate a historical area)
- "initial": territories that each realm already holds before the first event (same selectors).
- Write "title" (short), "text" (2-3 sentences) and optional "narration" (what a narrator would say) in ${LANG_NAMES[lang] || 'Catalan'}.
- Realms: one entry per state/people/faction that holds territory or moves, with a distinctive, harmonious hex color.
- "sprite": the animated figure that shows WHAT HAPPENS in the event, one of: battle, siege, naval, conquest, foundation, crown (coronation, accession, dynasty, ruler), treaty (pact, alliance, sale, charter), religion (council, baptism, church, monastery), migration (exile, diaspora, flight), trade, death (death, murder, burial), marriage, culture (book, manuscript, art, mosaic), embassy, revolt, monument (temple, palace, sanctuary).
- "keyword": the KEY ELEMENT of the event, the one thing that best represents it: usually its main person, a temple or building, an object, or a place/landscape. Format {"q": "<exact English Wikipedia article title>", "type": "personatge|edifici|objecte|lloc|obra|esdeveniment"}. Its image will be the plate shown on screen during this event, so choose the most specific and recognisable element (e.g. for a coronation, the king; for a council, the church where it met; for a treaty, the city or the document).
- "visuals": the FIRST visual repeats "keyword"; then 1-2 more image searches that give a representative picture of the event, its main person, the place/landscape and the building or object involved. Each is {"q": "<exact Wikipedia article title or Wikimedia Commons search>", "type": "personatge|lloc|edifici|objecte|obra|esdeveniment"}. Prefer famous artworks, portraits, manuscripts, coins, monuments and photos of the actual site (e.g. {"q": "Battle of the Catalaunian Plains", "type": "esdeveniment"}, {"q": "Attila", "type": "personatge"}, {"q": "Aquileia Basilica", "type": "edifici"}).
- For places/landscapes ("lloc"), the image must be a painting or engraving that depicts that place in that era, or its most important temple/church/mosque of the time (e.g. {"q": "Temple of Jerusalem painting", "type": "lloc"}), never a modern photo of a city.
- "people": EVERY historical person named in the text (rulers, generals, saints, authors, popes, explorers…; not modern scholars). Each: {"id": "attila", "name": "<name as written in the text>", "aliases": ["<other spellings used in the text>"], "wiki": "<exact English Wikipedia title>", "role": "<short role, output language>", "homes": [{"from": year, "to": year, "place": "<place name, output language>", "coord": [lon, lat]}]} where homes say where the person lived or was in each period (court, capital, see, battlefield the year of a battle). If a name is ambiguous across centuries (e.g. "Al-Mansur"), add "match": [fromYear, toYear].
- Place names in "places", "homes" and labels must be written in the output language (e.g. Catalan: Còrdova, Aquisgrà, Constantinoble, Tolosa).
- Keep each event compact so the whole JSON fits: "text" at most 20 words, at most 3 visuals, arrows only for real movements, "people" homes only for the periods that matter.
- Output ONLY the JSON, no comments, no markdown.

JSON FORMAT
{
  "title": "...", "subtitle": "...", "lang": "${lang}",
  "camera": {"center": [lon, lat], "zoom": 4, "pitch": 30},
  "realms": [{"id": "rome", "name": "Roman Republic", "color": "#b5452f"}],
  "initial": {"rome": ["r:ITA:Lazio"]},
  "people": [{"id": "hannibal", "name": "Hannibal", "aliases": [], "wiki": "Hannibal", "role": "...", "homes": [{"from": -221, "to": -219, "place": "Carthago Nova", "coord": [-0.986, 37.600]}]}],
  "events": [
    {"year": -218, "date": "Spring 218 BC", "title": "...", "text": "...", "narration": "...", "dateSource": "text", "sprite": "conquest",
     "keyword": {"q": "Hannibal", "type": "personatge"},
     "visuals": [{"q": "Hannibal", "type": "personatge"}, {"q": "Hannibal crossing the Alps", "type": "esdeveniment"}],
     "places": [{"name": "Carthago Nova", "coord": [-0.986, 37.600]}],
     "arrows": [{"kind": "army|fleet|migration|trade", "realm": "carthage", "label": "Hannibal", "path": [[-0.986, 37.6], [2.0, 42.4], [6.9, 45.2]]}],
     "territory": [{"realm": "rome", "add": ["p:-0.986,37.600"]}]}
  ]
}

REGIONS CATALOG (for "r:" selectors)
${catalog || '- (use "p:lon,lat" or "c:ISO3")'}

${blocks ? DOC_RULES : ''}${part ? partRules(part, known) : ''}
TEXT
"""
${blocks ? blocks.map((b, i) => `[${b.i ?? i}] ${b.text}`).join('\n') : text.trim()}
"""`;
}

const DOC_RULES = `DOCUMENTARY MODE — STRICT PARAGRAPH-BY-PARAGRAPH SYNCHRONIZATION (CRITICAL)
- The document below is split into numbered paragraphs [0], [1], [2], ... and will be read aloud verbatim from start to finish. The map, date, and characters on screen MUST match EXACTLY what is happening in EACH paragraph [n] as it is read.
- ONE-TO-ONE PARAGRAPH COVERAGE: For EVERY narrative paragraph [n], you MUST create at least 1 event with "block": n (exact paragraph index [n], in ascending order of n, NEVER chronological order if the text jumps in time). Do NOT skip narrative paragraphs and do NOT merge different paragraphs into one block number.
- For EACH paragraph [n], strictly identify from THAT paragraph's text:
  1. "block": exact integer n of the paragraph.
  2. "region": main historical region or country where paragraph [n] takes place (e.g. "Septimània / França", "Catalunya", "Pèrsia").
  3. "places" and "camera": the FIRST entry in "places" MUST be the EXACT main city or site where paragraph [n] happens (e.g. "Narbona", "Camps Catalàunics"), followed by EVERY other city, region, country, river, mountain range or site named in paragraph [n] (be exhaustive, e.g. "Bàctria", "Sogdiana", "Àsia Central", "Petra", "Xina"), each with accurate [lon, lat].
  4. "connected": array of directional connections in paragraph [n] (e.g. ["Pèrsia -> Narbona", "Narbona -> Roma"]). STRICT TEXT FIDELITY: EVERY city, region, or country in "connected" (and every secondary place in "places") MUST be EXPLICITLY mentioned in paragraph [n]'s text (exact name as written in the paragraph, e.g. if the paragraph mentions "Índia" and "Xina", list "Índia" and "Xina" — NEVER invent or substitute cities like "Taxila" or "Balkh" that do not appear in paragraph [n]!). Include ALL cities/countries mentioned in paragraph [n] that relate to the main place, and add prominent directional "arrows" with "path" ordered in the EXACT narrative direction [origin_coord, destination_coord]. DIRECTION IS CRITICAL: each arrow models a real movement (migration, exile, conquest, campaign, trade route, embassy, spread of an idea) and goes FROM where people/goods/armies leave TO where they arrive. Example: "a community left Jerusalem and settled near Narbonne" → "Jerusalem -> Narbona" and path [Jerusalem_coord, Narbona_coord], NEVER the reverse. Arrows should mainly connect the main place with the secondary places of paragraph [n].
  5. "year" and "date": the EXACT key year/date of what happens in paragraph [n]. If paragraph [n] states a date or century, use it and set "dateSource": "text". If paragraph [n] is undated general commentary/reflection/introduction without a specific historical date, still set a plausible contextual "year" for the map background AND set "hideYear": true so no misleading date is shown on screen.
  6. "who": array of MAIN person "id"s (from top-level "people") who act in paragraph [n] (e.g. ["attila", "aetius"]). "secondary": array of ALL other persons AND collective actors mentioned in paragraph [n]: peoples, communities, dynasties, orders, merchant networks (e.g. "radhanites", "huns blancs", "kidarites", "visigots", "templers"). Be exhaustive: every person and group named in paragraph [n] must be in "who" or "secondary"; a group that is the subject of the paragraph goes in "who" (add it to top-level "people" with "role": "group" and homes where it lived/acted).
  7. "sprite": exact event type for paragraph [n] (battle, siege, naval, conquest, foundation, crown, treaty, religion, migration, trade, death, marriage, culture, embassy, revolt, monument).
  8. "cue": copy EXACTLY 3-7 verbatim words from paragraph [n] that START with the word that triggers the scene (the name of its place, person or event, or the movement verb), e.g. "Narbona, on es van establir". The map scene, its image and its arrows appear at the exact moment the narrator says that first word. Also give "cueWord": that single trigger word exactly as written (e.g. "Narbona").
- NON-NARRATIVE PARAGRAPHS: the narrator must NOT read subtitles, section headings, image/plate captions, credits, sources, footnotes or bibliography. Add a top-level "silent": [n, ...] listing the indices of every such paragraph (create no events for them).
- If a long paragraph covers 2+ distinct places, dates, or movements, emit 2+ events with the SAME "block": n and distinct verbatim "cue" phrases from that paragraph.
- Because the narrator reads the paragraph verbatim, keep "text" to ONE short summary sentence (<= 18 words) and OMIT "narration".
- Territory changes apply cumulatively in narration order: only add/remove borders actually described in paragraph [n], never contradicting later events.
`;

function partRules(part, known) {
  const r = known?.realms?.length ? `\n- Reuse these realm ids (and colors) when the same realm appears: ${known.realms.map(x => `${x.id}=${x.name}`).join(', ')}.` : '';
  const p = known?.people?.length ? `\n- Reuse these person ids when the same person appears: ${known.people.map(x => x.id).join(', ')}.` : '';
  return `
LONG TEXT IN PARTS
- This is PART ${part.k} of ${part.K} of a longer text. Create events ONLY for the text below (keep the paragraph numbers as given). ${part.k > 1 ? 'Title, subtitle and "initial" were already set in part 1: you may leave them empty.' : ''}${r}${p}
`;
}

/** Repara errors habituals de JSON generats per IA (cometes dobles sense escapar dins strings, salts de línia crus, comes finals). */
function repairMalformedJSON(s) {
  let out = '';
  let inStr = false, esc = false;
  const n = s.length;
  for (let i = 0; i < n; i++) {
    const ch = s[i];
    if (inStr) {
      if (esc) { out += ch; esc = false; continue; }
      if (ch === '\\') { out += ch; esc = true; continue; }
      if (ch === '\n') { out += '\\n'; continue; }
      if (ch === '\r') { continue; }
      if (ch === '\t') { out += '\\t'; continue; }
      if (ch === '"') {
        // Comprova si aquesta cometa tanca realment el string (seguida de , } ] : o final)
        let j = i + 1;
        while (j < n && (s[j] === ' ' || s[j] === '\t' || s[j] === '\r' || s[j] === '\n')) j++;
        const next = j < n ? s[j] : '';
        if (next === ',' || next === '}' || next === ']' || next === ':' || next === '') {
          inStr = false;
          out += '"';
        } else {
          // Cometa interior sense escapar (p. ex. "el rei va dir "endavant""): escapa-la!
          out += '\\"';
        }
        continue;
      }
      out += ch;
    } else {
      if (ch === '"') inStr = true;
      out += ch;
    }
  }
  // Elimina comes finals abans de } o ] i corregeix comes que falten entre }{
  out = out.replace(/,\s*([}\]])/g, '$1').replace(/}\s*{/g, '},{');
  return out;
}

/** Interpreta la resposta enganxada (pot venir amb ```json … ``` i amb petits errors de sintaxi de la IA). */
export function parseStoryJSON(raw) {
  let s = raw.trim();
  const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fence) s = fence[1];
  const a = s.indexOf('{'), b = s.lastIndexOf('}');
  if (a < 0 || b < 0) throw new Error('No hi he trobat cap objecte JSON.');
  const slice = s.slice(a, b + 1);
  let obj;
  try {
    obj = JSON.parse(slice);
  } catch (e1) {
    try {
      obj = JSON.parse(repairMalformedJSON(slice));
    } catch {
      throw e1;
    }
  }
  if (!Array.isArray(obj.events)) throw new Error('El JSON no té la llista "events".');
  return obj;
}

function nearestCountry(coord) {
  let best = null, bd = Infinity;
  for (const p of geo.places) {
    const d = (p.coord[0] - coord[0]) ** 2 + (p.coord[1] - coord[1]) ** 2;
    if (d < bd) { bd = d; best = p.iso; }
  }
  return best;
}

void splitSentences;
