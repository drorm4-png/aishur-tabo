/**
 * Co-owners: additional sellers who must each sign the power of attorney.
 * The list lives in orders.questionnaire (JSON) under coOwners, written at order time.
 * Each co-owner signs through a personal link /cosign.html?o=<orderId>&i=<index>&t=<token>.
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const db = require('./database');

const SECRET = process.env.SESSION_SECRET || process.env.ADMIN_PASSWORD || crypto.randomBytes(32).toString('hex');
const UPLOADS = path.join(__dirname, 'uploads');

function parse(row) {
  try { return JSON.parse((row && row.questionnaire) || '{}') || {}; } catch (e) { return {}; }
}
function list(row) {
  const q = parse(row);
  return Array.isArray(q.coOwners) ? q.coOwners : [];
}
function unsigned(row) {
  return list(row).filter((o) => !o.signed);
}
function blocksDispatch(row) {
  return unsigned(row).length > 0;
}
function token(orderId, idx, owner) {
  const contact = owner ? (owner.phone || owner.email || '') : '';
  return crypto.createHmac('sha256', SECRET).update(`cosign:${orderId}:${idx}:${contact}`).digest('hex').slice(0, 40);
}
function verify(row, idx, t) {
  const owner = list(row)[idx];
  if (!owner || !t || typeof t !== 'string') return null;
  const expected = token(row.id, idx, owner);
  if (t.length !== expected.length) return null;
  return crypto.timingSafeEqual(Buffer.from(t), Buffer.from(expected)) ? owner : null;
}
function poaName(orderId, idx) {
  return `poa-${orderId}-co${idx + 1}.pdf`;
}
function signedPoaFiles(orderId, row) {
  return list(row).map((o, i) => ({ owner: o, file: path.join(UPLOADS, poaName(orderId, i)) }))
    .filter((x) => x.owner.signed && fs.existsSync(x.file));
}
function markSigned(row, idx, info) {
  const q = parse(row);
  if (!Array.isArray(q.coOwners) || !q.coOwners[idx]) return false;
  Object.assign(q.coOwners[idx], { signed: true, signedAt: info.signedAt, signatureSha256: info.sha });
  db.updateOrder(row.id, { questionnaire: JSON.stringify(q) });
  return true;
}
/** Whole days from the order to the signature (or to now while unsigned), for the admin panel. */
function daysWaiting(row, o, now = Date.now()) {
  const start = Date.parse(String(row.created_at || '').replace(' ', 'T') + (/[zZ]|[+-]\d\d:?\d\d$/.test(String(row.created_at || '')) ? '' : 'Z'));
  if (!Number.isFinite(start)) return null;
  const end = o.signed && o.signedAt ? Date.parse(o.signedAt) : now;
  if (!Number.isFinite(end)) return null;
  return Math.max(0, Math.floor((end - start) / 86400000));
}
function links(row, baseUrl, now) {
  return list(row).map((o, i) => ({
    index: i, name: o.name, signed: !!o.signed, phone: o.phone || '', email: o.email || '',
    signedAt: o.signedAt || null, days: daysWaiting(row, o, now),
    url: `${baseUrl}/cosign.html?o=${encodeURIComponent(row.id)}&i=${i}&t=${token(row.id, i, o)}`,
  }));
}

module.exports = { list, unsigned, blocksDispatch, token, verify, poaName, signedPoaFiles, markSigned, links, daysWaiting };
