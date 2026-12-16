// Imatges gratuïtes per a cada escena: Wikipedia (imatge principal de l'article) i Wikimedia Commons.
// Sense clau ni crèdits: les API de Wikimedia accepten peticions des del navegador (origin=*).
// Cada esdeveniment pot portar `visuals: [{q, type}]` (suggerits per Gemini o escrits a mà);
// si no en porta, es busca pel títol i pel primer lloc.

const THUMB = 800;
const cache = new Map();

const sleep = ms => new Promise(r => setTimeout(r, ms));
async function getJSON(url, signal) {
  if (cache.has(url)) return cache.get(url);
  const p = (async () => {
    // Wikimedia limita les ràfegues: si diu 429 o falla, s'espera i es torna a provar
    for (let k = 0; k < 4; k++) {
      try {
        const r = await fetch(url, { signal });
        if (r.ok) return await r.json();
        if (r.status !== 429 && r.status < 500) return null;
      } catch (e) { if (signal?.aborted) return null; }
      await sleep(1200 * (k + 1) + Math.random() * 400);
    }
    return null;
  })();
  cache.set(url, p);
  const v = await p;
  if (v == null) cache.delete(url);
  return v;
}

// semblança entre la consulta i el títol trobat (per descartar resultats que no hi tenen res a veure)
const STOP = new Set('the of de la el els les l d del dels i y and a en al von der di da du le san sant st saint'.split(' '));
const toks = t => String(t || '').replace(/[·•]/g, '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().split(/[^a-z0-9]+/).filter(w => w.length > 1 && !STOP.has(w));
export function similar(q, title, min = 0.6) {
  const a = toks(q), bt = toks(title), b = new Set(bt);
  if (!a.length) return false;
  if (a.length === 1) return bt[0] === a[0];
  const stem = w => w.slice(0, Math.max(4, Math.ceil(w.length * 0.7)));
  const bs = new Set([...b].map(stem));
  const hit = a.filter(w => b.has(w) || bs.has(stem(w))).length;
  return hit / a.length >= min;
}

const strip = html => String(html || '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
const BAD = /(logo|flag|bandera|bandiera|coat[_ ]of[_ ]arms|escut|escudo|wappen|icon|symbol|signature|firma|locator|location[_ ]map|blank|\.svg)/i;

/** Imatge principal de l'article de Wikipedia que millor coincideix amb `q`. */
export async function wikiImage(q, lang = 'ca', signal, { search = true } = {}) {
  const base = `https://${lang}.wikipedia.org/w/api.php?action=query&format=json&origin=*&redirects=1&prop=pageimages|description|info&inprop=url&piprop=thumbnail|name|original&pithumbsize=${THUMB}&pilicense=free`;
  let j = await getJSON(`${base}&titles=${encodeURIComponent(q)}`, signal);
  let page = j && Object.values(j.query?.pages || {}).find(p => !('missing' in p) && p.thumbnail);
  if (!page && search) {
    j = await getJSON(`${base}&generator=search&gsrlimit=3&gsrsearch=${encodeURIComponent(q)}`, signal);
    page = j && Object.values(j.query?.pages || {}).sort((a, b) => (a.index ?? 0) - (b.index ?? 0)).find(p => p.thumbnail && similar(q, p.title));
  }
  if (!page || BAD.test(page.pageimage || '')) return null;
  return {
    file: page.pageimage, src: page.thumbnail.source, full: page.original?.source || page.thumbnail.source,
    title: page.title, caption: page.description || '', page: page.fullurl, credit: `Wikipedia (${lang})`,
  };
}

/** Cerca fotos i obres d'art a Wikimedia Commons. */
export async function commonsSearch(q, n = 2, signal) {
  const url = `https://commons.wikimedia.org/w/api.php?action=query&format=json&origin=*&generator=search&gsrnamespace=6&gsrlimit=8` +
    `&gsrsearch=${encodeURIComponent(q + ' filetype:bitmap')}&prop=imageinfo&iiprop=url|mime|extmetadata&iiurlwidth=${THUMB}`;
  const j = await getJSON(url, signal);
  const pages = Object.values(j?.query?.pages || {}).sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
  const out = [];
  for (const p of pages) {
    const ii = p.imageinfo?.[0];
    if (!ii || !/jpeg|png|webp/.test(ii.mime || '') || BAD.test(p.title)) continue;
    if (!similar(q, p.title.replace(/^File:/, '') + ' ' + strip(ii.extmetadata?.ObjectName?.value), 0.5)) continue;
    if ((ii.thumbwidth || 0) < 300) continue;
    const md = ii.extmetadata || {};
    const name = strip(md.ObjectName?.value) || p.title.replace(/^File:|^Fitxer:/, '').replace(/\.[a-z]+$/i, '').replace(/_/g, ' ');
    const artist = strip(md.Artist?.value).slice(0, 60);
    out.push({
      file: p.title.replace(/^File:/, ''), src: ii.thumburl || ii.url, full: ii.url, title: name.slice(0, 90), caption: strip(md.ImageDescription?.value).slice(0, 180),
      page: ii.descriptionurl, credit: [artist, strip(md.LicenseShortName?.value)].filter(Boolean).join(' · ') || 'Wikimedia Commons',
    });
    if (out.length >= n) break;
  }
  return out;
}

// ---------- res d'imatges modernes ----------
// Es miren la data i les categories del fitxer a Commons: fora les fotos actuals de ciutats, panoràmiques,
// vistes aèries, banderes, mapes actuals… Sí: pintures, manuscrits, mosaics, monedes, escultures, gravats,
// mapes antics, ruïnes i monuments antics.
const HISTORIC = /paint|pintura|manuscript|manuscrit|illuminat|miniature|mosaic|coin|moneda|numismat|sculpt|statue|bust|relief|fresco|engraving|gravat|etching|drawing|illustrat|tapestr|icon|codex|bible|book of|old maps|maps of the|historical maps|ancient|antiqu|archaeolog|ruins|medieval|romanesque|gothic|byzantine|roman |sasanian|umayyad|carolingian|merovingian|visigoth|museum|louvre|metropolitan|british library|biblioth|artefact|artifact|portrait|stele|inscription|sarcophag|capital \(architecture\)|cloister|abbey|monaster|cathedral|basilica|castle|mausoleum|temple|ziggurat|obelisk|seal|charter|parchment/i;
const MODERN = /skyline|panorama|aerial|cityscape|airport|street|at night|night view|modern|contemporary|flag of|flags|football|stadium|satellite|nasa|tourism|tourist|traffic|railway|train|highway|motorway|harbour at|port of .* (19|20)\d\d|selfie|concert|band\b|politician|election|protest|demonstration|20[0-2]\d|19[6-9]\d/i;
const ART = /paint|pintura|manuscript|manuscrit|illuminat|miniature|mosaic|fresco|engraving|gravat|etching|drawing|lithograph|illustrat|tapestr|watercolou?r|aquarel|old maps|historical maps|codex|chronicle|icon\b/i;
const TEMPLE = /temple|church|església|cathedral|catedral|basilica|basílica|mosque|mesquita|monaster|abbey|abadia|ziggurat|synagogue|sinagoga|chapel|capella|shrine|sanctuar|fire temple|pagoda|cloister|claustre|serapeum|parthenon/i;
const infoCache = new Map();
/** Metadades d'un fitxer de Commons: si és modern, si és una obra d'art antiga, si és un temple. */
export function fileInfo(file, signal) {
  if (!file) return Promise.resolve({ modern: false, art: false, temple: false });
  if (!infoCache.has(file)) infoCache.set(file, (async () => {
    const j = await getJSON(`https://commons.wikimedia.org/w/api.php?action=query&format=json&origin=*&prop=imageinfo|categories&iiprop=extmetadata&cllimit=60&titles=${encodeURIComponent('File:' + file)}`, signal);
    const pg = j && Object.values(j.query?.pages || {})[0];
    if (!pg) return { modern: false, art: false, temple: TEMPLE.test(file) };
    const md = pg.imageinfo?.[0]?.extmetadata || {};
    const cats = (pg.categories || []).map(c => c.title.replace(/^Category:/, '')).join(' | ') + ' | ' + strip(md.Categories?.value);
    const text = [file, cats, strip(md.ImageDescription?.value), strip(md.ObjectName?.value)].join(' | ');
    const y = Number((strip(md.DateTimeOriginal?.value).match(/\b(1[0-9]{3}|20[0-9]{2})\b/) || [])[1] || 0);
    const historic = HISTORIC.test(text);
    let modern = false;
    if (MODERN.test(file) || MODERN.test(cats)) modern = !historic || /skyline|panorama|aerial|airport|flag of|satellite|nasa|stadium/i.test(file + cats);
    else if (y >= 1900 && !historic) modern = true;
    else if (!y && !historic) modern = true;   // sense data ni res que indiqui antiguitat: millor no
    const art = ART.test(text) && !(y >= 1900 && !/paint|mosaic|fresco|manuscript/i.test(text));
    return { modern, art, temple: TEMPLE.test(text) };
  })().catch(() => ({ modern: false, art: false, temple: false })));
  return infoCache.get(file);
}
export async function isModern(file, signal) { return (await fileInfo(file, signal)).modern; }

/** Consultes d'imatge d'un esdeveniment. */
export function visualQueries(ev) {
  // 1) la paraula clau de l'escena (personatge, temple, objecte o paratge); 2) les altres cerques; 3) títol i lloc
  const norm = v => (typeof v === 'string' ? { q: v } : v);
  const qs = [ev.keyword, ...(Array.isArray(ev.visuals) ? ev.visuals : [])].map(norm).filter(v => v?.q);
  // amb fitxa de paràgraf, només es busquen els seus personatges i llocs (res del títol ni d'altres temes)
  if (!ev.fitxa) {
    qs.push({ q: ev.title, type: 'esdeveniment' });
    const pl = ev.places?.find(p => p.name);
    if (pl) qs.push({ q: pl.name, type: 'lloc' });
  }
  const seen = new Set();
  return qs.filter(v => !seen.has(v.q.toLowerCase()) && seen.add(v.q.toLowerCase()));
}

/**
 * Afegeix `images` a cada esdeveniment (com a molt perEvent), sense repetir imatges en tota la història.
 * Ordre per a cada consulta: Wikipedia en l'idioma de la història → Wikipedia en anglès → Commons.
 */
export async function enrichStoryImages(story, { perEvent = 3, onProgress, signal, overwrite = false, historicOnly = true } = {}) {
  const lang = story.lang || 'ca';
  const used = new Set();
  story.events.forEach(ev => (ev.images || []).forEach(im => used.add(im.src)));
  if (story.doc?.images) story.doc.images.forEach(im => used.add(im.src));
  let done = 0, found = 0;
  const todo = story.events.filter(ev => overwrite || !(ev.images?.length));
  const work = async ev => {
    const imgs = overwrite ? [] : (ev.images || []).slice();
    for (const v of visualQueries(ev)) {
      if (imgs.length >= perEvent || signal?.aborted) break;
      const cands = [];
      const place = /^(lloc|paratge|ciutat|regió)$/.test(v.type || '');
      if (place && historicOnly) {
        // paratges: quadres o gravats que el representin, o el temple principal
        for (const suf of [' painting', ' ancient', ' temple', ' cathedral', ' engraving']) cands.push(...await commonsSearch((v.commons || v.q) + suf, 2, signal));
      }
      const w = await wikiImage(v.q, lang, signal, { search: false }) || (lang !== 'en' ? await wikiImage(v.q, 'en', signal, { search: false }) : null) ||
        await wikiImage(v.q, lang, signal) || (lang !== 'en' ? await wikiImage(v.q, 'en', signal) : null);
      if (w) cands.push(w);
      cands.push(...await commonsSearch(v.commons || v.q, 3, signal));
      if (historicOnly && v.type !== 'obra') cands.push(...await commonsSearch((v.commons || v.q) + ' painting', 2, signal));
      let pick = null;
      for (const c of cands) {
        if (used.has(c.src)) continue;
        if (historicOnly) {
          const inf = await fileInfo(c.file, signal);
          if (inf.modern) continue;
          if (place && !inf.art && !inf.temple) continue;
        }
        pick = c; break;
      }
      if (pick) { used.add(pick.src); imgs.push({ ...pick, type: v.type || 'esdeveniment', title: v.label || pick.title, q: v.q }); }
    }
    // si encara en falten, una cerca general a Commons amb el títol
    if (!ev.fitxa && imgs.length < Math.min(2, perEvent) && !signal?.aborted) {
      for (const c of await commonsSearch(ev.title, 3, signal)) {
        if (imgs.length >= Math.min(2, perEvent)) break;
        if (used.has(c.src) || (historicOnly && await isModern(c.file, signal))) continue;
        used.add(c.src); imgs.push({ ...c, type: 'esdeveniment' });
      }
    }
    ev.images = imgs;
    found += imgs.length;
    onProgress?.(`Imatges: ${++done}/${todo.length} escenes (${found} trobades)`);
  };
  // 2 alhora, per no saturar Wikimedia
  const queue = todo.slice();
  await Promise.all(Array.from({ length: 2 }, async () => { while (queue.length && !signal?.aborted) { await work(queue.shift()); await sleep(150); } }));
  const people = await enrichPeopleImages(story, { onProgress, signal, overwrite, used });
  return { found, events: todo.length, people };
}

/**
 * Si la IA no ha fet la llista de personatges (mode automàtic, o resposta incompleta),
 * se'n fa una amb les cerques d'imatge de tipus «personatge» de cada escena: viu allà on passa l'escena, aquell any.
 */
export function peopleFromEvents(story) {
  if (story.people?.length) return story.people;
  const by = new Map();
  for (const ev of story.events || []) {
    const pl = (ev.places || []).find(p => Array.isArray(p.coord));
    for (const v of ev.visuals || []) {
      if (typeof v !== 'object' || v.type !== 'personatge' || !v.q) continue;
      const id = v.q.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-');
      const p = by.get(id) || { id, name: v.label || v.q.replace(/\s*\(.*\)$/, ''), wiki: v.q, aliases: [], homes: [] };
      if (pl) p.homes.push({ from: ev.year, to: ev.year, place: pl.name, coord: pl.coord });
      by.set(id, p);
    }
  }
  story.people = [...by.values()].filter(p => p.homes.length);
  return story.people;
}

/** Nom del personatge en l'idioma de la història (enllaç entre Viquipèdies), per poder-lo reconèixer quan la veu el diu. */
async function localName(title, lang, signal) {
  if (!title || lang === 'en') return null;
  const j = await getJSON(`https://en.wikipedia.org/w/api.php?action=query&format=json&origin=*&redirects=1&prop=langlinks&lllang=${lang}&titles=${encodeURIComponent(title)}`, signal);
  const pg = j && Object.values(j.query?.pages || {})[0];
  const t = pg?.langlinks?.[0]?.['*'];
  return t ? t.replace(/\s*\(.*\)$/, '') : null;
}

/** Retrat de cada personatge (story.people): article de Wikipedia → Commons "retrat". */
export async function enrichPeopleImages(story, { onProgress, signal, overwrite = false, used = new Set() } = {}) {
  const lang = story.lang || 'ca';
  const todo = (story.people || []).filter(p => overwrite || !p.image?.src);
  let done = 0, found = 0;
  // noms locals: també per als que ja tenen retrat
  for (const p of story.people || []) {
    if (signal?.aborted || !p.wiki) continue;
    try {
      const ln = await localName(p.wiki, lang, signal);
      if (ln && ln !== p.name && !(p.aliases ||= []).includes(ln)) p.aliases.push(ln);
    } catch { /* sense xarxa: es queda amb el nom que té */ }
  }
  const work = async p => {
    const q = p.wiki || p.name;
    const cands = [];
    const w = await wikiImage(q, 'en', signal, { search: false }) || (lang !== 'en' ? await wikiImage(p.name, lang, signal, { search: false }) : null);
    if (w) cands.push(w);
    cands.push(...await commonsSearch(q + ' portrait', 2, signal), ...await commonsSearch(q, 2, signal));
    for (const c of cands) {
      if (used.has(c.src)) continue;
      const inf = await fileInfo(c.file, signal);
      if (inf.modern || /\b(19[0-9]\d|20\d\d)\b/.test(c.file || '') && !inf.art) continue;
      // fora de l'article de Wikipedia, només retrats antics: pintures, monedes, busts, mosaics, manuscrits…
      if (c !== w && !inf.art && !/coin|solidus|denar|dirham|bust|statue|mosaic|diptych|relief|seal|segell|manuscript|portrait|retrat|tomb/i.test((c.file || '') + ' ' + (c.title || ''))) continue;
      used.add(c.src); p.image = { ...c, type: 'personatge' }; found++; break;
    }
    onProgress?.(`Retrats: ${++done}/${todo.length} personatges (${found} trobats)`);
  };
  const queue = todo.slice();
  await Promise.all(Array.from({ length: 2 }, async () => { while (queue.length && !signal?.aborted) { await work(queue.shift()); await sleep(150); } }));
  return found;
}
