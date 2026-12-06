/**
 * Attorney certification of the client's signature on the power of attorney.
 *
 * "הריני מאשר את חתימת מרשי" is printed, with the attorney's signature and
 * stamp, only after the office approves it in the admin screen (POA_CERT_MODE
 * = manual, the default). In auto mode it is stamped as soon as the order is
 * created. In off mode it is not used and dispatch does not wait for it.
 *
 * The signature and stamp images live in uploads/attorney/ (the persistent
 * volume) and are never served publicly.
 */
const fs = require('fs');
const path = require('path');
const db = require('./database');
const { generatePOAToFile, CERT_FORMS } = require('./poa-generator');

const UPLOADS = path.join(__dirname, 'uploads');
const ASSET_DIR = path.join(UPLOADS, 'attorney');
const KINDS = ['signature', 'stamp'];

function mode() {
  const m = String(process.env.POA_CERT_MODE || 'manual').toLowerCase();
  return ['manual', 'auto', 'off'].includes(m) ? m : 'manual';
}

function sniffImage(buf) {
  if (!buf || buf.length < 8) return null;
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'png';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  return null;
}

function assetPath(kind) {
  if (!KINDS.includes(kind)) return null;
  for (const ext of ['png', 'jpg']) {
    const p = path.join(ASSET_DIR, `${kind}.${ext}`);
    if (fs.existsSync(p)) return p;
  }
  return null;
}

function getAssets() {
  return { signature: assetPath('signature'), stamp: assetPath('stamp') };
}

/** Saves the attorney's signature or stamp image (PNG or JPEG only). */
function saveAsset(kind, buffer) {
  if (!KINDS.includes(kind)) throw new Error('סוג קובץ לא מוכר');
  const ext = sniffImage(buffer);
  if (!ext) throw new Error('יש להעלות תמונה בפורמט PNG או JPG');
  if (buffer.length > 3 * 1024 * 1024) throw new Error('הקובץ גדול מדי (עד 3MB)');
  fs.mkdirSync(ASSET_DIR, { recursive: true });
  for (const e of ['png', 'jpg']) {
    const old = path.join(ASSET_DIR, `${kind}.${e}`);
    if (fs.existsSync(old)) fs.unlinkSync(old);
  }
  const p = path.join(ASSET_DIR, `${kind}.${ext}`);
  fs.writeFileSync(p, buffer);
  return p;
}

function getCert(row) {
  if (!row || !row.attorney_cert) return null;
  try { return JSON.parse(row.attorney_cert); } catch (e) { return null; }
}

function isCertified(row) {
  const c = getCert(row);
  return !!(c && c.certifiedAt);
}

/** Dispatch to authorities waits for the certification unless the mode is off. */
function blocksDispatch(row) {
  return mode() !== 'off' && !isCertified(row);
}

/** The data the POA generator needs, taken from a DB row. */
function poaDataFromRow(row) {
  const signLog = (db.getAuditLog(row.id, 200) || []).find((a) => a.action === 'poa_signed');
  let q = {};
  try { q = JSON.parse(row.questionnaire || '{}') || {}; } catch (e) { q = {}; }
  return {
    orderId: row.id,
    sellerName: row.seller_name || row.client_name,
    sellerId: row.seller_id || row.client_id_number,
    sellerAddress: row.seller_address || '',
    buyerName: row.buyer_name,
    buyerId: row.buyer_id,
    municipality: row.municipality_code,
    block: row.block_number,
    parcel: row.parcel_number,
    subParcel: row.sub_parcel || q.subParcel,
    propertyAddress: row.property_address,
    transactionType: row.transaction_type,
    phone: row.client_phone,
    email: row.client_email,
    signatureData: row.signature_data,
    signedAt: row.signed_at,
    signIp: signLog && signLog.details ? signLog.details.ip : undefined,
    planningCommittee: undefined,
  };
}

/**
 * Certifies the client's signature: stores who approved it and regenerates
 * uploads/poa-<id>.pdf with the certification block.
 */
async function certifyOrder(orderId, { form, approvedBy = 'admin', identityCheck = '', extra = {} } = {}) {
  const row = db.getOrderById(orderId);
  if (!row) throw new Error('Order not found');
  if (!row.signature_data) throw new Error('הלקוח עדיין לא חתם על ייפוי הכוח');
  if (['cancelled', 'cancel_requested'].includes(row.status)) throw new Error('ההזמנה בוטלה או שהתקבלה בקשת ביטול');
  const assets = getAssets();
  if (!assets.signature) throw new Error('יש להעלות קודם את חתימת עורך הדין במסך הניהול');

  const cert = {
    form: CERT_FORMS.includes(form) ? form : 'מרשי',
    certifiedAt: new Date().toISOString(),
    approvedBy,
    identityCheck: String(identityCheck || '').slice(0, 300),
  };
  const data = Object.assign(poaDataFromRow(row), extra, {
    attorneyCert: Object.assign({}, cert, {
      signatureImage: assets.signature,
      stampImage: assets.stamp || undefined,
    }),
  });
  const target = path.join(UPLOADS, `poa-${row.id}.pdf`);
  const tmp = path.join(UPLOADS, `poa-${row.id}.tmp.pdf`);
  await generatePOAToFile(data, tmp);
  fs.renameSync(tmp, target);
  db.updateOrder(row.id, { attorney_cert: JSON.stringify(cert) });
  db.logAudit(row.id, 'poa_certified', cert);
  return cert;
}

module.exports = {
  mode,
  getAssets,
  saveAsset,
  getCert,
  isCertified,
  blocksDispatch,
  certifyOrder,
  poaDataFromRow,
  CERT_FORMS,
};
