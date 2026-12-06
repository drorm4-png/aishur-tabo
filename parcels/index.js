/*
 * Block/parcel lookups on the index built by parcels/build.js.
 *   byParcel(gush, parcel)   -> locality, authority, area, centre point
 *   byPoint(lat, lon)        -> the parcel that contains the point
 * Coordinates in the index are ITM (EPSG:2039) decimetres.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const proj4 = require('proj4');

proj4.defs('EPSG:2039', '+proj=tmerc +lat_0=31.7343936111111 +lon_0=35.2045169444444 +k=1.0000067 +x_0=219529.584 +y_0=626907.39 +ellps=GRS80 +towgs84=-24.0024,-17.1032,-17.8444,-0.33077,-1.85269,1.66969,5.4248 +units=m +no_defs');

const DIR = process.env.PARCELS_DIR || path.join(__dirname, '..', 'data', 'parcels');
const CELL = 2000; // grid cell, decimetres (200 m)

let idx = null;

function close() {
  if (idx && idx.gfd) { try { fs.closeSync(idx.gfd); } catch (e) { /* ignore */ } }
  idx = null;
}

function load(dir = DIR) {
  close();
  const metaPath = path.join(dir, 'meta.json');
  if (!fs.existsSync(metaPath)) return null;
  const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
  const R = meta.recInts, F = meta.fields;
  const rb = fs.readFileSync(path.join(dir, 'recs.bin'));
  const recs = new Int32Array(rb.buffer, rb.byteOffset, rb.length / 4);
  const ob = fs.readFileSync(path.join(dir, 'order.bin'));
  const order = new Uint32Array(ob.buffer, ob.byteOffset, ob.length / 4);
  const n = meta.count;

  // Spatial grid (CSR): cell -> parcel numbers whose bounding box touches it
  let minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity;
  for (let i = 0; i < n; i++) {
    const o = i * R;
    if (recs[o + F.GOFF] < 0) continue;
    if (recs[o + F.MINX] < minx) minx = recs[o + F.MINX];
    if (recs[o + F.MINY] < miny) miny = recs[o + F.MINY];
    if (recs[o + F.MAXX] > maxx) maxx = recs[o + F.MAXX];
    if (recs[o + F.MAXY] > maxy) maxy = recs[o + F.MAXY];
  }
  const gx0 = Math.floor(minx / CELL), gy0 = Math.floor(miny / CELL);
  const gw = Math.floor(maxx / CELL) - gx0 + 1, gh = Math.floor(maxy / CELL) - gy0 + 1;
  const counts = new Uint32Array(gw * gh + 1);
  const span = (i, fn) => {
    const o = i * R;
    const x0 = Math.floor(recs[o + F.MINX] / CELL) - gx0, x1 = Math.floor(recs[o + F.MAXX] / CELL) - gx0;
    const y0 = Math.floor(recs[o + F.MINY] / CELL) - gy0, y1 = Math.floor(recs[o + F.MAXY] / CELL) - gy0;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) fn(y * gw + x);
  };
  for (let i = 0; i < n; i++) if (recs[i * R + F.GOFF] >= 0) span(i, (c) => { counts[c + 1]++; });
  for (let c = 1; c < counts.length; c++) counts[c] += counts[c - 1];
  const items = new Uint32Array(counts[counts.length - 1]);
  const fill = counts.slice(0, gw * gh);
  for (let i = 0; i < n; i++) if (recs[i * R + F.GOFF] >= 0) span(i, (c) => { items[fill[c]++] = i; });

  idx = { meta, R, F, recs, order, n, gx0, gy0, gw, gh, starts: counts, items, gfd: fs.openSync(path.join(dir, 'geom.bin'), 'r') };
  return status();
}

function status() {
  if (!idx) return { ready: false };
  const m = idx.meta;
  return { ready: true, count: m.count, builtAt: m.builtAt, datasetModified: m.datasetModified, attribution: m.attribution };
}

