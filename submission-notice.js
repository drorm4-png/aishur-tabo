/**
 * The cancellation policy (section 2.2) promises the client an email when the
 * request is filed with the authority, because the refund depends on it.
 * Sent once per order, from every place that moves an order to "submitted".
 */
const fs = require('fs');
const db = require('./database');

const ACTION = 'client_submission_notice';

function alreadySent(orderId) {
  try { return db.getAuditLog(orderId, 500).some((a) => a.action === ACTION); } catch (e) { return false; }
}

function buildText(row, when) {
  const base = (process.env.BASE_URL || 'https://www.ishurtabu.co.il').replace(/\/$/, '');
  return [
    `שלום ${row.client_name || row.seller_name || ''},`.trim(),
    '',
    `הבקשה לאישור העירייה לטאבו (הזמנה ${row.id}) הוגשה היום, ${when}, ל${row.municipality_code || 'רשות המקומית'}.`,
    'זמן הטיפול נקבע ברשות, ולרוב נע בין 7 ל-30 ימי עסקים. נעדכן אותך כשתתקבל תשובה.',
    '',
    `מעקב אחר ההזמנה: ${base}/dashboard?order=${encodeURIComponent(row.id)}`,
    `לידיעתך, מרגע ההגשה חל על ביטול העסקה סעיף 4 למדיניות הביטולים: ${base}/cancellation.html`,
    '',
    'אישורטאבו, דרור מנור',
    'טלפון 054-7773789 | dror@manor.law',
  ].join('\n');
}

async function send(orderId, opts = {}) {
  const row = db.getOrderById(orderId);
  if (!row || !row.client_email) return { sent: false, reason: 'no email' };
  if (alreadySent(orderId)) return { sent: false, reason: 'already sent' };
  if (!process.env.SMTP_USER || !process.env.SMTP_PASS || process.env.SMTP_USER === 'test@test.com') {
    db.logAudit(orderId, ACTION, { skipped: 'smtp not configured' });
    return { sent: false, reason: 'smtp not configured' };
  }
  const when = new Date().toLocaleDateString('he-IL', { timeZone: 'Asia/Jerusalem' });
  try {
    const transport = opts.transport || (() => {
      const nodemailer = require('nodemailer');
      const port = parseInt(process.env.SMTP_PORT || '587', 10);
      return nodemailer.createTransport({ host: process.env.SMTP_HOST || 'smtp.gmail.com', port, secure: port === 465, auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } });
    })();
    const info = await transport.sendMail({
      from: process.env.SENDER_EMAIL || process.env.SMTP_USER,
      to: row.client_email,
      replyTo: process.env.REPLY_TO_EMAIL || undefined,
      subject: `הבקשה הוגשה לרשות | הזמנה ${row.id} | אישורטאבו`,
      text: buildText(row, when),
    });
    db.logAudit(orderId, ACTION, { to: row.client_email, messageId: info && info.messageId });
    return { sent: true };
  } catch (e) {
    console.error('[submission-notice] failed:', e.message);
    return { sent: false, reason: e.message };
  }
}

// ---------------------------------------------------------------------------
// Interim update: a submitted order with no answer after 10 business days.
// Nothing is sent on its own: the admin panel lists them and the office sends.
// ---------------------------------------------------------------------------
const INTERIM = 'client_interim_update';
const INTERIM_DAYS = 10;

/** Israeli business days (Sunday to Thursday) between two times. */
function businessDays(from, to) {
  let n = 0;
  const d = new Date(from);
  d.setUTCHours(12, 0, 0, 0);
  const end = new Date(to);
  end.setUTCHours(12, 0, 0, 0);
  while (d < end) {
    d.setUTCDate(d.getUTCDate() + 1);
    const wd = d.getUTCDay();
    if (d <= end && wd !== 5 && wd !== 6) n++;
  }
  return n;
}

function overdue(now = Date.now()) {
  const rows = db.queryAll("SELECT id FROM orders WHERE status = 'submitted'");
  return rows.map((r) => db.getOrderById(r.id)).filter(Boolean).map((o) => {
    const t = Date.parse(String(o.submitted_at || '').replace(' ', 'T'));
    const days = Number.isFinite(t) ? businessDays(t, now) : null;
    const sent = db.getAuditLog(o.id, 500).filter((a) => a.action === INTERIM).length;
    return { id: o.id, municipality: o.municipality_code, submittedAt: o.submitted_at, businessDays: days, interimSent: sent, email: !!o.client_email };
  }).filter((x) => x.businessDays !== null && x.businessDays >= INTERIM_DAYS);
}

function interimText(row, days) {
  const base = (process.env.BASE_URL || 'https://www.ishurtabu.co.il').replace(/\/$/, '');
  return [
    `שלום ${row.client_name || row.seller_name || ''},`.trim(),
    '',
    `עדכון על הזמנה ${row.id}: הבקשה הוגשה ל${row.municipality_code || 'רשות המקומית'} לפני ${days} ימי עסקים, ועדיין לא התקבלה תשובה.`,
    'זה זמן טיפול רגיל ברשויות רבות. אנחנו עוקבים אחרי הבקשה, ונעדכן אותך מיד כשתתקבל תשובה או דרישת תשלום.',
    '',
    `מעקב אחר ההזמנה: ${base}/dashboard?order=${encodeURIComponent(row.id)}`,
    '',
    'אישורטאבו, דרור מנור',
    'טלפון 054-7773789 | dror@manor.law',
  ].join('\n');
}

async function sendInterim(orderId, opts = {}) {
  const row = db.getOrderById(orderId);
  if (!row || !row.client_email) return { sent: false, reason: 'no email' };
  if (row.status !== 'submitted') return { sent: false, reason: 'not submitted' };
  const t = Date.parse(String(row.submitted_at || '').replace(' ', 'T'));
  const days = Number.isFinite(t) ? businessDays(t, opts.now || Date.now()) : 0;
  try {
    const transport = opts.transport || (() => {
      const nodemailer = require('nodemailer');
      const port = parseInt(process.env.SMTP_PORT || '587', 10);
      return nodemailer.createTransport({ host: process.env.SMTP_HOST || 'smtp.gmail.com', port, secure: port === 465, auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } });
    })();
    const info = await transport.sendMail({
      from: process.env.SENDER_EMAIL || process.env.SMTP_USER,
      to: row.client_email,
      replyTo: process.env.REPLY_TO_EMAIL || undefined,
      subject: `עדכון על הבקשה שלך | הזמנה ${row.id} | אישורטאבו`,
      text: interimText(row, days),
    });
    db.logAudit(orderId, INTERIM, { to: row.client_email, businessDays: days, messageId: info && info.messageId });
    return { sent: true, businessDays: days };
  } catch (e) {
    return { sent: false, reason: e.message };
  }
}

module.exports = { send, buildText, ACTION, businessDays, overdue, interimText, sendInterim, INTERIM_DAYS };
