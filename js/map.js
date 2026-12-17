// Mapa base (MapLibre GL) amb dades obertes i capes de territoris històrics.
import * as maplibregl from '../vendor/maplibre-gl.mjs';
import { geo, mergeUnits, resolveUnits } from './geo.js';

const DEM_TILES = ['https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'];
const SAT_TILES = ['https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2020_3857/default/g/{z}/{y}/{x}.jpg'];
// Esri World Imagery i World Shaded Relief: gratuïts, sense clau (els mateixos que fa servir ChronoMap Studio)
const ESRI_IMG = ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'];
const ESRI_RELIEF = ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Shaded_Relief/MapServer/tile/{z}/{y}/{x}'];

export const THEMES = {
  chrono: {
    label: 'Satèl·lit (ChronoMap)', sea: '#0d1b2e', land: '#1d2733', coast: '#05090f', halo: '#0d1b2e',
    river: '#5aa8e8', lake: '#0f2236', shadow: '#08101c', highlight: '#fff4dc', accent: '#1a2940',
    hsOpacity: 0.45, realmOpacity: 0.36, realmLine: 0.92, sat: true, raster: 'esri', ink: '#ffffff', paper: '#0f1722', glow: true,
  },
  relleu: {
    label: 'Relleu', sea: '#0d1b2e', land: '#1d2733', coast: '#05090f', halo: '#0d1b2e',
    river: '#4f7da8', lake: '#0f2236', shadow: '#08101c', highlight: '#fff4dc', accent: '#1a2940',
    hsOpacity: 0.3, realmOpacity: 0.36, realmLine: 0.92, sat: true, raster: 'relief', ink: '#ffffff', paper: '#0f1722', glow: true,
  },
  atles: {
    label: 'Atles', sea: '#16283f', land: '#e9dfc6', coast: '#0e1c2e', halo: '#24415f',
    river: '#7d9fbf', lake: '#2b4766', shadow: '#4a3b2a', highlight: '#fffaf0', accent: '#5b4a35',
    hsOpacity: 0.55, realmOpacity: 0.48, realmLine: 0.95, sat: false, ink: '#1c1a17', paper: '#f6f0e1',
  },
  nit: {
    label: 'Nit', sea: '#0a121d', land: '#1d2733', coast: '#05090f', halo: '#13233a',
    river: '#2f557c', lake: '#0f1d2e', shadow: '#000000', highlight: '#55657a', accent: '#8aa0b8',
    hsOpacity: 0.6, realmOpacity: 0.42, realmLine: 1, sat: false, ink: '#eef2f7', paper: '#0f1722',
  },
  satellit: {
    label: 'Satèl·lit', sea: '#0b1a2b', land: '#1d2733', coast: '#05090f', halo: '#0b1a2b',
    river: '#4f7da8', lake: '#0f2236', shadow: '#000000', highlight: '#ffffff', accent: '#cfd8e3',
    hsOpacity: 0.25, realmOpacity: 0.4, realmLine: 1, sat: true, raster: 'sat', ink: '#ffffff', paper: '#0f1722', glow: true,
  },
};

export class HistoryMap {
  constructor(container, { theme = 'chrono', globe = true } = {}) {
    this.theme = THEMES[theme] ? theme : 'chrono';
    this.globe = globe;
    this.buffer = 0;
    this.realmColors = {};
    this.map = new maplibregl.Map({
      container,
      style: this.buildStyle(),
      center: [8, 40], zoom: 3.6, pitch: 0,
      maxPitch: 75,
      attributionControl: false,
      canvasContextAttributes: { preserveDrawingBuffer: true, antialias: !window.CARTOGRAF_TV },
      // a l'app de televisió (Chromecast) es dibuixa a resolució 1:1 perquè el xip gràfic és modest
      ...(window.CARTOGRAF_TV ? { pixelRatio: 1, maxTileCacheSize: 120 } : {}),
      fadeDuration: 0,
    });
    this.map.addControl(new maplibregl.AttributionControl({
      compact: true,
      customAttribution: 'Fronteres compostes amb <a href="https://www.naturalearthdata.com/">Natural Earth</a> · Relleu: <a href="https://registry.opendata.aws/terrain-tiles/">Terrain Tiles (Mapzen/AWS)</a>' +
        ' · Satèl·lit: Esri World Imagery / <a href="https://s2maps.eu">Sentinel-2 cloudless by EOX</a>',
    }), 'bottom-right');
    // al mòbil, els crèdits del mapa queden plegats en una (i) per no tapar el mapa
    if (matchMedia('(max-width: 700px), (max-height: 500px)').matches) {
      const fold = () => this.map.getContainer().querySelector('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show');
      this.map.once('load', fold); setTimeout(fold, 0);
    }
    this.ready = new Promise(res => this.map.on('load', () => { this.onLoad(); res(); }));
  }

