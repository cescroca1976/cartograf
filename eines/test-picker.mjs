// Prova la cerca d'imatges amb les API simulades (sense xarxa): node eines/test-picker.mjs
// Comprova que Wikimedia i «tot internet» tornen com a mínim 100 resultats, sense repetits i sense imatges modernes.
const store = {};
globalThis.localStorage = { getItem: k => store[k] ?? null, setItem: (k, v) => { store[k] = String(v); } };
globalThis.window = { app: null };
const calls = { commons: 0, openverse: 0, artic: 0, met: 0, cleveland: 0, wellcome: 0 };
const OTHER = process.env.POCS ? 5 : 80;   // resultats que donen els museus (POCS=1: gairebé cap)
const json = o => ({ ok: true, status: 200, json: async () => o });
const TOTAL = 400;   // fitxers que «hi ha» a Commons per a cada cerca
globalThis.fetch = async url => {
  const u = new URL(url), P = u.searchParams;
  if (u.host === 'commons.wikimedia.org' && P.get('generator') === 'search') {
    calls.commons++;
    const off = +(P.get('gsroffset') || 0), lim = +P.get('gsrlimit');
    if (lim > 50) throw new Error('gsrlimit > 50');
    const q = P.get('gsrsearch').replace(/\W+/g, '_').slice(0, 30), pages = {};
    for (let i = off; i < Math.min(TOTAL, off + lim); i++) {
      const modern = i % 4 === 3;   // 1 de cada 4 és una foto moderna: s'ha de descartar
      const title = `File:Atila ${modern ? 'skyline' : 'painting'} ${q} ${i}.jpg`;
      pages[i] = { index: i, title, imageinfo: [{ mime: 'image/jpeg', width: 1600, url: 'https://up/' + i + q, thumburl: 'https://th/' + i + q, extmetadata: { ObjectName: { value: 'Àtila ' + i } } }] };
    }
    return json({ query: { pages }, ...(off + lim < TOTAL ? { continue: { gsroffset: off + lim, continue: 'gsroffset||' } } : {}) });
  }
  if (u.host === 'commons.wikimedia.org') {   // fileInfo (modern o no)
    const file = P.get('titles').replace(/^File:/, '');
    const modern = /skyline/.test(file);
    return json({ query: { pages: { 1: { title: 'File:' + file, categories: [{ title: modern ? 'Category:City skylines' : 'Category:5th-century paintings' }], imageinfo: [{ extmetadata: { DateTimeOriginal: { value: modern ? '2015' : '1650' } } }] } } } });
  }
  if (u.host === 'www.wikidata.org') return json({ entities: { Q36724: {} } });
  if (u.host === 'api.openverse.org') {
    calls.openverse++;
    const page = +P.get('page'), size = +P.get('page_size');
    if (size > 20) throw new Error('page_size > 20');
    if (P.get('excluded_source') !== 'wikimedia') throw new Error('Openverse sense excloure Wikimedia');
    return json({ page, page_count: process.env.POCS ? 1 : 10, results: Array.from({ length: process.env.POCS ? 3 : size }, (_, i) => ({ id: `${page}-${i}-${P.get('q').length}`, url: `https://ov/${page}/${i}/${P.get('q').length}.jpg`, title: 'Atila ' + page + '-' + i, creator: 'x', source: 'flickr' })) });
  }
  if (u.host === 'api.artic.edu') { calls.artic++; return json({ data: Array.from({ length: Math.min(OTHER, +P.get('limit')) }, (_, i) => ({ id: i, title: 'Attila ' + i, image_id: 'img' + i })) }); }
  if (u.host === 'openaccess-api.clevelandart.org') { calls.cleveland++; return json({ data: Array.from({ length: Math.min(OTHER, +P.get('limit')) }, (_, i) => ({ id: i, title: 'Attila the Hun ' + i, creation_date: '1600', creators: [{ description: 'Anònim (Italian)' }], images: { web: { url: 'https://cma/' + i + '.jpg' } } })) }); }
  if (u.host === 'api.wellcomecollection.org') { calls.wellcome++; return json({ results: Array.from({ length: Math.min(OTHER, +P.get('pageSize')) }, (_, i) => ({ id: 'w' + i, thumbnail: { url: `https://iiif.wc/image/L${i}/info.json` }, source: { title: 'Attila, king of the Huns ' + i } })) }); }
  if (u.host === 'collectionapi.metmuseum.org') {
    calls.met++;
    if (u.pathname.endsWith('/search')) return json({ objectIDs: Array.from({ length: 80 }, (_, i) => i + 1) });
    const id = u.pathname.split('/').pop();
    return json({ objectID: id, title: 'Attila ' + id, primaryImageSmall: 'https://met/' + id + '.jpg' });
  }
  return { ok: false, status: 404, json: async () => ({}) };
};

const { searchOptions, searchWeb } = await import('../js/picker.js');
let fail = 0;
const check = (name, list, min) => {
  const dupSrc = list.length - new Set(list.map(c => c.src)).size;
  const modern = list.filter(c => /skyline/.test(c.file)).length;
  const ok = list.length >= min && !dupSrc && !modern;
  if (!ok) fail++;
  console.log(ok ? '✓' : '✗', name, `| ${list.length} resultats, ${dupSrc} repetits, ${modern} moderns`);
};
let partials = 0;
const story = { people: [{ id: 'p1', name: 'Àtila', wiki: 'Attila' }], events: [], doc: { blocks: [] } };
check('Wikimedia (persona)', await searchOptions({ kind: 'person', ref: { id: 'p1' } }, story, 'Àtila', 100, () => partials++), 100);
check('Wikimedia (paraula)', await searchOptions({ kind: 'ev' }, story, 'Àtila', 100), 100);
const web = await searchWeb('Àtila', 100, () => partials++, story, true);
check('Tot internet', web, 100);
// ha de ser diferent de Wikimedia: amb prou museus, cap resultat de Commons (sense prefix «xx:»)
const fromCommons = web.filter(c => !/^(ov|aic|met|cma|wc|gse):/.test(c.file)).length;
const wantCommons = process.env.POCS ? fromCommons > 0 : fromCommons === 0;
if (!wantCommons) fail++;
console.log(wantCommons ? '✓' : '✗', `Tot internet ≠ Wikimedia | ${fromCommons} de Commons (${process.env.POCS ? 'n\'hi ha d\'haver per arribar a 100' : 'hi ha prou museus: 0'})`);
console.log('crides', calls, '| actualitzacions parcials', partials);
if (!partials) { fail++; console.log('✗ no hi ha resultats parcials'); }
process.exit(fail ? 1 : 0);
