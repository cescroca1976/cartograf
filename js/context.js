// Fronteres de context mundials per any: historical-basemaps (A. Ourednik, GPL-3.0)
// https://github.com/aourednik/historical-basemaps — es carreguen sota demanda.
import { loadNames, placeName } from './names.js';
const BASE = 'https://raw.githubusercontent.com/aourednik/historical-basemaps/master/geojson/';
const SNAPSHOTS = ['bc123000', 'bc10000', 'bc8000', 'bc5000', 'bc4000', 'bc3000', 'bc2000', 'bc1500', 'bc1000', 'bc700', 'bc500', 'bc400', 'bc323', 'bc300', 'bc200', 'bc100', 'bc1',
  '100', '200', '300', '400', '500', '600', '700', '800', '900', '1000', '1100', '1200', '1279', '1300', '1400', '1492', '1500', '1530', '1600', '1650', '1700', '1715', '1783', '1800', '1815', '1880', '1900', '1914', '1920', '1930', '1938', '1945', '1960', '1994', '2000', '2010'];
const YEARS = SNAPSHOTS.map(s => s.startsWith('bc') ? -Number(s.slice(2)) : Number(s));
const cache = new Map();

export function snapshotFor(year) {
  let idx = 0;
  for (let i = 0; i < YEARS.length; i++) if (YEARS[i] <= year) idx = i;
  return { key: SNAPSHOTS[idx], year: YEARS[idx] };
}

let lang = 'ca';
export function setContextLang(l) { if (l && l !== lang) { lang = l; cache.clear(); } }

export async function loadSnapshot(key) {
  if (!cache.has(key)) {
    cache.set(key, Promise.all([fetch(`${BASE}world_${key}.geojson`).then(r => {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    }), loadNames()]).then(([fc, names]) => {
      fc.features = fc.features.filter(f => f.properties?.NAME && f.geometry);
      for (const f of fc.features) {
        f.properties.hue = hash(f.properties.SUBJECTO || f.properties.NAME) % 360;
        f.properties.LABEL = placeName(f.properties.NAME, names, lang);
      }
      return fc;
    }).catch(e => { cache.delete(key); throw e; }));
  }
  return cache.get(key);
}

function hash(s) { let h = 0; for (const c of s) h = (h * 31 + c.charCodeAt(0)) | 0; return Math.abs(h); }