  get t() { return THEMES[this.theme]; }

  buildStyle() {
    const t = this.t;
    return {
      version: 8,
      projection: { type: this.globe ? 'globe' : 'mercator' },
      sources: {
        land: { type: 'geojson', data: geo.land, tolerance: 0.2, maxzoom: 9 },
        ocean: { type: 'geojson', data: geo.ocean, tolerance: 0.2, maxzoom: 9 },
        rivers: { type: 'geojson', data: geo.rivers, tolerance: 0.3, maxzoom: 9 },
        lakes: { type: 'geojson', data: geo.lakes, tolerance: 0.3, maxzoom: 9 },
        dem: { type: 'raster-dem', tiles: DEM_TILES, tileSize: 256, maxzoom: 12, encoding: 'terrarium' },
        demhs: { type: 'raster-dem', tiles: DEM_TILES, tileSize: 256, maxzoom: 12, encoding: 'terrarium' },
        sat: { type: 'raster', tiles: SAT_TILES, tileSize: 256, maxzoom: 15 },
        esri: { type: 'raster', tiles: ESRI_IMG, tileSize: 256, maxzoom: 17 },
        relief: { type: 'raster', tiles: ESRI_RELIEF, tileSize: 256, maxzoom: 13 },
        'realms-0': { type: 'geojson', data: empty(), tolerance: 0.15, maxzoom: 8 },
        'realms-1': { type: 'geojson', data: empty(), tolerance: 0.15, maxzoom: 8 },
        gain: { type: 'geojson', data: empty(), tolerance: 0.15, maxzoom: 8 },
        context: { type: 'geojson', data: this.contextData || empty(), tolerance: 0.3, maxzoom: 7 },
        pick: { type: 'geojson', data: empty(), tolerance: 0.15, maxzoom: 8 },
      },
      sky: {
        'sky-color': t.sea, 'horizon-color': t.halo, 'fog-color': t.sea,
        'sky-horizon-blend': 0.6, 'horizon-fog-blend': 0.6, 'fog-ground-blend': 0.85, 'atmosphere-blend': 0.75,
      },
      layers: [
        { id: 'sea', type: 'background', paint: { 'background-color': t.sea } },
        { id: 'sat', type: 'raster', source: 'sat', layout: { visibility: t.raster === 'sat' ? 'visible' : 'none' },
          paint: { 'raster-saturation': -0.15, 'raster-brightness-max': 0.85, 'raster-contrast': 0.05 } },
        { id: 'esri', type: 'raster', source: 'esri', layout: { visibility: t.raster === 'esri' ? 'visible' : 'none' },
          paint: { 'raster-saturation': -0.18, 'raster-brightness-max': 0.86, 'raster-contrast': 0.14 } },
        { id: 'relief', type: 'raster', source: 'relief', layout: { visibility: t.raster === 'relief' ? 'visible' : 'none' },
          paint: { 'raster-saturation': -0.15, 'raster-brightness-max': 0.85, 'raster-contrast': 0.2 } },
        { id: 'land', type: 'fill', source: 'land', layout: { visibility: t.sat ? 'none' : 'visible' },
          paint: { 'fill-color': t.land, 'fill-antialias': true } },
        { id: 'hillshade', type: 'hillshade', source: 'demhs',
          paint: { 'hillshade-exaggeration': t.hsOpacity, 'hillshade-shadow-color': t.shadow, 'hillshade-highlight-color': t.highlight,
                   'hillshade-accent-color': t.accent, 'hillshade-illumination-direction': 315 } },
        { id: 'ocean-mask', type: 'fill', source: 'ocean', layout: { visibility: t.sat ? 'none' : 'visible' }, paint: { 'fill-color': t.sea, 'fill-antialias': false } },
        { id: 'coast-halo2', type: 'line', source: 'ocean', layout: { visibility: t.sat ? 'none' : 'visible' },
          paint: { 'line-color': t.halo, 'line-width': ['interpolate', ['linear'], ['zoom'], 2, 5, 7, 22], 'line-blur': ['interpolate', ['linear'], ['zoom'], 2, 4, 7, 16], 'line-opacity': 0.9,
                   'line-offset': ['interpolate', ['linear'], ['zoom'], 2, 2.5, 7, 11] } },
        { id: 'lakes', type: 'fill', source: 'lakes', paint: { 'fill-color': t.lake } },
        { id: 'rivers', type: 'line', source: 'rivers', layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: { 'line-color': t.river,
                   // els rius petits (escala 9-11) només apareixen en apropar-s'hi
                   'line-opacity': ['interpolate', ['linear'], ['zoom'], 4, ['case', ['>=', ['get', 'scalerank'], 9], 0, 0.85], 6.5, 0.85],
                   'line-width': ['interpolate', ['linear'], ['zoom'], 3, ['max', 0.4, ['-', 1.6, ['*', 0.12, ['get', 'scalerank']]]], 8, ['max', 0.8, ['-', 3.4, ['*', 0.22, ['get', 'scalerank']]]]] } },
        { id: 'ctx-fill', type: 'fill', source: 'context', layout: { visibility: this.contextOn === false ? 'none' : 'visible' },
          paint: { 'fill-color': ctxFill(t), 'fill-opacity': t.glow ? 0.2 : 0.16 } },
        { id: 'ctx-line', type: 'line', source: 'context', layout: { visibility: this.contextOn === false ? 'none' : 'visible', 'line-join': 'round' },
          paint: { 'line-color': ctxLine(t), 'line-opacity': t.glow ? 0.6 : 0.45, 'line-width': ['interpolate', ['linear'], ['zoom'], 2, t.glow ? 0.7 : 0.4, 8, t.glow ? 1.6 : 1.1], ...(t.glow ? {} : { 'line-dasharray': [3, 2] }) } },
        ...realmLayers('realms-0', t), ...realmLayers('realms-1', t),
        { id: 'gain-fill', type: 'fill', source: 'gain', paint: { 'fill-color': ['get', 'color'], 'fill-opacity': 0 } },
        { id: 'gain-line', type: 'line', source: 'gain', paint: { 'line-color': '#fff', 'line-width': 2.5, 'line-opacity': 0, 'line-blur': 1 } },
        { id: 'pick-fill', type: 'fill', source: 'pick', paint: { 'fill-color': ['get', 'color'], 'fill-opacity': 0.35 } },
        { id: 'pick-line', type: 'line', source: 'pick', paint: { 'line-color': ['get', 'color'], 'line-width': 1, 'line-dasharray': [2, 2] } },
        { id: 'coast', type: 'line', source: 'land', layout: { visibility: t.sat ? 'none' : 'visible' },
          paint: { 'line-color': t.coast, 'line-width': ['interpolate', ['linear'], ['zoom'], 2, 0.4, 8, 1.2], 'line-opacity': 0.55 } },
      ],
    };
  }

