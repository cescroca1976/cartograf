import { loadGeo, geo } from './geo.js';
import { identifyImage, sha1Of } from './identify.js';
import { searchOptions, searchWeb, searchGoogleImages, hasGoogleCse, buildContextualQuery, subjectOf } from './picker.js';
import { Viewer } from './viewer.js';
import { loadEdited, saveEdited, dropEdited, editKey, countEdit, editSummary, editTotal, readImageFile } from './edits.js';
import { HistoryMap } from './map.js';
import { Overlay } from './overlay.js';
import { Narrator } from './narrator.js';
import { Player } from './player.js';
import { normalizeStory, formatYear, withEra, ARROW_KINDS } from './story.js';
import { localLookup } from './analyzer/gazetteer.js';
import { fixPlaces, onLand } from './placefix.js';
import { fitxaFor, applyFitxes, imageFitsFitxa, missingPlaces, unknownPlaceCandidates, fold as foldName } from './fitxa.js';
import { lookup as wdLookup } from './analyzer/wikidata.js';
import { enrichStoryImages } from './analyzer/images.js';
import { spriteFor } from './sprites.js';
import { DocDirector, fmtClock } from './documentary.js';
import { initCloud } from './cloudui.js';

const $ = s => document.querySelector(s);
const ui = {};
let player, hmap, narrator, director, viewer, cloud, storySrc = null;
// controlador actiu: el documental si la història porta document, si no el reproductor normal
const ctl = () => (director?.active ? director : player);

async function boot() {
  await loadGeo('data/');
  hmap = new HistoryMap('map', { theme: localStorage.getItem('theme2') || 'chrono' });
  await hmap.ready;
  const overlay = new Overlay(hmap.map, $('#overlay'));
  overlay.setRivers(geo.rivers, 'ca');
  narrator = new Narrator();
  player = new Player({ hmap, overlay, narrator, ui });
  director = new DocDirector({ player, narrator, ui });
  viewer = new Viewer($('#viewer'), { story: () => player?.story, dwell: it => (director?.active ? (it.kind === 'doc' ? 6500 : 4300) : 2600) });
  window.app = { player, hmap, overlay, narrator, director, loadStory, viewer };
  wireControls();
  cloud = initCloud({ toast, loadStory, getStory: () => player?.story, director });

  const params = new URLSearchParams(location.search);
  let story = null;
  if (params.get('drive')) {
    // història desada a Google Drive (?drive=ID)
    storySrc = 'drive:' + params.get('drive');
    $('#loading').classList.add('done');
    story = await cloud.openFromDrive(params.get('drive'), await loadEdited(editKey(null, storySrc)));
  }
  if (!story && params.get('story')) {
    storySrc = params.get('story');
    // si hi ha una versió editada a mà d'aquesta història, s'obre aquesta
    const ed = await loadEdited(editKey(null, storySrc));
    if (ed) { story = ed; setTimeout(() => toast(`S'ha obert la versió editada (${editSummary(ed) || 'amb canvis'}). Per tornar a l'original: ⚙ → «Descarta totes les edicions».`, 9000), 1500); }
    else story = await fetch(storySrc).then(r => r.json()).catch(() => null);
  }
  if (!story && params.get('saved') !== null) story = JSON.parse(localStorage.getItem('story') || 'null');
  if (!story) story = await fetch('stories/corona-arago.json').then(r => r.json());
  loadStory(story);
  $('#loading').classList.add('done');
  if (params.get('autoplay') !== null) setTimeout(() => ctl().play(), 800);
  if (params.get('editor') !== null) openEditor();
}

export function loadStory(raw) {
  const story = normalizeStory(raw);
  if (story.doc?.blocks?.length) story.geo = { ...geoMem(), ...(story.geo || {}) };
  // cap lloc de terra al mar (p. ex. Occitània amb la longitud girada, dins l'Atlàntic): es corregeix segons el context
  try { const fx = fixPlaces(story); if (fx.length) console.info('Llocs corregits segons el context:', fx); } catch (e) { console.warn('fixPlaces', e); }
  bindFitxes(story);
  director.stop();
  narrator.storyTitle = story.title || '';
  player.load(story);
  director.load(story);
  document.body.classList.toggle('doc', director.active);
  // el botó d'opcions va a la barra d'edició quan l'esquerra queda només per a la imatge
  const sb = $('#btn-settings');
  if (director.active) { $('#edit-tools').appendChild(sb); sb.textContent = '⚙'; }
  else { document.querySelector('.title-pill').appendChild(sb); sb.textContent = '+'; }
  $('#btn-record').hidden = !director.active;
  $('#edit-tools').hidden = !director.active;
  updateEditCount();
  $('#doc-clock').hidden = !director.active;
  if (!director.active) { ui.onDocImage(null); ui.onSubtitle(''); }
  viewer.clear();
  buildEras(story);
  geocodeFitxes(story);
  return story;
}

/** La fitxa de cada paràgraf mana sobre el que surt al mapa (llocs, personatges, fletxes, imatges). */
function bindFitxes(story) {
  if (!story.doc?.blocks?.length) return;
  try {
    const idx = applyFitxes(story);
    Object.defineProperty(story, '_fitxa', { value: idx, writable: true, configurable: true, enumerable: false });
  } catch (e) { console.warn('Fitxes', e); }
}

// memòria cau al navegador dels llocs trobats a internet: no es tornen a buscar
function geoMem() { try { return JSON.parse(localStorage.getItem('fx-geo-v1') || '{}'); } catch { return {}; } }

/**
 * Llocs de les fitxes que el nomenclàtor local no coneix («Mísia», «Il·líria», «Karso»…): es busquen gratis a
 * Wikidata i a la Viquipèdia, es desen a story.geo i el mapa es refà perquè hi surtin.
 */
async function geocodeFitxes(story) {
  if (!story.doc?.blocks?.length) return;
  const mem = geoMem();
  const names = missingPlaces(story).slice(0, 80);
  const pts = story.events.flatMap(e => (e.places || []).map(p => p.coord).filter(Array.isArray));
  const c0 = pts.length ? [pts.reduce((a, p) => a + p[0], 0) / pts.length, pts.reduce((a, p) => a + p[1], 0) / pts.length] : null;
  const dist = c => (c0 ? Math.hypot(c[0] - c0[0], c[1] - c0[1]) : 0);
  const wikiCoord = async (n, lang) => {
    try {
      const j = await fetch(`https://${lang}.wikipedia.org/w/api.php?action=query&format=json&origin=*&redirects=1&prop=coordinates&titles=${encodeURIComponent(n)}`).then(r => r.json());
      const c = Object.values(j.query?.pages || {})[0]?.coordinates?.[0];
      return c ? [Math.round(c.lon * 1000) / 1000, Math.round(c.lat * 1000) / 1000] : null;
    } catch { return null; }
  };
  let found = 0;
  story.geo ||= {};
  for (const name of names) {
    if (player.story !== story) return;
    let coord = null;
    for (const part of [name, ...name.split(/\s*[\/,]\s*|\s+\(|\)/).map(x => x.trim()).filter(x => x.length > 2 && x !== name)]) {
      try {
        const r = await wdLookup(part, story.lang || 'ca');
        const cands = [r?.coord, ...(r?.alts || []).map(a => a.coord)].filter(c => Array.isArray(c) && onLand(c));
        coord = cands.sort((a, b) => dist(a) - dist(b))[0] || null;
      } catch { /* sense xarxa */ }
      coord ||= await wikiCoord(part, story.lang || 'ca') || await wikiCoord(part, 'en');
      if (coord && !onLand(coord) && !/\b(mar|oce|golf|estret|badia|riu|llac|illa|illes)\b/i.test(part)) coord = null;
      if (coord) break;
    }
    story.geo[foldName(name)] = coord;   // null = buscat i no trobat (no es torna a buscar)
    mem[foldName(name)] = coord;
    if (coord) found++;
  }
  try { localStorage.setItem('fx-geo-v1', JSON.stringify(mem)); } catch { /* ple */ }
  // noms propis del text que el mapa no coneix: si Wikidata diu que són un lloc (ciutat, regió, país…), entren a la fitxa
  for (const { name } of unknownPlaceCandidates(story).slice(0, 250)) {
    if (player.story !== story) return;
    let coord = null;
    try {
      const r = await wdLookup(name, story.lang || 'ca');
      const label = r && [r.label, ...Object.values(r.labels || {})].some(l => foldName(l || '').startsWith(foldName(name)) || foldName(name).startsWith(foldName(l || '')));
      if (r?.coord && label && ['place', 'region', 'island', 'polity'].includes(r.kind)) coord = r.coord;
      // si és una persona («Istemi», «Ròmul»), entra com a personatge secundari de la fitxa
      if (label && r.kind === 'human' && !(story.people ||= []).some(p => foldName(p.name) === foldName(name))) {
        story.people.push({ id: 'wd-' + foldName(name).replace(/[^a-z0-9]+/g, '-'), name, aliases: [], role: r.description || '', wiki: r.labels?.en || '', minor: true, homes: [] });
        found++;
      }
    } catch { /* sense xarxa */ }
    story.geo[foldName(name)] = coord; mem[foldName(name)] = coord;
    if (coord) found++;
  }
  try { localStorage.setItem('fx-geo-v1', JSON.stringify(mem)); } catch { /* ple */ }
  if (!found || player.story !== story) return;
  bindFitxes(story);
  director.anchorEvents();
  ui.onDocLoad?.(director);
  console.info(`Fitxes: ${found} llocs nous situats al mapa`);
}

// ---------- callbacks del reproductor ----------
ui.onStory = (story) => {
  $('#story-title').textContent = story.title || 'Història sense títol';
  $('#story-subtitle').textContent = story.subtitle || '';
  document.title = (story.title || 'Història') + ' · Cartògraf';
  buildTimeline(story);
  fillVoices();
};

function currentActiveEvent() {
  const s = player?.story;
  if (!s?.events?.length) return null;
  if (director?.active && director.lastEvent != null) return s.events[director.lastEvent] || null;
  if (player.lastShown != null && player.lastShown >= 0) return s.events[player.lastShown] || null;
  return null;
}

function renderYearDisplay(t) {
  const s = player?.story;
  if (!s) return;
  const el = $('#year');
  const bi = director?.active ? director.bi : null;
  if (bi != null && s.hiddenBlocks?.[bi]) { el.textContent = ''; return; }
  if (bi != null && s.customBlockYears?.[bi]) { el.textContent = s.customBlockYears[bi]; return; }
  const ev = currentActiveEvent();
  if (ev?.hideYear) { el.textContent = ''; return; }
  if (ev?.displayYear) { el.textContent = ev.displayYear; return; }
  el.textContent = formatYear(t, s.lang);
}

