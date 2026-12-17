// Fitxa de cada paràgraf (la que surt a la dreta del text, botó «Text»): regió, ciutat o paratge principal,
// tipus d'esdeveniment, personatges, any i llocs vinculats amb fletxes direccionals (Origen -> Destí).
// La fitxa és l'ÚNICA font del que es representa al mapa per a aquell paràgraf: llocs, figures de
// personatges, fletxes de moviment i cerques d'imatges. applyFitxes() la bolca sobre els esdeveniments.
import { peopleIn, formatYear } from './story.js';
import { localLookup } from './analyzer/gazetteer.js';
import { seaRoute } from './analyzer/searoute.js';

export const fold = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[’`´]/g, "'").replace(/l·l/g, 'l.l').replace(/\s+/g, ' ');
const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const near = (a, b, d = 0.35) => Array.isArray(a) && Array.isArray(b) && Math.abs(a[0] - b[0]) < d && Math.abs(a[1] - b[1]) < d;

// ---------- direcció dels moviments a partir del text ----------
// Marques d'ORIGEN (porten «de»): «des de X», «procedents de X», «exiliats de Palestina», «van fugir de X», «from X»…
const ORIGIN_MARK = /\b(?:des|desde|procedents?|provinents?|originari[ae]?s?|vinguts?|vingudes?|arribats?|arribades?|exiliats?|exiliades?|expulsats?|expulsades?|emigrats?|emigrades?|fugitius?|fugitives?|fugits?|desterrats?|deportats?|sortir|sortiren|sortint|surt|surten|fugir|fugiren|fugint|fuig|fugen|marxar|marxaren|marxant|marxa|marxen|partir|partiren|partint|venien|venia|vingueren|venir|emigrar|emigraren|expulsio|expulsar|expulsats|exili|exode|salpar|salparen|retirar-se|provenien|provenia) (?:de |d'|del |dels )|\b(?:abandon\w*|deixa\w*) |\b(?:from|out of|left|fled|leaving) /g;
// Marques de DESTÍ: «cap a X», «fins a X», «es van establir a X», «van arribar a X», «va conquerir X», «to X»…
const DEST_MARK = /\b(?:cap (?:a|al|als)(?! l'any|l'any| any| el segle| al segle| principis| finals| mitjans)|fins (?:a|al|als)(?! l'any| el segle| al segle| avui)|vers|envers|en direccio a|rumb a|cami de|arrib\w*|establ\w*|s'establ\w*|instal\.l\w*|s'instal\.l\w*|emigr\w* (?:a|al|cap)|refugi\w*|exili\w* (?:a|al|cap)|trasllad\w*|retir\w* (?:a|cap)|replega\w*|dirigi\w*|torn\w* (?:a|al|cap)|anar|anaren|viatj\w*|naveg\w*|envi\w* (?:a|al|cap)|port\w* (?:a|al|cap|fins)|expandi\w*|esten\w*|estengu\w*|penetr\w*|entr\w* (?:a|al|en)|desembarc\w*|conquer(?:ir|eix|eixen|iren|ia|ien|it|ida|its|ides|int|ís)|conquist(?:ar|a|aren|at|ada|ats)|ocup\w*|envai\w*|invadi\w*|invasio|assetj\w*|setge|atac\w*|saquej\w*|coloni\w*|repobl\w*|expedici\w*|campany\w*|croad\w*|to|towards|toward|into|reached|invaded|conquered|settled|arrived)\b/g;
const LIST_GLUE = /^\s*(?:\([^)]*\)\s*)?(?:,|\bi\b|\by\b|\band\b|\bo\b)\s*(?:(?:a|al|als|de|d'|del|dels|en|fins a|cap a)\s*)?(?:(?:el|la|els|les)\s+|l')?$/;

/** Posicions (dins del text plegat F) on surt el nom n. */
function occurrences(F, name) {
  const n = fold(name).replace(/^(?:el|la|els|les|l')\s*/, '');
  if (n.length < 2) return [];
  const re = new RegExp(`(?<![\\p{L}\\p{N}])${esc(n)}(?![\\p{L}\\p{N}])`, 'gu');
  return [...F.matchAll(re)].map(m => ({ i: m.index, end: m.index + m[0].length }));
}
const lastEnd = (re, s) => { let e = -1; for (const m of s.matchAll(re)) e = Math.max(e, m.index + m[0].length); return e; };

/**
 * Paper de cada lloc en el text: 'from' (origen), 'to' (destí) o null, amb la frase i la posició on surt.
 * Una marca només compta per al primer lloc que ve darrere seu (les enumeracions hereten el paper).
 * names: [{name}] ; retorna Map(name -> [{role, sent, i}]).
 */
export function placeRoles(text, names) {
  const F = fold(text);
  const sents = []; { let last = 0; for (const m of F.matchAll(/[.!?;:]+\s+/g)) { sents.push([last, m.index]); last = m.index + m[0].length; } sents.push([last, F.length]); }
  const sentOf = i => Math.max(0, sents.findIndex(([a, b]) => i >= a && i <= b));
  const hits = [];
  for (const nm of names) for (const o of occurrences(F, nm.name)) hits.push({ name: nm.name, ...o, sent: sentOf(o.i) });
  hits.sort((a, b) => a.i - b.i || b.end - a.end);
  // noms dins d'un altre de més llarg («Jerusalem» dins «Regne de Jerusalem») no compten dues vegades
  const kept = hits.filter((h, k) => !hits.some((o, j) => j !== k && o.i <= h.i && o.end >= h.end && (o.end - o.i) > (h.end - h.i)));
  // incisos («(Tarragona)», «—on alguns arqueòlegs…—»): no trenquen una enumeració de destins
  const asides = [...F.matchAll(/\([^)]*\)|—[^—]*—|–[^–]*–/g)].map(m => [m.index, m.index + m[0].length]);
  const inAside = i => asides.some(([a, b]) => i > a && i < b);
  const noAsides = g => g.replace(/\([^)]*\)|—[^—]*—|–[^–]*–/g, ' ').replace(/\s+/g, ' ');
  kept.forEach(h => { h.aside = inAside(h.i); });
  const out = new Map();
  const rec = h => out.get(h.name)?.find(r => r.i === h.i);
  kept.forEach((h, k) => {
    let prev = null;
    for (let j = k - 1; j >= 0; j--) { const p = kept[j]; if (p.sent !== h.sent) break; if (!p.aside || h.aside) { prev = p; break; } }
    const s0 = Math.max(sents[h.sent][0], prev ? prev.end : 0, h.i - 120);
    const pre = F.slice(s0, h.i);
    // la marca d'origen ha d'anar just davant del nom («des de X», «exiliats de la ciutat de X»);
    // la de destí pot ser un verb de moviment una mica abans («es van establir prop de les valls del X»)
    let o = lastEnd(ORIGIN_MARK, pre); if (o >= 0 && pre.length - o > 28) o = -1;
    // un verb de moviment llunyà només compta si el nom va introduït per «a / al / en / prop de…» (enumeració de destins)
    const loc = /(?:\ba|\bal|\bals|\ben|prop de|vora)\s+(?:(?:el|la|els|les)\s+|l')?$/.test(pre);
    let d = lastEnd(DEST_MARK, pre); if (d >= 0 && pre.length - d > (loc ? 110 : 55)) d = -1;
    let role = o < 0 && d < 0 ? null : o >= d ? 'from' : 'to', listOf = null;
    if (!role && prev) {
      const raw = F.slice(prev.end, h.i), glue = noAsides(raw);
      const prevRec = rec(prev);
      const preDe = /\b(?:de|des de|d'|del|dels|from)\s*(?:(?:el|la|els|les)\s+|l')?$/.test(F.slice(Math.max(0, prev.i - 12), prev.i));
      if (/^\s*(?:a|al|als|fins\s+a|fins\s+al|cap\s+a|cap\s+al|to)\s+(?:(?:el|la|els|les)\s+|l')?$/.test(glue) && preDe) {
        role = 'to';   // «de X a Y»
        if (prevRec) prevRec.role = 'from';
      } else if (h.aside && /^\s*\(\s*$/.test(raw) && prevRec?.role) {
        role = prevRec.role; listOf = prevRec.listOf ?? prevRec;   // nom alternatiu entre parèntesis: «Tàrraco (Tarragona)»
      } else if (prevRec?.role && (LIST_GLUE.test(glue) || (/^\s*(?:,|\bi\b|\bo\b|\by\b)/.test(glue) && glue.length < 120 && !ORIGIN_MARK.test(glue)))) {
        role = prevRec.role; listOf = prevRec.listOf ?? prevRec;   // enumeració («al Caire, a Tàrraco…, i al llarg del Roine i el Rin»)
      }
      ORIGIN_MARK.lastIndex = 0;
    }
    if (!out.has(h.name)) out.set(h.name, []);
    out.get(h.name).push({ role, sent: h.sent, i: h.i, name: h.name, ...(listOf ? { listOf } : {}) });
  });
  return out;
}

const ROLE_OF = list => { if (!list?.length) return null; const f = list.filter(r => r.role === 'from').length, t = list.filter(r => r.role === 'to').length; return f > t ? 'from' : t > f ? 'to' : (list.find(r => r.role)?.role || null); };

/** Tipus de fletxa segons el text del paràgraf i el tipus d'esdeveniment. */
export function arrowKindFor(text, sprite) {
  const F = fold(text);
  if (sprite === 'naval' || /\b(vaixell|naus?\b|flota|navega|naval|armada|salpa|desembarc|fleet|ship|sail)/.test(F)) return 'fleet';
  if (sprite === 'migration' || /\b(exili|exiliat|emigr|immigr|diaspora|refugi|fugi|expuls|desterr|deport|s'establi|es van establir|poblament|repobla|comunitat)/.test(F)) return 'migration';
  if (sprite === 'trade' || /\b(comer|mercad|ruta|caravana|perles|seda|espec|trade|merchant)/.test(F)) return 'trade';
  if (/\b(conquer|conquista|exercit|campany|invas|envai|atac|setge|assetj|batalla|croad|host|army|invad)/.test(F) || ['battle', 'siege', 'conquest', 'revolt'].includes(sprite)) return 'army';
  return 'migration';
}

// noms compostos que comencen amb un genèric: la part final és el lloc
const GENERIC = /^(?:Imperi|Regne|Ducat|Comtat|Vescomtat|Marquesat|Principat|Califat|Emirat|Khaganat|Sultanat|Senyoria|República|Ruta|Camí|Vall|Riu|Mar|Golf|Serra|Muntanyes|Illa|Illes|Província|Diòcesi|Bisbat|Arquebisbat|Corona|Casa|Terres|Costa|Península)\b/u;
// distància en graus de cercle màxim
const gdeg = (a, b) => { const r = Math.PI / 180; const x = Math.sin((b[1] - a[1]) * r / 2) ** 2 + Math.cos(a[1] * r) * Math.cos(b[1] * r) * Math.sin((b[0] - a[0]) * r / 2) ** 2; return 2 * Math.asin(Math.min(1, Math.sqrt(x))) / r; };
/** El punt és dins l'àmbit geogràfic de la història? (descarta homònims llunyans: «Temple» de Texas, «Augusta» dels EUA) */
export function inReach(story, c) {
  if (!Array.isArray(c)) return false;
  const pts = (story.events || []).flatMap(e => (e.places || []).map(p => p.coord)).filter(Array.isArray);
  if (pts.length < 2) return true;
  return pts.some(p => gdeg(p, c) < 35);
}

/** Nomenclàtor local provant també l'article: «Caire» → «El Caire», «Haia» → «La Haia». */
function lookupArt(n) {
  for (const v of [n, 'El ' + n, 'La ' + n, "L'" + n, 'Els ' + n, 'Les ' + n]) { const r = localLookup(v); if (r?.coord) return r; }
  return null;
}

// ---------- coordenades ----------
const partsOf = n => [n, ...String(n).split(/\s*[\/,]\s*|\s+\(|\)/).map(x => x.trim()).filter(x => x.length > 2)];
/**
 * Coordenada d'un nom: llocs de la història → nomenclàtor local → story.geo (cercat a Wikidata/Viquipèdia).
 * Prova també les parts d'un nom compost («Mísia/Il·líria», «Tàrraco (Tarragona)»).
 */
export function geoCoord(story, n, known = null) {
  if (!n) return null;
  for (const part of partsOf(n)) {
    const k = fold(part);
    let c = known?.get(k);
    if (!c) for (const e of story.events || []) { const p = (e.places || []).find(p => Array.isArray(p.coord) && fold(p.name.split(',')[0]) === k); if (p) { c = p.coord; break; } }
    c ||= story.geo?.[k] || lookupArt(part)?.coord;
    if (Array.isArray(c)) return [...c];
  }
  return null;
}

/**
 * Noms propis dels paràgrafs que no són personatges ni llocs coneguts (p. ex. «Bàctria», «Sogdiana», «Karso»):
 * candidats a lloc que es comproven a Wikidata. Retorna [{name}] sense els ja comprovats (story.geo).
 */
export function unknownPlaceCandidates(story) {
  const pn = new Set((story.people || []).flatMap(p => [p.name, ...(p.aliases || [])]).filter(Boolean).flatMap(n => [fold(n), ...fold(n).split(' ')]));
  const out = new Map();
  for (const bl of story.doc?.blocks || []) {
    if (bl.k === 'h') continue;
    const re = /(?<=[\s«"(—–,;:]|[ldLD]['’])(\p{Lu}[\p{Ll}·'’-]{2,}(?:\s+(?:de\s+|del\s+|d'|la\s+|les\s+|el\s+)?\p{Lu}[\p{Ll}·'’-]+){0,2})/gu;
    for (const m of bl.text.matchAll(re)) {
      const before = bl.text.slice(Math.max(0, m.index - 3), m.index);
      if (/[.!?:]\s*$/.test(before) || /^\s*$/.test(bl.text.slice(0, m.index))) continue;   // inici de frase
      for (const cand of [m[1], ...(GENERIC.test(m[1]) ? m[1].split(/\s+|(?<=[ldLD])['’]/).slice(1).filter(w => /^\p{Lu}/u.test(w) && w.length > 3) : [])]) {
        const k = fold(cand);
        if (k.length < 4 || pn.has(k) || out.has(k) || k in (story.geo || {})) continue;
        if (okPlace(lookupArt(cand))) continue;
        out.set(k, { name: cand });
      }
    }
  }
  return [...out.values()];
}

/** Noms de les fitxes que encara no tenen coordenada (per buscar-los a internet). */
export function missingPlaces(story) {
  const out = new Set();
  const blocks = story.doc?.blocks || [];
  blocks.forEach((bl, b) => {
    if (bl.k === 'h') return;
    const f = fitxaFor(story, b); if (!f) return;
    const names = [f.city, f.region, ...parseConn(f.conn).flatMap(r => r.split(/\s*(?:->|→|<-|←)\s*/))].map(x => (x || '').trim()).filter(Boolean);
    for (const n of names) if (!geoCoord(story, n) && story.geo?.[fold(n)] !== null) out.add(n);
  });
  return [...out];
}

// ---------- llocs del text ----------
function okPlace(v) { return v?.coord && (v.rank === 0 || v.sel || (v.kind === 'place' && v.rank <= 7) || (v.kind === 'region' && v.rank <= 50)); }

/** Llocs del nomenclàtor que s'anomenen al text, en l'ordre en què surten. */
export function textPlaces(story, text) {
  const pnames = new Set((story.people || []).flatMap(p => [p.name, ...(p.aliases || [])]).filter(Boolean).map(fold));
  const skip = new Set([...pnames, ...(story.realms || []).map(r => fold(r.name))]);
  const found = [], seen = new Set();
  const re = /(?:^|[\s«"(—–,;:]|[ldLD]['’])(\p{Lu}[\p{Ll}·'’-]+(?:\s+(?:de\s+|del\s+|d'|la\s+|les\s+|el\s+|els\s+)?\p{Lu}[\p{Ll}·'’-]+){0,2})/gu;
  for (const m of text.matchAll(re)) {
    const cand = m[1].trim();
    const tryName = c => {
      const cf = fold(c);
      if (cf.length < 3 || seen.has(cf) || skip.has(cf) || [...pnames].some(s => s.length > 3 && s.includes(cf) && cf.length > 4)) return false;
      const v = lookupArt(c);
      if (!okPlace(v) && !(story.geo?.[cf]) ) return false;
      seen.add(cf); found.push(c); return true;
    };
    if (tryName(cand)) continue;
    // «Imperi Sassànida de Pèrsia» → també «Pèrsia»; «Ducat de Borgonya» → «Borgonya»
    // «Imperi Sassànida de Pèrsia» → «Pèrsia», «Ruta d'Aràbia» → «Aràbia»; però «Sant Pere de Rodes» no és Rodes
    // ni «Temple de Jerusalem» és un lloc anomenat «Temple»: només es parteixen els noms que comencen amb un genèric
    if (GENERIC.test(cand)) for (const w of cand.split(/\s+|(?<=[ldLD])['’]/).slice(1).filter(w => /^\p{Lu}/u.test(w))) tryName(w);
  }
  return found;
}

// ---------- grups i comunitats (pobles, dinasties, ordes, minories…) ----------
// En català s'escriuen en minúscula: es reconeixen per una llista i pel sufix (-ites, -ides…) darrere d'un article.
const GROUPS = ('huns blancs|huns|escites|sàrmates|alans|gots|visigots|ostrogots|vàndals|sueus|francs|burgundis|longobards|merovingis|carolingis|capets|omeies|abbàssides|fatimites|almoràvits|almohades|nassarites|' +
  'radhanites|kidarites|heftalites|sassànides|aquemènides|parts|medes|assiris|babilonis|hitites|fenicis|cartaginesos|ibers|celtes|celtibers|gals|saxons|anglosaxons|normands|vikings|' +
  'khàzars|magiars|búlgars|eslaus|àvars|mongols|tàrtars|göktürks|seljúcides|otomans|berbers|amazics|sarraïns|mossàrabs|mudèjars|moriscos|sefardites|asquenazites|levites|samaritans|esenis|fariseus|' +
  'càtars|albigesos|templers|hospitalers|croats|almogàvers|desposyni|nestorians|arrians|zoroastrians|maniqueus|mags|exiliarques|califes|emirs|druides|bàrbars|pagesos de remença|remences|' +
  'jueus|cristians|musulmans|romans|grecs|àrabs|perses|turcs|egipcis|hebreus|israelites|catalans|castellans|aragonesos|occitans|genovesos|venecians|pisans|bizantins|armenis|georgians|sirians|etíops').split('|');
// gentilicis que també fan d'adjectiu («comerciants jueus»): només compten amb article davant («els jueus»)
const ADJ = new Set('jueus cristians musulmans romans grecs àrabs perses turcs egipcis hebreus catalans castellans aragonesos occitans genovesos venecians pisans bizantins armenis georgians sirians etíops asquenazites sefardites parts mags califes emirs'.split(' '));
const ARTICLE = "(?:els|les|dels|de les|als|a les|pels|per les|uns|unes|aquests|aquestes|tots els)\\s+";
const capFirst = x => x.charAt(0).toUpperCase() + x.slice(1);

/** Grups i comunitats que surten al text, tal com hi surten (en majúscula inicial), amb el nombre de mencions. */
export function textGroups(text) {
  const F = ' ' + fold(text) + ' ';
  const found = new Map();
  const add = (name, n = 1) => { const k = fold(name); const cur = found.get(k); if (cur) cur.n += n; else found.set(k, { name: capFirst(name), n }); };
  const taken = [];
  for (const g of GROUPS.slice().sort((a, b) => b.length - a.length)) {
    const gf = fold(g);
    const re = new RegExp(`(${ARTICLE})?(?<![\\p{L}])${esc(gf)}(?![\\p{L}])`, 'gu');
    let n = 0;
    for (const m of F.matchAll(re)) {
      const i = m.index + (m[1]?.length || 0);
      if (taken.some(([a, b]) => i < b && i + gf.length > a)) continue;
      if (ADJ.has(g) && !m[1] && !/(?:,|\bi|\bo)\s+$/.test(F.slice(Math.max(0, i - 4), i))) continue;
      taken.push([i, i + gf.length]); n++;
    }
    if (n) add(g, n);
  }
  // altres grups pel sufix, darrere d'un article o d'una enumeració: «els kidarites», «dels radhanites», «huns blancs o kidarites»
  const re = new RegExp(`(?:${ARTICLE}|\\bo\\s+|,\\s+)([a-zà-ÿ·]{4,}(?:ites|ides|ïtes|ingis|ians|ianes|ics))(?![\\p{L}])`, 'gu');
  for (const m of F.matchAll(re)) if (!found.has(fold(m[1])) && !/^(?:politics|economics|antics|publics|catolics|historics|unics|basics)$/.test(m[1])) add(m[1]);
  return [...found.values()];
}

/** El nom (net de fletxes i del país «, França») surt al paràgraf? */
export function inText(name, text) {
  const clean = String(name || '').replace(/^(?:<-|←|->|→)\s*/, '').split(',')[0].replace(/\s*\(.*\)$/, '').trim();
  return occurrences(fold(text), clean).length > 0;
}

// ---------- càlcul de la fitxa ----------
const parseConn = s => String(s || '').split(/[,;]+/).map(x => x.trim()).filter(Boolean);
const bareName = s => s.replace(/^(?:<-|←|->|→)\s*/, '').trim();

/**
 * Fitxa d'un paràgraf: la desada per l'usuari (story.fitxes[b]) o la calculada a partir de
 * l'esdeveniment del paràgraf i del text. Valors en text (com als camps del formulari).
 */
export function fitxaFor(story, b) {
  const saved = story.fitxes?.[b];
  if (saved) return { ...saved, saved: true };
  const bl = story.doc?.blocks?.[b];
  if (!bl || bl.k === 'h') return null;
  const text = bl.text;
  const evs = (story.events || []).filter(e => e.block === b);
  const ev0 = evs[0] || null;
  const byId = new Map((story.people || []).map(p => [p.id, p]));
  const tPlaces = textPlaces(story, text);
  const p0 = ev0?.places?.[0]?.name || '';
  const [cityPart, regPart] = p0.includes(',') ? p0.split(',').map(x => x.trim()) : [p0, ''];
  const region = ev0?.region || regPart || '';
  // ciutat principal: la de l'esdeveniment si surt al text; si no, el primer lloc que cita el text
  // (si la de l'esdeveniment no hi surt, el lloc del text més proper a on l'havia situat la IA)
  let city = cityPart && inText(cityPart, text) ? cityPart : '';
  if (!city) {
    const c0 = ev0?.places?.[0]?.coord, cands = tPlaces.filter(n => fold(n) !== fold(region));
    const dist = n => { const c = localLookup(n)?.coord; return c && c0 ? Math.hypot(c[0] - c0[0], c[1] - c0[1]) : 1e9; };
    city = (c0 ? cands.slice().sort((a, b) => dist(a) - dist(b))[0] : cands[0]) || cityPart || '';
  }
  const year = ev0 ? (ev0.hideYear ? '' : (ev0.displayYear || ev0.date || (Number.isFinite(ev0.year) ? formatYear(ev0.year, story.lang) : ''))) : '';
  // personatges: només els que surten anomenats al paràgraf (o que l'esdeveniment hi posa explícitament)
  const yr = ev0?.year ?? story.start;
  const named = peopleIn(story, text, yr).map(x => x.person);
  const whoP = [...new Set([...evs.flatMap(e => (e.who || []).map(id => byId.get(id)).filter(Boolean)), ...named])];
  const secIds = new Set(evs.flatMap(e => e.secondary || []));
  const who = whoP.filter(p => !secIds.has(p.id) && !secIds.has(p.name) && !p.minor).map(p => p.name);
  const secondary = [...new Set([...[...secIds].map(id => byId.get(id)?.name || id), ...whoP.filter(p => p.minor).map(p => p.name)])].filter(n => !who.includes(n));
  // grups i comunitats del paràgraf: principals si en parla més d'un cop, si no secundaris
  const have = new Set([...who, ...secondary].map(fold));
  for (const g of textGroups(text)) {
    if (have.has(fold(g.name)) || [...have].some(h => h.includes(fold(g.name)))) continue;
    have.add(fold(g.name));
    (g.n > 1 ? who : secondary).push(g.name);
  }
  // llocs vinculats: només els que surten al paràgraf; direcció segons el text
  const names = [], seen = new Set([fold(city), fold(region)].filter(Boolean));
  const explicit = [];
  const coordOf = n => !n ? null : evs.flatMap(e => e.places || []).find(p => fold(p.name.split(',')[0]) === fold(n))?.coord || geoCoord(story, n);
  const add = raw => {
    const r = String(raw || '').trim(); if (!r) return;
    const pair = r.match(/^(.+?)\s*(?:->|→)\s*(.+)$/);
    if (pair && pair[1].trim()) {
      const [a, c] = [pair[1].trim(), pair[2].trim()];
      const ok = n => fold(n) === fold(city) || inText(n, text);
      if (ok(a) && ok(c) && fold(a) !== fold(c)) { explicit.push([a, c]); for (const n of [a, c]) if (!seen.has(fold(n))) { seen.add(fold(n)); names.push(n); } }
      return;
    }
    const n = bareName(r).split(',')[0].replace(/\s*\(.*\)$/, '').trim();
    if (!n || seen.has(fold(n)) || !inText(n, text)) return;
    // el mateix lloc amb dos noms («Tàrraco (Tarragona)») només compta una vegada
    const c = coordOf(n);
    if (c && !inReach(story, c)) return;
    if (c && [city, ...names].some(m => m && near(coordOf(m), c, 0.12))) return;
    seen.add(fold(n)); names.push(n);
  };
  (ev0?.connectedAI ?? ev0?.connected ?? []).forEach(add);
  evs.forEach(e => (e.places || []).forEach(p => add(p.name)));
  tPlaces.forEach(add);
  // pistes de direcció de les fletxes que ja hi havia (IA): origen → destí
  const hints = evs.flatMap(e => (e.arrowsAI ?? e.arrows ?? []).map(a => a.path?.length >= 2 ? [a.path[0], a.path[a.path.length - 1]] : null).filter(Boolean));
  // llocs que la IA ja havia vinculat (camp connected o fletxes existents)
  const ai = new Set((ev0?.connectedAI ?? ev0?.connected ?? []).flatMap(r => r.split(/\s*(?:->|→|<-|←)\s*/)).map(x => fold(x.split(',')[0].trim())).filter(Boolean));
  for (const [a, c] of hints) for (const n of names) { const cn = coordOf(n); if (cn && (near(a, cn, 0.6) || near(c, cn, 0.6))) ai.add(fold(n)); }
  const conn = directConnections({ text, city, names: names.filter(n => fold(n) !== fold(city)), explicit, sprite: ev0?.sprite, coordOf, hints, ai });
  return { region, city, sprite: ev0?.sprite || '', who: who.join(', '), secondary: secondary.join(', '), year, conn: conn.join(', ') };
}

/**
 * Converteix els llocs vinculats en connexions dirigides «Origen -> Destí».
 * Ordre de prioritat: el que diu el text (des de / cap a / es van establir a…) → fletxes existents → el paper
 * del lloc principal → per defecte (batalles i conquestes: cap al lloc principal; la resta: des del lloc principal).
 */
export function directConnections({ text, city, names, explicit = [], sprite, coordOf = () => null, hints = [], ai = null }) {
  const all = [...new Set([city, ...names].filter(Boolean))];
  const roles = placeRoles(text, all.map(name => ({ name })));
  const mainRole = ROLE_OF(roles.get(city));
  const out = [], have = new Set();
  const push = (a, c) => { if (!a || !c || fold(a) === fold(c)) return; const k = fold(a) + '>' + fold(c); if (have.has(k) || have.has(fold(c) + '>' + fold(a))) return; have.add(k); out.push(`${a} -> ${c}`); };
  // parelles que ja venien de l'anàlisi («A -> B»): si el text diu clarament el contrari («des de B», «cap a A»), mana el text
  explicit.forEach(([a, c]) => {
    const ra = ROLE_OF(roles.get(a)), rc = ROLE_OF(roles.get(c));
    if ((ra === 'to' && rc !== 'to') || (rc === 'from' && ra !== 'from')) push(c, a); else push(a, c);
  });
  const touched = new Set(explicit.flat().map(fold));
  // totes les mencions, en ordre: per encadenar els moviments (itineraris) dins del paràgraf
  const seq = [...roles.values()].flat().sort((a, b) => a.i - b.i);
  const prevPlace = h => { for (let k = seq.indexOf(h) - 1; k >= 0; k--) { const p = seq[k]; if (h.sent - p.sent > 1) return null; if (fold(p.name) !== fold(h.name) && !(p.listOf && p.listOf === h.listOf) && p !== h.listOf) return p; } return null; };
  const originOf = h => {
    if (h.listOf) return originOf(h.listOf);   // els elements d'una enumeració comparteixen l'origen del primer
    // l'origen explícit més proper d'abans dins la mateixa frase («exiliats de X … es van establir a Y»)
    const f = seq.filter(p => p.sent === h.sent && p.i < h.i && p.role === 'from' && fold(p.name) !== fold(h.name)).pop();
    if (f) return f.name;
    // si no, d'on venia el relat: l'últim lloc anomenat (itinerari «es van traslladar a Barcelona… va tornar a Roma»)
    // si no, on era el protagonista: l'últim destí del relat (itinerari «es van traslladar a Barcelona… va tornar a Roma») o el lloc principal
    const p = prevPlace(h);
    // (un lloc de la mateixa frase és d'on es parteix: «Quan Narbona va caure, l'elit es va replegar cap a Borgonya»)
    return p && (p.sent === h.sent || p.role === 'to' || fold(p.name) === fold(city)) ? p.name : city;
  };
  const destOf = h => {
    const t = seq.find(p => p.sent === h.sent && p.i > h.i && p.role === 'to' && fold(p.name) !== fold(h.name));
    return t ? t.name : city;
  };
  for (const n of [city, ...names]) {
    if (!n || touched.has(fold(n))) continue;
    const rs = roles.get(n) || [];
    const withRole = rs.filter(r => r.role);
    if (withRole.length) {
      for (const h of withRole) {
        if (h.role === 'to') push(originOf(h), n); else push(n, destOf(h));
      }
      continue;
    }
    if (n === city) continue;
    // fletxa existent entre aquest lloc i el principal
    const cn = coordOf(n), cc = coordOf(city);
    const h = cn && cc && hints.find(([a, c]) => (near(a, cn, 1) && near(c, cc, 1)) || (near(a, cc, 1) && near(c, cn, 1)));
    if (h) { near(h[0], cn, 1) ? push(n, city) : push(city, n); continue; }
    if (mainRole === 'to') push(n, city);
    else if (mainRole === 'from') push(city, n);
    else {
      // sense cap pista: l'ordre del relat (el que s'anomena abans és d'on es parteix)
      const iN = rs[0]?.i, iC = (roles.get(city) || [])[0]?.i;
      if (iN != null && iC != null) iN < iC ? push(n, city) : push(city, n);
      else if (['battle', 'siege', 'conquest', 'naval', 'revolt', 'migration'].includes(sprite)) push(n, city);
      else push(city, n);
    }
  }
  // fletxes que la IA ja havia dibuixat entre dos llocs de la fitxa (si el text no diu el contrari)
  const ptsAll = [city, ...names].map(n => ({ n, c: coordOf(n) })).filter(x => x.c);
  for (const h of hints) {
    const a = ptsAll.find(x => near(x.c, h[0], 0.6)), c = ptsAll.find(x => near(x.c, h[h.length - 1], 0.6));
    if (!a || !c || a.n === c.n) continue;
    // un lloc que ja té fletxa segons el text no en rep cap altra de la IA
    const linked = n => fold(n) !== fold(city) && out.some(x => x.split(' -> ').map(fold).includes(fold(n)));
    if (linked(a.n) || linked(c.n)) continue;
    if (fold(a.n) === fold(city) || fold(c.n) === fold(city) || (ai && ai.has(fold(a.n)) && ai.has(fold(c.n)))) push(a.n, c.n);
  }
  return out;
}

// ---------- de la fitxa al mapa ----------
const SEA = new Map();
/** Resol una fitxa a coordenades: {main, places, arrows, people, secondary}. */
export function resolveFitxa(story, f, b, ev0 = null) {
  const known = new Map();
  for (const e of story.events || []) for (const p of e.places || []) if (p?.name && Array.isArray(p.coord)) { const k = fold(p.name.split(',')[0]); if (!known.has(k)) known.set(k, p.coord); }
  const coord = n => geoCoord(story, n, known);
  const text = story.doc?.blocks?.[b]?.text || '';
  const mainName = f.city || f.region || ev0?.places?.[0]?.name || '';
  const mainCoord = coord(f.city) || (f.city && ev0?.places?.[0]?.coord && fold(f.city) === fold(ev0.places[0].name.split(',')[0]) ? ev0.places[0].coord : null) || coord(f.region) || null;
  const main = mainCoord ? { name: mainName, coord: mainCoord } : null;
  // la ciutat o paratge principal de la fitxa: la càmera hi pot baixar fins al nivell de ciutat
  if (main && f.city && fold(mainName) === fold(f.city)) { const v = lookupArt(f.city); if (!v || (v.kind === 'place' && !v.sel)) main.kind = 'city'; }
  const places = main ? [main] : [];
  const addPlace = (name, c) => { if (!c || places.some(p => fold(p.name) === fold(name))) return; if (main && near(c, main.coord, 0.15)) return; places.push({ name, coord: c }); };
  // la regió de la fitxa també es marca al mapa (si no és el mateix lloc que el principal)
  const rc = f.region && !fold(mainName).includes(fold(f.region)) ? coord(f.region) : null;
  if (rc) { addPlace(f.region, rc); const r = places.find(p => p.name === f.region); if (r) r.kind = 'region'; }
  // conn: «A -> B», «<- A», «-> A» o «A» (aquest últim: direcció segons el text)
  const items = parseConn(f.conn);
  const bare = items.filter(r => !/->|→|<-|←/.test(r));
  const inferred = bare.length && mainName ? directConnections({ text, city: mainName, names: bare, sprite: f.sprite, coordOf: coord }) : [];
  const pairs = [];
  for (const raw of [...items.filter(r => /->|→|<-|←/.test(r)), ...inferred]) {
    let m;
    if ((m = raw.match(/^(.+?)\s*(?:->|→)\s*(.+)$/)) && m[1].trim()) pairs.push([m[1].trim(), m[2].trim()]);
    else if ((m = raw.match(/^(?:<-|←)\s*(.+)$/))) pairs.push([m[1].trim(), mainName]);
    else if ((m = raw.match(/^(?:->|→)\s*(.+)$/))) pairs.push([mainName, m[1].trim()]);
  }
  const kind = arrowKindFor(text, f.sprite);
  const oldPaths = (story.events || []).filter(e => e.block === b).flatMap(e => (e.arrowsAI ?? e.arrows ?? []).map(a => a.path).filter(p => p?.length >= 2));
  const arrows = [];
  for (const [a, c] of pairs) {
    const ca = fold(a) === fold(mainName) ? main?.coord : coord(a);
    const cc = fold(c) === fold(mainName) ? main?.coord : coord(c);
    if (!ca || !cc || near(ca, cc, 0.15)) continue;
    addPlace(a, ca); addPlace(c, cc);
    // es reaprofita el traçat (amb punts intermedis) d'una fletxa que ja unia aquests dos llocs, girat si calia
    let path = null;
    for (const p of oldPaths) {
      if (near(p[0], ca, 0.6) && near(p[p.length - 1], cc, 0.6)) { path = p.map(x => [...x]); break; }
      if (near(p[0], cc, 0.6) && near(p[p.length - 1], ca, 0.6)) { path = p.map(x => [...x]).reverse(); break; }
    }
    if (path) { path[0] = [...ca]; path[path.length - 1] = [...cc]; }
    if (!path && kind === 'fleet') { try { const k = ca + '>' + cc; if (!SEA.has(k)) SEA.set(k, seaRoute(ca, cc)); path = SEA.get(k); } catch { /* sense ruta per mar */ } }
    arrows.push({ kind, label: `${a} → ${c}`, from: a, to: c, path: path?.length >= 2 ? path : [ca, cc], fitxa: true });
  }
  const people = parseConn(f.who).map(n => findPerson(story, n, main, f.year)).filter(Boolean);
  const secondary = parseConn(f.secondary).map(n => findPerson(story, n, main, f.year)).filter(Boolean).filter(p => !people.includes(p));
  return { main, places, arrows, people, secondary, kind };
}

/**
 * Personatge de la fitxa: el de la llista (nom, id, àlies, o un nom que conté l'altre: «Teodosi I el Gran» / «Teodosi I»).
 * Si no hi és, se'n crea un que viu al lloc principal de la fitxa, perquè surti igualment al mapa.
 */
export function findPerson(story, name, main = null, year = '') {
  const l = fold(name).trim();
  if (l.length < 2) return null;
  const all = story.people ||= [];
  const names = p => [p.name, p.id, p.short, ...(p.aliases || [])].filter(Boolean).map(fold);
  let p = all.find(p => names(p).includes(l));
  if (!p) {
    const re = x => new RegExp(`(?<![\\p{L}])${esc(x)}(?![\\p{L}])`, 'u');
    p = all.find(p => names(p).some(n => n.length > 3 && (re(n).test(l) || re(l).test(n))));
  }
  if (p) return p;
  if (!main?.coord) return null;
  const y = Number((String(year).match(/-?\d{1,4}/) || [])[0]) || 0;
  const id = 'fx-' + l.replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  p = { id, name: name.trim(), aliases: [], role: '', auto: true, ...(GROUPS.includes(l) || /(?:ites|ides)$/.test(l) ? { kind: 'group' } : {}), homes: [{ from: y ? y - 40 : -1e5, to: y ? y + 40 : 1e5, place: main.name, coord: [...main.coord] }] };
  all.push(p);
  return p;
}

/** Cerques d'imatge d'una fitxa: personatges primer, després el paratge principal i els llocs vinculats. */
export function fitxaVisuals(sc) {
  const v = [];
  for (const p of [...sc.people, ...sc.secondary]) v.push({ q: p.wiki || p.name, type: 'personatge', label: p.name });
  for (const p of sc.places) v.push({ q: p.name.split(',')[0].trim(), type: 'lloc', label: p.name });
  const seen = new Set();
  return v.filter(x => !seen.has(fold(x.q)) && seen.add(fold(x.q)));
}

/**
 * Bolca les fitxes de tots els paràgrafs sobre els esdeveniments: el que es veu al mapa per a cada paràgraf
 * surt només de la seva fitxa. Retorna l'índex per paràgraf {b: {places, people:Set(ids), arrows, main}}.
 */
export function applyFitxes(story) {
  const idx = {};
  const blocks = story.doc?.blocks;
  if (!blocks?.length) return idx;
  story.events ||= [];
  let lastYear = story.start ?? 0;
  const created = [];
  blocks.forEach((bl, b) => {
    if (bl.k === 'h') return;
    const evs = story.events.filter(e => e.block === b);
    if (evs.length) lastYear = evs[evs.length - 1].year;
    const f = fitxaFor(story, b);
    if (!f) return;
    const ev0 = evs[0] || null;
    const sc = resolveFitxa(story, f, b, ev0);
    const pIds = new Set([...sc.people, ...sc.secondary].map(p => p.id));
    idx[b] = { places: sc.places, people: pIds, arrows: sc.arrows, main: sc.main };
    if (!sc.main && !evs.length) return;
    const visuals = fitxaVisuals(sc);
    const keyword = visuals[0] || null;
    const yearNum = s => { const m = String(s || '').match(/(-?\d{1,4})/); if (!m) return null; let y = +m[1]; if (/a\.?\s*c\b|abans|\bbc/i.test(s) && y > 0) y = -y; return y; };
    if (!evs.length) {
      // paràgraf sense escena: se'n fa una amb la fitxa
      const y = yearNum(f.year);
      const ev = { block: b, year: y ?? lastYear, hideYear: !f.year, title: f.city || f.region, text: '', places: [], arrows: [], territory: [], who: [], fromFitxa: true, dateSource: f.year ? 'text' : 'estimated' };
      if (f.year) ev.displayYear = f.year;
      story.events.push(ev); evs.push(ev); created.push(ev);
    }
    // fletxes: cadascuna a l'escena del paràgraf que parla d'aquell lloc (si no, a la primera)
    const per = evs.map(() => []);
    for (const a of sc.arrows) {
      let k = evs.findIndex((e, j) => j > 0 && [a.from, a.to].some(n => fold(n) !== fold(sc.main?.name) && (e.places || []).some(p => fold(p.name.split(',')[0]) === fold(n))));
      if (k < 0) k = 0;
      per[k].push(a);
    }
    const realm = evs.flatMap(e => e.arrows || []).find(a => a.realm)?.realm;
    evs.forEach((ev, k) => {
      // el que havia proposat la IA es guarda a part: la fitxa calculada no es realimenta amb el seu propi resultat
      if (!ev.fitxa) { ev.connectedAI = ev.connected || []; ev.arrowsAI = (ev.arrows || []).map(a => ({ ...a })); }
      ev.fitxa = true;
      if (k === 0) {
        if (sc.places.length) ev.places = sc.places.map(p => ({ ...p }));
        else ev.places = (ev.places || []).filter(p => inText(p.name, story.doc.blocks[b].text));
        ev.region = f.region;
        ev.secondary = sc.secondary.map(p => p.id);
        ev.connected = parseConn(f.conn);
        if (f.sprite) ev.sprite = f.sprite;
        ev.who = sc.people.map(p => p.id);
        if (f.saved) {
          const y = yearNum(f.year);
          if (!f.year) { ev.hideYear = true; delete ev.displayYear; }
          else { ev.hideYear = false; if (y != null) ev.year = y; ev.date = f.year; ev.displayYear = f.year; }
        }
      } else {
        // escenes secundàries del mateix paràgraf: només llocs i personatges de la fitxa
        const allowed = ev.places.filter(p => sc.places.some(q => fold(q.name.split(',')[0]) === fold(p.name.split(',')[0]) || near(q.coord, p.coord, 0.3)));
        ev.places = allowed.length ? allowed : (sc.main ? [{ ...sc.main }] : []);
        ev.who = (ev.who || []).filter(id => pIds.has(id));
      }
      ev.arrows = per[k].map(a => ({ kind: a.kind, label: a.label, path: a.path, ...(realm ? { realm } : {}) }));
      ev.visuals = visuals;
      ev.keyword = keyword;
      if (ev.places.some(p => p.coord)) delete ev.camera;
    });
  });
  if (created.length) story.events.sort((a, b) => (a.block ?? 1e9) - (b.block ?? 1e9) || (a._o ?? 0) - (b._o ?? 0));
  return idx;
}

/** La imatge correspon a alguna cerca de la fitxa? (les posades a mà sempre es queden) */
export function imageFitsFitxa(im, ev) {
  if (!ev?.fitxa) return true;
  if (!im || im.manual || /^(data:|blob:|gdrive:)/.test(im.src || '') || im.gdrive) return true;
  const qs = (ev.visuals || []).map(v => fold(v.q)).concat((ev.visuals || []).map(v => fold(v.label || '')));
  if (im.q) return qs.includes(fold(im.q));
  // cada paraula de la cerca ha de sortir al títol o al nom del fitxer (amb tolerància de terminació: Zoroaster / Zoroastre)
  const STOP = new Set('the of de la el els les del dels and i y von der di da du le san sant st saint ii iii iv'.split(' '));
  const toks = x => fold(x).split(/[^a-z0-9]+/).filter(w => w.length > 1 && !STOP.has(w));
  const T = toks([im.title, im.file, im.caption].filter(Boolean).join(' '));
  const hit = w => T.some(t => t === w || (w.length > 4 && t.length > 4 && t.slice(0, 5) === w.slice(0, 5)));
  return (ev.visuals || []).some(v => [v.q, v.label].filter(Boolean).some(q => { const w = toks(q); return w.length && w.every(hit); }));
}
