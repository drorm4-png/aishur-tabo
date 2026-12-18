/**
 * Authority dispatch - אישורטאבו / DML
 * ------------------------------------------------------------------
 * After the client typed the details, uploaded documents, signed the power
 * of attorney and paid, this module:
 *   1. builds the full packet (signed POA, request letters to the
 *      municipality and to the local planning committee, client documents)
 *   2. emails the packet to the office (ADMIN_EMAIL) and keeps it on disk
 *   3. sends the packet to the relevant authority by email, according to
 *      AUTHORITY_DISPATCH_MODE:
 *        off    - nothing is sent to any authority
 *        review - (default) packet goes to the office only, an admin approves
 *                 each send from the admin panel
 *        auto   - sent automatically, only to contacts marked verified
 *   4. records every send in authority_dispatches for tracking
 *
 * Authority contacts live in authorities.json. A contact is used for an
 * automatic send only when verified === true and channel === 'email'.
 * Authorities that work through an online portal are flagged for the office.
 */

const fs = require('fs');
const path = require('path');
const db = require('./database');
const { generatePOAToFile, FIRM } = require('./poa-generator');
const { generateRequestLetterToFile, splitParcel } = require('./request-letter');

const UPLOADS = path.join(__dirname, 'uploads');
const TARGETS = ['municipality', 'committee'];
const TARGET_LABEL = { municipality: 'רשות מקומית', committee: 'ועדה מקומית לתכנון ולבנייה' };
const DOC_LABELS = {
  contract: 'הסכם המכר או מסמך העסקה',
  id: 'צילום תעודת זהות',
  buyerId: 'צילום תעודת זהות של הקונה',
  lease: 'חוזה שכירות',
  txDocs: 'מסמך לפי סוג העסקה',
  arnona: 'אישור או חשבון ארנונה',
  nesach: 'נסח רישום מקרקעין',
  other: 'מסמך נוסף',
};

function mode() {
  const m = String(process.env.AUTHORITY_DISPATCH_MODE || 'review').toLowerCase();
  return ['off', 'review', 'auto'].includes(m) ? m : 'review';
}

// ---------------------------------------------------------------------------
// Authorities directory
// ---------------------------------------------------------------------------
let directoryCache = null;
function loadDirectory() {
  if (directoryCache) return directoryCache;
  const file = path.join(__dirname, 'authorities.json');
  try {
    directoryCache = JSON.parse(fs.readFileSync(file, 'utf8')).authorities || [];
  } catch (e) {
    console.error('[DISPATCH] authorities.json missing or invalid:', e.message);
    directoryCache = [];
  }
  return directoryCache;
}