ui.onTime = (t) => {
  const s = player.story;
  renderYearDisplay(t);
  if (director?.active) return;
  setEra(t);
  const k = (t - s.start) / (s.end - s.start);
  $('#tl-fill').style.width = (k * 100) + '%';
  $('#tl-handle').style.left = (k * 100) + '%';
  document.querySelectorAll('.tl-events b').forEach(b => b.classList.toggle('past', Number(b.dataset.year) <= t + 1e-9));
};

ui.onPlayState = (p) => $('#btn-play').classList.toggle('playing', p);

const KIND_LABEL = { battle: 'Batalla', siege: 'Setge', naval: 'Flota', conquest: 'Conquesta', foundation: 'Fundació', crown: 'Poder', treaty: 'Pacte', religion: 'Religió',
  migration: 'Migració', trade: 'Comerç', death: 'Mort', marriage: 'Casament', culture: 'Cultura', embassy: 'Ambaixada', revolt: 'Revolta', monument: 'Monument' };

ui.onEvent = (ev, i, { deferImages = false } = {}) => {
  const card = $('#card');
  document.querySelectorAll('.tl-events b').forEach(b => b.classList.toggle('cur', Number(b.dataset.i) === i));
  clearTimeout(ui._imgT);
  if (!ev) { card.hidden = true; viewer.drop('ev'); return; }
  const lang = player.story.lang;
  card.hidden = false;
  card.style.animation = 'none'; void card.offsetWidth; card.style.animation = '';
  $('#card-date').textContent = ev.hideYear ? '' : (ev.displayYear || ((ev.dateSource === 'estimated' ? 'c. ' : '') + formatYear(ev.year, lang)));
  renderYearDisplay(ev.year);
  $('#card-title').textContent = ev.title || '';
  $('#card-text').textContent = ev.text || '';
  const src = { wikidata: 'Wikidata', web: 'Data: web', estimated: 'Data estimada', text: '', manual: '' }[ev.dateSource] ?? '';
  $('#card-source').textContent = src;
  $('#card-kind').textContent = KIND_LABEL[spriteFor(ev)] || '';
  $('#card-arrows').innerHTML = ev.arrows.map(a => `<span class="arrow-chip">➜ ${escapeHtml(a.label || ARROW_KINDS[a.kind]?.ca || a.kind)}</span>`).join('');
  $('#card-places').textContent = ev.places.map(p => p.name).join(' · ');
  // imatges de l'esdeveniment: totes al visor, una rere l'altra (al documental, quan la veu diu la paraula de l'escena)
  viewer.drop('ev');
  if (!deferImages) showEventImages(ev, i);
};
ui.onEventImages = (ev, i) => { if (currentActiveEvent() === ev) showEventImages(ev, i); };
function showEventImages(ev, i) {
  // només les imatges que corresponen als personatges i llocs de la fitxa del paràgraf
  const fits = (ev.images || []).map((im, idx) => ({ im, idx })).filter(x => x.im?.src && imageFitsFitxa(x.im, ev));
  fits.slice(0, 4).forEach(({ im, idx }) => viewer.show({ ...im, kind: 'ev', ref: { ei: i, idx } }));
  if (!fits.length && ev.fitxa && ev.visuals?.length) fitxaImages(ev, i);
}

// cerca (gratuïta, Wikimedia) d'imatges centrades en la fitxa per a una escena que no en té cap d'adequada
const fitxaImgTried = new WeakSet();
async function fitxaImages(ev, i) {
  if (fitxaImgTried.has(ev)) return;
  fitxaImgTried.add(ev);
  try {
    const keep = (ev.images || []).filter(im => imageFitsFitxa(im, ev));
    const mini = { lang: player.story.lang, events: [{ ...ev, images: [] }], doc: { images: [] } };
    await enrichStoryImages(mini, { perEvent: 2 });
    const got = mini.events[0].images || [];
    if (!got.length) return;
    ev.images = [...got, ...keep];
    if (player.story.events[i] === ev && currentActiveEvent() === ev) got.forEach((im, idx) => viewer.show({ ...im, kind: 'ev', ref: { ei: i, idx } }));
  } catch (e) { console.warn(e); }
}

ui.onEventDone = () => {};

// personatge al mapa: el seu retrat al moll d'imatges
ui.onPerson = (person, home) => {
  const im = person.image;
  if (!im?.src) return;
  viewer.show({ ...im, type: 'personatge', kind: 'person', ref: { id: person.id }, title: person.name, caption: [person.role, home?.place].filter(Boolean).join(' · ') || im.caption || '' });
};

// ---------- mode documental ----------
ui.onDocLoad = (d) => {
  // línia de temps per temps de lectura: marques als capítols i punts als esdeveniments
  const pos = t => (t / d.total * 100) + '%';
  $('#tl-events').innerHTML = d.story.events.map((e, i) => { const k = d.firstKeyOf(i); return k ? `<b data-i="${i}" data-year="${e.year}" style="left:${pos(d.timeAt(k[0], k[1]))}"></b>` : ''; }).join('');
  const chaps = d.story.doc.blocks.map((b, i) => ({ b, i })).filter(x => x.b.k === 'h' && CHAP_RE.test(x.b.text));
  const step = Math.max(1, Math.ceil(chaps.length / Math.max(3, Math.min(10, Math.floor(innerWidth / 80)))));
  $('#tl-ticks').innerHTML = chaps.filter((_, k) => k % step === 0).map(x => `<span class="chap" style="left:${pos(d.cum[x.i])}">${escapeHtml(chapLabel(x.b.text))}</span>`).join('');
};
function chapLabel(t) {
  const m = t.match(/^(cap[íi]tol|chapter|cap[íi]tulo|part|parte)\s+([\dIVXLCDM]+)/i);
  if (m) return (m[1].length > 4 ? m[1].slice(0, 3) + '.' : m[1]) + ' ' + m[2];
  return t.split(/[.:]/)[0].slice(0, 12);
}
ui.onDocBlock = (d, b, s) => {
  const t = d.timeAt(b, s), k = t / d.total;
  $('#tl-fill').style.width = (k * 100) + '%';
  $('#tl-handle').style.left = (k * 100) + '%';
  document.querySelectorAll('.tl-events b').forEach(el => el.classList.toggle('past', parseFloat(el.style.left) <= k * 100 + 1e-6));
  $('#doc-clock').textContent = `● ${fmtClock(t)} / ${fmtClock(d.total)}`;
  setEra(t);
  renderYearDisplay(player?.t ?? t);
};
ui.onDocImage = (im) => {
  if (!im) { if (viewer.current?.kind === 'doc') viewer.drop('doc'); return; }
  const cap = im.caption || '';
  const short = cap.split(/(?<=[.:])\s/)[0];
  viewer.show({ src: im.src, full: im.src, title: short.length > 4 && short.length < 110 ? short : 'Làmina del document', caption: short.length < cap.length ? cap.slice(short.length).trim() : '',
    kind: 'doc', ref: { k: player.story.doc.images.indexOf(im) } }, { now: true });
};

// ---------- eres del cronograma (capítols al documental) ----------
const ERA_COLORS = ['#248a73', '#6b4c9a', '#c97a3a', '#b84545', '#3b6ea8', '#8a7a2e', '#a0524a', '#2e7d8a', '#7a4a8e', '#5b8a3a'];
const CHAP_RE = /^(cap[íi]tol|chapter|cap[íi]tulo|part\b|parte\b|introducci|epíleg|epílogo|conclusi|pr[òo]leg)/i;
function buildEras(story) {
  const el = $('#tl-eras');
  ui.eras = [];
  if (director.active) {
    const d = director, blocks = story.doc.blocks;
    const heads = blocks.map((b, i) => ({ b, i })).filter(x => x.b.k === 'h' && CHAP_RE.test(x.b.text));
    const list = heads.length ? heads : [{ b: { text: story.title || '' }, i: 0 }];
    ui.eras = list.map((x, k) => ({ name: x.b.text, from: k === 0 ? 0 : d.cum[x.i], to: k + 1 < list.length ? d.cum[list[k + 1].i] : d.total + 1, color: ERA_COLORS[k % ERA_COLORS.length] }));
    const T = d.total || 1;
    el.innerHTML = ui.eras.map(e => `<div style="flex:${Math.max(0.5, (e.to - e.from) / T * 100)} 1 0%;background:${e.color}" title="${escapeHtml(e.name)}"></div>`).join('');
  } else if (story.eras?.length) {
    const span = story.end - story.start || 1;
    ui.eras = story.eras.map((e, k) => ({ name: e.name, from: e.startYear ?? e.start, to: e.endYear ?? e.end, color: e.color || ERA_COLORS[k % ERA_COLORS.length] }));
    el.innerHTML = ui.eras.map(e => `<div style="flex:${Math.max(1, (e.to - e.from) / span * 100)} 1 0%;background:${e.color}" title="${escapeHtml(e.name)}"></div>`).join('');
  } else el.innerHTML = '';
  setEra(director.active ? 0 : story.start);
}
function setEra(x) {
  const eras = ui.eras || [];
  let k = eras.findIndex(e => x >= e.from && x < e.to);
  if (k < 0) k = eras.length && x >= eras.at(-1).to ? eras.length - 1 : 0;
  const e = eras[k];
  const name = e ? e.name.replace(/^(cap[íi]tol\s+[\dIVXLCDM]+)\.?\s*[:.–-]?\s*/i, '$1 · ') : (player.story?.subtitle || player.story?.title || '');
  if ($('#era-name').textContent !== name) $('#era-name').textContent = name;
  document.querySelectorAll('#tl-eras div').forEach((dv, j) => dv.classList.toggle('cur', j === k));
}

ui.onSubtitle = (text) => {
  const el = $('#subtitle');
  el.textContent = text || '';
  el.hidden = !text || el.dataset.off !== '0'; // els subtítols estan desactivats per defecte (tecla «s» o botó 💬)
  document.body.classList.toggle('has-subs', !el.hidden);
};
ui.onChapter = (text) => {
  const el = $('#chapter');
  el.textContent = text; el.hidden = false;
  el.style.animation = 'none'; void el.offsetWidth; el.style.animation = '';
  clearTimeout(el._t); el._t = setTimeout(() => { el.hidden = true; }, 4600);
};
ui.onDocEnd = () => {};

ui.onRealms = (realms) => {
  const box = $('#legend');
  const vis = realms.filter(r => !r.hidden);
  const key = vis.map(r => r.id + r.color).join();
  if (box.dataset.k === key) return;
  box.dataset.k = key;
  box.innerHTML = vis.map(r => `<div><i style="background:${r.color}"></i>${escapeHtml(r.name)}</div>`).join('');
};

ui.onContext = (y) => {
  $('#ctx-note').textContent = y == null ? '' : `Regnes de l'època: mapa de ${formatYear(y, player.story.lang)}`;
};

