// Noms en català per a les etiquetes del mapa que vénen de fonts en anglès
// (fronteres de context de historical-basemaps). Diccionari a data/names-ca.json
// (Viquipèdia + revisió manual) i, si un nom no hi és, unes regles per als patrons habituals.
let dict = null;
export function loadNames() {
  return dict ||= fetch(new URL('../data/names-ca.json', import.meta.url)).then(r => r.ok ? r.json() : {}).catch(() => ({}));
}

const RULES = [
  [/^Kingdom of (the )?(.+)$/, (m, _, x) => 'Regne de ' + x],
  [/^Empire of (.+)$/, (m, x) => 'Imperi de ' + x],
  [/^Duchy of (.+)$/, (m, x) => 'Ducat de ' + x],
  [/^Grand Duchy of (.+)$/, (m, x) => 'Gran Ducat de ' + x],
  [/^Principality of (.+)$/, (m, x) => 'Principat de ' + x],
  [/^County of (.+)$/, (m, x) => 'Comtat de ' + x],
  [/^Republic of (.+)$/, (m, x) => 'República de ' + x],
  [/^Sultanate of (.+)$/, (m, x) => 'Sultanat de ' + x],
  [/^Emirate of (.+)$/, (m, x) => 'Emirat de ' + x],
  [/^Caliphate of (.+)$/, (m, x) => 'Califat de ' + x],
  [/^Khanate of (.+)$/, (m, x) => 'Kanat de ' + x],
  [/^Beylik of (.+)$/, (m, x) => 'Beilicat de ' + x],
  [/^(.+) Empire$/, (m, x) => 'Imperi ' + x],
  [/^(.+) Kingdom$/, (m, x) => 'Regne ' + x],
  [/^(.+) Caliphate$/, (m, x) => 'Califat ' + x],
  [/^(.+) Sultanate$/, (m, x) => 'Sultanat ' + x],
  [/^(.+) Emirate$/, (m, x) => 'Emirat ' + x],
  [/^(.+) Khanate$/, (m, x) => 'Kanat ' + x],
  [/^(.+) Khaganate$/, (m, x) => 'Kaganat ' + x],
  [/^(.+) [Cc]ulture$/, (m, x) => 'Cultura ' + x],
  [/^(.+) [Tt]ribes$/, (m, x) => 'Tribus ' + x],
  [/^(.+) [Dd]ynasty$/, (m, x) => 'Dinastia ' + x],
  [/^(.+) [Cc]onfederation$/, (m, x) => 'Confederació ' + x],
  [/^(.+) [Pp]rincipalities$/, (m, x) => 'Principats ' + x],
  [/^(.+) [Ss]tates$/, (m, x) => 'Estats ' + x],
];

/** Nom per a mostrar al mapa en l'idioma de la història (de moment, català). */
export function placeName(name, d, lang = 'ca') {
  if (!name || lang !== 'ca') return name;
  if (d && d[name]) return d[name];
  for (const [re, f] of RULES) { const m = name.match(re); if (m) return f(...m); }
  return name;
}