function norm(s) {
  return String(s || '')
    .replace(/["'״׳`]/g, '')
    .replace(/[-‐-―\s]+/g, '')
    .replace(/^(עיריית|עירית|מועצהמקומית|מועצהאזורית|מ\.מ\.?|מא)/, '')
    // Fold full and defective spelling: קריית/קרית, תקווה/תקוה
    .replace(/יי/g, 'י')
    .replace(/וו/g, 'ו')
    .trim();
}

function findAuthority(name) {
  const n = norm(name);
  if (!n) return null;
  return loadDirectory().find((a) => [a.name, ...(a.aliases || [])].some((x) => norm(x) === n)) || null;
}

/** Public list for the site's authority picker. */
/**
 * The authority's own fee, for the order summary. Shown only when the directory
 * holds a concrete amount (a number in shekels) and the official page it came from,
 * so the site never states a fee it cannot source.
 */
function publicFee(a) {
  const m = (a && a.municipality) || {};
  const fee = String(m.fee || '').trim();
  if (!fee || !m.infoUrl || !/\d+(\.\d+)?\s*ש"ח/.test(fee) || /לפי דף/.test(fee)) return {};
  return { fee, feeInfoUrl: m.infoUrl, feeChecked: m.checked || '' };
}

function listAuthorities(search) {
  const n = norm(search);
  return loadDirectory()
    .map((a, i) => ({ id: i + 1, name: a.name, type: a.type, aliases: a.aliases || [], method: 'הגשה מקוונת על ידי המשרד', planningCommittee: (a.committee && a.committee.name) || '', ...publicFee(a) }))
    .filter((a) => !n || [a.name, ...a.aliases].some((x) => norm(x).includes(n)))
    .map(({ aliases, ...rest }) => rest);
}

/** Resolve what the site sent (id or name) to a directory entry. */
function resolveAuthority(value) {
  if (value === undefined || value === null || value === '') return null;
  if (/^\d+$/.test(String(value))) {
    const a = loadDirectory()[Number(value) - 1];
    if (a) return a;
  }
  return findAuthority(value);
}

/** The contact the packet should go to, or a reason it cannot go automatically. */
function resolveContact(authority, target) {
  if (!authority) return { ok: false, reason: 'הרשות אינה מופיעה במאגר הרשויות' };
  const c = authority[target];
  if (!c) return { ok: false, reason: `אין פרטי ${TARGET_LABEL[target]} במאגר` };
  if (c.channel === 'included_in_municipality') return { ok: false, skip: true, reason: 'נבדק במסגרת אישור הרשות, אין צורך בפנייה נפרדת' };
  if (c.channel === 'portal') return { ok: false, channel: 'portal', portalUrl: c.portalUrl, reason: 'הגשה דרך פורטל מקוון בלבד' };
  if (!c.email) return { ok: false, reason: 'אין כתובת דוא"ל להגשה' };
  if (c.verified !== true) return { ok: false, email: c.email, reason: 'כתובת הדוא"ל טרם אומתה' };
  return { ok: true, email: c.email, cc: c.cc || [], contact: c };
}

// ---------------------------------------------------------------------------
// Tracking table
// ---------------------------------------------------------------------------
function ensureTable() {
  db.execute(`
    CREATE TABLE IF NOT EXISTS authority_dispatches (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id TEXT NOT NULL,
      target TEXT NOT NULL,
      authority_name TEXT,
      channel TEXT,
      recipient TEXT,
      status TEXT NOT NULL,
      message_id TEXT,
      attachments TEXT,
      error TEXT,
      approved_by TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      sent_at TEXT,
      response_status TEXT,
      response_note TEXT,
      response_at TEXT
    )
  `);
}

function recordDispatch(row) {
  ensureTable();
  db.execute(
    `INSERT INTO authority_dispatches (order_id, target, authority_name, channel, recipient, status, message_id, attachments, error, approved_by, sent_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [row.order_id, row.target, row.authority_name || null, row.channel || null, row.recipient || null, row.status,
      row.message_id || null, row.attachments ? JSON.stringify(row.attachments) : null, row.error || null,
      row.approved_by || null, row.sent_at || null]
  );
}

function getDispatches(orderId) {
  ensureTable();
  return db.queryAll('SELECT * FROM authority_dispatches WHERE order_id = ? ORDER BY id', [orderId]);
}

function recordResponse(dispatchId, status, note) {
  ensureTable();
  db.execute(
    `UPDATE authority_dispatches SET response_status = ?, response_note = ?, response_at = datetime('now') WHERE id = ?`,
    [status, note || null, dispatchId]
  );
}

// ---------------------------------------------------------------------------
// Packet
// ---------------------------------------------------------------------------
function parseJson(v, fallback) {
  if (!v) return fallback;
  if (typeof v === 'object') return v;
  try { return JSON.parse(v); } catch (e) { return fallback; }
}

/** DB row -> the camelCase shape the PDF generators use. Everything is what the client typed. */
function orderFromRow(row) {
  const q = parseJson(row.questionnaire, {});
  const sp = splitParcel(row.parcel_number, row.sub_parcel || q.subParcel);
  return {
    orderId: row.id,
    sellerName: row.seller_name || row.client_name,
    sellerId: row.seller_id || row.client_id_number,
    sellerAddress: row.seller_address || '',
    buyerName: row.buyer_name,
    buyerId: row.buyer_id,
    block: row.block_number,
    parcel: sp.parcel,
    subParcel: sp.subParcel,
    propertyAddress: row.property_address,
    municipality: row.municipality_code,
    transactionType: row.transaction_type,
    signatureData: row.signature_data,
    signedAt: row.signed_at,
    email: row.client_email,
    phone: row.client_phone,
    questionnaire: q,
    documents: parseJson(row.documents, {}),
  };
}

/** Uploaded document URLs -> files on disk. */
function clientDocuments(documents) {
  const out = [];
  for (const [type, list] of Object.entries(documents || {})) {
    for (const url of [].concat(list || [])) {
      if (!url) continue;
      const fname = decodeURIComponent(String(url).split('?')[0].split('/').pop() || '');
      if (!fname || fname.includes('..')) continue;
      const p = path.join(UPLOADS, fname);
      if (fs.existsSync(p)) out.push({ type, label: DOC_LABELS[type] || DOC_LABELS.other, path: p, filename: fname });
    }
  }
  return out;
}

async function buildPacket(orderId) {
  const row = db.getOrderById(orderId);
  if (!row) throw new Error('Order not found');
  if (!row.signature_data) throw new Error('Order has no signed power of attorney');
  const order = orderFromRow(row);
  const authority = findAuthority(order.municipality);

  const dir = path.join(UPLOADS, 'packets', orderId);
  fs.mkdirSync(dir, { recursive: true });

  // Send exactly the POA the client signed (uploads/poa-<id>.pdf, created with the order
  // or regenerated by the office). Generate only if it is missing.
  const poaPath = path.join(dir, `ייפוי-כוח-${orderId}.pdf`);
  const signedPoa = path.join(UPLOADS, `poa-${orderId}.pdf`);
  if (fs.existsSync(signedPoa)) fs.copyFileSync(signedPoa, poaPath);
  else await generatePOAToFile(order, poaPath);

  const docs = clientDocuments(order.documents);
  order.attachmentLabels = [...new Set(docs.map((d) => d.label))];

  const letters = {};
  for (const t of TARGETS) {
    const p = path.join(dir, `בקשה-${t === 'committee' ? 'ועדה' : 'רשות'}-${orderId}.pdf`);
    await generateRequestLetterToFile(order, t, authority, p);
    letters[t] = p;
  }

  const attachmentsFor = (t) => [
    { filename: path.basename(letters[t]), path: letters[t] },
    { filename: path.basename(poaPath), path: poaPath },
    ...require('./co-owners').signedPoaFiles(orderId, row).map((x, i) => ({ filename: `ייפוי-כוח-${orderId}-בעלים-${i + 2}.pdf`, path: x.file })),
    ...docs.map((d, i) => ({ filename: `${d.label}-${i + 1}${path.extname(d.filename)}`, path: d.path })),
  ];

  return { row, order, authority, poaPath, letters, docs, attachmentsFor };
}

// ---------------------------------------------------------------------------
// Mail
// ---------------------------------------------------------------------------
function transport() {
  const nodemailer = require('nodemailer');
  if (process.env.DISPATCH_TEST_TRANSPORT === '1') {
    return nodemailer.createTransport({ jsonTransport: true });
  }
  if (!process.env.SMTP_USER || !process.env.SMTP_PASS) return null;
  const port = parseInt(process.env.SMTP_PORT || '587', 10);
  return nodemailer.createTransport({
    host: process.env.SMTP_HOST || 'smtp.gmail.com',
    port,
    secure: port === 465,
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
  });
}

function subjectFor(order) {
  const parcel = order.subParcel ? `${order.parcel}/${order.subParcel}` : order.parcel;
  return `בקשה לאישור לטאבו | גוש ${order.block} חלקה ${parcel} | ${order.propertyAddress} | ${order.orderId}`;
}

// ---------------------------------------------------------------------------
// Office copy
// ---------------------------------------------------------------------------
async function sendPacketToOffice(orderId, reason = 'paid') {
  const p = await buildPacket(orderId);
  const t = transport();
  const to = process.env.ADMIN_EMAIL;
  const q = p.order.questionnaire || {};
  const lines = [
    `הזמנה ${orderId}: חבילת מסמכים מוכנה (${reason === 'paid' ? 'שולם ונחתם' : reason}).`,
    '',
    `מייפה הכוח: ${p.order.sellerName}, ת.ז. ${p.order.sellerId}, ${p.order.sellerAddress || 'כתובת לא נמסרה'}`,
    `קונה / נעבר: ${p.order.buyerName || ''} ${p.order.buyerId ? `ת.ז. ${p.order.buyerId}` : ''}`,
    `נכס: ${p.order.propertyAddress}, גוש ${p.order.block} חלקה ${p.order.parcel}${p.order.subParcel ? ` תת חלקה ${p.order.subParcel}` : ''}`,
    `רשות: ${p.order.municipality}`,
    `טלפון: ${p.order.phone}  דוא"ל: ${p.order.email}`,
    '',
    'שאלון:',
    ...Object.entries(q).filter(([k]) => k !== 'coOwners').map(([k, v]) => `  ${k}: ${v}`),
    ...(Array.isArray(q.coOwners) && q.coOwners.length ? ['', 'בעלים נוספים (כל אחד חותם על ייפוי כוח):', ...q.coOwners.map((o, i) => `  ${i + 1}. ${o.name}${o.id ? `, ת.ז. ${o.id}` : ''}, ${o.signed ? 'חתם' : 'טרם חתם'}`)] : []),
    '',
    `מסמכים שהלקוח העלה: ${p.docs.length}`,
    '',
    'מצב משלוח לרשויות (מצב מערכת: ' + mode() + '):',
  ];
  for (const target of TARGETS) {
    const c = resolveContact(p.authority, target);
    lines.push(`  ${TARGET_LABEL[target]}: ${c.ok ? `יישלח ל-${c.email}` : `${c.reason}${c.email ? ` (${c.email})` : ''}${c.portalUrl ? ` ${c.portalUrl}` : ''}`}`);
  }
  lines.push('', `לאישור משלוח ולמעקב: ${(process.env.BASE_URL || '')}/admin`);

  const attachments = [
    { filename: path.basename(p.poaPath), path: p.poaPath },
    { filename: path.basename(p.letters.municipality), path: p.letters.municipality },
    { filename: path.basename(p.letters.committee), path: p.letters.committee },
    ...p.docs.map((d, i) => ({ filename: `${d.label}-${i + 1}${path.extname(d.filename)}`, path: d.path })),
  ];

  let messageId = null;
  if (t && to) {
    const info = await t.sendMail({
      from: process.env.SENDER_EMAIL || process.env.SMTP_USER,
      to,
      subject: `אישורטאבו: חבילה מוכנה ${orderId} | ${p.order.municipality}`,
      text: lines.join('\n'),
      attachments,
    });
    messageId = info.messageId;
  }
  db.logAudit(orderId, 'packet_sent_office', { to, messageId, attachments: attachments.map((a) => a.filename) });
  return { messageId, to, attachments: attachments.map((a) => a.filename), packetDir: path.dirname(p.poaPath) };
}

// ---------------------------------------------------------------------------
// Authority send
// ---------------------------------------------------------------------------
function isPaid(row) {
  return ['completed', 'paid'].includes(String(row.payment_status || '').toLowerCase());
}

/**
 * Sends the packet to one authority target.
 * opts.approvedBy - required in review mode (who approved from the admin panel)
 * opts.force      - allow sending before payment (admin only)
 */
async function dispatchToAuthority(orderId, target, opts = {}) {
  if (!TARGETS.includes(target)) throw new Error('Unknown target');
  const m = mode();
  if (m === 'off') return { sent: false, reason: 'משלוח לרשויות כבוי (AUTHORITY_DISPATCH_MODE=off)' };
  if (m === 'review' && !opts.approvedBy) return { sent: false, reason: 'נדרש אישור ידני ממסך הניהול' };

  const p = await buildPacket(orderId);
  if (['cancelled', 'cancel_requested'].includes(p.row.status)) return { sent: false, reason: 'ההזמנה בוטלה או שהתקבלה בקשת ביטול' };
  if (require('./attorney-cert').blocksDispatch(p.row)) return { sent: false, reason: 'ייפוי הכוח טרם אושר בחתימת עורך הדין (אישור חתימה במסך הניהול)' };
  if (require('./co-owners').blocksDispatch(p.row)) return { sent: false, reason: 'לא כל הבעלים הנוספים חתמו על ייפוי הכוח' };
  if (!isPaid(p.row) && !opts.force) return { sent: false, reason: 'ההזמנה טרם שולמה' };

  const already = getDispatches(orderId).find((d) => d.target === target && d.status === 'sent');
  if (already && !opts.resend) return { sent: false, reason: `כבר נשלח ב-${already.sent_at}`, dispatch: already };

  const c = resolveContact(p.authority, target);

  // Online form robots (adapters/profiles.js). Live sending needs PORTAL_SUBMIT=1 and PORTAL_SUBMIT_<PROVIDER>=1, set per provider after its first dry run was checked.
  const formProfile = !c.ok && c.channel === 'portal' && c.portalUrl ? require('./adapters/profiles').profileFor(c.portalUrl) : null;
  if (formProfile) {
    if (getDispatches(orderId).some((d) => d.target === target && d.status === 'sent') && !opts.resend) return { sent: false, reason: 'כבר הוגש' };
    const live = process.env.PORTAL_SUBMIT === '1';
    const r = await require('./adapters/form-engine').run(formProfile, p, c, { submit: live && process.env[`PORTAL_SUBMIT_${formProfile.name.toUpperCase()}`] === '1' });
    const status = r.status === 'submitted' ? 'sent' : r.status === 'dry_run' ? 'dry_run' : 'manual_required';
    recordDispatch({ order_id: orderId, target, authority_name: p.authority.name, channel: formProfile.name, recipient: c.portalUrl, status, message_id: r.reference, attachments: r.screenshots && r.screenshots.map((s) => path.basename(s)), error: r.reason, approved_by: opts.approvedBy || 'auto', sent_at: status === 'sent' ? new Date().toISOString() : null });
    db.logAudit(orderId, 'portal_run', { target, status: r.status, reason: r.reason, reference: r.reference });
    if (status === 'sent' && !p.row.submitted_at) { db.updateOrder(orderId, { status: 'submitted', submitted_at: new Date().toISOString() }); require('./submission-notice').send(orderId).catch(() => {}); }
    return { sent: status === 'sent', reason: r.reason || (status === 'dry_run' ? 'מצב ניסיון: הטופס מולא ונעצר לפני שליחה' : undefined), reference: r.reference, screenshots: r.screenshots };
  }

  if (!c.ok) {
    const st = c.skip ? 'not_needed' : 'manual_required';
    if (getDispatches(orderId).some((d) => d.target === target && d.status === st)) return { sent: false, reason: c.reason, portalUrl: c.portalUrl };
    recordDispatch({ order_id: orderId, target, authority_name: p.authority && p.authority.name, channel: c.channel || 'email', recipient: c.email || c.portalUrl, status: c.skip ? 'not_needed' : 'manual_required', error: c.reason });
    return { sent: false, reason: c.reason, portalUrl: c.portalUrl };
  }

  const t = transport();
  if (!t) return { sent: false, reason: 'שרת הדוא"ל לא מוגדר' };
  const attachments = p.attachmentsFor(target);
  const text = [
    'שלום רב,',
    '',
    `מצורפת בקשה למתן אישור לרשם המקרקעין עבור ${p.order.propertyAddress}, גוש ${p.order.block} חלקה ${p.order.parcel}${p.order.subParcel ? ` תת חלקה ${p.order.subParcel}` : ''}.`,
    'לבקשה מצורפים ייפוי כוח חתום ומסמכי העסקה.',
    `נודה לאישור קבלת הפנייה ולמשלוח האישור או דרישת התשלום לכתובת ${FIRM.email}.`,
    '',
    'בכבוד רב,',
    FIRM.attorney,
    FIRM.office,
    `טל' ${FIRM.phone}`,
  ].join('\n');

  try {
    const info = await t.sendMail({
      from: process.env.SENDER_EMAIL || process.env.SMTP_USER,
      to: c.email,
      cc: [process.env.ADMIN_EMAIL, ...(c.cc || [])].filter(Boolean),
      replyTo: process.env.REPLY_TO_EMAIL || FIRM.email,
      subject: subjectFor(p.order),
      text,
      attachments,
    });
    recordDispatch({ order_id: orderId, target, authority_name: p.authority.name, channel: 'email', recipient: c.email, status: 'sent', message_id: info.messageId, attachments: attachments.map((a) => a.filename), approved_by: opts.approvedBy || 'auto', sent_at: new Date().toISOString() });
    db.logAudit(orderId, 'authority_dispatched', { target, to: c.email, messageId: info.messageId, approvedBy: opts.approvedBy || 'auto' });
    if (!p.row.submitted_at) { db.updateOrder(orderId, { status: 'submitted', submitted_at: new Date().toISOString() }); require('./submission-notice').send(orderId).catch(() => {}); }
    return { sent: true, to: c.email, messageId: info.messageId, raw: process.env.DISPATCH_TEST_TRANSPORT === '1' ? info.message : undefined };
  } catch (e) {
    recordDispatch({ order_id: orderId, target, authority_name: p.authority.name, channel: 'email', recipient: c.email, status: 'failed', error: e.message });
    return { sent: false, reason: e.message };
  }
}

/**
 * Called once an order is both signed and paid. Sends the office copy and,
 * in auto mode, the authority packets.
 */
async function onOrderReady(orderId) {
  const result = { office: null, authorities: {} };
  const sentBefore = (db.getAuditLog(orderId) || []).some((a) => a.action === 'packet_sent_office');
  if (!sentBefore) {
    try { result.office = await sendPacketToOffice(orderId, 'paid'); } catch (e) { result.office = { error: e.message }; }
  }
  // Orders opened with partial details go to the office only; the authorities get them once completed
  const row = db.getOrderById(orderId);
  const o = row ? orderFromRow(row) : {};
  const gaps = ['sellerName', 'sellerId', 'municipality', 'block', 'parcel'].filter((f) => !o[f] || !String(o[f]).trim());
  if (gaps.length) {
    db.logAudit(orderId, 'dispatch_held_missing_details', { fields: gaps });
    result.held = gaps;
    return result;
  }
  if (row && require('./attorney-cert').blocksDispatch(row)) {
    db.logAudit(orderId, 'dispatch_held_awaiting_certification', {});
    result.held = ['attorney_cert'];
    return result;
  }
  if (row && require('./co-owners').blocksDispatch(row)) {
    db.logAudit(orderId, 'dispatch_held_awaiting_co_owners', { unsigned: require('./co-owners').unsigned(row).map((o) => o.name) });
    result.held = ['co_owner_signatures'];
    return result;
  }
  if (mode() === 'auto') {
    for (const t of TARGETS) {
      try { result.authorities[t] = await dispatchToAuthority(orderId, t, { approvedBy: 'auto' }); } catch (e) { result.authorities[t] = { sent: false, reason: e.message }; }
    }
  }
  return result;
}

module.exports = {
  publicFee,
  mode,
  findAuthority,
  listAuthorities,
  resolveAuthority,
  resolveContact,
  buildPacket,
  sendPacketToOffice,
  dispatchToAuthority,
  onOrderReady,
  getDispatches,
  recordResponse,
  ensureTable,
  orderFromRow,
  TARGETS,
};