// zona lliure del mapa: tot el que no tapen el visor, la targeta, els botons i la línia de temps
ui.cameraPadding = () => {
  const W = innerWidth, H = innerHeight;
  if (document.body.classList.contains('cinema')) {
    // pantalla completa: tot el mapa és lliure menys la làmina de l'esquerra (o de dalt, al mòbil vertical)
    const imagesOn = director?.active && !document.body.classList.contains('no-images');
    const box = imagesOn ? Viewer.maxBox() : { w: 0, h: 0 }, m = W <= 700 ? 18 : 40;
    if (W <= 700) return { top: (imagesOn ? 8 + box.h : 0) + m, bottom: m, left: m, right: m };
    return { top: m, bottom: m, left: (imagesOn ? 16 + box.w : 0) + m, right: m };
  }
  if (W <= 700 || H <= 500) return mobilePadding(W, H);
  if (W < 860) return { top: 90, bottom: 300, left: 30, right: 30 };
  const m = 36;   // marge perquè hi càpiguen etiquetes, figuretes i fletxes
  const ed = $('#editor').hidden ? 0 : Math.min(480, W * 0.92);
  const card = $('#card'), tl = document.querySelector('.tlbar');
  // el visor (esquerra) surt sovint en el documental: se li reserva l'espai encara que ara no hi sigui
  const doc = director?.active, imagesOn = !document.body.classList.contains('no-images');
  // sempre l'amplada màxima del visor: l'enquadrament no depèn de la imatge que hi hagi en aquell moment
  const vw = doc && imagesOn ? Viewer.maxBox().w + 16 : 0;
  const cardW = card.hidden || doc ? 0 : card.offsetWidth;
  const left = Math.max(ed, vw, !doc && cardW ? card.getBoundingClientRect().right : 0) + m;
  const ctrls = document.querySelector('.map-controls-right');
  const right = Math.max(doc ? cardW + 16 : 0, ctrls ? ctrls.offsetWidth + 16 : 60) + m;
  const bottom = (tl ? H - tl.getBoundingClientRect().top : 150) + m;
  const top = Math.max(document.querySelector('.top-right')?.getBoundingClientRect().bottom || 60, $('#edit-tools').hidden ? 0 : $('#edit-tools').getBoundingClientRect().bottom) + m;
  return { top, bottom, left, right };
};

// mòbil: el mapa es veu entre les barres de dalt (i el visor, si n'hi ha) i la línia de temps
function mobilePadding(W, H) {
  const m = 18;
  const bottomOf = el => (el && !el.hidden && el.getBoundingClientRect().height ? el.getBoundingClientRect().bottom : 0);
  let top = Math.max(bottomOf(document.querySelector('.top-right')), bottomOf($('#edit-tools')), $('#card').hidden || director?.active ? 0 : bottomOf($('#card'))) + m;
  const tl = document.querySelector('.tlbar');
  const bottom = (tl ? H - tl.getBoundingClientRect().top : 90) + m;
  let left = m, right = m + 44;
  if (director?.active && !document.body.classList.contains('no-images')) {
    const box = Viewer.maxBox();
    if (W <= 700) top = Math.max(top, 96 + box.h + 8 + m);   // visor a dalt
    else left = Math.max(left, 8 + box.w + m);                // visor a l'esquerra (horitzontal)
  }
  // si queda massa poc mapa, el visor es deixa tapar una mica
  if (H - top - bottom < 160) top = Math.max(60, H - bottom - 160);
  return { top, bottom, left, right };
}

// ---------- línia de temps ----------
function buildTimeline(story) {
  const span = story.end - story.start;
  const pos = y => ((y - story.start) / span * 100) + '%';
  $('#tl-events').innerHTML = story.events.map((e, i) => `<b data-i="${i}" data-year="${e.year}" style="left:${pos(e.year)}"></b>`).join('');
  const step = niceStep(span / Math.max(3, Math.min(8, Math.floor(innerWidth / 75))));
  let ticks = '';
  for (let y = Math.ceil(story.start / step) * step; y <= story.end; y += step) ticks += `<span style="left:${pos(y)}">${formatYear(y, story.lang)}</span>`;
  $('#tl-ticks').innerHTML = ticks;
}
function niceStep(x) {
  const p = Math.pow(10, Math.floor(Math.log10(Math.max(1, x))));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= x) return m * p;
  return 10 * p;
}

function toggleSubs() {
  const el = $('#subtitle');
  el.dataset.off = el.dataset.off === '0' ? '1' : '0';
  el.hidden = el.dataset.off !== '0' || !el.textContent;
  document.body.classList.toggle('has-subs', !el.hidden);
  $('#btn-subs').classList.toggle('on', el.dataset.off === '0');
}

