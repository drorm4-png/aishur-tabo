/*
 * Address <-> coordinates for the block/parcel completion.
 * Default: OpenStreetMap Nominatim, no key (usage policy: at most 1 request
 * a second, identifying User-Agent, results cached, attribution shown).
 * If GOOGLE_GEOCODING_KEY is set, Google is tried first for address search,
 * because its house-number coverage in Israel is much fuller.
 */
'use strict';

const axios = require('axios');

const UA = 'ishurtabu.co.il parcel lookup (+https://www.ishurtabu.co.il)';
const NOMINATIM = process.env.NOMINATIM_URL || 'https://nominatim.openstreetmap.org';
const cache = new Map();
const CACHE_MAX = 3000;
let chain = Promise.resolve();
let lastCall = 0;

function remember(key, val) {
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value);
  cache.set(key, val);
  return val;
}

// Serialises calls to Nominatim, one per 1.1 s at most
function throttled(fn) {
  const run = chain.then(async () => {
    const wait = lastCall + 1100 - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    lastCall = Date.now();
    return fn();
  });
  chain = run.catch(() => {});
  return run;
}

function norm(s) {
  return String(s || '').replace(/["'״׳`]/g, '').replace(/[-–]/g, ' ').replace(/\s+/g, ' ').trim();
}

/* Splits "הרצל 10 א, חולון" into street, number, city */
function parseAddress(text, cityHint) {
  const parts = String(text || '').split(/[,،]/).map((s) => s.trim()).filter(Boolean);
  let first = parts[0] || '';
  let city = parts.length > 1 ? parts[parts.length - 1] : '';
  if (!city && cityHint) city = cityHint;
  const m = first.match(/^(.*?)(?:\s+|^)(\d{1,4})\s*([א-ת](?=\s|$))?\s*(?:\/\s*\d+)?$/);
  let street = first, number = '';
  if (m && m[1].trim()) { street = m[1].trim(); number = m[2]; }
  else {
    const m2 = first.match(/^(\d{1,4})\s+(.+)$/);
    if (m2) { number = m2[1]; street = m2[2]; }
  }
  street = street.replace(/^(רחוב|רח'|רח׳|רח)\s+/, '');
  return { street: street.trim(), number, city: (city || '').trim() };
}

async function nominatimSearch(a) {
  const params = {
    format: 'jsonv2', addressdetails: 1, limit: 3, countrycodes: 'il', 'accept-language': 'he',
    street: `${a.number} ${a.street}`.trim(), city: a.city,
  };
  const r = await throttled(() => axios.get(`${NOMINATIM}/search`, { params, headers: { 'User-Agent': UA }, timeout: 10000 }));
  const rows = Array.isArray(r.data) ? r.data : [];
  for (const x of rows) {
    const hn = x.address && x.address.house_number;
    const exact = hn && String(hn).replace(/\D.*$/, '') === String(a.number);
    if (exact || x.addresstype === 'building' || x.type === 'house') {
      return { lat: +x.lat, lon: +x.lon, precision: exact ? 'house' : 'building', provider: 'osm' };
    }
  }
  if (rows[0]) return { lat: +rows[0].lat, lon: +rows[0].lon, precision: 'street', provider: 'osm' };
  return null;
}

async function googleSearch(a) {
  const key = process.env.GOOGLE_GEOCODING_KEY;
  if (!key) return null;
  const r = await axios.get('https://maps.googleapis.com/maps/api/geocode/json', {
    params: { address: `${a.street} ${a.number}, ${a.city}, ישראל`, language: 'iw', region: 'il', key },
    timeout: 10000,
  });
  const x = (r.data && r.data.results || [])[0];
  if (!x) return null;
  const t = x.geometry && x.geometry.location_type;
  const hasNumber = (x.address_components || []).some((c) => c.types.includes('street_number'));
  return {
    lat: x.geometry.location.lat, lon: x.geometry.location.lng,
    precision: t === 'ROOFTOP' && hasNumber ? 'house' : (hasNumber ? 'interpolated' : 'street'),
    provider: 'google',
  };
}

async function geocode(a) {
  if (!a.street || !a.number || !a.city) return null;
  const key = 'g|' + norm(a.street) + '|' + a.number + '|' + norm(a.city);
  if (cache.has(key)) return cache.get(key);
  let res = null;
  try { res = await googleSearch(a); } catch (e) { res = null; }
  if (!res || res.precision === 'street') {
    try {
      const osm = await nominatimSearch(a);
      if (osm && (!res || osm.precision !== 'street')) res = osm;
    } catch (e) { /* network trouble: no completion, the form still works */ }
  }
  return remember(key, res);
}

async function reverse(lat, lon) {
  const key = 'r|' + lat.toFixed(5) + '|' + lon.toFixed(5);
  if (cache.has(key)) return cache.get(key);
  let out = null;
  try {
    const r = await throttled(() => axios.get(`${NOMINATIM}/reverse`, {
      params: { format: 'jsonv2', lat, lon, zoom: 18, addressdetails: 1, 'accept-language': 'he' },
      headers: { 'User-Agent': UA }, timeout: 10000,
    }));
    const ad = (r.data && r.data.address) || {};
    out = {
      street: ad.road || ad.pedestrian || ad.footway || '',
      number: ad.house_number || '',
      city: ad.city || ad.town || ad.village || ad.municipality || '',
    };
  } catch (e) { out = null; }
  return remember(key, out);
}

module.exports = { parseAddress, geocode, reverse, norm };
