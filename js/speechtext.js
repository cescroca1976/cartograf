// Prepara el text per a la veu: anys en lletres (perquè no es llegeixin com a hores),
// "aC/dC", intervals, segles i ordinals dels reis ("Jaume I" → "Jaume primer").

const CA = {
  u: ['zero', 'un', 'dos', 'tres', 'quatre', 'cinc', 'sis', 'set', 'vuit', 'nou', 'deu', 'onze', 'dotze', 'tretze', 'catorze', 'quinze', 'setze', 'disset', 'divuit', 'dinou'],
  t: ['', '', 'vint', 'trenta', 'quaranta', 'cinquanta', 'seixanta', 'setanta', 'vuitanta', 'noranta'],
  ord: ['', 'primer', 'segon', 'tercer', 'quart', 'cinquè', 'sisè', 'setè', 'vuitè', 'novè', 'desè', 'onzè', 'dotzè', 'tretzè', 'catorzè', 'quinzè', 'setzè', 'dissetè', 'divuitè', 'dinovè', 'vintè', 'vint-i-unè'],
  bc: 'abans de Crist', ad: 'després de Crist', range: (a, b) => `de ${a} a ${b}`, century: 'segle',
};
const ES = {
  u: ['cero', 'uno', 'dos', 'tres', 'cuatro', 'cinco', 'seis', 'siete', 'ocho', 'nueve', 'diez', 'once', 'doce', 'trece', 'catorce', 'quince', 'dieciséis', 'diecisiete', 'dieciocho', 'diecinueve', 'veinte', 'veintiuno', 'veintidós', 'veintitrés', 'veinticuatro', 'veinticinco', 'veintiséis', 'veintisiete', 'veintiocho', 'veintinueve'],
  t: ['', '', 'veinte', 'treinta', 'cuarenta', 'cincuenta', 'sesenta', 'setenta', 'ochenta', 'noventa'],
  h: ['', 'ciento', 'doscientos', 'trescientos', 'cuatrocientos', 'quinientos', 'seiscientos', 'setecientos', 'ochocientos', 'novecientos'],
  ord: ['', 'primero', 'segundo', 'tercero', 'cuarto', 'quinto', 'sexto', 'séptimo', 'octavo', 'noveno', 'décimo', 'undécimo', 'duodécimo', 'decimotercero', 'decimocuarto', 'decimoquinto', 'decimosexto', 'decimoséptimo', 'decimoctavo', 'decimonoveno', 'vigésimo', 'vigésimo primero'],
  bc: 'antes de Cristo', ad: 'después de Cristo', range: (a, b) => `de ${a} a ${b}`, century: 'siglo',
};
const EN = {
  u: ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'],
  t: ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'],
  ord: ['', 'the First', 'the Second', 'the Third', 'the Fourth', 'the Fifth', 'the Sixth', 'the Seventh', 'the Eighth', 'the Ninth', 'the Tenth', 'the Eleventh', 'the Twelfth', 'the Thirteenth', 'the Fourteenth', 'the Fifteenth', 'the Sixteenth', 'the Seventeenth', 'the Eighteenth', 'the Nineteenth', 'the Twentieth', 'the Twenty-first'],
  bc: 'BC', ad: 'AD', range: (a, b) => `from ${a} to ${b}`, century: 'century',
};

function ca(n) {
  if (n < 20) return CA.u[n];
  if (n < 100) { const t = Math.floor(n / 10), u = n % 10; return u ? CA.t[t] + (t === 2 ? '-i-' : '-') + CA.u[u] : CA.t[t]; }
  if (n < 1000) { const h = Math.floor(n / 100), r = n % 100; return (h === 1 ? 'cent' : CA.u[h] + '-cents') + (r ? ' ' + ca(r) : ''); }
  const k = Math.floor(n / 1000), r = n % 1000;
  return (k === 1 ? 'mil' : ca(k) + ' mil') + (r ? ' ' + ca(r) : '');
}
function es(n) {
  if (n < 30) return ES.u[n];
  if (n < 100) { const t = Math.floor(n / 10), u = n % 10; return u ? ES.t[t] + ' y ' + ES.u[u] : ES.t[t]; }
  if (n < 1000) { if (n === 100) return 'cien'; const h = Math.floor(n / 100), r = n % 100; return ES.h[h] + (r ? ' ' + es(r) : ''); }
  const k = Math.floor(n / 1000), r = n % 1000;
  return (k === 1 ? 'mil' : es(k) + ' mil') + (r ? ' ' + es(r) : '');
}
function en(n) {
  if (n < 20) return EN.u[n];
  if (n < 100) { const t = Math.floor(n / 10), u = n % 10; return EN.t[t] + (u ? '-' + EN.u[u] : ''); }
  if (n < 1000) { const h = Math.floor(n / 100), r = n % 100; return EN.u[h] + ' hundred' + (r ? ' ' + en(r) : ''); }
  const k = Math.floor(n / 1000), r = n % 1000;
  return en(k) + ' thousand' + (r ? ' ' + en(r) : '');
}
function enYear(n) {
  if (n >= 1000 && n < 2000 && n % 100 !== 0) { const a = Math.floor(n / 100), b = n % 100; return en(a) + ' ' + (b < 10 ? 'oh ' + en(b) : en(b)); }
  return en(n);
}

