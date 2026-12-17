// Prova ràpida de la direcció de les fletxes de la fitxa: node eines/test-fitxa.mjs
globalThis.window = { d3: {} }; globalThis.d3 = {};
const { directConnections } = await import('../js/fitxa.js');
const cases = [
  ['Una comunitat jueva va sortir de Jerusalem cap a Narbona, on es va establir.', 'Narbona', ['Jerusalem'], ['Jerusalem -> Narbona']],
  ['Una comunitat jueva va sortir de Jerusalem cap a Narbona, on es va establir.', 'Jerusalem', ['Narbona'], ['Jerusalem -> Narbona']],
  ["Molts exiliats de Palestina es van establir prop de les valls del Roine, al Caire i a Tàrraco.", 'Tàrraco', ['Palestina', 'Roine', 'Caire'], ['Palestina -> Tàrraco', 'Palestina -> Roine', 'Palestina -> Caire']],
  ["Va ser capturada a Roma i l'any 414 es va casar a Narbona. Es van traslladar a Barcelona. Més tard va tornar a Roma i es va refugiar a Constantinoble.", 'Narbona', ['Roma', 'Barcelona', 'Constantinoble'], ['Narbona -> Barcelona', 'Barcelona -> Roma', 'Roma -> Constantinoble']],
  ["Guillem —de la dinastia de Narbona— va conquerir Anglaterra a la batalla de Hastings.", 'Hastings', ['Narbona', 'Anglaterra'], ['Narbona -> Anglaterra']],
  ['Els mercaders anaven de Barcelona a Alexandria i de Gènova a Tunis.', 'Barcelona', ['Alexandria', 'Gènova', 'Tunis'], ['Barcelona -> Alexandria', 'Gènova -> Tunis']],
  ["Molts exiliats de Palestina es van establir al Caire, a Tàrraco (Tarragona), a la zona de Sant Pere de Rodes —on alguns arqueòlegs fins i tot han plantejat que s'hi troben arrels de l'art romànic anteriors a les de la Llombardia italiana— i, molt especialment, al llarg de les desembocadures i valls dels rius Roine i Rin, arribant fins a les terres del nord de la Gàl·lia.", 'Jerusalem', ['Palestina', 'Caire', 'Tarragona', 'Sant Pere de Rodes', 'Roine', 'Rin', 'Gàl·lia'], ['Palestina -> Caire', 'Palestina -> Tarragona', 'Palestina -> Sant Pere de Rodes', 'Palestina -> Roine', 'Palestina -> Rin', 'Palestina -> Gàl·lia']],
];
// parelles que l'anàlisi (Gemini) ha donat al revés: el text mana
const explicitCases = [
  ['Una comunitat jueva va sortir de Jerusalem cap a Narbona, on es va establir.', 'Narbona', ['Jerusalem'], [['Narbona', 'Jerusalem']], ['Jerusalem -> Narbona']],
  ['Els exiliats de Palestina es van establir a Occitània.', 'Occitània', ['Palestina'], [['Occitània', 'Palestina']], ['Palestina -> Occitània']],
  ['Els mercaders anaven de Barcelona a Alexandria.', 'Barcelona', ['Alexandria'], [['Barcelona', 'Alexandria']], ['Barcelona -> Alexandria']],
];
for (const [text, city, names, explicit, want] of explicitCases) cases.push([text, city, names, want, explicit]);
let fail = 0;
for (const [text, city, names, want, explicit = []] of cases) {
  const got = directConnections({ text, city, names, explicit, sprite: '' });
  const miss = want.filter(w => !got.includes(w));
  const rev = got.filter(g => want.includes(g.split(' -> ').reverse().join(' -> ')));
  if (miss.length || rev.length) { fail++; console.log('✗', city, '| volia', want, '| surt', got); } else console.log('✓', city, '|', got.join(' ; '));
}
process.exit(fail ? 1 : 0);
