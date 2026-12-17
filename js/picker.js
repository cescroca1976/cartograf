// Busca opcions d'imatge a internet (Wikimedia Commons i Wikipedia, gratuïtes) per al que hi ha al visor:
// el personatge, l'objecte o el paratge. Mai fotos modernes: obres d'art, gravats, manuscrits, monedes,
// escultures, ruïnes i monuments antics (mateix filtre que la resta de l'app).
import { fileInfo } from './analyzer/images.js';

const THUMB = 1200;
const BAD = /(logo|flag|bandera|bandiera|coat[_ ]of[_ ]arms|escut|escudo|wappen|icon\b|symbol|signature|firma|locator|location[_ ]map|blank|\.svg|\.pdf|\.tif)/i;
const ARTSY = '(painting OR engraving OR manuscript OR mosaic OR fresco OR sculpture OR coin OR miniature OR relief OR ruins OR illustration)';
const strip = h => String(h ?? '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
const get = async u => { try { const r = await fetch(u); return r.ok ? await r.json() : null; } catch { return null; } };

async function qidOf(p) {
  if (!p?.wiki && !p?.name) return null;
  const base = 'https://www.wikidata.org/w/api.php?action=wbgetentities&format=json&origin=*&props=info&';
  for (const u of [p.wiki && base + 'sites=enwiki&titles=' + encodeURIComponent(p.wiki), base + 'sites=cawiki&titles=' + encodeURIComponent(p.name)].filter(Boolean)) {
    const j = await get(u);
    const id = Object.keys(j?.entities || {}).find(k => /^Q\d+$/.test(k));
    if (id) return id;
  }
  return null;
}

// Una pàgina de resultats de Commons (màx. 50: límit de l'API quan es demanen miniatures).
async function commonsPage(search, limit, offset = 0) {
  const u = `https://commons.wikimedia.org/w/api.php?action=query&format=json&origin=*&generator=search&gsrnamespace=6&gsrlimit=${Math.min(50, limit)}` +
    (offset ? `&gsroffset=${offset}` : '') +
    `&gsrsearch=${encodeURIComponent(search + ' filetype:bitmap')}&prop=imageinfo&iiprop=url|mime|size|extmetadata&iiextmetadatafilter=ObjectName|Artist|LicenseShortName|ImageDescription|Categories&iiurlwidth=${THUMB}`;
  const j = await get(u);
  const items = Object.values(j?.query?.pages || {}).sort((a, b) => (a.index ?? 0) - (b.index ?? 0)).map(p => {
    const ii = p.imageinfo?.[0];
    if (!ii || !/jpeg|png|webp/.test(ii.mime || '') || BAD.test(p.title) || (ii.width || 0) < 400) return null;
    const md = ii.extmetadata || {};
    const file = p.title.replace(/^File:/, '');
    return {
      file, src: ii.thumburl || ii.url, full: ii.url,
      title: (strip(md.ObjectName?.value) || file.replace(/\.[a-z]+$/i, '').replace(/_/g, ' ')).slice(0, 100),
      credit: [strip(md.Artist?.value).slice(0, 60), strip(md.LicenseShortName?.value)].filter(Boolean).join(' · ') || 'Wikimedia Commons',
      desc: strip(md.ImageDescription?.value).slice(0, 300) + ' ' + strip(md.Categories?.value),
    };
  }).filter(Boolean);
  // l'API diu on continua la cerca (gsroffset); si no ho diu, no n'hi ha més
  return { items, next: j?.continue?.gsroffset ?? null };
}

/** Fins a `limit` resultats de Commons, demanant pàgines de 50 seguides (gsroffset) mentre n'hi hagi.
 *  `onPage(llista)` rep cada pàgina tan bon punt arriba, per anar-les mostrant; si torna false, s'atura. */
async function commons(search, limit = 50, onPage) {
  const out = [];
  let offset = 0;
  while (out.length < limit) {
    const { items, next } = await commonsPage(search, limit - out.length > 25 ? 50 : limit - out.length, offset);
    out.push(...items);
    if (items.length && (await onPage?.(items)) === false) break;   // qui crida ja en té prou
    if (next == null || next <= offset) break;
    offset = next;
  }
  return out.slice(0, limit);
}

/** Text de cerca per a l'element del visor: extret directament del TEXT del document/escena (mai del títol d'una imatge errònia). */
export function subjectOf(it, story) {
  if (!it) return '';
  if (it.kind === 'person') {
    const p = story?.people?.find(x => x.id === it.ref?.id);
    return (p?.name || it.title || '').trim();
  }
  const dir = window.app?.director;
  const ev = it.kind === 'ev'
    ? story?.events?.[it.ref?.ei]
    : (dir?.active && dir.lastEvent != null ? story?.events?.[dir.lastEvent] : null);
  const blockIdx = ev?.block ?? (dir?.active ? dir.bi : null);
  const blockText = (blockIdx != null ? story?.doc?.blocks?.[blockIdx]?.text : '') || ev?.text || '';

  // 1. Noms propis / conceptes principals literals del paràgraf del text que està sonant ara
  if (blockText) {
    const used = new Set();
    const fromText = contextWordsFromText(blockText, used, 3);
    if (fromText.length) return fromText.join(' ');
  }
  // 2. Si el paràgraf no té noms propis, el títol de l'esdeveniment o el lloc del text
  if (ev?.title) return ev.title.replace(/\s*\(.*?\)\s*/g, ' ').trim();
  if (ev?.places?.[0]?.name) return ev.places[0].name.replace(/\s*\(.*?\)\s*/g, ' ').trim();
  // 3. Làmina del document: el seu peu original del document
  const c = (it.caption || it.title || '').replace(/^L[àa]mina\s+[IVXLC\d]+\.?\s*/i, '');
  return c.split(/[.:;]/)[0].slice(0, 80).trim();
}

// paraules clau: les que han d'aparèixer al títol o a la descripció de cada proposta
const STOP = new Set('the of and with from les els del dels de la el i a en per amb que un una uns unes al als lo los las y con por para sobre entre origen història història'.split(' '));
const fold = t => String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
export const keyTokens = q => [...new Set(fold(q).split(/[^a-z0-9]+/).filter(w => w.length > 2 && !STOP.has(w)))];
const stem = w => w.slice(0, Math.max(4, Math.ceil(w.length * 0.7)));
function hasKey(keys, text) {
  if (!keys.length) return true;
  const t = fold(text);
  const hit = keys.filter(k => t.includes(stem(k))).length;
  return keys.length <= 2 ? hit >= 1 : hit / keys.length >= 0.5;
}

/** Com a mínim n opcions [{file, src, full, title, credit}] de Wikimedia (si n'hi ha), sense repetir,
 *  sense imatges modernes i totes amb la paraula clau de la imatge actual. Pagina Commons de 50 en 50. */
export async function searchOptions(it, story, q, n = 100, onPartial) {
  const keys = keyTokens(q);
  const seen = new Set([it?.file, decodeURIComponent(String(it?.full || '').split('/').pop() || '')].filter(Boolean).map(s => s.replace(/_/g, ' ')));
  const out = [];
  const add = async (list, filter = true) => {
    const fresh = list.filter(c => !seen.has(c.file.replace(/_/g, ' ')) && (!filter || hasKey(keys, c.file + ' ' + c.title + ' ' + (c.desc || ''))));
    fresh.forEach(c => seen.add(c.file.replace(/_/g, ' ')));
    const infos = await Promise.all(fresh.map(c => fileInfo(c.file)));
    fresh.forEach((c, i) => { if (!infos[i].modern && out.length < n) { c.art = infos[i].art; out.push(c); } });
    onPartial?.(out.slice());
  };
  // fins a 4 pàgines (200 fitxers) per cerca: el filtre de modernitat i de paraula clau en descarta força
  const RAW = Math.max(200, n * 2);
  if (it?.kind === 'person') {
    const p = story?.people?.find(x => x.id === it.ref?.id) || { name: q };
    const qid = await qidOf(p);
    if (qid) await commons(`haswbstatement:P180=${qid}`, RAW, async l => { await add(l, false); return out.length < n; });   // fitxers que el representen (Wikidata «representa»)
  }
  const tries = [`${q} ${ARTSY}`, q, keys.join(' ') + ' ' + ARTSY, keys.join(' '), ...keys.map(k => `${k} ${ARTSY}`)];
  for (const s of [...new Set(tries.map(t => t.trim()).filter(Boolean))]) {
    if (out.length >= n) break;
    await commons(s, RAW, async l => { await add(l); return out.length < n; });
  }
  return out;
}

// ---------- cerca general a internet (gratuïta, sense clau) ----------
// Openverse (WordPress): 800 milions d'imatges de Flickr, museus (Met, Smithsonian, Rijksmuseum…), Wikimedia…
async function openverse(q, pages = 5, { art = true } = {}) {
  const out = [];
  // sense Wikimedia (ja té el seu botó); per defecte només obres d'art digitalitzades i il·lustracions (no fotos modernes)
  const extra = '&excluded_source=wikimedia' + (art ? '&category=digitized_artwork,illustration' : '');
  for (let page = 1; page <= pages; page++) {
    const j = await get(`https://api.openverse.org/v1/images/?q=${encodeURIComponent(q)}&page_size=20&page=${page}&mature=false${extra}`);
    for (const r of j?.results || []) {
      if (!r.url || /wikimedia/i.test(r.source || r.provider || '')) continue;
      out.push({
        file: 'ov:' + r.id, src: r.thumbnail || r.url, full: r.url, crop: [r.url, r.thumbnail].filter(Boolean),
        title: (r.title || q).slice(0, 100), credit: [r.creator, r.source || r.provider, (r.license || '').toUpperCase()].filter(Boolean).join(' · '),
        meta: { artwork: false, title: (r.title || '').slice(0, 100), artist: r.creator || '', date: '', museum: r.source && r.source !== 'flickr' ? r.source.replace(/_/g, ' ') : '', desc: '' },
      });
    }
    if (!j?.results?.length || j.page_count <= page) break;
  }
  return out;
}
// Cleveland Museum of Art (Open Access, sense clau): 30.000+ obres de domini públic
async function cleveland(q, limit = 60) {
  const j = await get(`https://openaccess-api.clevelandart.org/api/artworks/?q=${encodeURIComponent(q)}&has_image=1&cc0=1&limit=${limit}`);
  return (j?.data || []).filter(r => r.images?.web?.url).map(r => {
    const artist = (r.creators?.[0]?.description || '').split('(')[0].trim();
    const full = r.images.print?.url || r.images.web.url;
    return {
      file: 'cma:' + r.id, src: r.images.web.url, full, crop: [full, r.images.web.url],
      title: String(r.title || q).slice(0, 100), credit: [artist, r.creation_date, 'Cleveland Museum of Art'].filter(Boolean).join(' · '),
      desc: [r.type, r.culture?.join?.(' '), r.technique].filter(Boolean).join(' '),
      meta: { artwork: true, title: String(r.title || '').slice(0, 100), artist, date: r.creation_date || '', museum: 'Cleveland Museum of Art', desc: r.technique || '' },
    };
  });
}
// Wellcome Collection (sense clau): gravats, manuscrits i il·lustracions antigues
async function wellcome(q, limit = 60) {
  const j = await get(`https://api.wellcomecollection.org/catalogue/v2/images?query=${encodeURIComponent(q)}&pageSize=${Math.min(100, limit)}`);
  return (j?.results || []).filter(r => r.thumbnail?.url).map(r => {
    const base = r.thumbnail.url.replace(/\/info\.json$/, '');
    const title = String(r.source?.title || q).slice(0, 100);
    return {
      file: 'wc:' + r.id, src: base + '/full/!800,800/0/default.jpg', full: base + '/full/!1600,1600/0/default.jpg',
      crop: [base + '/full/!1600,1600/0/default.jpg', base + '/full/!800,800/0/default.jpg'],
      title, credit: 'Wellcome Collection',
      meta: { artwork: true, title, artist: '', date: '', museum: 'Wellcome Collection', desc: '' },
    };
  });
}
// Art Institute of Chicago: obres d'art amb fitxa completa (títol, autor, data, museu)
async function artic(q, limit = 60) {
  const j = await get(`https://api.artic.edu/api/v1/artworks/search?q=${encodeURIComponent(q)}&limit=${limit}&fields=id,title,image_id,artist_display,date_display,medium_display`);
  return (j?.data || []).filter(r => r.image_id).map(r => {
    const iiif = `https://www.artic.edu/iiif/2/${r.image_id}/full/`;
    return {
      file: 'aic:' + r.id, src: iiif + '843,/0/default.jpg', full: iiif + '1686,/0/default.jpg', crop: [iiif + '1686,/0/default.jpg', iiif + '843,/0/default.jpg'],
      title: r.title, credit: [r.artist_display?.split('\n')[0], 'Art Institute of Chicago'].filter(Boolean).join(' · '),
      meta: { artwork: true, title: r.title, artist: (r.artist_display || '').split('\n')[0], date: r.date_display || '', museum: 'Art Institute of Chicago', desc: r.medium_display || '' },
    };
  });
}

// Google Custom Search JSON API (oficial, 100 cerques gratuïtes/dia amb clau pròpia + motor cx)
export function googleCseConfig() {
  const rawKey = (localStorage.getItem('google-cse-key') || '').trim().replace(/^["']|["']$/g, '');
  let rawCx = (localStorage.getItem('google-cse-cx') || '').trim().replace(/^["']|["']$/g, '');
  // Si l'usuari ha enganxat l'URL o l'script sencer de Google CSE, n'extraiem només l'ID cx
  const m = rawCx.match(/(?:[?&]cx=|cx=)([a-zA-Z0-9:_-]+)/);
  if (m) rawCx = m[1];
  return { key: rawKey, cx: rawCx };
}
export const hasGoogleCse = () => { const c = googleCseConfig(); return !!(c.key && c.cx); };

async function googleImages(q, pages = 2) {
  const { key, cx } = googleCseConfig();
  if (!key || !cx) return [];
  const cleanQ = String(q || '').replace(/\s+/g, ' ').trim().slice(0, 120);
  if (!cleanQ) return [];
  const out = [];
  for (let p = 0; p < pages; p++) {
    const start = 1 + p * 10;
    const u = `https://www.googleapis.com/customsearch/v1?key=${encodeURIComponent(key)}&cx=${encodeURIComponent(cx)}&searchType=image&num=10&start=${start}&q=${encodeURIComponent(cleanQ)}`;
    const r = await fetch(u);
    if (!r.ok) {
      if (p > 0 && out.length) break; // Si la pàgina 1 ja ha funcionat, retorna els resultats obtinguts
      let msg = 'HTTP ' + r.status;
      try { msg = (await r.json()).error?.message || msg; } catch { /* res */ }
      if (/invalid argument/i.test(msg)) {
        msg += ' — Comprova a programmablesearchengine.google.com que «Cerca d\'imatges» i «Cerca a tot el web» estiguin activades i que l\'ID del motor (cx) sigui correcte.';
      }
      throw new Error('Google Custom Search: ' + msg);
    }
    const j = await r.json();
    for (const it of j.items || []) {
      if (!it.link) continue;
      const thumb = it.image?.thumbnailLink || it.link;
      out.push({
        file: 'gse:' + it.link.slice(-40),
        src: thumb,
        full: it.link,
        crop: [it.link, thumb].filter(Boolean),
        title: (it.title || cleanQ).slice(0, 100),
        credit: [it.displayLink, 'Google Imatges'].filter(Boolean).join(' · '),
        meta: { artwork: false, title: (it.title || '').slice(0, 100), artist: '', date: '', museum: it.displayLink || '', desc: (it.snippet || '').slice(0, 200) },
      });
    }
    if (!j.items?.length || j.items.length < 10) break;
  }
  return out;
}

/** Cerca directa a l'API oficial de Google Custom Search (Imatges) amb context històric. */
export async function searchGoogleImages(q, n = 20, onPartial, story = null, useContext = true) {
  const ctx = enrichQueryWithContext(q, story, useContext);
  const res = await googleImages(ctx.googleQuery || q, Math.min(3, Math.ceil(n / 10)));
  onPartial?.(res.slice(0, n));
  return res.slice(0, n);
}

// Metropolitan Museum of Art (The Met): 400.000+ obres d'art en alta resolució (gratuït, sense clau)
async function metMuseum(q, limit = 30) {
  const j = await get(`https://collectionapi.metmuseum.org/public/collection/v1/search?hasImages=true&q=${encodeURIComponent(q)}`);
  const ids = (j?.objectIDs || []).slice(0, limit);
  if (!ids.length) return [];
  const objs = await Promise.all(ids.map(id => get(`https://collectionapi.metmuseum.org/public/collection/v1/objects/${id}`)));
  return objs.filter(o => o?.primaryImageSmall || o?.primaryImage).map(o => ({
    file: 'met:' + o.objectID,
    src: o.primaryImageSmall || o.primaryImage,
    full: o.primaryImage || o.primaryImageSmall,
    crop: [o.primaryImage, o.primaryImageSmall].filter(Boolean),
    title: (o.title || q).slice(0, 100),
    credit: [o.artistDisplayName, o.objectDate, 'The Met'].filter(Boolean).join(' · '),
    meta: { artwork: true, title: (o.title || '').slice(0, 100), artist: o.artistDisplayName || '', date: o.objectDate || '', museum: 'Metropolitan Museum of Art', desc: o.medium || '' },
  }));
}

/** Extreu termes històrics / noms propis rellevants d'un fragment de text (sense repetir els de `used`). */
function contextWordsFromText(txt, used, max = 3) {
  if (!txt) return [];
  const out = [];
  // Prioritza noms propis (majúscules) i topònims/conceptes del paràgraf actual
  const re = /\p{Lu}[\p{L}·'’-]{2,}(?:\s+(?:de |del |d'|la |el |les |els )?\p{Lu}[\p{L}·'’-]{2,})*/gu;
  for (const m of String(txt).matchAll(re)) {
    const phrase = m[0].trim();
    const toks = keyTokens(phrase);
    if (!toks.length || toks.every(t => used.has(stem(t)))) continue;
    toks.forEach(t => used.add(stem(t)));
    out.push(phrase);
    if (out.length >= max) break;
  }
  return out;
}

/** Enriqueix una cerca (p. ex. «Atila») amb el context real del text/escena del documental. */
export function enrichQueryWithContext(q, story, useContext = true) {
  const s = story || window.app?.player?.story || null;
  const qClean = String(q || '').trim();
  const qf = fold(qClean);
  const qToks = keyTokens(qClean);
  const used = new Set(qToks.map(stem));

  // 1. Si coincideix amb algun personatge de la història, aprofita el seu nom de Wikipedia i rol
  let matchedPerson = null;
  if (s?.people?.length && qToks.length) {
    matchedPerson = s.people.find(p => {
      const names = [p.name, p.wiki, ...(p.aliases || [])].filter(Boolean).map(fold);
      return names.some(nm => nm === qf || qToks.every(t => nm.includes(stem(t))) || (nm.length >= 4 && qf.includes(nm)));
    }) || null;
  }

  if (!useContext) {
    return {
      person: matchedPerson,
      artQuery: `${qClean} ${ARTSY}`.trim(),
      webQuery: qClean,
      googleQuery: qClean,
      strictKeys: keyTokens(qClean),
    };
  }

  const baseQuery = matchedPerson?.wiki && !qf.includes(fold(matchedPerson.wiki))
    ? `${qClean} ${matchedPerson.wiki}${matchedPerson.role ? ' ' + matchedPerson.role.split(/[,.]/)[0] : ''}`
    : (matchedPerson?.role && !qf.includes(fold(matchedPerson.role.split(/[,.]/)[0]))
      ? `${qClean} ${matchedPerson.role.split(/[,.]/)[0]}`
      : qClean);
  keyTokens(baseQuery).forEach(t => used.add(stem(t)));

  // 2. Context del paràgraf/escena actual + títol de la història + època
  const dir = window.app?.director;
  const pl = window.app?.player;
  const ev = dir?.active && dir.lastEvent != null
    ? s?.events?.[dir.lastEvent]
    : (pl?.lastShown >= 0 ? s?.events?.[pl.lastShown] : null);
  const curBlockText = dir?.active ? (s?.doc?.blocks?.[dir.bi]?.text || '') : (ev?.text || '');

  const ctxParts = [];
  // Llocs de l'escena actual
  for (const place of ev?.places || []) {
    const nm = String(place?.name || '').replace(/\s*\(.*\)$/, '').trim();
    const toks = keyTokens(nm);
    if (nm && toks.length && !toks.every(t => used.has(stem(t)))) {
      toks.forEach(t => used.add(stem(t)));
      ctxParts.push(nm);
      if (ctxParts.length >= 1) break;
    }
  }
  // Noms propis / context del paràgraf actual i del títol de la història
  if (ctxParts.length < 2) {
    ctxParts.push(...contextWordsFromText(curBlockText, used, 2 - ctxParts.length));
  }
  if (ctxParts.length < 2 && s?.title) {
    ctxParts.push(...contextWordsFromText(s.title, used, 2 - ctxParts.length));
  }
  // Època/any si és històric
  const evYear = ev?.year ?? s?.start;
  if (typeof evYear === 'number' && Number.isFinite(evYear) && Math.abs(evYear) < 1950) {
    const century = evYear < 0 ? 'antiguitat' : evYear < 1500 ? 'edat mitjana' : 'història';
    if (!used.has(stem(century))) ctxParts.push(century);
  }

  const extra = ctxParts.slice(0, 3).join(' ');
  const googleQuery = `${baseQuery}${extra ? ' ' + extra : ''}`.replace(/\s+/g, ' ').trim();
  return {
    person: matchedPerson,
    artQuery: `${matchedPerson?.wiki || qClean} ${ARTSY}`.trim(),
    webQuery: googleQuery,
    googleQuery,
    strictKeys: keyTokens(matchedPerson ? `${qClean} ${matchedPerson.wiki || ''} ${matchedPerson.name || ''}` : qClean),
  };
}

/** Retorna la cerca final amb context del text que s'enviarà a Google Imatges / Tot internet. */
export function buildContextualQuery(q, story, useContext = true) {
  return enrichQueryWithContext(q, story, useContext).googleQuery;
}

/** Cerca general (per veu o escrita) enriquida amb el context de la història: com a mínim n resultats (si n'hi ha).
 *  És una cerca DIFERENT de «Wikimedia»: primer museus i arxius de fora de Wikimedia (The Met, Art Institute of Chicago,
 *  Cleveland, Wellcome) i Openverse sense Wikimedia; Wikimedia Commons només omple el que falti fins a n, al final. */
export async function searchWeb(q, n = 100, onPartial, story = null, useContext = true) {
  const ctx = enrichQueryWithContext(q, story, useContext);
  const other = [[], [], [], [], [], [], []];   // 0 Google, 1 Met, 2 AIC, 3 Cleveland, 4 Wellcome, 5 Openverse (art), 6 Openverse (tot)
  const wiki = [[], []];                        // Commons «representa» (P180) i Commons amb context: només per completar
  const interleave = (lists, out, seen) => {
    const longest = Math.max(0, ...lists.map(l => l.length));
    for (let i = 0; out.length < n && i < longest; i++) {
      for (const l of lists) {
        const c = l[i];
        if (c && !seen.has(c.src) && !seen.has(c.file)) { seen.add(c.src); seen.add(c.file); out.push(c); }
      }
    }
  };
  const merge = () => {
    const out = [], seen = new Set();
    interleave(other, out, seen);
    interleave(wiki, out, seen);
    return out.slice(0, n);
  };
  const strict = c => hasKey(ctx.strictKeys, c.file + ' ' + c.title + ' ' + (c.desc || '') + ' ' + (c.credit || ''));
  const push = (lists, i, l) => { lists[i].push(...l); onPartial?.(merge()); };
  // Commons: fora fotos modernes (mateix filtre que a «Wikimedia»)
  const antique = async l => { const infos = await Promise.all(l.map(c => fileInfo(c.file))); return l.filter((c, i) => !infos[i].modern); };
  const subject = ctx.person?.wiki || q;
  const nonWiki = () => { const o = []; interleave(other, o, new Set()); return o.length; };

  await Promise.all([
    // 0: Google Custom Search API (si l'usuari l'ha configurat a ☁ Drive → Configuració)
    hasGoogleCse() ? googleImages(ctx.webQuery, 1).then(l => push(other, 0, l)) : null,
    metMuseum(subject, 40).then(l => push(other, 1, l)),
    artic(subject, 80).then(l => push(other, 2, l)),
    cleveland(subject, 60).then(l => push(other, 3, l.filter(strict))),
    wellcome(subject, 60).then(l => push(other, 4, l.filter(strict))),
    // Openverse (Flickr Commons, Smithsonian, Rijksmuseum, Europeana, museus…) amb context històric, 5 pàgines de 20
    openverse(ctx.webQuery, 5).then(l => push(other, 5, l.filter(strict))),
  ].map(p => Promise.resolve(p).catch(() => {})));

  // si encara no n'hi ha prou: Openverse amb la paraula sola i amb totes les categories
  if (nonWiki() < n) {
    const plain = String(q || '').trim();
    await Promise.all([
      plain !== ctx.webQuery ? openverse(plain, 5).then(l => push(other, 6, l.filter(strict))) : null,
      openverse(plain, 5, { art: false }).then(l => push(other, 6, l.filter(strict))),
    ].map(p => Promise.resolve(p).catch(() => {})));
  }
  // i, només per arribar al mínim, Wikimedia Commons (sense fotos modernes)
  if (merge().length < n) {
    const RAW = Math.max(150, n + 50);
    const stopAt = () => merge().length < n;
    await Promise.all([
      (async () => {
        const qid = await qidOf(ctx.person || { name: q });
        if (qid) await commons(`haswbstatement:P180=${qid}`, RAW, async l => { push(wiki, 0, await antique(l)); return stopAt(); });
      })(),
      commons(ctx.artQuery, RAW, async l => { push(wiki, 1, await antique(l.filter(strict))); return stopAt(); }),
    ].map(p => p.catch(() => {})));
  }
  return merge();
}
