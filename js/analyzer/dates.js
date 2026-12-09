// Detecció d'expressions de data en català, castellà, anglès, francès, italià i portuguès.

const MONTHS = {
  // ca
  gener: 1, febrer: 2, març: 3, marc: 3, abril: 4, maig: 5, juny: 6, juliol: 7, agost: 8, setembre: 9, octubre: 10, novembre: 11, desembre: 12,
  // es
  enero: 1, febrero: 2, marzo: 3, mayo: 5, junio: 6, julio: 7, agosto: 8, septiembre: 9, setiembre: 9, noviembre: 11, diciembre: 12,
  // en
  january: 1, february: 2, march: 3, april: 4, may: 5, june: 6, july: 7, august: 8, september: 9, october: 10, november: 11, december: 12,
  // fr
  janvier: 1, février: 2, fevrier: 2, mars: 3, avril: 4, mai: 5, juin: 6, juillet: 7, août: 8, aout: 8, septembre: 9, octobre: 10, décembre: 12, decembre: 12,
  // it
  gennaio: 1, febbraio: 2, aprile: 4, maggio: 5, giugno: 6, luglio: 7, settembre: 9, ottobre: 10, dicembre: 12,
  // pt
  janeiro: 1, fevereiro: 2, março: 3, maio: 5, junho: 6, julho: 7, setembro: 9, outubro: 10, dezembro: 12,
};
const MONTH_RE = Object.keys(MONTHS).sort((a, b) => b.length - a.length).join('|');
const BC_RE = String.raw`(?:a\.?\s?C\.?|aC|BC|BCE|B\.C\.|av\.?\s?J\.?-?C\.?|a\.n\.e\.|abans de Crist|antes de Cristo)`;
const AD_RE = String.raw`(?:d\.?\s?C\.?|dC|AD|CE|A\.D\.|ap\.?\s?J\.?-?C\.?)`;
const ROMAN = { I: 1, V: 5, X: 10, L: 50, C: 100 };

// paraules que, darrere d'un número, indiquen que NO és un any
const NOT_YEAR_AFTER = /^\s*(?:km|quilòmetres|kilómetros|kilometers|miles|milles|m\b|metres|metros|homes|hombres|men|soldats|soldados|soldiers|cavallers|caballeros|knights|naus|naves|ships|vaixells|barcos|galeres|galeras|galleys|persones|personas|people|habitants|habitantes|inhabitants|morts|muertos|dead|ducats|florins|lliures|libras|pounds|monedes|%|per cent|anys|años|years|dies|días|days)\b/i;
const YEAR_CONTEXT_BEFORE = /(?:\b(?:l'any|any|el|al|del|en|el año|año|in|in the year|year|anno|nel|ano|em|en l'any|cap al|hacia|hacia el|around|c\.|ca\.|circa|vers|cap a|devers|entre|between|from|des de|desde|until|fins|hasta|i|y|and|et|e|o|or|or in)\s*)$/i;