function wireControls() {
  $('#btn-play').onclick = () => ctl().toggle();
  $('#btn-subs').onclick = () => toggleSubs();
  $('#btn-next').onclick = () => ctl().next();
  $('#btn-prev').onclick = () => ctl().prev();
  $('#btn-record').onclick = () => recordVideo();
  $('#sel-speed').onchange = e => { player.speed = Number(e.target.value); };
  $('#btn-voice').onclick = e => {
    narrator.enabled = !narrator.enabled;
    e.currentTarget.classList.toggle('on', narrator.enabled);
    if (!narrator.enabled) narrator.cancel();
  };
  $('#btn-settings').onclick = () => { $('#settings').hidden = !$('#settings').hidden; };
  $('#btn-editor').onclick = () => openEditor();
  $('#sel-theme').value = hmap.theme;
  $('#sel-theme').onchange = e => { hmap.setTheme(e.target.value); localStorage.setItem('theme2', e.target.value); };
  $('#chk-sprites').onchange = e => document.body.classList.toggle('no-sprites', !e.target.checked);
  $('#chk-images').onchange = e => document.body.classList.toggle('no-images', !e.target.checked);
  $('#chk-stop2').onchange = e => { player.stopAtEvents = e.target.checked; $('#chk-stop').checked = e.target.checked; };
  $('#btn-zoom-in').onclick = () => hmap.map.zoomIn();
  $('#btn-zoom-out').onclick = () => hmap.map.zoomOut();
  $('#btn-north').onclick = () => hmap.map.easeTo({ bearing: 0, pitch: 0, duration: 700 });
  $('#btn-3d').onclick = e => {
    const on = !(hmap.terrainExag > 0);
    hmap.setTerrain(on ? 1.3 : 0);
    $('#rng-relief').value = on ? 1.25 : 0; $('#relief-val').textContent = '×' + (on ? 1.25 : 0);
    e.currentTarget.classList.toggle('on', on);
    hmap.map.easeTo({ pitch: on ? 50 : 0, duration: 800 });
  };
  // pantalla completa «de cinema»: només el mapa i les làmines de l'esquerra; doble clic per tornar als botons
  const setCinema = on => {
    if (on === document.body.classList.contains('cinema')) return;
    document.body.classList.toggle('cinema', on);
    $('#settings').hidden = true;
    if (on) {
      document.documentElement.requestFullscreen?.().catch(() => {});
      hmap.map.doubleClickZoom.disable();
      toast('Doble clic a la pantalla per tornar als botons', 2600);
    } else {
      if (document.fullscreenElement === document.documentElement) document.exitFullscreen().catch(() => {});
      hmap.map.doubleClickZoom.enable();
    }
    setTimeout(() => {
      viewer.fit(); dispatchEvent(new Event('cartograf:layout'));
      // es torna a enquadrar l'escena actual amb el nou espai lliure
      const ev = currentActiveEvent(), cam = ev && player.cameraFor(ev, []);
      if (cam && !hmap.map.isMoving()) hmap.map.easeTo({ center: cam.center, zoom: cam.zoom, padding: cam.padding, pitch: cam.pitch, duration: 800 });
    }, 300);
  };
  $('#btn-cinema').onclick = e => { e.stopPropagation(); setCinema(true); };
  addEventListener('dblclick', e => { if (document.body.classList.contains('cinema')) { e.preventDefault(); e.stopPropagation(); setCinema(false); } }, true);
  document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && document.body.classList.contains('cinema')) setCinema(false); });
  addEventListener('keydown', e => { if (e.key === 'f' && !e.target.closest('input, textarea, select')) setCinema(!document.body.classList.contains('cinema')); });
  wireEdits();
  $('#chk-globe').onchange = e => hmap.setGlobe(e.target.checked);
  $('#chk-context').onchange = e => player.setContextVisible(e.target.checked);
  $('#chk-stop').onchange = e => { player.stopAtEvents = e.target.checked; $('#chk-stop2').checked = e.target.checked; };
  $('#rng-relief').oninput = e => { const v = Number(e.target.value); $('#relief-val').textContent = '×' + v; hmap.setTerrain(v); };
  $('#rng-rate').oninput = e => { narrator.rate = Number(e.target.value); $('#rate-val').textContent = narrator.rate.toFixed(2); };
  $('#sel-voice').onchange = e => {
    narrator.setVoice(e.target.value);
    if ($('#sel-voice-top')) $('#sel-voice-top').value = e.target.value;
  };
  if ($('#sel-voice-top')) {
    $('#sel-voice-top').onchange = e => {
      narrator.setVoice(e.target.value);
      if ($('#sel-voice')) $('#sel-voice').value = e.target.value;
      toast('Veu seleccionada: ' + (e.target.selectedOptions?.[0]?.textContent || e.target.value), 3500);
    };
  }
  narrator.onvoices = fillVoices;
  narrator.onstatus = msg => toast(msg);

  // Botó manual «🎙 Genera veu» (PC local gratuït o Gemini API)
  const triggerManualVoiceGen = async () => {
    const story = player?.story;
    if (!story) return toast('No hi ha cap història oberta.');
    const curVoice = narrator.bestVoice(story.lang);
    const wantsLocal = narrator.voiceURI?.startsWith('local:') || curVoice?.isLocal;
    if (!wantsLocal && !localStorage.getItem('gemini-key')) {
      const okLocal = await narrator.probeLocalServer();
      if (okLocal) {
        narrator.setVoice('local:matxa:grau');
        fillVoices();
      } else {
        return toast('Falta la clau de Gemini o engegar el servidor TTS local (start_local_tts.bat).', 7000);
      }
    }
    if (ctl()?.playing) ctl().pause();
    const texts = [];
    if (director?.active && director.sent?.length) {
      for (let b = 0; b < director.sent.length; b++) {
        for (let s = 0; s < (director.sent[b]?.length || 0); s++) {
          texts.push(director.sent[b][s]);
        }
      }
    } else if (story.events?.length) {
      for (const ev of story.events) {
        const t = ev.narration || [ev.title, ev.text].filter(Boolean).join('. ');
        if (t) texts.push(t);
      }
    }
    if (!texts.length) return toast('Aquesta història no té text per narrar.');
    const b1 = $('#btn-gen-voice'), b2 = $('#btn-gen-voice-cfg'), b3 = $('#btn-gen-voice-top');
    if (b1) { b1.disabled = true; b1.textContent = '🎙 Generant…'; }
    if (b2) { b2.disabled = true; b2.textContent = '🎙 Generant veu…'; }
    if (b3) { b3.disabled = true; b3.textContent = '🎙 Generant…'; }
    try {
      await narrator.prepareTexts(texts, story.lang, { forceAll: true });
      fillVoices();
    } finally {
      if (b1) { b1.disabled = false; b1.textContent = '🎙 Genera veu API'; }
      if (b2) { b2.disabled = false; b2.textContent = '🎙 Genera tota la veu per API (Gemini)'; }
      if (b3) { b3.disabled = false; b3.textContent = '🎙 Genera veu'; }
    }
  };
  if ($('#btn-gen-voice')) $('#btn-gen-voice').onclick = triggerManualVoiceGen;
  if ($('#btn-gen-voice-cfg')) $('#btn-gen-voice-cfg').onclick = triggerManualVoiceGen;
  if ($('#btn-gen-voice-top')) $('#btn-gen-voice-top').onclick = triggerManualVoiceGen;
  const openCacheManager = async () => {
    if (ctl()?.playing) ctl().pause();
    const { listCachedStories, deleteCachedStory } = await import('./editor.js');
    let dlg = $('#cache-mgr');
    if (!dlg) {
      dlg = document.createElement('div');
      dlg.id = 'cache-mgr';
      dlg.className = 'glass';
      dlg.style.cssText = 'position:fixed;inset:50% auto auto 50%;transform:translate(-50%,-50%);z-index:60;width:min(540px,92vw);max-height:80vh;overflow:auto;padding:18px 20px;border-radius:16px;box-shadow:0 20px 60px rgba(0,0,0,.75);color:#f3ebd8';
      document.body.appendChild(dlg);
    }
    const collectTexts = (st) => {
      const out = [];
      if (st?.doc?.blocks?.length) {
        for (const bl of st.doc.blocks) {
          const parts = String(bl.text || '').match(/[^.!?…]+[.!?…]*/g) || [bl.text];
          for (const p of parts) if (p.trim()) out.push(p.trim());
        }
      }
      for (const ev of (st?.events || [])) {
        const t = ev.narration || [ev.title, ev.text].filter(Boolean).join('. ');
        if (t) out.push(t);
      }
      return out;
    };
    const render = async () => {
      const items = await listCachedStories();
      const curTitle = player?.story?.title || 'Documental actual';
      dlg.innerHTML = `
        <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:12px">
          <b style="font-size:17px;color:#f5c84c">🗑 Gestiona vídeos i àudio en local</b>
          <button id="cm-close" class="pill-btn glass" style="padding:4px 10px">✕ Tanca</button>
        </div>
        <div style="padding:10px 12px;border:1px solid rgba(255,215,150,.22);border-radius:10px;margin-bottom:14px;background:rgba(255,255,255,.04)">
          <div style="font-size:13px;margin-bottom:8px"><b>Obert ara:</b> ${escapeHtml(curTitle)}</div>
          <button id="cm-clear-cur-audio" class="pill-btn glass" style="width:100%">🔊 Esborra només l'àudio d'aquest vídeo (manté imatges i la resta de vídeos)</button>
        </div>
        <div style="font-size:12px;color:#d6cbb5;margin-bottom:8px;text-transform:uppercase;letter-spacing:.08em">Vídeos / històries desats en aquest dispositiu (${items.length})</div>
        <div id="cm-list" style="display:flex;flex-direction:column;gap:8px">
          ${items.length ? items.map(it => {
            const dt = it.ts ? new Date(it.ts).toLocaleDateString('ca-ES', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '';
            const nEv = it.story?.events?.length || 0;
            return `<div style="display:flex;align-items:center;gap:8px;padding:8px 10px;border:1px solid rgba(255,255,255,.12);border-radius:10px;background:rgba(0,0,0,.22)">
              <div style="flex:1;min-width:0">
                <div style="font-weight:600;font-size:13.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${escapeHtml(it.story.title || 'Sense títol')}</div>
                <div style="font-size:11.5px;color:#b8ad96">${nEv} escenes · ${dt}</div>
              </div>
              <button class="pill-btn glass cm-del-aud" data-k="${escapeHtml(it.k)}" title="Esborra només l'àudio d'aquest vídeo">🔊✕</button>
              <button class="pill-btn glass cm-del-all" data-k="${escapeHtml(it.k)}" style="border-color:rgba(255,100,100,.45);color:#ffb3b3" title="Esborra aquest vídeo i el seu àudio">🗑 Esborra</button>
            </div>`;
          }).join('') : '<div style="font-size:13px;color:#b8ad96;padding:8px">No hi ha cap vídeo desat a la memòria cau local d\'aquest dispositiu.</div>'}
        </div>`;
      dlg.hidden = false;
      dlg.querySelector('#cm-close').onclick = () => { dlg.hidden = true; };
      dlg.querySelector('#cm-clear-cur-audio').onclick = async () => {
        const texts = director?.active && director.sent?.length ? director.sent.flat() : collectTexts(player?.story);
        await narrator.clearAudioForTexts(texts, player?.story?.lang || 'ca');
        toast(`✓ Àudio esborrat només per a «${curTitle}». Prem ▶ Reproduir o 🎙 Genera veu per regenerar-lo.`, 6500);
      };
      dlg.querySelectorAll('.cm-del-aud').forEach(btn => {
        btn.onclick = async () => {
          const it = items.find(x => x.k === btn.dataset.k);
          if (!it) return;
          await narrator.clearAudioForTexts(collectTexts(it.story), it.story.lang || 'ca');
          toast(`✓ Àudio esborrat només per a «${it.story.title}».`, 5000);
        };
      });
      dlg.querySelectorAll('.cm-del-all').forEach(btn => {
        btn.onclick = async () => {
          const it = items.find(x => x.k === btn.dataset.k);
          if (!it) return;
          if (!confirm(`Segur que vols esborrar «${it.story.title}» de la memòria cau local? (La resta de vídeos NO es tocaran.)`)) return;
          await narrator.clearAudioForTexts(collectTexts(it.story), it.story.lang || 'ca');
          await deleteCachedStory(it.k);
          await dropEdited(editKey(it.story, storySrc));
          toast(`✓ «${it.story.title}» esborrat de la memòria cau local.`, 5000);
          render();
        };
      });
    };
    await render();
  };
  if ($('#btn-clear-voice-top')) $('#btn-clear-voice-top').onclick = openCacheManager;
  if ($('#btn-clear-voice-cfg')) $('#btn-clear-voice-cfg').onclick = openCacheManager;
  if ($('#btn-test-voice')) {
    $('#btn-test-voice').onclick = async () => {
      const btn = $('#btn-test-voice');
      const sel = $('#sel-voice-top') || $('#sel-voice');
      const label = sel?.selectedOptions?.[0]?.textContent || 'la veu seleccionada';
      if (ctl()?.playing) ctl().pause();
      btn.disabled = true; btn.textContent = '🔊 Provant…';
      toast(`🔊 Provant ${label}…`, 5000);
      try {
        const lang = player?.story?.lang || 'ca';
        const sample = lang === 'ca'
          ? 'Hola! Aquesta és una prova de veu per a Cartògraf. L\'any 1137 va néixer la Corona d\'Aragó.'
          : 'Hola! Esta es una prueba de voz para Cartògraf.';
        await narrator.speak(sample, lang);
      } finally {
        btn.disabled = false; btn.textContent = '🔊 Prova';
      }
    };
  }

  // Editar o esborrar l'any que surt a la dreta en clicar-hi a sobre
  const yearEl = $('#year');
  if (yearEl) {
    yearEl.title = 'Clica per editar o esborrar l\'any d\'aquesta escena';
    const yEd = document.createElement('div');
    yEd.className = 'year-editor glass';
    yEd.hidden = true;
    yEd.innerHTML = `<input id="ye-in" type="text" placeholder="Ex: 1229, -218…"><button id="ye-ok" title="Desa l'any">✓</button><button id="ye-del" title="Esborra l'any d'aquesta escena">🗑</button><button id="ye-x" title="Cancel·la">✕</button>`;
    yearEl.parentElement.insertBefore(yEd, yearEl);
    const yIn = yEd.querySelector('#ye-in');
    const closeYEd = () => { yEd.hidden = true; };
    const applyYear = (val, hide = false) => {
      const story = player?.story;
      const ev = currentActiveEvent();
      const bi = director?.active ? director.bi : null;
      if (story) {
        if (ev) {
          if (hide || !val.trim()) {
            ev.hideYear = true;
            delete ev.displayYear;
          } else {
            ev.hideYear = false;
            const num = val.trim().match(/^-?\d{1,4}$/);
            if (num) { ev.year = Number(num[0]); delete ev.displayYear; player.t = ev.year; }
            else { ev.displayYear = val.trim(); }
          }
        }
        // També registra per bloc (per si el paràgraf actual no té cap esdeveniment propi)
        if (bi != null) {
          story.hiddenBlocks ||= {};
          story.customBlockYears ||= {};
          if (hide || !val.trim()) {
            story.hiddenBlocks[bi] = true;
            delete story.customBlockYears[bi];
          } else {
            delete story.hiddenBlocks[bi];
            story.customBlockYears[bi] = val.trim();
          }
        }
        persistEdits('date');
        toast(hide || !val.trim()
          ? '✓ Data eliminada i registrada. S\'aplicarà quan premis «Genera vídeo».'
          : `✓ Data actualitzada a «${val.trim()}» i registrada per a «Genera vídeo».`, 4500);
      } else {
        yearEl.textContent = hide ? '' : val.trim();
      }
      renderYearDisplay(player?.t ?? 0);
      closeYEd();
    };
    yearEl.onclick = () => {
      if (!yEd.hidden) return closeYEd();
      if (ctl()?.playing) ctl().pause();
      const ev = currentActiveEvent();
      yIn.value = ev?.hideYear ? '' : (ev?.displayYear || (ev ? String(Math.round(ev.year)) : yearEl.textContent.trim()));
      yEd.hidden = false;
      yIn.focus();
      yIn.select();
    };
    yEd.querySelector('#ye-ok').onclick = () => applyYear(yIn.value, false);
    yEd.querySelector('#ye-del').onclick = () => applyYear('', true);
    yEd.querySelector('#ye-x').onclick = closeYEd;
    yIn.onkeydown = e => {
      if (e.key === 'Enter') { e.preventDefault(); applyYear(yIn.value, false); }
      else if (e.key === 'Escape') { e.preventDefault(); closeYEd(); }
    };
  }

  // línia de temps: clic, arrossegar i informació en passar per sobre
  const tl = $('#timeline');
  const yearAt = ev => {
    const r = tl.getBoundingClientRect();
    const k = Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width));
    return player.story.start + k * (player.story.end - player.story.start);
  };
  let dragging = false;
  tl.addEventListener('pointerdown', ev => {
    const b = ev.target.closest('.tl-events b');
    if (director.active) {
      const r = tl.getBoundingClientRect();
      if (b) { const k = director.firstKeyOf(Number(b.dataset.i)); if (k) director.seekBlock(k[0], k[1]); }
      else director.seekFraction(Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width)));
      return;
    }
    if (b) { player.goToEvent(Number(b.dataset.i)); return; }
    dragging = true; tl.setPointerCapture(ev.pointerId);
    player.seek(yearAt(ev));
  });
  tl.addEventListener('pointermove', ev => {
    if (dragging) { player.seek(yearAt(ev)); return; }
    const tip = $('#tl-tip');
    const b = ev.target.closest('.tl-events b');
    const r = tl.getBoundingClientRect();
    tip.style.left = (ev.clientX - r.left) + 'px';
    if (director.active && !b) {
      const k = Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width));
      const bi = director.blockAtTime(k * director.total);
      let h = bi; while (h > 0 && player.story.doc.blocks[h].k !== 'h') h--;
      tip.innerHTML = `<em>${fmtClock(k * director.total)}</em>${escapeHtml(player.story.doc.blocks[h].text.slice(0, 60))}`;
    } else if (b) {
      const e = player.story.events[Number(b.dataset.i)];
      tip.innerHTML = `<em>${escapeHtml(withEra(e.date, e.year, player.story.lang))}</em>${escapeHtml(e.title)}`;
    } else tip.innerHTML = `<em>${formatYear(yearAt(ev), player.story.lang)}</em>`;
    tip.hidden = false;
  });
  tl.addEventListener('pointerleave', () => { $('#tl-tip').hidden = true; });
  tl.addEventListener('pointerup', () => { dragging = false; });

  addEventListener('keydown', e => {
    if (e.target.closest('input, textarea, select')) return;
    if (e.code === 'Space') { e.preventDefault(); ctl().toggle(); }
    else if (e.key === ']') ctl().next();
    else if (e.key === '[') ctl().prev();
    else if (e.key === 's' && director.active) toggleSubs();
    else if (e.key === '.' || e.key === '>') player.seek(player.t + (e.shiftKey ? 10 : 1));
    else if (e.key === ',' || e.key === '<') player.seek(player.t - (e.shiftKey ? 10 : 1));
    else if (e.key === 'Escape') { $('#settings').hidden = true; $('#lightbox').hidden = true; }
  });
}