const L = { ca: { w: ca, y: ca, d: CA }, es: { w: es, y: es, d: ES }, en: { w: en, y: enYear, d: EN } };
const ROMAN = { I: 1, V: 5, X: 10, L: 50, C: 100 };
function roman(s) { let t = 0; for (let i = 0; i < s.length; i++) { const v = ROMAN[s[i]], n = ROMAN[s[i + 1]]; t += n > v ? -v : v; } return t; }

export function speechText(text = '', lang = 'ca') {
  const l = L[lang];
  if (!l) return text;
  const D = l.d;
  const BC = String.raw`(?:a\.?\s*(?:de\s+)?C\.?|aC|BC|BCE|a\.?\s*n\.?\s*e\.?)(?![\p{L}])`;
  const AD = String.raw`(?:d\.?\s*(?:de\s+)?C\.?|dC|AD|CE|d\.?\s*n\.?\s*e\.?)(?![\p{L}])`;
  let s = text;
  // segles: "segle XIII", "s. XIII", "siglo XIII", "segles IV-V"
  s = s.replace(/\b(segles?|siglos?|s\.)\s+([IVXLC]+)(?:\s*[–—-]\s*([IVXLC]+))?\b/gi, (m, w, r1, r2) => {
    const base = /s$/i.test(w) ? (lang === 'ca' ? 'segles' : lang === 'es' ? 'siglos' : 'centuries') : D.century;
    return r2 ? `${base} ${l.w(roman(r1))} a ${l.w(roman(r2))}` : `${base} ${l.w(roman(r1))}`;
  });
  // ordinals dels reis i papes: "Jaume I", "Pere III", "Alfons V" (nom en majúscula + romà)
  s = s.replace(/\b(\p{Lu}[\p{Ll}·'-]+)\s+([IVX]{1,5})\b(?!\.\s?C)/gu, (m, name, r) => {
    const n = roman(r);
    if (lang === 'en' && r === 'I') return m;
    return n > 0 && n < D.ord.length ? `${name} ${D.ord[n]}` : m;
  });
  // intervals: 1148–1149, 1148-49
  s = s.replace(new RegExp(String.raw`(\b(?:entre|between|from|des de|desde|in|en|el|al)\s+)?\b(\d{3,4})\s*[–—-]\s*(\d{2,4})\b(\s*(?:${BC}|${AD}))?`, 'giu'), (m, pre, a, b, eraRaw) => {
    let A = +a, B = +b;
    if (b.length === 2 && a.length === 4) B = Math.floor(A / 100) * 100 + B;
    if (B < A && !eraRaw) return m;
    const era = eraRaw ? (' ' + (new RegExp(BC, 'iu').test(eraRaw) ? D.bc : D.ad)) : '';
    if (pre && /entre|between/i.test(pre)) return `${pre}${l.y(A)} ${lang === 'en' ? 'and' : lang === 'es' ? 'y' : 'i'} ${l.y(B)}${era}`;
    if (pre && /from|des de|desde/i.test(pre)) return `${pre}${l.y(A)} ${lang === 'en' ? 'to' : lang === 'es' ? 'a' : 'a'} ${l.y(B)}${era}`;
    return (pre && !/^(in|en)\s/i.test(pre) ? pre : pre ? (lang === 'en' ? '' : pre) : '') + D.range(l.y(A), l.y(B)) + era;
  });
  // anys amb era
  s = s.replace(new RegExp(String.raw`\b(\d{1,5})\s*(${BC}|${AD})`, 'giu'), (m, y, era) => `${l.y(+y)} ${new RegExp(BC, 'iu').test(era) ? D.bc : D.ad}`);
  // qualsevol aC / dC / a.C. / d.C. / a. de C. / d. de C. solt (p. ex. després de "segle quatre dC")
  s = s.replace(/(?<![\p{L}])(?:a\.?\s*(?:de\s+)?C\.?|a\.?\s*n\.?\s*e\.?)(?![\p{L}])/giu, D.bc);
  s = s.replace(/(?<![\p{L}])(?:d\.?\s*(?:de\s+)?C\.?|d\.?\s*n\.?\s*e\.?)(?![\p{L}])/giu, D.ad);
  // anys sols (3-4 xifres, sense punt de milers)
  s = s.replace(/(?<![\d.,:])(\d{3,4})(?![\d.,:]\d)/g, (m, y) => l.y(+y));
  // la resta de nombres petits, en lletres
  s = s.replace(/(?<![\d.,:])(\d{1,2})(?![\d.,:]\d)/g, (m, n) => l.w(+n));
  return s;
}