/** Retorna totes les dates trobades en una frase: [{year, month?, day?, end?, precision, index, text, approx}] */
export function findDates(sentence) {
  const out = [];
  const taken = [];
  const add = (m, d) => {
    const s = m.index, e = m.index + m[0].length;
    if (taken.some(([a, b]) => s < b && e > a)) return;
    taken.push([s, e]);
    out.push({ ...d, index: s, text: m[0] });
  };
  let m;

  // 28 de setembre de 1238 · 28 septiembre 1238 · 28 September 1238 · 1er août 1238
  const reDMY = new RegExp(String.raw`\b(\d{1,2})(?:er|r|º|o)?\s+(?:de\s+|d')?(${MONTH_RE})\s+(?:de\s+|del\s+|d')?(\d{1,4})(\s*${BC_RE})?`, 'giu');
  while ((m = reDMY.exec(sentence))) add(m, { day: +m[1], month: MONTHS[m[2].toLowerCase()], year: sign(+m[3], m[4]), precision: 'day' });
  // September 28, 1238
  const reMDY = new RegExp(String.raw`\b(${MONTH_RE})\s+(\d{1,2}),?\s+(\d{1,4})(\s*${BC_RE})?`, 'giu');
  while ((m = reMDY.exec(sentence))) add(m, { day: +m[2], month: MONTHS[m[1].toLowerCase()], year: sign(+m[3], m[4]), precision: 'day' });
  // setembre de 1238 · September 1238
  const reMY = new RegExp(String.raw`\b(${MONTH_RE})\s+(?:de\s+|del\s+|d')?(\d{3,4})(\s*${BC_RE})?`, 'giu');
  while ((m = reMY.exec(sentence))) add(m, { month: MONTHS[m[1].toLowerCase()], year: sign(+m[2], m[3]), precision: 'month' });

  // rangs: 1148-1149 · 1148–49 · entre 1148 i 1149
  const reRange = new RegExp(String.raw`\b(\d{3,4})\s*[-–—/]\s*(\d{2,4})\b(\s*${BC_RE})?`, 'gu');
  while ((m = reRange.exec(sentence))) {
    let a = +m[1], b = +m[2];
    if (m[2].length === 2 && m[1].length === 4) b = Math.floor(a / 100) * 100 + b;
    if (b < a && !m[3]) continue;
    if (a < 300 && !m[3]) continue;
    add(m, { year: sign(a, m[3]), end: sign(b, m[3]), precision: 'year' });
  }

  // anys aC/dC: 44 aC · 711 d.C.
  const reEra = new RegExp(String.raw`\b(\d{1,5})\s*(${BC_RE}|${AD_RE})(?![\p{L}])`, 'giu');
  while ((m = reEra.exec(sentence))) add(m, { year: new RegExp(BC_RE, 'i').test(m[2]) ? -(+m[1]) : +m[1], precision: 'year' });

  // segles: segle XIII · siglo XIII · s. XIII · XIIIe siècle · 13th century · secolo XIII
  const reCent = /\b(?:(principis|començaments|inicis|mitjan|mitjans|finals|a principios|principios|mediados|finales|early|mid|late|début|milieu|fin)\s+(?:del?\s+|of the\s+|du\s+)?)?(?:segle|siglo|s\.|secolo|século)\s+([IVXLC]+)(?:\s*(aC|a\.\s?C\.))?|\b([IVXLC]+)e\s+siècle|\b(\d{1,2})(?:st|nd|rd|th)[-\s]century(\s+BC)?/giu;
  while ((m = reCent.exec(sentence))) {
    const n = m[2] ? roman(m[2]) : m[4] ? roman(m[4]) : +m[5];
    if (!n) continue;
    const bc = !!(m[3] || m[6]);
    let off = 50;
    const q = (m[1] || '').toLowerCase();
    if (/princip|comen|inici|early|début/.test(q)) off = 15;
    else if (/finals|finales|late|fin/.test(q)) off = 85;
    const y = bc ? -((n - 1) * 100 + (100 - off)) : (n - 1) * 100 + off;
    add(m, { year: y, precision: 'century', approx: true });
  }

  // dècades: 1230s · la dècada de 1230 · los años 1230
  const reDec = /\b(?:(?:la\s+)?dècada\s+de(?:ls)?\s+|(?:la\s+)?década\s+de\s+|los\s+años\s+|the\s+)?(\d{3})0s\b|(?:dècada de|década de)\s+(\d{3})0\b/giu;
  while ((m = reDec.exec(sentence))) add(m, { year: +(m[1] || m[2]) * 10 + 5, precision: 'decade', approx: true });

  // anys sols (3-4 xifres) amb context
  const reYear = /(?<![\d.,])(\d{3,4})(?![\d.,]\d)/g;
  while ((m = reYear.exec(sentence))) {
    const y = +m[1];
    const before = sentence.slice(Math.max(0, m.index - 22), m.index);
    const after = sentence.slice(m.index + m[1].length, m.index + m[1].length + 18);
    if (NOT_YEAR_AFTER.test(after)) continue;
    const ctx = YEAR_CONTEXT_BEFORE.test(before);
    if (m[1].length === 4 && y >= 1000 && y <= 2100) add(m, { year: y, precision: 'year' });
    else if (m[1].length === 3 && y >= 100 && ctx) add(m, { year: y, precision: 'year' });
  }

  out.sort((a, b) => a.index - b.index);
  return out;
}