function fillVoices() {
  if (!player?.story || !narrator) return;
  const vs = narrator.voicesFor(player.story.lang);
  const best = narrator.bestVoice(player.story.lang);
  const html = vs.length
    ? vs.map(v => `<option value="${escapeHtml(v.voiceURI)}" ${best && v.voiceURI === best.voiceURI ? 'selected' : ''}>${escapeHtml(v.name)}${v.isLocal || v.isGemini ? '' : ' (' + v.lang + ')'}</option>`).join('')
    : '<option value="">Cap veu per a aquest idioma en aquest navegador</option>';
  const sel = $('#sel-voice');
  if (sel) sel.innerHTML = html;
  const selTop = $('#sel-voice-top');
  if (selTop) selTop.innerHTML = html;
}

async function openEditor() {
  const { Editor } = await import('./editor.js');
  window.app.editor ||= new Editor({ root: $('#editor'), player, hmap, loadStory });
  window.app.editor.open();
}

let toastT;
export function toast(msg, ms = 7000) {
  const el = $('#toast');
  if (!msg) { el.hidden = true; return; }
  if (el.textContent === msg && !el.hidden) return;
  el.textContent = msg; el.hidden = false;
  clearTimeout(toastT); toastT = setTimeout(() => { el.hidden = true; }, ms);
}

export function escapeHtml(s) { return String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }

boot().catch(err => {
  console.error(err);
  $('#loading').innerHTML = `<span>No s'ha pogut iniciar: ${escapeHtml(err.message)}</span>`;
});


// ---------- gravació ----------
async function recordVideo() {
  const btn = $('#btn-record');
  if (director.recording) { director.pause(); return; }
  toast('Tria «Aquesta pestanya» (o la pantalla sencera) i activa «Comparteix també l\'àudio» perquè la veu quedi gravada. En acabar, el vídeo es desarà a Google Drive (si hi has iniciat sessió) o es descarregarà.', 12000);
  btn.classList.add('on');
  try {
    const r = await director.record();
    toast(`✓ Vídeo desat (${(r.bytes / 1048576).toFixed(0)} MB).` + (r.hasAudio ? '' : ' No s\'ha gravat l\'àudio: torna-ho a provar marcant «Comparteix l\'àudio».'), 12000);
  } catch (err) { toast('No s\'ha pogut gravar: ' + err.message); }
  btn.classList.remove('on');
}

