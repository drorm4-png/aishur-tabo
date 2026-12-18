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
    `מעקב אחר ההזמנה: ${base}/client-dashboard.html`,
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

module.exports = { send, buildText, ACTION };