  onLoad() {
    document.documentElement.dataset.theme = this.theme;
  }

  setTheme(name, initial = false) {
    this.theme = name;
    document.documentElement.dataset.theme = name;
    if (initial) return;
    // canvia només propietats de pintura: sense recarregar fonts ni perdre l'estat
    const t = this.t, m = this.map;
    const vis = (id, on) => m.getLayer(id) && m.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none');
    m.setPaintProperty('sea', 'background-color', t.sea);
    vis('sat', t.raster === 'sat'); vis('esri', t.raster === 'esri'); vis('relief', t.raster === 'relief'); vis('land', !t.sat); vis('ocean-mask', !t.sat); vis('coast-halo2', !t.sat); vis('coast', !t.sat);
    m.setPaintProperty('land', 'fill-color', t.land);
    m.setPaintProperty('ocean-mask', 'fill-color', t.sea);
    m.setPaintProperty('coast-halo2', 'line-color', t.halo);
    m.setPaintProperty('coast', 'line-color', t.coast);
    m.setPaintProperty('lakes', 'fill-color', t.lake);
    m.setPaintProperty('rivers', 'line-color', t.river);
    m.setPaintProperty('hillshade', 'hillshade-shadow-color', t.shadow);
    m.setPaintProperty('hillshade', 'hillshade-highlight-color', t.highlight);
    m.setPaintProperty('hillshade', 'hillshade-accent-color', t.accent);
    m.setPaintProperty('hillshade', 'hillshade-exaggeration', t.hsOpacity);
    m.setPaintProperty('ctx-fill', 'fill-color', ctxFill(t));
    m.setPaintProperty('ctx-fill', 'fill-opacity', t.glow ? 0.2 : 0.16);
    m.setPaintProperty('ctx-line', 'line-color', ctxLine(t));
    m.setPaintProperty('ctx-line', 'line-dasharray', t.glow ? null : [3, 2]);
    m.setSky?.({ 'sky-color': t.sea, 'horizon-color': t.halo, 'fog-color': t.sea, 'sky-horizon-blend': 0.6, 'horizon-fog-blend': 0.6, 'fog-ground-blend': 0.85, 'atmosphere-blend': 0.75 });
    this.setBufferOpacity(this.buffer, 1, 300);
  }