// ---------- edició manual del documental ----------
function persistEdits(kind) {
  const story = player.story;
  if (kind) countEdit(story, kind);
  saveEdited(editKey(story, storySrc), story);
  updateEditCount();
}
function updateEditCount() {
  const n = player?.story ? editTotal(player.story) : 0;
  const b = $('#edit-count');
  if (!b) return;
  b.hidden = !n; b.textContent = n;
}
function downloadJSON(story) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(story)], { type: 'application/json' }));
  a.download = (story.title || 'historia').replace(/[\\/:*?"<>|]+/g, '') + ' (editada).json';
  a.click();
}

function wireEdits() {
  // 1) TEXT + MENÚ LATERAL PER PARÀGRAF (Regió, Ciutat/lloc, Personatges, Any/període, Connectat amb -> fletxes al mapa)
  $('#btn-edit-text').onclick = () => {
    if (!director.active) return;
    const [b0, s0, c0] = director.spokenPosition();
    director.pause();
    const story = player.story, blocks = story.doc.blocks;
    const body = document.querySelector('#text-ed .te-body');
    body.innerHTML = '';
    const fit = ta => { ta.style.height = 'auto'; ta.style.height = ta.scrollHeight + 'px'; };
    blocks.forEach((bl, b) => {
      const row = document.createElement('div');
      row.className = 'te-row' + (bl.k === 'h' ? ' h' : '');
      row.dataset.b = b;
      const ta = document.createElement('textarea');
      ta.value = bl.text; ta.dataset.b = b; ta.spellcheck = true;
      if (bl.k === 'h') ta.classList.add('h');
      ta.oninput = () => { fit(ta); ta.classList.toggle('changed', ta.value !== bl.text); };
      row.appendChild(ta);

      if (bl.k !== 'h') {
        // fitxa del paràgraf: la que l'usuari ha desat o la calculada (llocs del text, direcció de les fletxes segons el text)
        const fx = fitxaFor(story, b) || {};
        const initRegion = fx.region || '', initCity = fx.city || '', initWho = fx.who || '', initSecondary = fx.secondary || '';
        const initYear = fx.year || '', initConn = fx.conn || '', initSprite = fx.sprite || '';
        const SPRITE_OPTS = [
          ['', 'Tipus d\'esdeveniment…'],
          ['battle', '⚔ Batalla'],
          ['siege', '🏰 Setge'],
          ['conquest', '🚩 Conquesta'],
          ['naval', '⛵ Naval / Flota'],
          ['crown', '👑 Rei / Coronació / Successió'],
          ['death', '✝ Mort'],
          ['marriage', '💍 Casament / Naixement'],
          ['foundation', '🏛 Fundació'],
          ['treaty', '📜 Tractat / Pacte'],
          ['religion', '⛪ Religió / Concili'],
          ['migration', '🚶 Migració / Exili'],
          ['trade', '⚖ Comerç / Ruta'],
          ['culture', '📖 Cultura / Obra'],
          ['embassy', '✉ Ambaixada / Diplomàcia'],
          ['revolt', '🔥 Revolta'],
          ['monument', '🗿 Monument / Temple'],
        ];

        const meta = document.createElement('div');
        meta.className = 'te-meta';
        meta.dataset.b = b;
        meta.innerHTML = `
          <label class="te-mfield" title="Regió o país principal d'aquest paràgraf"><span>🌍</span><input data-f="region" placeholder="Regió / país…" value="${escapeHtml(initRegion)}"></label>
          <label class="te-mfield" title="Ciutat o paratge exacte on passa l'esdeveniment"><span>📍</span><input data-f="city" placeholder="Ciutat / paratge principal…" value="${escapeHtml(initCity)}"></label>
          <label class="te-mfield" title="Tipus d'esdeveniment (figura animada al mapa)"><span>⚔</span><select data-f="sprite">${SPRITE_OPTS.map(([v, l]) => `<option value="${v}" ${v === initSprite ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
          <label class="te-mfield" title="Personatge(s) principals d'aquest paràgraf (separats per comes)"><span>👤</span><input data-f="who" placeholder="Personatges principals…" value="${escapeHtml(initWho)}"></label>
          <label class="te-mfield" title="Personatges secundaris mencionats (separats per comes)"><span>👥</span><input data-f="secondary" placeholder="Personatges secundaris…" value="${escapeHtml(initSecondary)}"></label>
          <label class="te-mfield" title="Any o període clau d'aquest paràgraf"><span>📅</span><input data-f="year" placeholder="Any / període…" value="${escapeHtml(initYear)}"></label>
          <label class="te-mfield" title="Fletxes de moviment, sempre Origen -> Destí (ex: 'Jerusalem -> Narbona'). Un nom sol: la direcció es dedueix del text"><span>➜</span><textarea data-f="conn" rows="1" placeholder="Fletxes: Origen -> Destí, …">${escapeHtml(initConn)}</textarea></label>`;
        const orig = { region: initRegion, city: initCity, sprite: initSprite, who: initWho, secondary: initSecondary, year: initYear, conn: initConn };
        meta.dataset.orig = JSON.stringify(orig);
        meta.querySelectorAll('input, select, textarea').forEach(inp => {
          const check = () => {
            const cur = Object.fromEntries([...meta.querySelectorAll('input, select, textarea')].map(i => [i.dataset.f, i.value.trim()]));
            const dirty = Object.keys(orig).some(k => cur[k] !== orig[k]);
            meta.classList.toggle('changed', dirty);
          };
          inp.oninput = () => { check(); if (inp.tagName === 'TEXTAREA') fit(inp); };
          inp.onchange = check;
        });
        row.appendChild(meta);
      }
      body.appendChild(row);
    });
    $('#text-ed').hidden = false;
    body.querySelectorAll('textarea').forEach(fit);
    // situa el cursor a la paraula on s'ha aturat la veu
    const ta = body.querySelector(`textarea[data-b="${b0}"]`);
    if (ta) {
      ta.classList.add('cur');
      const sent = director.sent[b0]?.[s0] || '';
      const start = Math.max(0, ta.value.indexOf(sent.slice(0, 40)));
      let pos = Math.min(ta.value.length, start + c0);
      const ws = ta.value.lastIndexOf(' ', Math.max(0, pos - 1)) + 1;
      let we = ta.value.indexOf(' ', pos); if (we < 0) we = ta.value.length;
      ta.focus({ preventScroll: true });
      ta.setSelectionRange(ws, Math.max(ws, we));
      const frac = ta.value.length ? ws / ta.value.length : 0;
      body.scrollTop = ta.offsetTop + frac * ta.offsetHeight - body.clientHeight * 0.35;
    }
  };
  $('#te-close').onclick = () => { $('#text-ed').hidden = true; };
  $('#te-save').onclick = () => {
    const story = player.story, blocks = story.doc.blocks;
    let textChanged = 0, metaChanged = 0;
    document.querySelectorAll('#text-ed textarea[data-b]').forEach(ta => {
      const b = +ta.dataset.b, v = ta.value.trim();
      if (v && v !== blocks[b].text) { blocks[b].text = v; textChanged++; }
    });

    // la fitxa desada és la que mana sobre el mapa d'aquell paràgraf (applyFitxes la bolca als esdeveniments)
    document.querySelectorAll('#text-ed .te-meta.changed').forEach(meta => {
      const b = +meta.dataset.b;
      const vals = Object.fromEntries([...meta.querySelectorAll('input, select, textarea')].map(i => [i.dataset.f, i.value.trim()]));
      story.fitxes ||= {};
      story.fitxes[b] = vals;
      // personatges nous (que encara no són a la llista): viuen al lloc principal de la fitxa
      const mainCoord = (vals.city && localLookup(vals.city)?.coord) || (vals.region && localLookup(vals.region)?.coord) || null;
      const yr = Number((vals.year.match(/-?\d{1,4}/) || [])[0]) * (/a\.?\s*c\b|abans|\bbc/i.test(vals.year) ? -1 : 1);
      const ev0 = story.events.find(e => e.block === b);
      const y = Number.isFinite(yr) && yr ? yr : (ev0?.year ?? story.start ?? 0);
      story.people ||= [];
      for (const pn of [vals.who, vals.secondary].join(',').split(/[,;]+/).map(x => x.trim()).filter(Boolean)) {
        const low = pn.toLowerCase();
        const found = story.people.find(p => (p.name || '').toLowerCase() === low || (p.id || '').toLowerCase() === low || (p.aliases || []).some(a => a.toLowerCase() === low));
        if (found || !mainCoord) continue;
        const id = low.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || ('p' + story.people.length);
        story.people.push({ id, name: pn, aliases: [], role: '', homes: [{ from: y - 30, to: y + 30, place: vals.city || vals.region, coord: [...mainCoord] }] });
      }
      metaChanged++;
    });
    if (metaChanged || textChanged) bindFitxes(story);

    $('#text-ed').hidden = true;
    if (!textChanged && !metaChanged) return toast('No hi ha cap canvi.');
    story.events.sort((a, b) => (a.block ?? 1e9) - (b.block ?? 1e9));
    const [b, s] = [director.bi, director.si];
    director.load(story);
    buildEras(story);
    director.seekBlock(Math.min(b, blocks.length - 1), Math.min(s, (director.sent[b]?.length || 1) - 1));
    for (let k = 0; k < textChanged; k++) countEdit(story, 'text');
    for (let k = 0; k < metaChanged; k++) countEdit(story, 'scene');
    persistEdits();
    toast(`✓ Desat (${textChanged ? textChanged + ' text · ' : ''}${metaChanged ? metaChanged + ' paràgrafs actualitzats al mapa' : ''}). Prem ▶ per continuar.`, 6000);
  };

  // 2) IMATGE: la que hi ha ara al visor es canvia per una d'internet (10 opcions) o de l'ordinador
  let wasPlaying = false, target = null, opts = [], sel = 0, searchId = 0;
  const pick = $('#img-pick'), list = pick.querySelector('.ip-list');
  const isFs = () => pick.classList.contains('fs');
  // pantalla completa: la imatge ocupa tota la pantalla i s'hi pot editar a sobre
  const enterFs = () => {
    if (!opts[sel]) return;
    pick.classList.add('fs');
    pick.requestFullscreen?.().catch(() => {});
    setTimeout(() => { zoomFit(); zoomOn(); fsInfo(); }, 150);
  };
  const exitFs = () => {
    pick.classList.remove('fs');
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    setTimeout(() => { zoomFit(); zoomOff(); }, 150);
  };
  const fsInfo = () => { const o = opts[sel]; $('#ip-fsinfo').textContent = o ? `${o.isCurrent ? 'Actual' : sel} / ${opts.length - 1}  ·  ${o.title || ''}` : ''; };
  document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && isFs()) { pick.classList.remove('fs'); setTimeout(() => { zoomFit(); zoomOff(); }, 150); } else setTimeout(zoomFit, 150); });
  const closePick = (resume = true) => { if (isFs()) exitFs(); pick.hidden = true; searchId++; clipWatch = false; if (resume && wasPlaying) director.play(); };

  // desa la imatge nova a la història (i al visor), sigui d'internet o de l'ordinador
  const applyImage = data => {
    const story = player.story, r = target.ref || {};
    const mine = { file: null, meta: null, caption: '', title: '', manual: true, ...data };
    let slot = null;
    if (target.kind === 'doc' && story.doc.images[r.k]) slot = Object.assign(story.doc.images[r.k], { caption: '', ...mine });
    else if (target.kind === 'ev' && story.events[r.ei]?.images?.[r.idx]) slot = Object.assign(story.events[r.ei].images[r.idx], mine);
    else if (target.kind === 'person') { const p = story.people?.find(x => x.id === r.id); if (p) slot = p.image = { ...(p.image || {}), ...mine, type: 'personatge' }; }
    if (viewer.current?.src === target.src) viewer.replaceCurrent(data.src, { credit: data.credit, file: data.file || null, title: data.title || '' });
    target = viewer.current || target;
    persistEdits('image');
    return slot;
  };

  const showSel = () => {
    list.querySelectorAll('.ip-item').forEach((el, i) => el.classList.toggle('sel', i === sel));
    const o = opts[sel];
    const cap = pick.querySelector('.ip-cap');
    zoomOff();
    if (!o) { stageImg.removeAttribute('src'); cap.innerHTML = ''; return; }
    stageImg.onload = () => { zoomFit(); if (isFs()) { zoomOn(); fsInfo(); } };
    stageImg.src = o.src;
    cap.innerHTML = `<b>${escapeHtml(o.title)}</b>${escapeHtml(o.credit || '')}`;
    list.children[sel]?.scrollIntoView({ block: 'nearest' });
  };
  const render = () => {
    list.innerHTML = opts.map((o, i) => `<div class="ip-item${o.isCurrent ? ' cur' : ''}" data-i="${i}"><img src="${escapeHtml(o.src)}" alt="" loading="lazy"><span>${o.isCurrent ? 'Actual' : i}</span></div>`).join('') || '<div class="ip-msg">Buscant imatges…</div>';
    list.querySelectorAll('.ip-item').forEach(el => {
      el.onclick = () => { sel = +el.dataset.i; showSel(); enterFs(); };
      el.ondblclick = () => { sel = +el.dataset.i; useSel(); };
      el.querySelector('img').onerror = () => el.remove();
    });
    showSel();
  };
  const useCtx = () => ($('#ip-ctx-on')?.checked ?? true);
  const refreshCtxPreview = () => {
    const q = $('#ip-q')?.value.trim() || '';
    const el = $('#ip-ctx-preview');
    if (el) el.textContent = q ? buildContextualQuery(q, player?.story, useCtx()) : '—';
  };
  // mode 'wiki': 100 propostes de Wikimedia; 'web': cerca general; 'google': API oficial Google Imatges
  const runSearch = async (mode = 'wiki', { fs = false } = {}) => {
    const id = ++searchId, q = $('#ip-q').value.trim();
    refreshCtxPreview();
    const cur = { ...target, isCurrent: true, title: target.capText?.title || target.title || 'Imatge actual', credit: target.credit || '' };
    opts = [cur]; sel = 0; render();
    if (!q) return;
    let jumped = false;
    const onPart = part => {
      if (id !== searchId) return;
      const s0 = sel; opts = [cur, ...part]; render(); sel = Math.min(s0, opts.length - 1); showSel();
      if (fs && !jumped && part.length) { jumped = true; sel = 1; showSel(); if (!isFs()) enterFs(); }
      list.insertAdjacentHTML('beforeend', '<div class="ip-msg">Buscant…</div>');
    };
    const effectiveQ = mode === 'wiki' ? q : buildContextualQuery(q, player.story, useCtx());
    list.insertAdjacentHTML('beforeend', `<div class="ip-msg">${mode === 'google' ? `Buscant a Google Imatges: «${escapeHtml(effectiveQ)}»…` : mode === 'web' ? `Buscant a internet: «${escapeHtml(effectiveQ)}»…` : `Buscant a Wikimedia: «${escapeHtml(q)}»…`}</div>`);
    let found = [];
    try {
      found = mode === 'google'
        ? await searchGoogleImages(q, 20, onPart, player.story, useCtx())
        : mode === 'web'
          ? await searchWeb(q, 100, onPart, player.story, useCtx())
          : await searchOptions(target, player.story, q, 100, onPart);
    } catch (e) {
      if (id !== searchId) return;
      opts = [cur]; render();
      list.insertAdjacentHTML('beforeend', `<div class="ip-msg">⚠ ${escapeHtml(e.message || e)}</div>`);
      return;
    }
    if (id !== searchId) return;
    const s0 = sel;
    opts = [cur, ...found];
    render();
    sel = Math.min(Math.max(s0, found.length ? 1 : 0), opts.length - 1); showSel();
    if (fs && found.length && !isFs()) enterFs();
    if (!found.length) list.insertAdjacentHTML('beforeend', `<div class="ip-msg">No he trobat imatges${mode === 'web' ? '' : ' antigues'} d'això. Prova-ho amb altres paraules, amb 🎤, o tria'n una del teu ordinador.</div>`);
    else list.insertAdjacentHTML('beforeend', `<div class="ip-msg">${found.length} imatges.</div>`);
  };
  const useSel = () => {
    const o = opts[sel];
    if (!o || o.isCurrent) { closePick(); return; }
    applyImage({ src: o.full && !/^(ov|gse):/.test(o.file || '') ? o.src : o.src, full: o.full, file: /^(ov|aic|met|gse|cma|wc):/.test(o.file || '') ? null : o.file, meta: o.meta || null, title: o.title, credit: o.credit });
    closePick();
    toast('✓ Imatge canviada i desada. Es farà servir quan premis «Genera vídeo».');
  };


  // ---- zoom i retall de la imatge triada ----
  const stage = pick.querySelector('.ip-stage'), stageImg = stage.querySelector('img');
  let Z = { on: false, s: 1, tx: 0, ty: 0, base: 1 };
  const applyZ = () => { stageImg.style.width = stageImg.naturalWidth * Z.s + 'px'; stageImg.style.height = stageImg.naturalHeight * Z.s + 'px'; stageImg.style.transform = `translate(${Z.tx}px, ${Z.ty}px)`; drawInk(); };

  // ---- traços per dirigir la mirada: subratllat, cercle, fletxa (en coordenades de la imatge) ----
  const ink = [], svgInk = stage.querySelector('.ip-ink');
  let tool = 'pan', drawing = null;
  const INK = '#ff3b30';
  const setTool = t => { tool = t; pick.querySelectorAll('[data-tool]').forEach(b => b.classList.toggle('on', b.dataset.tool === t)); stage.classList.remove('tool-line', 'tool-circle', 'tool-arrow'); if (t !== 'pan') stage.classList.add('tool-' + t); };
  const shapeSVG = (sh, f, lw) => {
    const [x1, y1] = f(sh.x1, sh.y1), [x2, y2] = f(sh.x2, sh.y2);
    const st = `fill="none" stroke-linecap="round" stroke-linejoin="round"`;
    const both = d => `<path d="${d}" stroke="#fff" stroke-opacity=".85" stroke-width="${lw + 3}" ${st}/><path d="${d}" stroke="${INK}" stroke-width="${lw}" ${st}/>`;
    if (sh.type === 'line') return both(`M${x1},${y1}L${x2},${y2}`);
    if (sh.type === 'circle') { const cx = (x1 + x2) / 2, cy = (y1 + y2) / 2, rx = Math.abs(x2 - x1) / 2, ry = Math.abs(y2 - y1) / 2; return both(`M${cx - rx},${cy}a${rx},${ry} 0 1,0 ${2 * rx},0a${rx},${ry} 0 1,0 ${-2 * rx},0`); }
    const a = Math.atan2(y2 - y1, x2 - x1), h = lw * 4.2;
    return both(`M${x1},${y1}L${x2},${y2}M${x2 - h * Math.cos(a - 0.5)},${y2 - h * Math.sin(a - 0.5)}L${x2},${y2}L${x2 - h * Math.cos(a + 0.5)},${y2 - h * Math.sin(a + 0.5)}`);
  };
  const drawInk = () => { const f = (x, y) => [Z.tx + x * Z.s, Z.ty + y * Z.s]; svgInk.innerHTML = [...ink, drawing].filter(Boolean).map(sh => shapeSVG(sh, f, 5)).join(''); };
  pick.querySelectorAll('[data-tool]').forEach(b => { b.onclick = () => setTool(b.dataset.tool); });
  $('#ip-undo').onclick = () => { ink.pop(); drawInk(); };
  const zoomFit = () => {
    const W = stage.clientWidth, H = stage.clientHeight, w = stageImg.naturalWidth, h = stageImg.naturalHeight;
    if (!w || !h) return;
    Z.base = Z.s = Math.min(W / w, H / h); Z.tx = (W - w * Z.s) / 2; Z.ty = (H - h * Z.s) / 2; applyZ();
  };
  const zoomOff = () => { Z.on = false; stage.classList.remove('zoom'); pick.querySelector('.ip-zoombar').hidden = true; ink.length = 0; setTool('pan'); drawInk(); };
  const zoomOn = () => { if (!stageImg.naturalWidth) return; Z.on = true; stage.classList.add('zoom'); pick.querySelector('.ip-zoombar').hidden = false; };
  const zoomBy = (k, mx = stage.clientWidth / 2, my = stage.clientHeight / 2) => {
    const s2 = Math.max(Z.base, Math.min(Z.base * 12, Z.s * k));
    Z.tx = mx - (mx - Z.tx) * (s2 / Z.s); Z.ty = my - (my - Z.ty) * (s2 / Z.s); Z.s = s2; clampZ(); applyZ();
  };
  const clampZ = () => {   // la imatge sempre cobreix la finestra quan és més gran que ella
    const W = stage.clientWidth, H = stage.clientHeight, iw = stageImg.naturalWidth * Z.s, ih = stageImg.naturalHeight * Z.s;
    Z.tx = iw > W ? Math.min(0, Math.max(W - iw, Z.tx)) : (W - iw) / 2;
    Z.ty = ih > H ? Math.min(0, Math.max(H - ih, Z.ty)) : (H - ih) / 2;
  };
  stage.onclick = () => { if (!isFs()) enterFs(); };
  stage.onwheel = e => { if (!Z.on) zoomOn(); e.preventDefault(); const r = stage.getBoundingClientRect(); zoomBy(e.deltaY < 0 ? 1.15 : 1 / 1.15, e.clientX - r.left, e.clientY - r.top); };
  stage.onpointerdown = e => {
    if (!Z.on) return;
    if (tool !== 'pan') {
      const r = stage.getBoundingClientRect(), nat = m => [(m.clientX - r.left - Z.tx) / Z.s, (m.clientY - r.top - Z.ty) / Z.s];
      const [x, y] = nat(e);
      drawing = { type: tool, x1: x, y1: y, x2: x, y2: y };
      stage.setPointerCapture(e.pointerId);
      stage.onpointermove = m => { [drawing.x2, drawing.y2] = nat(m); drawInk(); };
      stage.onpointerup = () => { if (Math.hypot(drawing.x2 - drawing.x1, drawing.y2 - drawing.y1) * Z.s > 6) ink.push(drawing); drawing = null; stage.onpointermove = null; drawInk(); };
      return;
    }
    const x0 = e.clientX, y0 = e.clientY, t0 = [Z.tx, Z.ty];
    stage.classList.add('drag'); stage.setPointerCapture(e.pointerId);
    stage.onpointermove = m => { Z.tx = t0[0] + m.clientX - x0; Z.ty = t0[1] + m.clientY - y0; clampZ(); applyZ(); };
    stage.onpointerup = () => { stage.classList.remove('drag'); stage.onpointermove = null; };
  };
  $('#ip-zin').onclick = () => zoomBy(1.4);
  $('#ip-zout').onclick = () => zoomBy(1 / 1.4);
  $('#ip-zreset').onclick = () => { ink.length = 0; zoomFit(); if (!isFs()) zoomOff(); };
  $('#ip-fsexit').onclick = () => exitFs();
  $('#ip-fsvoice').onclick = () => $('#ip-voice').click();
  $('#ip-fsuse').onclick = () => useSel();
  // retalla exactament el que es veu a la finestra, a partir de la imatge en alta resolució
  $('#ip-crop').onclick = async () => {
    const o = opts[sel];
    if (!o) return;
    const W = stage.clientWidth, H = stage.clientHeight, w = stageImg.naturalWidth, h = stageImg.naturalHeight;
    const r = { x: Math.max(0, -Z.tx / Z.s), y: Math.max(0, -Z.ty / Z.s) };
    r.w = Math.min(w, (W - Z.tx) / Z.s) - r.x; r.h = Math.min(h, (H - Z.ty) / Z.s) - r.y;
    try {
      const load = u => new Promise((ok, ko) => { const im = new Image(); im.crossOrigin = 'anonymous'; im.onload = () => ok(im); im.onerror = () => ko(new Error('no s\'ha pogut baixar la imatge')); im.src = u; });
      let big = null;
      for (const u of [...(o.crop || []), o.full, o.src].filter(Boolean)) { try { big = await load(u); break; } catch { /* la següent */ } }
      if (!big) throw new Error('el servidor d\'aquesta imatge no deixa retallar-la');
      const k = big.naturalWidth / w;   // de la vista prèvia a l'original
      const out = Math.min(2000 / (r.w * k), 1);
      const c = document.createElement('canvas');
      c.width = Math.round(r.w * k * out); c.height = Math.round(r.h * k * out);
      const g = c.getContext('2d');
      g.drawImage(big, r.x * k, r.y * k, r.w * k, r.h * k, 0, 0, c.width, c.height);
      if (ink.length) {   // els traços, al mateix lloc i amb el mateix gruix relatiu que a la pantalla
        const f = c.width / (r.w * Z.s), to = (x, y) => [(x - r.x) * k * out, (y - r.y) * k * out];
        const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${c.width}" height="${c.height}">${ink.map(sh => shapeSVG(sh, to, 5 * f)).join('')}</svg>`;
        const ov = await new Promise((ok, ko) => { const im = new Image(); im.onload = () => ok(im); im.onerror = ko; im.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg); });
        g.drawImage(ov, 0, 0);
      }
      const url = c.toDataURL('image/jpeg', 0.9);
      applyImage({ src: url, full: url, meta: o.isCurrent ? (target.meta || null) : (o.meta || null), file: o.isCurrent ? (target.file || null) : (/^(ov|aic|met|gse|cma|wc):/.test(o.file || '') ? null : o.file), title: o.isCurrent ? (target.title || '') : o.title, credit: (o.credit ? o.credit + ' · ' : '') + (ink.length ? 'detall anotat' : 'detall') });
      closePick();
      toast('✓ Imatge editada i desada. Es farà servir quan premis «Genera vídeo».');
    } catch (err) { toast('No he pogut retallar aquesta imatge (' + err.message + '). Prova amb una altra opció.'); }
  };

  $('#btn-edit-img').onclick = () => {
    target = viewer.current;
    if (!target) return toast('Ara mateix no hi ha cap imatge al visor. Espera que n\'aparegui una i torna-ho a provar.');
    wasPlaying = director.playing;
    director.pause();
    $('#ip-q').value = subjectOf(target, player.story);
    pick.hidden = false;
    list.focus();
    runSearch('wiki');
  };
  $('#ip-close').onclick = () => closePick();
  $('#ip-use').onclick = useSel;
  $('#ip-search').onclick = () => runSearch('wiki');
  $('#ip-web').onclick = () => runSearch('web');
  $('#ip-gapi').onclick = () => {
    if (!hasGoogleCse()) {
      toast('Per usar Google Imatges directe, posa la Clau API i l\'ID del motor (cx) a ☁ Drive → Configuració.', 9000);
      window.cartografCloud?.openPanel?.();
      return;
    }
    runSearch('google');
  };
  // Google ↗: s'obre en una pestanya nova. Allà, clic dret → «Copia la imatge»; en tornar a aquesta pestanya,
  // la imatge copiada passa a ser la d'aquesta làmina (Chrome/Edge demanen permís per llegir el porta-retalls
  // el primer cop; si no es dona, també funciona amb Ctrl+V).
  let clipWatch = false, clipSeen = null, clipBusy = false;
  const clipImage = async () => {
    const items = await navigator.clipboard.read();
    for (const it of items) {
      const t = it.types.find(x => x.startsWith('image/'));
      if (t) { const b = await it.getType(t); return { blob: b, sig: t + ':' + b.size }; }
    }
    return null;
  };
  // una imatge que ve del porta-retalls (Blob) o d'una adreça copiada («Copia l'adreça de la imatge»)
  const useClipBlob = (blob, from = 'Google Imatges') => {
    const ext = (blob.type.split('/')[1] || 'png').replace('jpeg', 'jpg');
    clipWatch = false;
    useImageFile(new File([blob], `imatge-${from === 'Google Imatges' ? 'google' : 'enganxada'}.${ext}`, { type: blob.type }));
  };
  const checkClipboard = async () => {
    if (!clipWatch || pick.hidden || clipBusy || !navigator.clipboard?.read) return;
    clipBusy = true;
    try {
      const got = await clipImage();
      if (got && got.sig !== clipSeen) { clipSeen = got.sig; useClipBlob(got.blob); }
      else if (!got) toast('Per triar una imatge de Google: clic dret sobre la imatge → «Copia la imatge» i torna a aquesta pestanya (o prem Ctrl+V).', 7000);
    } catch (err) {
      if (err?.name === 'NotAllowedError') toast('No puc llegir el porta-retalls: dona-hi permís, o prem Ctrl+V aquí per enganxar la imatge copiada.', 8000);
    } finally { clipBusy = false; }
  };
  $('#ip-google').onclick = async () => {
    const q = buildContextualQuery($('#ip-q').value.trim(), player.story, useCtx());
    // el que ja hi havia copiat abans no compta: només una imatge copiada ara a Google
    // (es mira abans d'obrir la pestanya, mentre aquesta encara té el focus; com a molt 0,5 s)
    clipSeen = null;
    if (navigator.clipboard?.read) {
      const g = await Promise.race([clipImage().catch(() => null), new Promise(r => setTimeout(() => r(undefined), 500))]);
      clipSeen = g?.sig ?? null;
    }
    clipWatch = true;
    open('https://www.google.com/search?tbm=isch&q=' + encodeURIComponent(q), '_blank');
  };
  addEventListener('focus', () => setTimeout(checkClipboard, 150));
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') setTimeout(checkClipboard, 300); });
  // Ctrl+V amb el selector obert: la imatge enganxada (o l'adreça d'una imatge) passa a ser la d'aquesta làmina
  document.addEventListener('paste', async e => {
    if (pick.hidden || e.target.closest?.('input, textarea')) return;
    const f = [...(e.clipboardData?.items || [])].find(i => i.type.startsWith('image/'))?.getAsFile();
    if (f) { e.preventDefault(); useClipBlob(f, 'enganxada'); return; }
    const url = (e.clipboardData?.getData('text/plain') || '').trim();
    if (/^https?:\/\/\S+$/i.test(url)) {
      e.preventDefault();
      try {
        const r = await fetch(url); const b = await r.blob();
        if (!r.ok || !b.type.startsWith('image/')) throw new Error();
        useClipBlob(b, 'enganxada');
      } catch {
        // el lloc no deixa descarregar-la (CORS): s'enllaça directament
        clipWatch = false;
        applyImage({ src: url, full: url, credit: 'Imatge d\'internet · ' + new URL(url).hostname });
        closePick();
        toast('✓ Imatge canviada i desada.');
      }
    }
  });
  $('#ip-q').oninput = refreshCtxPreview;
  if ($('#ip-ctx-on')) $('#ip-ctx-on').onchange = refreshCtxPreview;
  if ($('#ip-ctx-edit')) $('#ip-ctx-edit').onclick = () => {
    const full = $('#ip-ctx-preview')?.textContent?.trim();
    if (full && full !== '—') {
      $('#ip-q').value = full;
      if ($('#ip-ctx-on')) $('#ip-ctx-on').checked = false;
      refreshCtxPreview();
      $('#ip-q').focus();
      $('#ip-q').select();
    }
  };
  $('#ip-q').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); runSearch(hasGoogleCse() ? 'google' : 'web'); list.focus(); } };
  // 🎤 cerca per veu: el reconeixement de veu del navegador (gratuït) i després cerca general a internet
  $('#ip-voice').onclick = () => {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) return toast('Aquest navegador no té reconeixement de veu. Fes servir Chrome o Edge.');
    const rec = new SR();
    rec.lang = player.story.lang === 'es' ? 'es-ES' : 'ca-ES'; rec.interimResults = true; rec.maxAlternatives = 1;
    const btn = $('#ip-voice'), fb = $('#ip-fsvoice'); btn.classList.add('on'); btn.textContent = '🎤 Parla ara…'; fb.textContent = '🎤 Parla ara…'; fb.classList.add('on');
    let said = '';
    rec.onresult = ev => { said = [...ev.results].map(r => r[0].transcript).join(' ').trim(); $('#ip-q').value = said; };
    rec.onerror = ev => toast(ev.error === 'not-allowed' ? 'Cal donar permís al micròfon per fer la cerca per veu.' : 'No t\'he entès (' + ev.error + '). Torna-ho a provar.');
    rec.onend = () => { btn.classList.remove('on'); btn.textContent = '🎤 Per veu'; fb.classList.remove('on'); fb.textContent = '🎤 Busca una altra cosa'; if (said) runSearch('web', { fs: true }); };
    rec.start();
  };
  $('#ip-local').onclick = () => { $('#img-file').value = ''; $('#img-file').click(); };
  addEventListener('keydown', e => {
    if (pick.hidden || e.target.closest('input')) return;
    const zoomed = Z.on && Z.s > Z.base * 1.01;
    const stop = () => { e.preventDefault(); e.stopImmediatePropagation(); };
    if (zoomed && /^Arrow/.test(e.key)) { stop(); const d = 40; if (e.key === 'ArrowLeft') Z.tx += d; if (e.key === 'ArrowRight') Z.tx -= d; if (e.key === 'ArrowUp') Z.ty += d; if (e.key === 'ArrowDown') Z.ty -= d; clampZ(); applyZ(); return; }
    // → / ↓ (teclat o comandament): imatge següent; ← / ↑: anterior (a pantalla completa es queda a pantalla completa)
    if (e.key === 'ArrowDown' || e.key === 'ArrowRight') { stop(); if (sel < opts.length - 1) { sel++; showSel(); } }
    else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') { stop(); if (sel > 0) { sel--; showSel(); } }
    else if (e.key === 'Enter') { stop(); (zoomed || ink.length) ? $('#ip-crop').click() : useSel(); }
    else if (e.key === 'Escape') { e.preventDefault(); if (isFs()) exitFs(); else closePick(); }
    else if (Z.on && (e.key === '+' || e.key === '=')) { e.preventDefault(); e.stopImmediatePropagation(); zoomBy(1.3); }
    else if (Z.on && e.key === '-') { e.preventDefault(); e.stopImmediatePropagation(); zoomBy(1 / 1.3); }
    else if (e.code === 'Space') { e.preventDefault(); e.stopImmediatePropagation(); }
  }, true);

  $('#img-file').onchange = e => useImageFile(e.target.files?.[0]);
  $('#ip-drive').onclick = async () => {
    try {
      const [f] = await window.cartografCloud.pickFiles({ kind: 'image', onProgress: t => toast(t, 4000) });
      if (f) useImageFile(f);
    } catch (err) { toast('No s\'ha pogut obrir des de Drive: ' + (err.message || err)); }
  };
  const useImageFile = async f => {
    if (!f || !target) return;
    try {
      const url = await readImageFile(f);
      const slot = applyImage({ src: url, full: url, credit: 'Imatge pròpia · ' + f.name });
      // el peu es busca a internet quan es premi «Genera vídeo»: ara només es guarda el que caldrà
      if (slot) slot.pendingId = { sha1: await sha1Of(f).catch(() => ''), name: f.name, dataUrl: await readImageFile(f, 900).catch(() => ''), context: director.sent?.[director.bi]?.[director.si] || '', kind: target.kind };
      persistEdits();
      closePick();
      toast('✓ Imatge canviada i desada. El peu s\'escriurà sol quan premis «Genera vídeo».', 7000);
    } catch (err) { toast('No s\'ha pogut fer servir aquesta imatge: ' + err.message); }
  };

  // 3) ESCENES: avançar (−) o retardar (+) l'entrada de l'escena actual, una frase cada cop
  const shift = dir => {
    const ei = director.lastEvent;
    if (ei == null || ei < 0) return toast('Encara no ha sortit cap escena.');
    const pos = director.shiftEvent(ei, dir);
    if (!pos) return toast('No es pot moure més.');
    persistEdits('scene');
    const ev = player.story.events[ei], sent = director.sent[pos[0]][pos[1]];
    toast(`«${ev.title}» ara entra ${dir > 0 ? 'una frase més tard' : 'una frase abans'}: «${sent.slice(0, 70)}${sent.length > 70 ? '…' : ''}»`, 6000);
  };
  $('#btn-scene-minus').onclick = () => shift(-1);
  $('#btn-scene-plus').onclick = () => shift(+1);

  // 4) GENERA: aplica tots els canvis (ja hi són) i grava el vídeo nou des del principi
  $('#btn-generate').onclick = async () => {
    const story = player.story;
    const sum = editSummary(story);
    if (!confirm(`Es generarà el vídeo nou des del principi${sum ? ' amb: ' + sum : ''}.\n\nAbans, buscaré a internet el peu de les imatges que has pujat tu.\nTambé es desarà la història editada com a còpia (a Google Drive si hi has iniciat sessió; si no, es descarrega el .json).\n\nVols continuar?`)) return;
    await captionUploads(story);
    if (!(await cloud.autoSave(story))) downloadJSON(story);
    recordVideo();
  };
  $('#btn-edits-json').onclick = () => downloadJSON(player.story);
  $('#btn-edits-drop').onclick = async () => {
    if (!confirm('Es perdran tots els canvis de text, imatges i escenes. Vols tornar a la versió original?')) return;
    await dropEdited(editKey(player.story, storySrc));
    location.reload();
  };
}

