/*
 * Builds a compact block/parcel index from the Survey of Israel open parcels
 * layer (data.gov.il dataset "חלקות shape", PARCEL_ALL, open licence).
 *
 * The zip (~670 MB) is never stored: the builder reads only the .dbf and .shp
 * entries, by HTTP range requests (or from a local zip file), inflates them as
 * a stream and writes:
 *   recs.bin   Int32 x REC_INTS per parcel (see layout below)
 *   geom.bin   Int32 rings, coordinates in ITM decimetres, simplified
 *   order.bin  Uint32 record numbers sorted by (gush, parcel)
 *   meta.json  locality and authority names, counts, source details
 *
 * Usage: node parcels/build.js [zip URL or path] [output dir]
 */
'use strict';

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const axios = require('axios');

const DEFAULT_SOURCE = 'https://data.gov.il/dataset/dff8a168-af6c-4e0f-bbe3-c4bd3646084c/resource/c68b4df6-c809-4bb5-a546-61fa1528fed5/download/parcel_all.zip';
const DATASET_API = 'https://data.gov.il/api/3/action/package_show?id=shape';
const UA = 'ishurtabu.co.il parcel index builder (+https://www.ishurtabu.co.il)';

// recs.bin layout, Int32 per field
const REC_INTS = 13;
const F = { GUSH: 0, PARCEL: 1, SUFFIX: 2, LOC: 3, MUN: 4, MINX: 5, MINY: 6, MAXX: 7, MAXY: 8, GOFF: 9, GLEN: 10, AREA: 11, STATUS: 12 };
const SIMPLIFY_DM = 3; // 0.3 m tolerance, in decimetres

/* ---------- byte sources: URL with range requests, or a local file ---------- */

