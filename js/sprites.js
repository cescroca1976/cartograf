// Figuretes animades (SVG) que representen què passa a cada escena: batalla, flota, conquesta,
// fundació, coronació, tractat, concili, migració, comerç, mort, casament, setge, llibre, ambaixada…
// Estil inspirat en el disseny de ChronoMap Studio (contorn fosc, colors càlids, animació suau).

const K = '#111';
const fig = (x, y, body, head = '#ffd796', s = 1) => `
  <circle cx="${x}" cy="${y}" r="${3.8 * s}" fill="${head}" stroke="${K}" stroke-width="1.1"/>
  <path d="M${x - 4.5 * s} ${y + 17 * s} L${x - 3 * s} ${y + 5 * s} L${x + 3 * s} ${y + 5 * s} L${x + 4.5 * s} ${y + 17 * s} Z" fill="${body}" stroke="${K}" stroke-width="1.1"/>`;

export const SPRITES = {
  battle: `<svg class="unit-sprite" width="66" height="44" viewBox="0 0 66 44">
    <ellipse cx="33" cy="37" rx="20" ry="5" fill="rgba(255,215,150,.22)"/>
    <g class="u-clash-l">${fig(21, 14, '#b84545', '#ff9c8c')}<line x1="24" y1="21" x2="35" y2="10" stroke="#f8fafc" stroke-width="2.4" stroke-linecap="round"/>
      <path d="M12 20 a5 6 0 0 0 0 11 l3 -1 v-9 z" fill="#8b5a2b" stroke="${K}" stroke-width="1"/></g>
    <g class="u-clash-r">${fig(45, 14, '#248a73', '#6ee7b7')}<line x1="42" y1="21" x2="31" y2="10" stroke="#f8fafc" stroke-width="2.4" stroke-linecap="round"/>
      <path d="M54 20 a5 6 0 0 1 0 11 l-3 -1 v-9 z" fill="#3b4f7a" stroke="${K}" stroke-width="1"/></g>
    <g class="u-spark"><polygon points="33,3 35,9 41,9 36,13 38,19 33,15 28,19 30,13 25,9 31,9" fill="#ffd796"/></g></svg>`,

  siege: `<svg class="unit-sprite" width="70" height="46" viewBox="0 0 70 46">
    <rect x="34" y="14" width="28" height="24" fill="#cdb894" stroke="${K}" stroke-width="1.3"/>
    <path d="M34 14 v-5 h5 v5 M43 14 v-5 h5 v5 M52 14 v-5 h5 v5 M57 14 v-5 h5 v5" fill="#cdb894" stroke="${K}" stroke-width="1.1"/>
    <path d="M44 38 v-9 q4 -5 8 0 v9 z" fill="#2c241b"/>
    <g class="u-catapult"><line x1="8" y1="36" x2="24" y2="36" stroke="#6b4423" stroke-width="3"/><line x1="16" y1="36" x2="24" y2="16" stroke="#8b5a2b" stroke-width="2.4" stroke-linecap="round"/>
      <circle cx="25" cy="14" r="3" fill="#555" stroke="${K}" stroke-width="1"/></g>
    <g class="u-spark" style="animation-duration:1.4s"><polygon points="40,4 42,8 46,8 43,11 44,15 40,12 36,15 37,11 34,8 38,8" fill="#ff8c4a"/></g></svg>`,

  naval: `<svg class="unit-sprite" width="84" height="42" viewBox="0 0 84 42"><g class="u-rock">
    <path d="M6 30 Q16 38 26 30 L24 27 L8 27 Z" fill="#8b5a2b" stroke="${K}" stroke-width="1.2"/><line x1="16" y1="27" x2="16" y2="11" stroke="#e5c89b" stroke-width="1.6"/><path d="M16 12 Q24 17 16 24 Z" fill="#f4efe6" stroke="#c9473a"/>
    <path d="M30 31 Q42 40 54 31 L52 27 L32 27 Z" fill="#7c4a21" stroke="${K}" stroke-width="1.3"/><line x1="42" y1="27" x2="42" y2="7" stroke="#ffd796" stroke-width="2"/><path d="M42 9 Q53 16 42 24 Z" fill="#fff8eb" stroke="#b84545" stroke-width="1.2"/><circle cx="45" cy="17" r="2.1" fill="#c9473a"/>
    <path d="M58 30 Q68 38 78 30 L76 27 L60 27 Z" fill="#8b5a2b" stroke="${K}" stroke-width="1.2"/><line x1="68" y1="27" x2="68" y2="12" stroke="#e5c89b" stroke-width="1.6"/><path d="M68 13 Q76 18 68 24 Z" fill="#f4efe6" stroke="#c9473a"/>
    </g><path class="u-wave" d="M2 38 q5 -3 10 0 t10 0 t10 0 t10 0 t10 0 t10 0 t10 0 t10 0" fill="none" stroke="rgba(190,225,255,.75)" stroke-width="1.4"/></svg>`,

  conquest: `<svg class="unit-sprite" width="68" height="42" viewBox="0 0 68 42">
    <g class="u-bob">${fig(16, 14, '#c97a3a')}<line x1="20" y1="24" x2="23" y2="9" stroke="#e2e8f0" stroke-width="1.5"/></g>
    <g class="u-bob-delay">${fig(34, 13, '#b84545', '#ffd796', 1.05)}<line x1="39" y1="24" x2="42" y2="5" stroke="#ffd796" stroke-width="1.8"/><polygon class="u-flag" points="42,5 54,8 42,12" fill="#f5b95b" stroke="${K}" stroke-width=".8"/></g>
    <g class="u-bob">${fig(52, 15, '#c97a3a')}</g></svg>`,

  foundation: `<svg class="unit-sprite" width="56" height="48" viewBox="0 0 56 48">
    <ellipse cx="28" cy="42" rx="20" ry="4" fill="rgba(255,215,150,.22)"/>
    <rect x="11" y="18" width="34" height="22" rx="2" fill="#d9c6a5" stroke="#1a1814" stroke-width="1.4"/>
    <rect x="11" y="11" width="8" height="9" fill="#c9b189" stroke="#1a1814" stroke-width="1.2"/><rect x="24" y="8" width="8" height="12" fill="#e6d6b8" stroke="#1a1814" stroke-width="1.2"/><rect x="37" y="11" width="8" height="9" fill="#c9b189" stroke="#1a1814" stroke-width="1.2"/>
    <path d="M24 40 L24 30 Q28 25 32 30 L32 40 Z" fill="#2c241b"/>
    <line x1="28" y1="8" x2="28" y2="1" stroke="#ffd796" stroke-width="1.6"/><polygon class="u-flag" points="28,1 37,3.5 28,6" fill="#ffd796"/></svg>`,

  crown: `<svg class="unit-sprite" width="54" height="46" viewBox="0 0 54 46">
    <circle cx="27" cy="24" r="15" fill="none" stroke="#ffd796" stroke-width="1.5" class="u-pulse-ring"/>
    <g class="u-float"><path d="M13 29 L16 14 L22 22 L27 11 L32 22 L38 14 L41 29 Z" fill="#ffd796" stroke="#1a160d" stroke-width="1.4" stroke-linejoin="round"/>
    <rect x="13" y="29" width="28" height="5" rx="1.5" fill="#d99b38" stroke="#1a160d" stroke-width="1.2"/>
    <circle cx="27" cy="31.5" r="1.6" fill="#c9473a"/><circle cx="19" cy="31.5" r="1.3" fill="#3b82f6"/><circle cx="35" cy="31.5" r="1.3" fill="#3b82f6"/></g></svg>`,

  treaty: `<svg class="unit-sprite" width="66" height="44" viewBox="0 0 66 44">
    <ellipse cx="33" cy="38" rx="20" ry="4.5" fill="rgba(255,215,150,.2)"/>
    ${fig(17, 13, '#3b4f7a')}${fig(49, 13, '#8e3b46')}
    <g class="u-float"><rect x="24" y="17" width="18" height="13" rx="1.5" fill="#f4e7c8" stroke="${K}" stroke-width="1.1"/><line x1="27" y1="21" x2="39" y2="21" stroke="#8b7a5a"/><line x1="27" y1="24" x2="37" y2="24" stroke="#8b7a5a"/>
    <circle cx="38" cy="28" r="2.6" fill="#c9473a" stroke="${K}" stroke-width=".8"/></g></svg>`,

  religion: `<svg class="unit-sprite" width="56" height="50" viewBox="0 0 56 50">
    <circle cx="28" cy="10" r="9" fill="rgba(255,236,180,.35)" class="u-pulse-ring"/>
    <path d="M14 44 V24 L28 14 L42 24 V44 Z" fill="#e8dcc0" stroke="${K}" stroke-width="1.3"/>
    <path d="M24 44 V35 q4 -5 8 0 V44 Z" fill="#3a2d1f"/><circle cx="28" cy="26" r="3" fill="#7db3e8" stroke="${K}"/>
    <line x1="28" y1="14" x2="28" y2="3" stroke="#ffd796" stroke-width="2"/><line x1="24" y1="6.5" x2="32" y2="6.5" stroke="#ffd796" stroke-width="2"/></svg>`,

  migration: `<svg class="unit-sprite" width="70" height="44" viewBox="0 0 70 44">
    <ellipse cx="35" cy="39" rx="24" ry="4" fill="rgba(255,215,150,.18)"/>
    <g class="u-walk">${fig(18, 14, '#7a6a4a')}<line x1="13" y1="20" x2="10" y2="34" stroke="#8b5a2b" stroke-width="1.6"/><circle cx="23" cy="21" r="4" fill="#c9a66b" stroke="${K}"/></g>
    <g class="u-walk-delay">${fig(35, 15, '#a0524a', '#ffd796', .95)}</g>
    <g class="u-walk">${fig(50, 20, '#5b6e8a', '#ffd796', .7)}</g></svg>`,

  trade: `<svg class="unit-sprite" width="70" height="46" viewBox="0 0 70 46">
    <g class="u-walk"><path d="M14 32 q2 -16 14 -14 q4 -8 10 -2 q6 -4 9 3 l6 -6 l2 2 l-4 8 q0 6 -4 9 v8 h-3 v-7 h-14 v7 h-3 v-8 q-6 0 -13 0 z" fill="#c69a5b" stroke="${K}" stroke-width="1.2"/>
      <rect x="24" y="14" width="14" height="7" rx="2" fill="#8e3b46" stroke="${K}"/></g>
    <g class="u-coin"><circle cx="58" cy="10" r="5" fill="#ffd796" stroke="${K}"/><text x="58" y="13" text-anchor="middle" font-size="7" font-weight="700" fill="#8b5a00">$</text></g></svg>`,

  death: `<svg class="unit-sprite" width="50" height="48" viewBox="0 0 50 48">
    <ellipse cx="25" cy="43" rx="18" ry="4" fill="rgba(0,0,0,.35)"/>
    <path d="M14 43 V18 q11 -14 22 0 V43 Z" fill="#9aa3ad" stroke="${K}" stroke-width="1.3"/>
    <line x1="25" y1="20" x2="25" y2="34" stroke="#3f4650" stroke-width="2"/><line x1="20" y1="25" x2="30" y2="25" stroke="#3f4650" stroke-width="2"/>
    <g class="u-flicker"><path d="M41 30 q-3 -5 0 -9 q3 4 0 9 z" fill="#ffb347"/><rect x="39.5" y="30" width="3" height="10" fill="#f4efe6" stroke="${K}" stroke-width=".7"/></g></svg>`,

  marriage: `<svg class="unit-sprite" width="60" height="46" viewBox="0 0 60 46">
    ${fig(20, 15, '#3b4f7a')}${fig(40, 15, '#c25b7a', '#ffd796')}
    <path d="M36 20 l-8 18 h16 z" fill="#c25b7a" stroke="${K}" stroke-width="1" opacity=".9"/>
    <g class="u-heart"><path d="M30 9 c-2 -4 -7 -2 -5 2 l5 5 l5 -5 c2 -4 -3 -6 -5 -2 z" fill="#e0475a" stroke="${K}" stroke-width=".8"/></g></svg>`,

  culture: `<svg class="unit-sprite" width="60" height="44" viewBox="0 0 60 44">
    <circle cx="30" cy="20" r="16" fill="rgba(255,236,180,.25)" class="u-pulse-ring"/>
    <g class="u-float"><path d="M8 14 q11 -4 22 2 q11 -6 22 -2 v22 q-11 -4 -22 2 q-11 -6 -22 -2 z" fill="#f4e7c8" stroke="${K}" stroke-width="1.3"/>
    <line x1="30" y1="16" x2="30" y2="38" stroke="#8b7a5a"/>
    <path d="M13 20 h12 M13 24 h10 M13 28 h12 M35 20 h12 M35 24 h9" stroke="#8e3b46" stroke-width="1.2"/>
    <circle cx="40" cy="30" r="2.4" fill="#ffd796" stroke="${K}" stroke-width=".7"/></g></svg>`,

  embassy: `<svg class="unit-sprite" width="66" height="44" viewBox="0 0 66 44">
    <g class="u-walk">${fig(16, 14, '#5b6e8a')}<line x1="22" y1="12" x2="22" y2="34" stroke="#8b5a2b" stroke-width="1.5"/><polygon points="22,12 31,15 22,18" fill="#ffd796" stroke="${K}" stroke-width=".7"/></g>
    ${fig(48, 14, '#8e3b46', '#ffd796', 1.05)}<path d="M43 10 l2 -4 l3 3 l3 -3 l2 4 z" fill="#ffd796" stroke="${K}" stroke-width=".7"/>
    <g class="u-float"><rect x="29" y="21" width="11" height="8" rx="1" fill="#f4e7c8" stroke="${K}"/></g></svg>`,

  revolt: `<svg class="unit-sprite" width="64" height="46" viewBox="0 0 64 46">
    <g class="u-bob">${fig(18, 16, '#6b7280')}<line x1="22" y1="22" x2="26" y2="6" stroke="#8b5a2b" stroke-width="1.6"/><path class="u-flicker" d="M26 6 q-4 -5 0 -8 q4 3 0 8z" fill="#ff8c4a"/></g>
    <g class="u-bob-delay">${fig(34, 15, '#9a3b3b')}<line x1="38" y1="20" x2="42" y2="8" stroke="#555" stroke-width="1.6"/></g>
    <g class="u-bob">${fig(49, 17, '#4b5563')}</g></svg>`,

  monument: `<svg class="unit-sprite" width="60" height="46" viewBox="0 0 60 46">
    <ellipse cx="30" cy="41" rx="22" ry="4" fill="rgba(255,215,150,.2)"/>
    <path d="M8 14 L30 4 L52 14 Z" fill="#e6d6b8" stroke="${K}" stroke-width="1.3"/><rect x="9" y="14" width="42" height="4" fill="#d9c6a5" stroke="${K}"/>
    <g fill="#efe3c8" stroke="${K}" stroke-width="1"><rect x="12" y="18" width="5" height="18"/><rect x="21" y="18" width="5" height="18"/><rect x="34" y="18" width="5" height="18"/><rect x="43" y="18" width="5" height="18"/></g>
    <rect x="7" y="36" width="46" height="4" fill="#cdb894" stroke="${K}"/><circle cx="30" cy="10" r="2" fill="#ffd796" class="u-twinkle"/></svg>`,
};