function geometry(i) {
  const o = i * idx.R;
  const off = idx.recs[o + idx.F.GOFF], len = idx.recs[o + idx.F.GLEN];
  if (off < 0 || !len) return null;
  const buf = Buffer.alloc(len * 4);
  fs.readSync(idx.gfd, buf, 0, buf.length, off * 4);
  const a = new Int32Array(buf.buffer, buf.byteOffset, len);
  const rings = [];
  let p = 1;
  for (let k = 0; k < a[0]; k++) {
    const m = a[p++];
    rings.push(a.subarray(p, p + m * 2));
    p += m * 2;
  }
  return rings;
}

function inside(rings, x, y) { // even-odd over all rings, so holes count right
  let c = false;
  for (const r of rings) {
    const m = r.length / 2;
    for (let i = 0, j = m - 1; i < m; j = i++) {
      const xi = r[i * 2], yi = r[i * 2 + 1], xj = r[j * 2], yj = r[j * 2 + 1];
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
    }
  }
  return c;
}

function centre(rings) { // area centroid of the largest ring
  let best = null, bestA = 0;
  for (const r of rings) {
    const m = r.length / 2;
    let a = 0, cx = 0, cy = 0;
    for (let i = 0, j = m - 1; i < m; j = i++) {
      const f = r[j * 2] * r[i * 2 + 1] - r[i * 2] * r[j * 2 + 1];
      a += f; cx += (r[j * 2] + r[i * 2]) * f; cy += (r[j * 2 + 1] + r[i * 2 + 1]) * f;
    }
    if (Math.abs(a) > bestA) { bestA = Math.abs(a); best = a ? [cx / (3 * a), cy / (3 * a)] : [r[0], r[1]]; }
  }
  return best;
}

function toWgs(xDm, yDm) {
  const [lon, lat] = proj4('EPSG:2039', 'EPSG:4326', [xDm / 10, yDm / 10]);
  return { lat: +lat.toFixed(6), lon: +lon.toFixed(6) };
}

function describe(i, withPoint) {
  const o = i * idx.R, F = idx.F, r = idx.recs;
  const out = {
    gush: r[o + F.GUSH], helka: r[o + F.PARCEL], suffix: r[o + F.SUFFIX] || 0,
    locality: idx.meta.localities[r[o + F.LOC]] || '', authority: idx.meta.authorities[r[o + F.MUN]] || '',
    legalArea: r[o + F.AREA] || null,
  };
  if (withPoint) {
    const g = geometry(i);
    const c = g && centre(g);
    if (c) out.point = toWgs(c[0], c[1]);
  }
  return out;
}

function byParcel(gush, helka) {
  if (!idx) return null;
  gush = parseInt(gush, 10); helka = parseInt(helka, 10);
  if (!(gush > 0) || !(helka > 0)) return [];
  const target = gush * 100000 + helka;
  const { order, recs, R, F } = idx;
  const key = (k) => recs[order[k] * R + F.GUSH] * 100000 + recs[order[k] * R + F.PARCEL];
  let lo = 0, hi = order.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (key(mid) < target) lo = mid + 1; else hi = mid; }
  const out = [];
  for (let k = lo; k < order.length && key(k) === target && out.length < 5; k++) out.push(describe(order[k], true));
  return out;
}

function byPoint(lat, lon) {
  if (!idx) return null;
  const [x, y] = proj4('EPSG:4326', 'EPSG:2039', [Number(lon), Number(lat)]);
  const X = x * 10, Y = y * 10;
  const cx = Math.floor(X / CELL) - idx.gx0, cy = Math.floor(Y / CELL) - idx.gy0;
  if (cx < 0 || cy < 0 || cx >= idx.gw || cy >= idx.gh) return null;
  const c = cy * idx.gw + cx;
  const { recs, R, F } = idx;
  for (let k = idx.starts[c]; k < idx.starts[c + 1]; k++) {
    const i = idx.items[k], o = i * R;
    if (X < recs[o + F.MINX] || X > recs[o + F.MAXX] || Y < recs[o + F.MINY] || Y > recs[o + F.MAXY]) continue;
    const g = geometry(i);
    if (g && inside(g, X, Y)) return describe(i, false);
  }
  return null;
}

module.exports = { load, status, byParcel, byPoint, close, DIR };