/** Expressions relatives: "dos anys després", "l'any següent", "three years later"… → desplaçament en anys */
const NUMS = { un: 1, una: 1, uno: 1, one: 1, a: 1, dos: 2, dues: 2, two: 2, tres: 3, three: 3, quatre: 4, cuatro: 4, four: 4, cinc: 5, cinco: 5, five: 5, sis: 6, seis: 6, six: 6, set: 7, siete: 7, seven: 7, vuit: 8, ocho: 8, eight: 8, nou: 9, nueve: 9, nine: 9, deu: 10, diez: 10, ten: 10, vint: 20, veinte: 20, twenty: 20 };
export function findRelative(sentence) {
  const s = sentence.toLowerCase();
  if (/\b(l'any següent|l'any seguent|al año siguiente|el año siguiente|the following year|the next year|l'année suivante|l'anno seguente|no ano seguinte)\b/.test(s)) return 1;
  let m = s.match(/\b(\d+|un|una|uno|one|a|dos|dues|two|tres|three|quatre|cuatro|four|cinc|cinco|five|sis|seis|six|set|siete|seven|vuit|ocho|eight|nou|nueve|nine|deu|diez|ten|vint|veinte|twenty)\s+(?:anys|any|años|año|years|year|ans|anni|anos)\s+(?:després|més tard|despues|después|más tarde|later|after|plus tard|dopo|depois)\b/);
  if (m) return NUMS[m[1]] ?? +m[1];
  m = s.match(/\b(?:al cap de|als|a los|after|al cabo de)\s+(\d+|un|una|dos|dues|tres|quatre|cinc|deu|two|three|four|five|ten)\s+(?:anys|años|years)\b/);
  if (m) return NUMS[m[1]] ?? +m[1];
  if (/\b(aquell mateix any|ese mismo año|that same year|aquel año|el mismo año)\b/.test(s)) return 0;
  return null;
}

export function formatDate(d, lang = 'ca') {
  const MN = {
    ca: ['gener', 'febrer', 'març', 'abril', 'maig', 'juny', 'juliol', 'agost', 'setembre', 'octubre', 'novembre', 'desembre'],
    es: ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'],
    en: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
  }[lang] || null;
  const y = d.year < 0 ? `${-d.year} ${lang === 'en' ? 'BC' : lang === 'es' ? 'a. C.' : 'aC'}` : String(d.year);
  if (d.end != null && d.end !== d.year) return `${y} – ${d.end < 0 ? -d.end : d.end}`;
  if (!MN) return y;
  if (d.precision === 'day') return lang === 'en' ? `${d.day} ${MN[d.month - 1]} ${y}` : `${d.day} ${/^[aeiouà]/i.test(MN[d.month - 1]) && lang === 'ca' ? "d'" : 'de '}${MN[d.month - 1]} de ${y}`;
  if (d.precision === 'month') return lang === 'en' ? `${MN[d.month - 1]} ${y}` : `${MN[d.month - 1][0].toUpperCase() + MN[d.month - 1].slice(1)} de ${y}`;
  if (d.precision === 'century' || d.precision === 'decade') return (lang === 'en' ? 'c. ' : 'cap al ') + y;
  return y;
}

function sign(y, bc) { return bc && bc.trim() ? -y : y; }
function roman(s) {
  let t = 0;
  for (let i = 0; i < s.length; i++) {
    const v = ROMAN[s[i].toUpperCase()], n = ROMAN[s[i + 1]?.toUpperCase()];
    if (!v) return 0;
    t += n > v ? -v : v;
  }
  return t;
}