export const SPRITE_KINDS = Object.keys(SPRITES);

// figureta petita que recorre la fletxa mentre es dibuixa
export const MOVERS = {
  army: `<svg width="30" height="30" viewBox="0 0 30 30"><g class="u-bob">${fig(13, 7, '#b84545', '#ffd796', 1)}<line x1="17" y1="16" x2="20" y2="2" stroke="#e2e8f0" stroke-width="1.6"/><polygon points="20,2 28,4 20,7" fill="#f5b95b" stroke="${K}" stroke-width=".6"/></g></svg>`,
  fleet: `<svg width="34" height="28" viewBox="0 0 34 28"><g class="u-rock"><path d="M3 19 Q17 29 31 19 L29 15 L5 15 Z" fill="#7c4a21" stroke="${K}" stroke-width="1.2"/><line x1="17" y1="15" x2="17" y2="2" stroke="#ffd796" stroke-width="1.8"/><path d="M17 3 Q27 9 17 14 Z" fill="#fff8eb" stroke="#b84545"/></g></svg>`,
  migration: `<svg width="30" height="30" viewBox="0 0 30 30"><g class="u-walk">${fig(11, 7, '#7a6a4a')}<circle cx="17" cy="14" r="3.5" fill="#c9a66b" stroke="${K}"/>${fig(22, 12, '#a0524a', '#ffd796', .65)}</g></svg>`,
  trade: `<svg width="34" height="30" viewBox="0 0 34 30"><g class="u-walk"><path d="M4 20 q1 -10 9 -9 q3 -5 7 -1 q4 -2 6 2 l4 -4 l1.5 1.5 l-3 5 q0 4 -3 6 v6 h-2 v-5 h-9 v5 h-2 v-6 q-4 0 -8.5 0 z" fill="#c69a5b" stroke="${K}" stroke-width="1"/><rect x="11" y="9" width="9" height="4.5" rx="1.5" fill="#8e3b46" stroke="${K}" stroke-width=".7"/></g></svg>`,
};

