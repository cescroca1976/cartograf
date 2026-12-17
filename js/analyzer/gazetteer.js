// Nomenclàtor local (sense connexió): ciutats de Natural Earth, unitats administratives,
// regions i països, i una llista curta d'exònims i noms històrics habituals.
import { geo, unitFeature } from '../geo.js';
const d3 = window.d3;

// Exònims (ca/es/en) i noms històrics → [lon, lat] o selector de territori
const EXTRA = {
  'saragossa': [-0.889, 41.649], 'zaragoza': [-0.889, 41.649], 'lleida': [0.62, 41.617], 'lérida': [0.62, 41.617], 'girona': [2.821, 41.98],
  'nàpols': [14.268, 40.852], 'nápoles': [14.268, 40.852], 'naples': [14.268, 40.852], 'palerm': [13.361, 38.116], 'palermo': [13.361, 38.116],
  'còrdova': [-4.779, 37.888], 'córdoba': [-4.779, 37.888], 'cordoba': [-4.779, 37.888], 'sevilla': [-5.984, 37.389], 'seville': [-5.984, 37.389],
  'londres': [-0.128, 51.507], 'lisboa': [-9.139, 38.722], 'lisbon': [-9.139, 38.722], 'roma': [12.496, 41.903], 'rome': [12.496, 41.903],
  'atenes': [23.727, 37.984], 'atenas': [23.727, 37.984], 'athens': [23.727, 37.984], 'florència': [11.256, 43.77], 'florencia': [11.256, 43.77], 'florence': [11.256, 43.77],
  'venècia': [12.316, 45.44], 'venecia': [12.316, 45.44], 'venice': [12.316, 45.44], 'gènova': [8.934, 44.405], 'génova': [8.934, 44.405], 'genoa': [8.934, 44.405],
  'constantinoble': [28.976, 41.008], 'constantinopla': [28.976, 41.008], 'constantinople': [28.976, 41.008], 'bizanci': [28.976, 41.008], 'byzantium': [28.976, 41.008],
  'alexandria': [29.919, 31.2], 'alejandría': [29.919, 31.2], 'jerusalem': [35.214, 31.769], 'jerusalén': [35.214, 31.769], 'cartago': [10.323, 36.853], 'carthage': [10.323, 36.853],
  'tunis': [10.181, 36.806], 'túnez': [10.181, 36.806], 'alger': [3.059, 36.754], 'argel': [3.059, 36.754], 'algiers': [3.059, 36.754], 'el caire': [31.236, 30.044], 'el cairo': [31.236, 30.044], 'cairo': [31.236, 30.044],
  'moscou': [37.618, 55.756], 'moscú': [37.618, 55.756], 'moscow': [37.618, 55.756], 'viena': [16.373, 48.208], 'vienna': [16.373, 48.208], 'brussel·les': [4.352, 50.847], 'bruselas': [4.352, 50.847],
  'perpinyà': [2.895, 42.699], 'perpiñán': [2.895, 42.699], 'montpeller': [3.877, 43.611], 'montpellier': [3.877, 43.611], 'marsella': [5.37, 43.296], 'marseille': [5.37, 43.296],
  'tolosa de llenguadoc': [1.444, 43.604], 'toulouse': [1.444, 43.604], 'aviny': [4.806, 43.949], 'avinyó': [4.806, 43.949], 'aviñón': [4.806, 43.949], 'avignon': [4.806, 43.949],
  'mallorca': [2.95, 39.62], 'menorca': [4.1, 39.97], 'eivissa': [1.43, 38.98], 'ibiza': [1.43, 38.98], 'sardenya': [9.0, 40.05], 'cerdeña': [9.0, 40.05], 'sardinia': [9.0, 40.05],
  'sicília': [14.1, 37.5], 'sicilia': [14.1, 37.5], 'sicily': [14.1, 37.5], 'còrsega': [9.1, 42.1], 'córcega': [9.1, 42.1], 'corsica': [9.1, 42.1], 'creta': [24.9, 35.2], 'crete': [24.9, 35.2],
  'xipre': [33.2, 35.0], 'chipre': [33.2, 35.0], 'cyprus': [33.2, 35.0], 'malta': [14.4, 35.9], 'rodes': [28.0, 36.2], 'rodas': [28.0, 36.2], 'rhodes': [28.0, 36.2],
  'al-àndalus': [-4.5, 37.6], 'al-andalus': [-4.5, 37.6], 'castella': [-3.7, 41.0], 'castilla': [-3.7, 41.0], 'castile': [-3.7, 41.0], 'aragó': [-0.9, 41.5], 'aragón': [-0.9, 41.5], 'aragon': [-0.9, 41.5],
  'catalunya': [1.6, 41.8], 'cataluña': [1.6, 41.8], 'catalonia': [1.6, 41.8], 'navarra': [-1.65, 42.7], 'navarre': [-1.65, 42.7], 'flandes': [3.5, 51.0], 'flanders': [3.5, 51.0],
  'anglaterra': [-1.5, 52.5], 'inglaterra': [-1.5, 52.5], 'england': [-1.5, 52.5], 'escòcia': [-4.2, 56.8], 'escocia': [-4.2, 56.8], 'scotland': [-4.2, 56.8],
  'frança': [2.5, 46.5], 'francia': [2.5, 46.5], 'france': [2.5, 46.5], 'alemanya': [10.4, 51.1], 'alemania': [10.4, 51.1], 'germany': [10.4, 51.1], 'itàlia': [12.5, 42.8], 'italia': [12.5, 42.8], 'italy': [12.5, 42.8],
  'egipte': [30.8, 26.8], 'egipto': [30.8, 26.8], 'egypt': [30.8, 26.8], 'grècia': [22.0, 39.0], 'grecia': [22.0, 39.0], 'greece': [22.0, 39.0], 'pèrsia': [53.0, 32.5], 'persia': [53.0, 32.5],
  'anatòlia': [33.0, 39.0], 'anatolia': [33.0, 39.0], 'gàl·lia': [2.5, 46.5], 'galia': [2.5, 46.5], 'gaul': [2.5, 46.5], 'hispània': [-4.0, 40.0], 'hispania': [-4.0, 40.0],
  'mesopotàmia': [44.0, 33.5], 'mesopotamia': [44.0, 33.5], 'palestina': [35.0, 31.8], 'palestine': [35.0, 31.8], 'síria': [38.5, 35.0], 'siria': [38.5, 35.0], 'syria': [38.5, 35.0],
  'àsia central': [66.0, 41.0], 'asia central': [66.0, 41.0], 'central asia': [66.0, 41.0], 'bàctria': [67.0, 36.7], 'bactria': [67.0, 36.7], 'sogdiana': [66.9, 39.6],
  'pàrtia': [57.0, 37.0], 'partia': [57.0, 37.0], 'parthia': [57.0, 37.0], 'armènia': [44.5, 40.2], 'armenia': [44.5, 40.2], 'pannònia': [18.5, 46.5], 'panonia': [18.5, 46.5], 'pannonia': [18.5, 46.5],
  'il·líria': [18.0, 43.5], 'iliria': [18.0, 43.5], 'illyria': [18.0, 43.5], 'mísia': [24.0, 43.5], 'dàcia': [24.5, 45.8], 'dacia': [24.5, 45.8], 'etiòpia': [39.5, 13.5], 'etiopía': [39.5, 13.5], 'ethiopia': [39.5, 13.5],
  'aràbia': [45.0, 23.0], 'arabia': [45.0, 23.0], 'iemen': [45.0, 15.5], 'yemen': [45.0, 15.5], 'eritrea': [39.0, 15.3], 'marroc': [-6.5, 32.5], 'marruecos': [-6.5, 32.5], 'morocco': [-6.5, 32.5],
  'gàl·lia belga': [4.5, 50.0], 'bèlgica': [4.6, 50.6], 'bélgica': [4.6, 50.6], 'països baixos': [5.5, 52.2], 'normandia': [0.2, 49.2], 'normandía': [0.2, 49.2], 'normandy': [0.2, 49.2],
  'borgonya': [4.8, 47.0], 'borgoña': [4.8, 47.0], 'burgundy': [4.8, 47.0], 'llombardia': [9.7, 45.6], 'lombardía': [9.7, 45.6], 'lombardy': [9.7, 45.6], 'baviera': [11.5, 48.8], 'bavaria': [11.5, 48.8],
  'renània': [7.3, 50.3], 'friül': [13.1, 46.1], 'septimània': [3.3, 43.5], 'septimania': [3.3, 43.5], 'gòtia': [3.0, 43.0], 'llenguadoc': [3.5, 43.6], 'provença': [6.0, 43.7], 'occitània': [2.0, 43.8],
  'hongria': [19.5, 47.2], 'hungría': [19.5, 47.2], 'hungary': [19.5, 47.2], 'irlanda': [-8.0, 53.3], 'ireland': [-8.0, 53.3], 'suècia': [15.0, 60.0], 'suecia': [15.0, 60.0], 'rússia': [37.6, 55.7],
  'sibèria': [95.0, 60.0], 'xina': [110.0, 34.0], 'índia': [78.0, 22.0], 'iran': [53.0, 32.5], 'tadjikistan': [71.0, 38.8], 'samarcanda': [66.97, 39.65], 'bagdad': [44.36, 33.31], 'damasc': [36.29, 33.51],
  'aquisgrà': [6.08, 50.78], 'magúncia': [8.27, 50.0], 'colònia': [6.96, 50.94], 'tours': [0.69, 47.39], 'narbona': [3.0, 43.18], 'carcassona': [2.35, 43.21], 'besiers': [3.22, 43.34], 'nimes': [4.36, 43.84],
  'pirineus': [1.0, 42.65], 'pirineos': [1.0, 42.65], 'pyrenees': [1.0, 42.65], 'alps': [10.0, 46.3], 'alpes': [10.0, 46.3], 'estret de gibraltar': [-5.6, 35.95], 'estrecho de gibraltar': [-5.6, 35.95],
};