  setContext(fc) {
    this.contextData = fc || empty();
    this.map.getSource('context')?.setData(this.contextData);
  }

  setContextVisible(on) {
    this.contextOn = on;
    for (const id of ['ctx-fill', 'ctx-line']) this.map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none');
  }

  setGlobe(on) {
    this.globe = on;
    this.map.setProjection({ type: on ? 'globe' : 'mercator' });
  }

  setTerrain(exag) {
    this.terrainExag = exag;
    this.terrainOn = exag > 0;
    this.map.setTerrain(exag > 0 ? { source: 'dem', exaggeration: exag } : null);
  }

  setBufferOpacity(i, k, duration = 900) {
    const t = this.t;
    const tr = { duration, delay: 0 };
    const m = this.map;
    m.setPaintProperty(`realms-${i}-fill`, 'fill-opacity-transition', tr);
    m.setPaintProperty(`realms-${i}-line`, 'line-opacity-transition', tr);
    m.setPaintProperty(`realms-${i}-glow`, 'line-opacity-transition', tr);
    m.setPaintProperty(`realms-${i}-fill`, 'fill-opacity', t.realmOpacity * k);
    m.setPaintProperty(`realms-${i}-line`, 'line-opacity', t.realmLine * k);
    m.setPaintProperty(`realms-${i}-glow`, 'line-opacity', (t.glow ? 0.5 : 0.35) * k);
  }

  /**
   * Dibuixa l'estat territorial. owner: Map unitat->regne. realms: [{id,color,name}]
   * Retorna les geometries dissoltes per regne (per a etiquetes).
   */
  renderTerritory(owner, realms, { animate = true, gained = [] } = {}) {
    const groups = new Map();
    for (const [u, r] of owner) { if (!groups.has(r)) groups.set(r, []); groups.get(r).push(u); }
    const features = [];
    for (const [rid, units] of groups) {
      const realm = realms.find(r => r.id === rid);
      if (!realm || realm.hidden) continue;
      const g = mergeUnits(units);
      if (g) features.push({ type: 'Feature', properties: { realm: rid, color: realm.color, line: this.t.glow ? shade(realm.color, 0.45) : shade(realm.color, -0.35), glow: this.t.glow ? shade(realm.color, 0.25) : realm.color }, geometry: g });
    }
    const fc = { type: 'FeatureCollection', features };
    this.lastFC = fc;
    const key = JSON.stringify([...groups].map(([r, u]) => [r, u.length, u[0]]).concat(realms.map(r => r.color)));
    if (key === this.lastKey) return fc;
    this.lastKey = key;
    // doble memòria intermèdia: es carrega la capa nova i, quan està llesta, es fon amb l'antiga
    const seq = this.seq = (this.seq || 0) + 1;
    const prev = this.buffer;          // memòria visible
    const next = 1 - prev;
    const swap = () => {
      if (seq !== this.seq) return;
      this.buffer = next;
      this.setBufferOpacity(next, 1, animate ? 1100 : 0);
      this.setBufferOpacity(prev, 0, animate ? 1100 : 0);
      if (animate && gained.length) this.flashGain(gained, owner, realms);
    };
    this.setBufferOpacity(next, 0, 0);
    Promise.resolve(this.map.getSource(`realms-${next}`).setData(fc))
      .then(() => new Promise(r => {
        // espera que les tessel·les de la capa nova estiguin processades (màx. 4 s)
        const t0 = performance.now();
        const check = () => (this.map.isSourceLoaded(`realms-${next}`) || performance.now() - t0 > 4000 || seq !== this.seq) ? requestAnimationFrame(r) : requestAnimationFrame(check);
        requestAnimationFrame(check);
      }))
      .then(swap, swap);
    return fc;
  }

