// Mode assistit (gratuït): es genera unes instruccions perquè l'usuari les enganxi al seu
// xat d'IA (Claude.ai, ChatGPT, Gemini… amb el seu compte),
// i després s'enganxa la resposta JSON a l'eina. No consumeix cap crèdit d'API.
import { geo } from '../geo.js';
import { localLookup } from './gazetteer.js';
import { splitSentences } from './extract.js';

const LANG_NAMES = { ca: 'Catalan', es: 'Spanish', en: 'English', fr: 'French', it: 'Italian', pt: 'Portuguese', de: 'German' };

export function buildPrompt(text, lang = 'ca', { blocks = null } = {}) {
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
- Extract as many significant events as can be shown on a map (battles, conquests, treaties, migrations, expeditions, foundations, border changes). Keep chronological order.
- Every event needs a year (negative for BC). If the text does not give a date, use your historical knowledge to supply the most accurate one and set "dateSource": "estimated" (use "text" when the text states it).
- Places: real coordinates [longitude, latitude] with 3 decimals. Use the place names as they appear in the text.
- AMBIGUOUS NAMES: many names exist in several countries (Granada, Córdoba, León, Valencia, Mérida, Toledo, Santiago, Cartagena, Barcelona…). Always choose the location consistent with the historical context and region of the text (e.g. a medieval European text means Granada in Spain, never Nicaragua). Never place an event on a continent the text is not talking about.
- If the text is an essay or argument rather than a chronicle, still extract the concrete, datable, locatable facts it mentions (births, marriages, battles, foundations, journeys, councils, coronations, treaties, migrations) and ignore abstract reasoning.
- Each event may have "camera": {"center": [lon,lat], "zoom": 3-8} framing its places and arrows (zoom 3 = a continent, 5 = a country, 7 = a region). The top-level "camera" must frame the area where the story starts.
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
- "visuals": 2-4 image searches that give a representative picture of the event, its main person, the place/landscape and the building or object involved. Each is {"q": "<exact Wikipedia article title or Wikimedia Commons search>", "type": "personatge|lloc|edifici|objecte|obra|esdeveniment"}. Prefer famous artworks, portraits, manuscripts, coins, monuments and photos of the actual site (e.g. {"q": "Battle of the Catalaunian Plains", "type": "esdeveniment"}, {"q": "Attila", "type": "personatge"}, {"q": "Aquileia Basilica", "type": "edifici"}).
- For places/landscapes ("lloc"), the image must be a painting or engraving that depicts that place in that era, or its most important temple/church/mosque of the time (e.g. {"q": "Temple of Jerusalem painting", "type": "lloc"}), never a modern photo of a city.
- "people": EVERY historical person named in the text (rulers, generals, saints, authors, popes, explorers…; not modern scholars). Each: {"id": "attila", "name": "<name as written in the text>", "aliases": ["<other spellings used in the text>"], "wiki": "<exact English Wikipedia title>", "role": "<short role, output language>", "homes": [{"from": year, "to": year, "place": "<place name, output language>", "coord": [lon, lat]}]} where homes say where the person lived or was in each period (court, capital, see, battlefield the year of a battle). If a name is ambiguous across centuries (e.g. "Al-Mansur"), add "match": [fromYear, toYear].
- Place names in "places", "homes" and labels must be written in the output language (e.g. Catalan: Còrdova, Aquisgrà, Constantinoble, Tolosa).
- Output ONLY the JSON, no comments, no markdown. If the text is very long, prioritise the 40-70 most significant events so the JSON stays complete.

JSON FORMAT
{
  "title": "...", "subtitle": "...", "lang": "${lang}",
  "camera": {"center": [lon, lat], "zoom": 4, "pitch": 30},
  "realms": [{"id": "rome", "name": "Roman Republic", "color": "#b5452f"}],
  "initial": {"rome": ["r:ITA:Lazio"]},
  "people": [{"id": "hannibal", "name": "Hannibal", "aliases": [], "wiki": "Hannibal", "role": "...", "homes": [{"from": -221, "to": -219, "place": "Carthago Nova", "coord": [-0.986, 37.600]}]}],
  "events": [
    {"year": -218, "date": "Spring 218 BC", "title": "...", "text": "...", "narration": "...", "dateSource": "text", "sprite": "conquest",
     "visuals": [{"q": "Hannibal", "type": "personatge"}, {"q": "Hannibal crossing the Alps", "type": "esdeveniment"}],
     "places": [{"name": "Carthago Nova", "coord": [-0.986, 37.600]}],
     "arrows": [{"kind": "army|fleet|migration|trade", "realm": "carthage", "label": "Hannibal", "path": [[-0.986, 37.6], [2.0, 42.4], [6.9, 45.2]]}],
     "territory": [{"realm": "rome", "add": ["p:-0.986,37.600"]}]}
  ]
}

REGIONS CATALOG (for "r:" selectors)
${catalog || '- (use "p:lon,lat" or "c:ISO3")'}

${blocks ? DOC_RULES : ''}
TEXT
"""
${blocks ? blocks.map((b, i) => `[${i}] ${b.text}`).join('\n') : text.trim()}
"""`;
}

const DOC_RULES = `DOCUMENTARY MODE (very important)
- The whole document will be read aloud paragraph by paragraph (each paragraph is numbered [n] below) and the map must accompany the narration from the first paragraph to the last, like a documentary film edit.
- Every event MUST have "block": the number n of the paragraph where the narration starts talking about it. List events in block order (narration order), NOT chronological order. Several events may share a block.
- Cover the whole document: create a new event every time the narration moves to another place, period, person or episode, typically one event every 1-2 paragraphs. Paragraphs of pure reasoning keep the previous map, or get an event that frames the place they discuss.
- Because the narrator reads the paragraph, "text" must be ONE short sentence and "narration" must be omitted.
- "cue": copy EXACTLY (3-8 words, verbatim from the paragraph) the words where the narrator starts describing the movement or change of the event; arrows and border changes will appear at that exact moment of the voice. Put it only on events with arrows or territory.
- If the text does not make clear the exact date, the precise location, or who a person is, look it up (use Google Search if available, otherwise your knowledge) and set "dateSource": "web" or "estimated".
- Territory changes apply cumulatively in narration order, so when the narration jumps back in time, only add the borders that are relevant at that moment and never contradict later events.
`;

/** Interpreta la resposta enganxada (pot venir amb ```json … ```). */
export function parseStoryJSON(raw) {
  let s = raw.trim();
  const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fence) s = fence[1];
  const a = s.indexOf('{'), b = s.lastIndexOf('}');
  if (a < 0 || b < 0) throw new Error('No hi he trobat cap objecte JSON.');
  const obj = JSON.parse(s.slice(a, b + 1));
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