// de la llista d'exònims, els que són ciutats (la resta són regions, països, illes o serralades)
const EXTRA_CITY = new RegExp('^(?:' + ['saragossa', 'zaragoza', 'lleida', 'lérida', 'girona', 'nàpols', 'nápoles', 'naples', 'palerm', 'palermo', 'còrdova', 'córdoba', 'cordoba',
  'sevilla', 'seville', 'londres', 'lisboa', 'lisbon', 'roma', 'rome', 'atenes', 'atenas', 'athens', 'florència', 'florencia', 'florence', 'venècia', 'venecia', 'venice', 'gènova', 'génova', 'genoa',
  'constantinoble', 'constantinopla', 'constantinople', 'bizanci', 'byzantium', 'alexandria', 'alejandría', 'jerusalem', 'jerusalén', 'cartago', 'carthage', 'tunis', 'túnez', 'alger', 'argel', 'algiers',
  'el caire', 'el cairo', 'cairo', 'moscou', 'moscú', 'moscow', 'viena', 'vienna', 'brussel·les', 'bruselas', 'perpinyà', 'perpiñán', 'montpeller', 'montpellier', 'marsella', 'marseille',
  'tolosa de llenguadoc', 'toulouse', 'aviny', 'avinyó', 'aviñón', 'avignon', 'samarcanda', 'bagdad', 'damasc', 'aquisgrà', 'magúncia', 'colònia', 'tours', 'narbona', 'carcassona', 'besiers', 'nimes'].join('|') + ')$');