const RULES = [
  ['siege', /\b(setge|assetja|siege|besieg|asedi|sitio de)/i],
  ['battle', /\b(batalla|battle|combat|lluita|derrota|victòria|vence|derrot|guerra contra|camps catal)/i],
  ['naval', /\b(flota|naval|armada|vaixell|nau |barco|ship|desembarc)/i],
  ['death', /\b(mor |mort|morir|va morir|assassina|executat|muere|muerte|dies|death|killed|enterrat)/i],
  ['marriage', /\b(es casa|casament|matrimoni|es va casar|casar-se|boda|marri|wedding|esposa)/i],
  ['crown', /\b(coronat|coronació|corona|proclamat|rei de|reina|emperador|emperadriu|regent|dinastia|rei |king|queen|crowned|rey )/i],
  ['treaty', /\b(tractat|pacte|acord|aliança|compra|venda|carta de|precepte|treaty|pact|alliance|tratado|signa)/i],
  ['religion', /\b(concili|bisbe|baptisme|batej|església|monestir|abadia|catedral|religi|profeta|déu|sant |council|church|monaster|iglesia|mazde|zoroastr|levit|jueu|cristi)/i],
  ['embassy', /\b(ambaixad|ambaixador|embajad|embassy|envoy|missatger)/i],
  ['culture', /\b(bíblia|llibre|còdex|codex|manuscrit|crònica|mosaic|pintura|icona|capitell|escrit|book|biblia|libro|art )/i],
  ['revolt', /\b(revolta|rebel|aixecament|revuelta|revolt|uprising|insurrec)/i],
  ['foundation', /\b(funda|fundació|fundada|capital|construeix|construcció|ciutat|found|built|fundó|principat|neix)/i],
  ['trade', /\b(comerç|mercader|ruta|radhanit|seda|perles|comercial|trade|merchant|comercio)/i],
  ['migration', /\b(diàspora|migra|exili|exiliats|refugia|retir|trasllad|fugida|emigr|exodus|huida)/i],
  ['conquest', /\b(conquesta|conquer|pren |ocupa|invasi|invade|entren|entra a|campanya|marxa|conquista|captur)/i],
  ['monument', /\b(santuari|temple|arc de|palau|monument|edifici|claustre|basílica)/i],
];

/** Tipus de figureta d'un esdeveniment: el que digui la història, o deduït del títol, del text i de les fletxes. */
export function spriteFor(ev) {
  if (ev.sprite && SPRITES[ev.sprite]) return ev.sprite;
  if (ev.sprite === 'none') return null;
  const t = ` ${ev.title || ''} `;
  for (const [k, re] of RULES) if (re.test(t)) return k;
  const kinds = (ev.arrows || []).map(a => a.kind);
  if (kinds.includes('fleet')) return 'naval';
  if (kinds.includes('army')) return 'conquest';
  if (kinds.includes('migration')) return 'migration';
  if (kinds.includes('trade')) return 'trade';
  const x = ` ${ev.text || ''} `;
  for (const [k, re] of RULES) if (re.test(x)) return k;
  return ev.noDefault ? null : 'monument';
}