function isUrl(s) { return /^https?:\/\//i.test(s); }

async function readRange(source, start, end) { // inclusive end
  if (isUrl(source)) {
    const r = await axios.get(source, {
      headers: { Range: `bytes=${start}-${end}`, 'User-Agent': UA },
      responseType: 'arraybuffer', timeout: 60000, maxRedirects: 5,
      validateStatus: (s) => s === 206 || s === 200,
    });
    if (r.status !== 206) throw new Error('המקור לא תומך בקריאה חלקית (Range)');
    return Buffer.from(r.data);
  }
  const fd = fs.openSync(source, 'r');
  try {
    const buf = Buffer.alloc(end - start + 1);
    fs.readSync(fd, buf, 0, buf.length, start);
    return buf;
  } finally { fs.closeSync(fd); }
}

async function sourceSize(source) {
  if (!isUrl(source)) return fs.statSync(source).size;
  const r = await axios.get(source, {
    headers: { Range: 'bytes=0-0', 'User-Agent': UA }, responseType: 'arraybuffer', timeout: 30000,
    validateStatus: (s) => s === 206 || s === 200,
  });
  const cr = r.headers['content-range'] || '';
  const m = cr.match(/\/(\d+)$/);
  if (!m) throw new Error('לא ניתן לקבוע את גודל הקובץ במקור');
  return parseInt(m[1], 10);
}

async function rangeStream(source, start, end) {
  if (!isUrl(source)) return fs.createReadStream(source, { start, end, highWaterMark: 1 << 20 });
  const r = await axios.get(source, {
    headers: { Range: `bytes=${start}-${end}`, 'User-Agent': UA },
    responseType: 'stream', timeout: 0, maxRedirects: 5,
    validateStatus: (s) => s === 206,
  });
  return r.data;
}

/* ---------- zip directory ---------- */

async function zipEntries(source) {
  const size = await sourceSize(source);
  const tailLen = Math.min(size, 65536 + 22);
  const tail = await readRange(source, size - tailLen, size - 1);
  let e = tail.length - 22;
  while (e >= 0 && tail.readUInt32LE(e) !== 0x06054b50) e--;
  if (e < 0) throw new Error('קובץ ZIP לא תקין');
  const n = tail.readUInt16LE(e + 10);
  const cdSize = tail.readUInt32LE(e + 12);
  const cdOff = tail.readUInt32LE(e + 16);
  const cd = cdOff >= size - tailLen ? tail.subarray(cdOff - (size - tailLen)) : await readRange(source, cdOff, cdOff + cdSize - 1);
  const out = {};
  let p = 0;
  for (let i = 0; i < n; i++) {
    const method = cd.readUInt16LE(p + 10);
    const csize = cd.readUInt32LE(p + 20);
    const usize = cd.readUInt32LE(p + 24);
    const nl = cd.readUInt16LE(p + 28), el = cd.readUInt16LE(p + 30), cl = cd.readUInt16LE(p + 32);
    const lo = cd.readUInt32LE(p + 42);
    const name = cd.subarray(p + 46, p + 46 + nl).toString('utf8');
    out[name.toUpperCase()] = { name, method, csize, usize, lo };
    p += 46 + nl + el + cl;
  }
  return { size, entries: out };
}

async function entryStream(source, entry) {
  const lh = await readRange(source, entry.lo, entry.lo + 29);
  if (lh.readUInt32LE(0) !== 0x04034b50) throw new Error('כותרת מקומית לא תקינה ב-ZIP');
  const start = entry.lo + 30 + lh.readUInt16LE(26) + lh.readUInt16LE(28);
  const raw = await rangeStream(source, start, start + entry.csize - 1);
  if (entry.method === 0) return raw;
  if (entry.method !== 8) throw new Error('שיטת דחיסה לא נתמכת: ' + entry.method);
  return raw.pipe(zlib.createInflateRaw({ chunkSize: 1 << 20 }));
}

/* Feeds a stream into a parser in fixed-size pieces without copying the whole file */
async function consume(stream, onBytes) {
  let pending = Buffer.alloc(0);
  for await (const chunk of stream) {
    pending = pending.length ? Buffer.concat([pending, chunk]) : chunk;
    const used = onBytes(pending, false);
    pending = pending.subarray(used);
  }
  onBytes(pending, true);
}

/* ---------- geometry ---------- */

function simplify(xs, ys, tol) { // Douglas-Peucker on a closed ring, returns kept indices
  const n = xs.length;
  if (n <= 4) return Array.from({ length: n }, (_, i) => i);
  const keep = new Uint8Array(n);
  keep[0] = 1; keep[n - 1] = 1;
  const stack = [[0, n - 1]];
  const tol2 = tol * tol;
  while (stack.length) {
    const [a, b] = stack.pop();
    let maxD = -1, idx = -1;
    const ax = xs[a], ay = ys[a], dx = xs[b] - ax, dy = ys[b] - ay;
    const len2 = dx * dx + dy * dy;
    for (let i = a + 1; i < b; i++) {
      let d;
      if (len2 === 0) { const ex = xs[i] - ax, ey = ys[i] - ay; d = ex * ex + ey * ey; } else {
        const cross = (xs[i] - ax) * dy - (ys[i] - ay) * dx;
        d = (cross * cross) / len2;
      }
      if (d > maxD) { maxD = d; idx = i; }
    }
    if (maxD > tol2 && idx > 0) { keep[idx] = 1; stack.push([a, idx], [idx, b]); }
  }
  const out = [];
  for (let i = 0; i < n; i++) if (keep[i]) out.push(i);
  if (out.length < 4) { // keep a minimal ring
    const step = Math.max(1, Math.floor((n - 1) / 3));
    return [0, step, Math.min(2 * step, n - 2), n - 1];
  }
  return out;
}

/* ---------- main build ---------- */

async function build(source = DEFAULT_SOURCE, outDir, log = console.log) {
  const t0 = Date.now();
  const tmpDir = outDir + '.building';
  fs.rmSync(tmpDir, { recursive: true, force: true });
  fs.mkdirSync(tmpDir, { recursive: true });

  let datasetModified = null;
  if (isUrl(source)) {
    try {
      const r = await axios.get(DATASET_API, { headers: { 'User-Agent': UA }, timeout: 20000 });
      const res = (r.data.result.resources || []).find((x) => /parcel_all\.zip$/i.test(x.url || ''));
      datasetModified = (res && res.last_modified) || r.data.result.metadata_modified || null;
    } catch (e) { /* the date is informational only */ }
  }

  const { entries } = await zipEntries(source);
  const dbfE = Object.values(entries).find((e) => /\.dbf$/i.test(e.name) && /PARCEL_ALL/i.test(e.name)) || Object.values(entries).find((e) => /\.dbf$/i.test(e.name));
  const shpE = Object.values(entries).find((e) => /\.shp$/i.test(e.name) && /PARCEL_ALL/i.test(e.name)) || Object.values(entries).find((e) => /\.shp$/i.test(e.name));
  if (!dbfE || !shpE) throw new Error('בקובץ אין שכבת חלקות (shp/dbf)');

  /* Pass 1: attributes */
  log('קורא תכונות (dbf)...');
  const dec = new TextDecoder('windows-1255');
  const locIdx = new Map(), munIdx = new Map();
  const localities = [''], authorities = [''];
  let nrec = 0, hlen = 0, rlen = 0, fields = null, recs = null, row = 0;
  const pick = {};
  await consume(await entryStream(source, dbfE), (buf) => {
    let p = 0;
    if (!fields) {
      if (buf.length < 32) return 0;
      nrec = buf.readUInt32LE(4); hlen = buf.readUInt16LE(8); rlen = buf.readUInt16LE(10);
      if (buf.length < hlen) return 0;
      fields = [];
      let off = 1;
      for (let o = 32; o < hlen - 1 && buf[o] !== 0x0d; o += 32) {
        const name = buf.subarray(o, o + 11).toString('latin1').replace(/\0.*$/, '');
        const len = buf[o + 16];
        fields.push({ name, off, len });
        off += len;
      }
      for (const f of fields) pick[f.name] = f;
      for (const need of ['GUSH_NUM', 'PARCEL']) if (!pick[need]) throw new Error('שדה חסר בשכבה: ' + need);
      recs = new Int32Array(nrec * REC_INTS);
      p = hlen;
    }
    const num = (base, f) => (f ? parseFloat(buf.toString('latin1', base + f.off, base + f.off + f.len)) || 0 : 0);
    const txt = (base, f) => (f ? dec.decode(buf.subarray(base + f.off, base + f.off + f.len)).trim() : '');
    while (p + rlen <= buf.length && row < nrec) {
      const o = row * REC_INTS;
      recs[o + F.GUSH] = num(p, pick.GUSH_NUM);
      recs[o + F.PARCEL] = num(p, pick.PARCEL);
      recs[o + F.SUFFIX] = num(p, pick.GUSH_SUFFI);
      recs[o + F.AREA] = Math.round(num(p, pick.LEGAL_AREA));
      recs[o + F.STATUS] = num(p, pick.STATUS);
      const loc = txt(p, pick.LOCALITY_N);
      const mun = txt(p, pick.REG_MUN_NA);
      if (!locIdx.has(loc)) { locIdx.set(loc, localities.length); localities.push(loc); }
      if (!munIdx.has(mun)) { munIdx.set(mun, authorities.length); authorities.push(mun); }
      recs[o + F.LOC] = locIdx.get(loc);
      recs[o + F.MUN] = munIdx.get(mun);
      row++;
      p += rlen;
    }
    return p;
  });
  if (row !== nrec) throw new Error(`נקראו ${row} רשומות מתוך ${nrec}`);
  log(`תכונות: ${nrec} חלקות, ${localities.length - 1} יישובים, ${authorities.length - 1} רשויות`);

  /* Pass 2: geometry */
  log('קורא גבולות (shp)...');
  const gfd = fs.openSync(path.join(tmpDir, 'geom.bin'), 'w');
  let gOff = 0; // in Int32 units
  let shpRow = 0, headerDone = false, pts = 0, ptsKept = 0;
  const outBuf = Buffer.alloc(8 << 20);
  let outLen = 0;
  const flush = () => { if (outLen) { fs.writeSync(gfd, outBuf, 0, outLen); outLen = 0; } };
  const pushInts = (arr) => {
    if (outLen + arr.length * 4 > outBuf.length) flush();
    for (let i = 0; i < arr.length; i++) { outBuf.writeInt32LE(arr[i], outLen); outLen += 4; }
    gOff += arr.length;
  };
  await consume(await entryStream(source, shpE), (buf) => {
    let p = 0;
    if (!headerDone) { if (buf.length < 100) return 0; headerDone = true; p = 100; }
    while (p + 8 <= buf.length) {
      const clen = buf.readInt32BE(p + 4) * 2;
      if (p + 8 + clen > buf.length) break;
      const c = p + 8;
      const type = buf.readInt32LE(c);
      const o = shpRow * REC_INTS;
      if (shpRow < nrec) {
        if ((type === 5 || type === 15 || type === 25) && clen >= 44) {
          const nParts = buf.readInt32LE(c + 36), nPts = buf.readInt32LE(c + 40);
          const partsAt = c + 44, ptsAt = partsAt + nParts * 4;
          const ints = [nParts];
          let minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity;
          for (let k = 0; k < nParts; k++) {
            const s = buf.readInt32LE(partsAt + k * 4);
            const e = k + 1 < nParts ? buf.readInt32LE(partsAt + (k + 1) * 4) : nPts;
            const xs = new Float64Array(e - s), ys = new Float64Array(e - s);
            for (let j = s; j < e; j++) {
              xs[j - s] = Math.round(buf.readDoubleLE(ptsAt + j * 16) * 10);
              ys[j - s] = Math.round(buf.readDoubleLE(ptsAt + j * 16 + 8) * 10);
            }
            const keep = simplify(xs, ys, SIMPLIFY_DM);
            ints.push(keep.length);
            for (const j of keep) {
              const x = xs[j], y = ys[j];
              ints.push(x, y);
              if (x < minx) minx = x; if (x > maxx) maxx = x;
              if (y < miny) miny = y; if (y > maxy) maxy = y;
            }
            pts += e - s; ptsKept += keep.length;
          }
          recs[o + F.GOFF] = gOff;
          recs[o + F.GLEN] = ints.length;
          recs[o + F.MINX] = minx; recs[o + F.MINY] = miny; recs[o + F.MAXX] = maxx; recs[o + F.MAXY] = maxy;
          pushInts(ints);
        } else {
          recs[o + F.GOFF] = -1; recs[o + F.GLEN] = 0;
        }
      }
      shpRow++;
      p += 8 + clen;
      if (shpRow % 100000 === 0) log(`גבולות: ${shpRow} מתוך ${nrec}`);
    }
    return p;
  });
  flush();
  fs.closeSync(gfd);
  if (shpRow !== nrec) throw new Error(`מספר הצורות (${shpRow}) שונה ממספר הרשומות (${nrec})`);

  /* Sorted order for block/parcel search */
  const order = new Uint32Array(nrec);
  for (let i = 0; i < nrec; i++) order[i] = i;
  const key = (i) => recs[i * REC_INTS + F.GUSH] * 100000 + recs[i * REC_INTS + F.PARCEL];
  order.sort((a, b) => key(a) - key(b) || recs[a * REC_INTS + F.SUFFIX] - recs[b * REC_INTS + F.SUFFIX]);

  fs.writeFileSync(path.join(tmpDir, 'recs.bin'), Buffer.from(recs.buffer));
  fs.writeFileSync(path.join(tmpDir, 'order.bin'), Buffer.from(order.buffer));
  const meta = {
    version: 1, recInts: REC_INTS, fields: F, count: nrec, localities, authorities,
    source: isUrl(source) ? source : path.basename(source), datasetModified,
    builtAt: new Date().toISOString(), points: pts, pointsKept: ptsKept, simplifyMeters: SIMPLIFY_DM / 10,
    attribution: 'שכבת החלקות: המרכז למיפוי ישראל, data.gov.il (רישיון פתוח)',
  };
  fs.writeFileSync(path.join(tmpDir, 'meta.json'), JSON.stringify(meta));

  // Swap in atomically
  const old = outDir + '.old';
  fs.rmSync(old, { recursive: true, force: true });
  if (fs.existsSync(outDir)) fs.renameSync(outDir, old);
  fs.renameSync(tmpDir, outDir);
  fs.rmSync(old, { recursive: true, force: true });
  log(`הסתיים תוך ${Math.round((Date.now() - t0) / 1000)} שניות. נקודות: ${pts} → ${ptsKept}`);
  return meta;
}

module.exports = { build, DEFAULT_SOURCE, REC_INTS, F };

if (require.main === module) {
  const src = process.argv[2] || DEFAULT_SOURCE;
  const out = process.argv[3] || path.join(__dirname, '..', 'data', 'parcels');
  build(src, out).catch((e) => { console.error(e); process.exit(1); });
}