  flashGain(units, owner, realms) {
    const byRealm = new Map();
    for (const u of units) {
      const r = owner.get(u); if (!r) continue;
      if (!byRealm.has(r)) byRealm.set(r, []);
      byRealm.get(r).push(u);
    }
    const features = [];
    for (const [rid, us] of byRealm) {
      const realm = realms.find(r => r.id === rid);
      const g = mergeUnits(us);
      if (g && realm) features.push({ type: 'Feature', properties: { color: shade(realm.color, 0.25) }, geometry: g });
    }
    this.map.getSource('gain').setData({ type: 'FeatureCollection', features });
    const t0 = performance.now();
    cancelAnimationFrame(this.flashRaf);
    const step = () => {
      const k = (performance.now() - t0) / 2600;
      if (k >= 1) {
        this.map.setPaintProperty('gain-fill', 'fill-opacity', 0);
        this.map.setPaintProperty('gain-line', 'line-opacity', 0);
        return;
      }
      const pulse = Math.sin(Math.min(1, k * 1.6) * Math.PI) * (1 - k);
      this.map.setPaintProperty('gain-fill', 'fill-opacity', 0.55 * pulse);
      this.map.setPaintProperty('gain-line', 'line-opacity', 0.9 * pulse);
      this.flashRaf = requestAnimationFrame(step);
    };
    this.flashRaf = requestAnimationFrame(step);
  }

  setPicked(units, color) {
    const g = units.length ? mergeUnits(units) : null;
    this.map.getSource('pick').setData(g ? { type: 'FeatureCollection', features: [{ type: 'Feature', properties: { color }, geometry: g }] } : empty());
  }
}

function realmLayers(src, t) {
  return [
    { id: `${src}-fill`, type: 'fill', source: src, paint: { 'fill-color': ['get', 'color'], 'fill-opacity': 0 } },
    { id: `${src}-glow`, type: 'line', source: src, layout: { 'line-join': 'round' },
      paint: { 'line-color': ['coalesce', ['get', 'glow'], ['get', 'color']], 'line-width': ['interpolate', ['linear'], ['zoom'], 3, 5.5, 8, 12], 'line-blur': ['interpolate', ['linear'], ['zoom'], 3, 4, 8, 10], 'line-opacity': 0 } },
    { id: `${src}-line`, type: 'line', source: src, layout: { 'line-join': 'round' },
      paint: { 'line-color': ['get', 'line'], 'line-width': ['interpolate', ['linear'], ['zoom'], 3, 1.4, 8, 2.4], 'line-opacity': 0 } },
  ];
}

function ctxFill(t) { return ['to-color', ['concat', 'hsl(', ['get', 'hue'], ',', t.glow ? '45%,55%)' : '22%,52%)']]; }
function ctxLine(t) { return t.glow ? ['to-color', ['concat', 'hsl(', ['get', 'hue'], ',55%,78%)']] : t.accent; }

export function empty() { return { type: 'FeatureCollection', features: [] }; }

export function shade(hex, k) {
  const n = parseInt(hex.slice(1), 16);
  let r = n >> 16, g = (n >> 8) & 255, b = n & 255;
  const f = v => Math.round(k < 0 ? v * (1 + k) : v + (255 - v) * k);
  return '#' + [f(r), f(g), f(b)].map(v => v.toString(16).padStart(2, '0')).join('');
}

export { maplibregl, resolveUnits };