// Exònims → territori (selectors d'unitats)
const TERR = {
  'sardenya|cerdeña|sardinia|sardaigne|sardegna': 'r:ITA:Sardegna', 'sicília|sicilia|sicily|sicile': 'r:ITA:Sicily', 'còrsega|córcega|corsica|corse': 'r:FRA:Corse',
  'mallorca|majorca': 'ESP-5808', 'menorca|minorca': 'ESP-5808-2', 'eivissa|ibiza': 'ESP-5808-3', 'formentera': 'ESP-5808-4',
  'catalunya|cataluña|catalonia': 'r:ESP:Cataluña', 'aragó|aragón|aragon': 'r:ESP:Aragón', 'navarra|navarre': 'r:ESP:Foral de Navarra',
  'creta|crete|crète': 'GRC-2990*', 'xipre|chipre|cyprus|chypre': 'c:CYP', 'malta': 'c:MLT',
  'frança|francia|france': 'c:FRA', 'itàlia|italia|italy': 'c:ITA', 'egipte|egipto|egypt': 'c:EGY', 'grècia|grecia|greece': 'c:GRC', 'portugal': 'c:PRT',
  'calàbria|calabria': 'r:ITA:Calabria', 'pulla|apulia|puglia': 'r:ITA:Apulia', 'campània|campania': 'r:ITA:Campania', 'toscana|tuscany': 'r:ITA:Toscana',
  'andalusia|andalucía|andalucia': 'r:ESP:Andalucía', 'hispània|hispania': ['c:ESP', 'c:PRT'], 'península ibèrica|península ibérica|iberian peninsula': ['c:ESP', 'c:PRT'], 'galícia|galicia': 'r:ESP:Galicia', 'astúries|asturias': 'r:ESP:Asturias',
};