/** Busca a internet el peu de totes les imatges pujades a mà que encara no en tenen (Commons / Gemini). */
async function captionUploads(story) {
  const slots = [
    ...(story.doc?.images || []),
    ...story.events.flatMap(e => e.images || []),
    ...(story.people || []).map(p => p.image).filter(Boolean),
  ].filter(im => im?.pendingId);
  if (!slots.length) return;
  let ok = 0;
  for (let i = 0; i < slots.length; i++) {
    toast(`Buscant a internet què mostren les teves imatges (${i + 1} de ${slots.length})…`, 60000);
    const im = slots[i];
    const found = await identifyImage(im.pendingId);
    if (found) { Object.assign(im, found.file ? { file: found.file } : { meta: found.meta }); ok++; }
    delete im.pendingId;
  }
  persistEdits();
  viewer.queue.forEach(q => { const im = slots.find(x => x.src === q.src); if (im) Object.assign(q, { file: im.file, meta: im.meta }); });
  const cur = slots.find(x => x.src === viewer.current?.src);
  if (cur) viewer.refreshCaption({ file: cur.file, meta: cur.meta });
  toast(ok === slots.length ? `✓ Peu escrit per a ${ok === 1 ? 'la imatge' : 'les ' + ok + ' imatges'} que has pujat.` :
    `Peu trobat per a ${ok} de ${slots.length} imatges. Per a la resta no he trobat informació${localStorage.getItem('gemini-key') ? '' : ' (amb la teva clau de Gemini en trobaria més)'}.`, 9000);
}
