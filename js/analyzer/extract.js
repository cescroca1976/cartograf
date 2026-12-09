// Anàlisi automàtica i gratuïta d'un text històric (al navegador):
// frases → dates, llocs, actors, moviments i canvis territorials → història animable.
import { findDates, findRelative, formatDate } from './dates.js';
import { localLookup, territoryFor, norm } from './gazetteer.js';
import { lookup as wdLookup, online } from './wikidata.js';
import { seaRoute } from './searoute.js';
import { unitAt, unitNear } from '../geo.js';
import { PALETTE, slug } from '../story.js';
const d3 = window.d3;

// ---------- lèxic ----------
const RX = {
  conquer: /\b(conqu[ei]r\w*|conquest\w*|conquist\w*|pren(?:dre|gué|en|ia)?\b|va prendre|van prendre|prengueren|tom[aó]\w*|took|takes?|captur\w*|ocup\w*|occup\w*|annex\w*|anex\w*|incorpor\w*|sotm[eè]\w*|someti\w*|subdu\w*|s'apoder\w*|se apoder\w*|seiz\w*|s'empar\w*|rend[ei]\w*|surrender\w*|reconqu\w*|recuper\w*|recover\w*|her[eè]t\w*|hered\w*|inherit\w*|domin\w*|establ[ei]\w* (?:el )?(?:seu )?domini)/i,
  receive: /\b(?:cau(?:en)?|caigué|cayó|cae|fell|passa(?:ren)?|pass[aó]|passed|ced\w*|vend\w*|sold|lliur\w*|entreg\w*|handed)\s+(?:en mans d[e']\s*|en manos de\s+|to\s+(?:the\s+)?|a\s+(?:mans d[e']\s*)?|al\s+|als\s+|a la\s+)/i,
  lose: /\b(perd\w*|perdi\w*|lost|loses?|abandon\w*|evacu\w*|expulsa\w* de|expelled from)/i,
  move: /\b(marx\w*|march\w*|avan[cç]\w*|advanc\w*|naveg\w*|sail\w*|salp\w*|zarp\w*|desembarc\w*|land(?:ed|s)?\b|arrib\w*|lleg\w*|arriv\w*|enva\w*|invad\w*|invasi\w*|travess\w*|creu(?:ar|à|aren|en|a)\b|cruz\w*|cross\w*|torn(?:ar|à|aren|a)\b|volvi\w*|regres\w*|return\w*|fug\w*|huy\w*|fled|flee\w*|emigr\w*|migr\w*|exili\w*|deport\w*|expedici\w*|expedition|campanya|campaña|campaign|retir\w*|retreat\w*|dirig\w*|headed|mov(?:ed|es)|es desplaç\w*|se desplaz\w*|penetr\w*|entr[àaó]\b|entrar|entraren|entraron|entered|atac\w*|attack\w*|assalt\w*|asalt\w*|assault\w*|envi\w*|sent|despatch\w*|parti\w*|sortí\w*|left)\b/i,
  fleet: /\b(flota|flotes|armada|naus|naves|vaixells|barcos|galeres|galeras|galleys|fleet|ships|navy|esquadra|escuadra|squadron|naveg\w*|sail\w*|salp\w*|zarp\w*|desembarc\w*|landed|per mar|by sea|por mar)\b/i,
  migration: /\b(emigr\w*|migr\w*|exili\w*|deport\w*|refugi\w*|colons|colonos|colonists|settlers?|poblador\w*|repobl\w*|expuls\w*|expel\w*|diàspora|diaspora|pelegr\w*|peregr\w*|pilgrim\w*|famílies|familias|families|poble|pueblo|people|tribus|tribes)\b/i,
  trade: /\b(comer[cç]\w*|mercader\w*|mercanc\w*|merchandise|trade|traders?|caravan\w*|ruta comercial|trade route|espècies|especias|spices|seda|silk)\b/i,
  battle: /\b(batalla|battle|bataille|battaglia|combat\w*|enfrontament|enfrentamiento|clash|vèncer|venç\w*|vencé|vencer|derrot\w*|defeat\w*)\b/i,
  siege: /\b(setge|asedio|sitio|siege|siège|assedio)\b/i,
  treaty: /\b(tractat|tratado|treaty|traité|trattato|pau de|paz de|peace of|acord|acuerdo|agreement|capitulaci\w*|compromís|compromiso)\b/i,
  origin: /(?:\b(?:des de|desde|from|partint de|partiendo de|sortint de|saliendo de|salpà de|zarpó de|sailed from|left|de|del|d')\s*(?:la |el |l'|the )?)$/i,
  dest: /(?:\b(?:cap a|fins a|fins al|hacia|hasta|towards?|to|into|onto|en direcció a|en dirección a|rumb a|rumbo a|contra|against|sobre|a|al|en|at|in|on|arribà a|llegó a)\s*(?:la |el |l'|the )?)$/i,
};

const POLITY_RE = /\b(Regne|Comtat|Ducat|Marquesat|Principat|Imperi|Califat|Emirat|Sultanat|Corona|República|Senyoria|Reino|Condado|Ducado|Marquesado|Principado|Imperio|Califato|Emirato|Sultanato|Señorío|Kingdom|Empire|Caliphate|Emirate|Sultanate|Duchy|County|Republic|Principality|Khanate|Royaume|Comté|Duché|Regno|Impero|Ducato|Contea|Repubblica|Kanat|Kanato)\s+(?:(?:de|d'|del|dels|de la|de les|of(?: the)?|du|des|di|della|dei)\s*)?([A-ZÀ-ÖØ-Þ][\p{L}·'-]+(?:\s+(?:(?:de|d'|del|of)\s*)?[A-ZÀ-ÖØ-Þ][\p{L}·'-]+)*)/gu;
const POLITY_EN_RE = /\b([A-Z][\p{L}-]+)\s+(Empire|Kingdom|Caliphate|Sultanate|Republic|Khanate|Emirate|Dynasty)\b/gu;
const PEOPLES = {
  'romans|romanos|romains|romani': 'Roma', 'cartaginesos|cartagineses|carthaginians|carthaginois': 'Cartago', 'grecs|griegos|greeks': 'Grècia',
  'musulmans|musulmanes|muslims|moros|sarraïns|sarracenos|saracens|àrabs|árabes|arabs': 'Musulmans', 'almohades|almohads': 'Almohades', 'almoràvits|almorávides|almoravids': 'Almoràvits',
  'otomans|otomanos|ottomans|turcs|turcos|turks': 'Imperi Otomà', 'mongols|mongoles': 'Mongols', 'visigots|visigodos|visigoths': 'Visigots', 'francs|francos|franks': 'Francs',
  'normands|normandos|normans': 'Normands', 'vikings|víkings|vikingos': 'Vikings', 'castellans|castellanos|castilians': 'Castella', 'catalans|catalanes': 'Catalans', 'aragonesos|aragoneses': 'Aragó',
  'portuguesos|portugueses|portuguese': 'Portugal', 'francesos|franceses|french': 'França', 'anglesos|ingleses|english': 'Anglaterra', 'britànics|británicos|british': 'Gran Bretanya',
  'alemanys|alemanes|germans': 'Alemanya', 'russos|rusos|russians': 'Rússia', 'espanyols|españoles|spanish': 'Espanya', 'perses|persas|persians': 'Pèrsia', 'egipcis|egipcios|egyptians': 'Egipte',
  'bizantins|bizantinos|byzantines': 'Imperi Romà d\'Orient', 'croats|cruzados|crusaders': 'Croats', 'genovesos|genoveses|genoese': 'Gènova', 'venecians|venecianos|venetians': 'Venècia',
  'austríacs|austriacos|austrians': 'Àustria', 'prussians|prusianos': 'Prússia', 'suecs|suecos|swedes': 'Suècia', 'holandesos|holandeses|dutch': 'Països Baixos', 'huns|hunos': 'Huns',
  'gals|galos|gauls': 'Gàl·lia', 'ibers|íberos|iberians': 'Ibers', 'fenicis|fenicios|phoenicians': 'Fenícia', 'macedonis|macedonios|macedonians': 'Macedònia', 'asteques|aztecas|aztecs': 'Asteques', 'inques|incas': 'Inques',
};
const PEOPLE_RE = new RegExp(`\\b(${Object.keys(PEOPLES).join('|')})\\b`, 'gi');
const PEOPLE_MAP = {};
for (const [k, v] of Object.entries(PEOPLES)) for (const w of k.split('|')) PEOPLE_MAP[w] = v;

const STOP = new Set(('el la els les lo los las un una uns unes the a an en al als del dels de amb per però pero mentre quan llavors aleshores després despues después durant durante aquest aquesta aquell aquella aquells este esta ese esa aquel this that these those ' +
  'in on at after before during when while then however also but and or i y o tot todo també también així así ja ya no sí si yes it he she they we his her their seu seva seus seves su sus es era fou va van ' +
  'any año year anys años years segle siglo century rei rey king reina queen papa pope sant san saint santa emperador emperor comte conde count duc duque duke infant infante príncep príncipe prince ' +
  'gener febrer març abril maig juny juliol agost setembre octubre novembre desembre enero febrero marzo mayo junio julio septiembre noviembre diciembre january february march april may june july august september october november december').split(' '));

// ---------- utilitats de text ----------
export function splitSentences(text) {
  const prot = text
    .replace(/\b(a|d)\.\s?C\./g, m => m.replace(/\./g, '§'))
    .replace(/\b(St|Sta|Sr|Sra|Dr|Mr|Mrs|s|ss|c|ca|aprox|núm|pàg|vol|ed|etc|cf|vs)\./gi, m => m.replace('.', '§'))
    .replace(/\b([IVXLC]+)\.(?=\s+[a-zà-ú])/g, '$1§')
    .replace(/(\d)\.(\d)/g, '$1§$2');
  const out = [];
  for (const para of prot.split(/\n\s*\n/)) {
    const parts = para.replace(/\s+/g, ' ').match(/[^.!?…]+(?:[.!?…]+["»”')\]]*|$)/g) || [];
    parts.forEach((p, i) => { const s = p.replace(/§/g, '.').trim(); if (s.length > 2) out.push({ text: s, para: out.length && i === 0 }); });
  }
  return out;
}

const CAP = "[A-ZÀ-ÖØ-Þ][\\p{L}·'’-]*";
const CONN = "(?:de|del|dels|de la|de les|d'|d’|la|las|los|el|les|of|of the|the|di|da|du|des|della|dei|von|van|al-|el-|y)";
const NAME_RE = new RegExp(`(?:(?<=\\s|^|["«(“])|(?<=\\b[dDlL]['’]))${CAP}(?:\\s+${CONN}\\s*${CAP}|\\s+${CAP}|-${CAP})*`, 'gu');

const EVENT_PHRASE_RE = new RegExp(`\\b(batalla|setge|tractat|pau|conquesta|presa|batalla naval|battle|siege|treaty|peace|conquest|sitio|asedio|tratado|paz|conquista|toma|bataille|siège|traité|battaglia|assedio|trattato)\\s+(?:naval\\s+)?(?:de\\s+(?:la\\s+|les\\s+|las\\s+|los\\s+|l')?|d'|del\\s+|dels\\s+|of\\s+(?:the\\s+)?|di\\s+)(${CAP}(?:\\s+${CONN}\\s*${CAP}|\\s+${CAP})*)`, 'giu');

function properNouns(sentence) {
  const out = [];
  let m;
  // frases d'esdeveniment ("batalla de Cannes") es cerquen senceres, per no confondre-les amb el lloc homònim
  const consumed = [];
  EVENT_PHRASE_RE.lastIndex = 0;
  while ((m = EVENT_PHRASE_RE.exec(sentence))) {
    const inner = m[2];
    out.push({ name: m[0], index: m.index, atStart: false, single: false, stopFirst: false, eventPhrase: true, inner });
    consumed.push([m.index + m[0].length - inner.length, m.index + m[0].length]);
  }
  NAME_RE.lastIndex = 0;
  while ((m = NAME_RE.exec(sentence))) {
    let name = m[0].replace(/[’]/g, "'").replace(/['-]+$/, '');
    let idx = m.index;
    // treu articles inicials en majúscula
    const art = name.match(/^(El|La|Els|Les|Los|Las|The|Il|Le|L')\s*(?=\p{Lu})/u);
    if (art) { name = name.slice(art[0].length); idx += art[0].length; }
    const first = name.split(/\s+/)[0].toLowerCase();
    if (!name || STOP.has(name.toLowerCase()) || /^[IVXLC]+$/.test(name) || name.length < 3) continue;
    if (consumed.some(([a, b]) => idx >= a && idx < b)) continue;
    const atStart = sentence.slice(0, idx).trim().replace(/["«(“]$/, '') === '';
    out.push({ name, index: idx, atStart, single: !/\s/.test(name), stopFirst: STOP.has(first) });
  }
  return out;
}

function findPolities(sentence) {
  const out = [];
  let m;
  for (const re of [POLITY_RE, POLITY_EN_RE]) {
    re.lastIndex = 0;
    while ((m = re.exec(sentence))) out.push({ name: m[0].replace(/\s+(de|d'|of|del)$/, ''), index: m.index, kind: 'polity' });
  }
  PEOPLE_RE.lastIndex = 0;
  while ((m = PEOPLE_RE.exec(sentence))) {
    const w = m[1];
    const name = /^[A-Z]/.test(w) && /[a-z]/.test(w) && !/s$/.test(w.toLowerCase()) === false ? w : PEOPLE_MAP[w.toLowerCase()];
    out.push({ name: /^[A-Z]/.test(w) ? w : name, index: m.index, kind: 'polity', people: true });
  }
  return out;
}

// ---------- anàlisi principal ----------
/**
 * @param {string} text
 * @param {{lang?:string, online?:boolean, onProgress?:Function}} opts
 */
export async function analyzeText(text, { lang = 'ca', useWeb = true, onProgress = () => {} } = {}) {
  const log = [];
  const sentences = splitSentences(text);
  // títol: primera línia curta sense punt final
  const firstLine = text.trim().split('\n')[0].trim();
  let title = (firstLine.length < 90 && !/[.!?]$/.test(firstLine)) ? firstLine : '';
  if (title && sentences[0]?.text.startsWith(title)) sentences[0].text = sentences[0].text.slice(title.length).trim();

  onProgress(`${sentences.length} frases. Buscant dates i noms propis…`);
  const S = sentences.map(s => ({ ...s, dates: findDates(s.text), rel: findRelative(s.text), names: properNouns(s.text), polities: findPolities(s.text) }));

  // 1) resol noms propis: nomenclàtor local → Wikidata
  const uniq = new Map();
  for (const s of S) for (const n of s.names) {
    const key = norm(n.name);
    if (!uniq.has(key)) uniq.set(key, { name: n.name, onlyStart: true, count: 0, eventPhrase: n.eventPhrase, inner: n.inner });
    const u = uniq.get(key); u.count++;
    if (!n.atStart || !n.single || !n.stopFirst) u.onlyStart = u.onlyStart && n.atStart && n.single;
  }
  const ents = new Map();
  const polityNames = new Set(S.flatMap(s => s.polities.map(p => norm(p.name))));
  let done = 0;
  const todo = [...uniq.entries()];
  const worker = async () => {
    while (todo.length) {
      const [key, u] = todo.shift();
      let e = null;
      if (u.eventPhrase) {
        const w = useWeb ? await wdLookup(u.name, lang, { prefer: 'event' }) : null;
        if (w && w.kind === 'event' && (w.coord || w.date)) {
          e = { name: u.name, label: w.label, coord: w.coord, kind: 'event', date: w.date, end: w.end, labels: w.labels, wd: w.id, source: 'wikidata' };
        } else {
          const inner = localLookup(u.inner) || (useWeb ? await wdLookup(u.inner, lang) : null);
          if (inner?.coord) e = { name: u.inner, label: inner.label || u.inner, coord: inner.coord, kind: 'place', labels: inner.labels, source: inner.source || 'wikidata', sel: inner.sel, unit: inner.unit };
        }
        if (e) ents.set(key, e);
        done++;
        continue;
      }
      const loc = localLookup(u.name);
      if (loc) e = { ...loc };
      if (useWeb && (!e || e.kind === 'region') && !(u.onlyStart && u.count === 1 && !loc)) {
        const prefer = /^(batalla|battle|setge|siege|sitio|tractat|tratado|treaty|pau|paz|peace|conquesta|conquista|presa|toma)\b/i.test(u.name) ? 'event' : undefined;
        const w = await wdLookup(u.name, lang, { prefer });
        if (w && (w.coord || w.kind === 'human' || w.kind === 'polity' || w.kind === 'event')) {
          e = { name: u.name, label: w.label, coord: w.coord || e?.coord, kind: w.kind, date: w.date, end: w.end, labels: w.labels, wd: w.id, source: 'wikidata', sel: e?.sel, unit: e?.unit, polity: w.polity, alts: [...(w.alts || []).map(a => a.coord), ...(e?.alts || [])] };
        }
      }
      if (polityNames.has(key) && e) e.kind = e.kind === 'place' || e.kind === 'region' ? 'polity-place' : e.kind;
      if (e) ents.set(key, e);
      done++;
      if (done % 5 === 0) onProgress(`Identificant llocs i personatges… ${done}/${uniq.size}`);
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
  disambiguate(ents, uniq, log);
  if (useWeb && !online.ok) log.push('No s\'ha pogut consultar Wikidata (sense connexió?). S\'ha fet servir només el nomenclàtor local.');

  // 2) recorre les frases i agrupa en esdeveniments
  const realms = new Map();   // nom normalitzat -> {id,name,color}
  const realmFor = (name) => {
    const k = norm(name);
    if (!realms.has(k)) realms.set(k, { id: slug(name), name, color: PALETTE[realms.size % PALETTE.length] });
    return realms.get(k).id;
  };
  const personRealm = new Map();
  const lastPos = new Map();  // regne -> última posició coneguda
  const events = [];
  let cur = null, curYear = null, curRealm = null;

  S.forEach((s, si) => {
    const located = [];
    const people = [];
    const polities = [...s.polities];
    for (const n of s.names) {
      const e = ents.get(norm(n.name));
      if (!e) continue;
      if (e.kind === 'human') people.push({ ...n, e });
      else if (e.kind === 'polity') polities.push({ name: e.label || n.name, index: n.index, kind: 'polity' });
      if (e.coord && e.kind !== 'human') located.push({ ...n, e });
    }
    // dates
    let date = s.dates[0] || null;
    if (!date && s.rel != null && curYear != null) date = { year: curYear + s.rel, precision: 'year', relative: true };
    // esdeveniment conegut a Wikidata dins la frase
    const wdEvent = located.concat(s.names.map(n => ({ ...n, e: ents.get(norm(n.name)) })).filter(x => x.e)).find(x => x.e.kind === 'event' && x.e.date);
    if (!date && wdEvent) date = { ...wdEvent.e.date, fromWeb: true };

    const hasAction = RX.conquer.test(s.text) || RX.move.test(s.text) || RX.battle.test(s.text) || RX.siege.test(s.text) || RX.treaty.test(s.text) || RX.receive.test(s.text);
    const dkey = d => d ? `${d.year}|${d.month || ''}|${d.day || ''}` : '';
    const startNew = (date && (!cur || dkey(date) !== dkey(cur.date) || (hasAction && !date.relative && s.dates.length > 0) || (hasAction && cur.sentences.length >= 2))) || (!cur && (located.length || hasAction));

    if (startNew) {
      cur = { sentences: [], year: date?.year ?? null, date, places: [], arrows: [], territory: [], dateSource: date ? (date.fromWeb ? 'wikidata' : date.relative ? 'text' : 'text') : null, wdEvent: wdEvent?.e };
      events.push(cur);
      if (date) curYear = date.year;
    }
    if (!cur) return;
    cur.sentences.push(s.text);
    if (!cur.wdEvent && wdEvent) cur.wdEvent = wdEvent.e;

    // actor: primer estat o persona de la frase que no sigui complement ("va vèncer els romans")
    const OBJ = /(?:vèncer|venç\w*|venc\w*|vencé|vencer|derrot\w*|defeat\w*|beat|contra|against|atac\w*|attack\w*|assetj\w*|asedi\w*|besieg\w*|expuls\w*|expel\w*|a mans d\w*)\s+(?:a\s+|de nou\s+)?(?:els\s+|les\s+|los\s+|las\s+|the\s+|al\s+|a\s+|l')?$/i;
    const isObj = x => OBJ.test(s.text.slice(Math.max(0, x.index - 34), x.index));
    const actors = [...polities.map(p => ({ ...p, type: 'polity' })), ...people.map(p => ({ name: p.e.label || p.name, index: p.index, type: 'person', e: p.e }))]
      .sort((a, b) => a.index - b.index).map(x => ({ ...x, object: isObj(x) }));
    for (const p of polities) if (!isObj(p)) curRealm = curRealm || realmFor(p.name);
    let actorRealm = null;
    const a0 = actors.find(x => !x.object);
    if (a0?.type === 'polity') actorRealm = realmFor(a0.name);
    else if (a0?.type === 'person') {
      if (!personRealm.has(a0.name)) {
        const pol = polities.find(p => !isObj(p))?.name || a0.e?.polity;
        const de = /^[aeiouàèéíòóúh]/i.test(a0.name) ? "d'" : 'de ';
        personRealm.set(a0.name, realmFor(pol || (lang === 'en' ? `Forces of ${a0.name}` : lang === 'es' ? `Fuerzas de ${a0.name}` : `Forces ${de}${a0.name}`)));
      }
      actorRealm = personRealm.get(a0.name);
    }
    actorRealm ||= curRealm;
    if (actorRealm) curRealm = actorRealm;
    cur.actor ||= actorRealm;
    cur.actorName ||= a0?.name;

    // llocs i rols (origen / destinació)
    const roles = located.map(l => {
      const before = s.text.slice(Math.max(0, l.index - 26), l.index);
      return { ...l, role: RX.origin.test(before) && !/\b(batalla|setge|tractat|battle|siege|treaty|conquesta|conquista)\s+(de|d'|of)\s*$/i.test(before) ? 'origin' : RX.dest.test(before) ? 'dest' : 'other' };
    });
    for (const l of located) {
      const name = l.e.kind === 'event' ? (l.e.labels?.[lang] || l.name) : l.name;
      if (!cur.places.some(p => norm(p.name) === norm(name))) cur.places.push({ name, coord: l.e.coord, source: l.e.source });
    }

    // moviments
    const moving = RX.move.test(s.text);
    if (moving && roles.length) {
      const origins = roles.filter(r => r.role === 'origin');
      let dests = roles.filter(r => r.role === 'dest' || (r.role === 'other' && !origins.includes(r)));
      if (!dests.length) dests = roles.filter(r => !origins.includes(r));
      let from = origins[0]?.e.coord || (actorRealm && lastPos.get(actorRealm)) || null;
      if (!from && events.length > 1) { const prev = events[events.length - 2]; from = prev.places[prev.places.length - 1]?.coord; }
      const pts = [from, ...dests.map(d => d.e.coord)].filter(Boolean);
      const dedup = pts.filter((p, i) => i === 0 || d3.geoDistance(p, pts[i - 1]) > 0.004);
      if (dedup.length >= 2 && d3.geoDistance(dedup[0], dedup[dedup.length - 1]) < 1.2) {
        const kind = RX.fleet.test(s.text) ? 'fleet' : RX.migration.test(s.text) ? 'migration' : RX.trade.test(s.text) ? 'trade' : 'army';
        const arrow = { kind, realm: actorRealm || undefined, path: dedup };
        if (kind === 'fleet' || crossesSea(dedup)) {
          arrow.kind = kind === 'army' && crossesSea(dedup) ? 'fleet' : kind;
          const routed = routeBySea(dedup);
          if (routed) arrow.path = routed;
        }
        if (a0?.type === 'person') arrow.label = a0.name;
        cur.arrows.push(arrow);
        if (actorRealm) lastPos.set(actorRealm, dedup[dedup.length - 1]);
      }
    } else if (actorRealm && located.length && !(RX.battle.test(s.text) || RX.siege.test(s.text) || RX.conquer.test(s.text))) {
      lastPos.set(actorRealm, located[located.length - 1].e.coord);
    }

    // canvis territorials, clàusula a clàusula ("els romans van ocupar Gades i els cartaginesos van perdre Hispània")
    const clauses = splitClauses(s.text);
    const recvAny = RX.receive.test(s.text);
    for (const [c0, c1] of clauses) {
      const ctext = s.text.slice(c0, c1);
      const conq = RX.conquer.test(ctext), lose = RX.lose.test(ctext);
      const recv = ctext.match(RX.receive);
      if (!conq && !lose && !recv) continue;
      const inC = x => x.index >= c0 && x.index < c1;
      const cActors = actors.filter(inC);
      let receiver = cActors[0] ? (cActors[0].type === 'person' ? personRealm.get(cActors[0].name) || actorRealm : realmFor(cActors[0].name)) : actorRealm;
      let targets = roles.filter(r => inC(r) && r.role !== 'origin');
      if (recv) {
        const ri = c0 + recv.index;
        const pol = findPolities(s.text.slice(ri + recv[0].length, c1))[0] || actors.find(x => x.index > ri && x.index < c1);
        if (pol) receiver = pol.type === 'person' ? personRealm.get(pol.name) || realmFor(pol.name) : realmFor(pol.name);
        targets = roles.filter(r => inC(r) && r.index < ri && r.role !== 'origin');
      }
      const sels = new Set();
      for (const t of targets) {
        if (t.e.kind === 'event' || t.e.kind === 'polity-place') continue;
        const names = [t.name, t.e.label, ...Object.values(t.e.labels || {})].filter(Boolean);
        const sel = t.e.sel ? [].concat(t.e.sel) : territoryFor(names) || [unitNear(t.e.coord)].filter(Boolean);
        sel.forEach(x => sels.add(x));
      }
      if (!sels.size || !receiver) continue;
      if (conq || recv) { cur.territory.push({ realm: receiver, add: [...sels] }); cur.targetName ||= targets[0]?.name; }
      else if (lose) cur.territory.push({ realm: receiver, remove: [...sels] });
    }


    // batalles i setges sense moviment explícit: fletxa des de l'última posició de l'actor
    if (!moving && actorRealm && (RX.battle.test(s.text) || RX.siege.test(s.text) || RX.conquer.test(s.text))) {
      const target = located.find(l => l.e.kind === 'event') || located[0];
      const from = lastPos.get(actorRealm);
      if (target && from && d3.geoDistance(from, target.e.coord) > 0.006 && d3.geoDistance(from, target.e.coord) < 0.6) {
        const sea = crossesSea([from, target.e.coord]);
        const path = sea ? routeBySea([from, target.e.coord]) || [from, target.e.coord] : [from, target.e.coord];
        cur.arrows.push({ kind: sea ? 'fleet' : 'army', realm: actorRealm, path, label: a0?.type === 'person' ? a0.name : undefined });
      }
      if (target) lastPos.set(actorRealm, target.e.coord);
    }
    cur.kindHint ||= RX.battle.test(s.text) ? 'battle' : RX.siege.test(s.text) ? 'siege' : RX.treaty.test(s.text) ? 'treaty' : (RX.conquer.test(s.text) || recvAny) ? 'conquer' : moving ? 'move' : null;
    void si;
  });

  // 3) dates que falten: Wikidata, o interpolació entre veïns
  for (let i = 0; i < events.length; i++) {
    const e = events[i];
    if (e.year != null) continue;
    if (e.wdEvent?.date) { e.year = e.wdEvent.date.year; e.date = e.wdEvent.date; e.dateSource = 'wikidata'; continue; }
    const prev = events.slice(0, i).reverse().find(x => x.year != null);
    const next = events.slice(i + 1).find(x => x.year != null);
    e.year = prev ? prev.year : next ? next.year : 0;
    e.dateSource = 'estimated';
  }
  const kept = events.filter(e => e.places.length || e.arrows.length || e.territory.length);

  // 4) títols i format final
  const T = TITLES[lang] || TITLES.ca;
  const outEvents = kept.map((e, i) => {
    const text = e.sentences.join(' ');
    const main = e.targetName || e.places.find(p => p.coord)?.name;
    const dest = e.arrows[0] ? nearestName(e.places, e.arrows[0].path[e.arrows[0].path.length - 1]) : null;
    let title = '';
    const lit = text.match(/\b((?:[Bb]atalla|[Bb]attle|[Ss]etge|[Ss]iege|[Ss]itio|[Tt]ractat|[Tt]ratado|[Tt]reaty|[Pp]au|[Pp]az|[Pp]eace|[Cc]onquesta|[Cc]onquista)\s+(?:de\s+(?:la\s+|les\s+|las\s+|los\s+)?|d'|del\s+|of\s+(?:the\s+)?)[A-ZÀ-Ý][\p{L}'·-]+(?:\s+(?:de|del|d')?\s*[A-ZÀ-Ý][\p{L}'·-]+)*)/u);
    if (e.wdEvent) title = e.wdEvent.labels?.[lang] || e.wdEvent.label;
    else if (lit) title = lit[1][0].toUpperCase() + lit[1].slice(1);
    else if (e.kindHint === 'conquer' && main) title = T.conquer(main);
    else if (e.kindHint === 'battle' && main) title = T.battle(main);
    else if (e.kindHint === 'siege' && main) title = T.siege(main);
    else if (e.kindHint === 'move' && (dest || main)) title = T.move(dest || main);
    else title = shortTitle(e.sentences[0]);
    return {
      id: 'e' + (i + 1), year: fracYear(e), date: e.date ? formatDate(e.date, lang) : String(e.year),
      title, text, places: e.places.slice(0, 6), arrows: e.arrows, territory: e.territory, dateSource: e.dateSource,
    };
  });

  const story = {
    title: title || (lang === 'en' ? 'Untitled story' : lang === 'es' ? 'Historia sin título' : 'Història sense títol'),
    subtitle: outEvents.length ? `${outEvents[0].date} – ${outEvents[outEvents.length - 1].date}` : '',
    lang, realms: [...realms.values()], initial: {}, events: outEvents, generatedBy: 'auto',
  };
  const stats = {
    sentences: S.length, events: outEvents.length, places: new Set(outEvents.flatMap(e => e.places.map(p => p.name))).size,
    arrows: outEvents.reduce((a, e) => a + e.arrows.length, 0), webDates: outEvents.filter(e => e.dateSource === 'wikidata').length,
    estimated: outEvents.filter(e => e.dateSource === 'estimated').length, territory: outEvents.filter(e => e.territory.length).length,
  };
  return { story, stats, log };
}

const TITLES = {
  ca: { conquer: p => `Conquesta de ${p}`, battle: p => `Batalla de ${p}`, siege: p => `Setge de ${p}`, move: p => `Expedició a ${p}` },
  es: { conquer: p => `Conquista de ${p}`, battle: p => `Batalla de ${p}`, siege: p => `Asedio de ${p}`, move: p => `Expedición a ${p}` },
  en: { conquer: p => `Conquest of ${p}`, battle: p => `Battle of ${p}`, siege: p => `Siege of ${p}`, move: p => `Expedition to ${p}` },
};

function splitClauses(text) {
  const re = /;|,\s+(?:i|y|and|mentre|mientras|while|però|pero|but)\s+|\s+(?:i|y|and)\s+(?=(?:els|les|el|la|l'|los|las|the)\s+\p{L})/giu;
  const out = []; let last = 0, m;
  while ((m = re.exec(text))) { out.push([last, m.index]); last = m.index + m[0].length; }
  out.push([last, text.length]);
  return out;
}

/**
 * Desambiguació geogràfica: els noms homònims (Granada, Còrdova, León, València…) es resolen
 * cap al candidat més proper al centre de gravetat dels llocs no ambigus del text, i es descarten
 * els llocs aïllats molt lluny de tota l'acció.
 */
function disambiguate(ents, uniq, log) {
  const located = [...ents.entries()].filter(([, e]) => e.coord && e.kind !== 'human');
  if (located.length < 2) return;
  const median = pts => {
    const xs = pts.map(p => p[0]).sort((a, b) => a - b), ys = pts.map(p => p[1]).sort((a, b) => a - b);
    return [xs[xs.length >> 1], ys[ys.length >> 1]];
  };
  const sure = located.filter(([, e]) => !(e.alts?.length > 1)).map(([, e]) => e.coord);
  let center = median(sure.length >= 2 ? sure : located.map(([, e]) => e.coord));
  for (let pass = 0; pass < 2; pass++) {
    for (const [, e] of located) {
      if (!(e.alts?.length > 1)) continue;
      let best = e.coord, bd = d3.geoDistance(e.coord, center);
      for (const c of e.alts) { const d = d3.geoDistance(c, center); if (d < bd) { bd = d; best = c; } }
      e.coord = best;
    }
    center = median(located.map(([, e]) => e.coord));
  }
  // llocs molt allunyats (>3.500 km) de l'acció principal, esmentats un sol cop: fora
  const dists = located.map(([, e]) => d3.geoDistance(e.coord, center)).sort((a, b) => a - b);
  const typical = dists[Math.floor(dists.length * 0.75)] || 0;
  const limit = Math.max(0.55, typical * 3);
  for (const [k, e] of located) {
    if (located.length >= 4 && d3.geoDistance(e.coord, center) > limit && (uniq.get(k)?.count || 1) <= 1) {
      ents.delete(k);
      log.push(`He descartat «${e.name}» perquè queda molt lluny de la resta de llocs del text (potser és un homònim).`);
    }
  }
}

function fracYear(e) {
  const d = e.date;
  if (!d || d.year !== e.year || !d.month) return e.year;
  return Math.round((e.year + (d.month - 1) / 12 + ((d.day || 1) - 1) / 365) * 1000) / 1000;
}

function shortTitle(s) {
  const clean = s.replace(/^(?:l'any|el año|in|en|el)\s+\d+[,]?\s*/i, '').replace(/^\d+[,]?\s*/, '');
  const w = clean.split(/\s+/);
  const t = w.slice(0, 7).join(' ').replace(/[,;:.]+$/, '');
  return (t[0]?.toUpperCase() || '') + t.slice(1) + (w.length > 7 ? '…' : '');
}

function nearestName(places, c) {
  let best = null, bd = Infinity;
  for (const p of places) if (p.coord) { const d = d3.geoDistance(p.coord, c); if (d < bd) { bd = d; best = p.name; } }
  return best;
}

function crossesSea(path) {
  // moviment per mar si la major part del traçat recte cau fora de terra
  let sea = 0, tot = 0;
  for (let i = 0; i < path.length - 1; i++) {
    if (d3.geoDistance(path[i], path[i + 1]) < 0.01) continue;
    const it = d3.geoInterpolate(path[i], path[i + 1]);
    for (let k = 1; k < 10; k++) { tot++; if (!unitAt(it(k / 10))) sea++; }
  }
  return tot > 0 && sea / tot > 0.6;
}

function routeBySea(path) {
  const out = [path[0]];
  for (let i = 0; i < path.length - 1; i++) {
    const r = seaRoute(path[i], path[i + 1]);
    if (!r) out.push(path[i + 1]); else out.push(...r.slice(1));
  }
  return out;
}