let index = null;
let multi = null; // nom → totes les ciutats homònimes (per desambiguar pel context)

export function norm(s) {
  return s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[’`]/g, "'").replace(/\s+/g, ' ').trim();
}

function build() {
  index = new Map();
  multi = new Map();
  const put = (k, v) => {
    const n = norm(k); if (!n || n.length < 3) return;
    const cur = index.get(n);
    if (!cur) return index.set(n, v);
    const better = (v.rank ?? 99) < (cur.rank ?? 99);
    index.set(n, { ...(better ? cur : v), ...(better ? v : cur), sel: cur.sel || v.sel, unit: cur.unit || v.unit, units: cur.units || v.units });
  };
  for (const p of geo.places) {
    if (!p.name) continue;
    for (const k of new Set([norm(p.name), norm(p.ascii || '')])) { if (!k) continue; if (!multi.has(k)) multi.set(k, []); multi.get(k).push(p.coord); }
    const v = { name: p.name, coord: p.coord, kind: 'place', rank: p.rank, source: 'local' };
    put(p.name, v); if (p.ascii) put(p.ascii, v);
  }
  // regions i unitats administratives (centroides calculats sota demanda)
  const regions = new Map();
  for (const u of geo.units) {
    if (u.r) {
      const k = u.c + ':' + u.r;
      if (!regions.has(k)) regions.set(k, { name: u.r, sel: 'r:' + k, units: [] });
      regions.get(k).units.push(u.id);
    }
    if (u.n) put(u.n.replace(/ \(\d+\)$/, ''), { name: u.n.replace(/ \(\d+\)$/, ''), unit: u.id, kind: 'region', rank: 50, source: 'local' });
  }
  for (const r of regions.values()) put(r.name, { name: r.name, sel: r.sel, units: r.units, kind: 'region', rank: 40, source: 'local' });
  for (const [k, c] of Object.entries(EXTRA)) put(k, { name: k[0].toUpperCase() + k.slice(1), coord: c, kind: EXTRA_CITY.test(k) ? 'place' : 'region', rank: 0, source: 'local' });
  for (const [ks, sel] of Object.entries(TERR)) for (const k of ks.split('|')) { const n = norm(k); const cur = index.get(n) || { name: k, kind: 'region', rank: 30 }; index.set(n, { ...cur, sel }); }
}

/** Cerca un nom al nomenclàtor local. */
export function localLookup(name) {
  if (!index) build();
  let v = index.get(norm(name));
  if (!v) v = index.get(norm(name.replace(/^(el|la|els|les|los|las|the|l'|il|le)\s*/i, '')));
  if (!v) return null;
  if (!v.coord && v.unit) {
    const f = unitFeature(v.unit); v.coord = f ? d3.geoCentroid(f).map(x => Math.round(x * 1000) / 1000) : null;
  }
  if (!v.coord && v.units) {
    const fs = v.units.map(unitFeature).filter(Boolean);
    v.coord = d3.geoCentroid({ type: 'FeatureCollection', features: fs }).map(x => Math.round(x * 1000) / 1000);
  }
  const alts = multi.get(norm(name)) || [];
  // si el nom és un exònim/regió conegut, no hi ha ambigüitat
  return { ...v, name, alts: v.rank === 0 || v.sel ? [] : alts.length > 1 ? alts : [] };
}

/** Selectors de territori per a una entitat amb nom (regió/país/illa) segons els noms de les unitats. */
export function territoryFor(names = []) {
  if (!index) build();
  for (const n of names) {
    const v = index.get(norm(n));
    if (v?.sel) return [].concat(v.sel);
    if (v?.unit) return [v.unit];
  }
  return null;
}
