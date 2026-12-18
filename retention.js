/**
 * Privacy policy: "צילומי תעודות זהות ומסמכים שהועלו יימחקו בתום 90 ימים מסיום הטיפול,
 * אלא אם נדרש לשמור אותם לפי דין או בשל מחלוקת".
 *
 * Nothing here runs on its own. The admin panel lists what is due (dry run) and the
 * office deletes with one confirmed call. Only files the client uploaded are deleted.
 * The signed POA, the request letter and the approvals stay as the office's record.
 * An order is held back when its notes contain "מחלוקת" or "לא למחוק".
 */
const fs = require('fs');
const path = require('path');
const db = require('./database');

const DAYS = 90;
const ENDED = ['completed', 'cancelled', 'rejected'];
const HOLD = /מחלוקת|לא למחוק/;
const UPLOADS = path.join(__dirname, 'uploads');

const toTime = (v) => Date.parse(String(v || '').replace(' ', 'T') + (/[zZ]|[+-]\d\d:?\d\d$/.test(String(v || '')) ? '' : 'Z'));

function uploadedFiles(o) {
  const out = [];
  const docs = o.documents && typeof o.documents === 'object' && !Array.isArray(o.documents) ? o.documents : {};
  for (const list of Object.values(docs)) {
    for (const u of Array.isArray(list) ? list : []) {
      const name = path.basename(String(u || '').split('?')[0]);
      // Client uploads are always renamed upl-<ts>-<hex>.<ext>; never touch anything else
      if (/^upl-[\w-]+\.\w+$/.test(name)) out.push(name);
    }
  }
  return out;
}

/** Orders whose uploads are due for deletion, with the files that would go. */
function due(now = Date.now()) {
  const rows = db.queryAll ? db.queryAll(`SELECT * FROM orders WHERE status IN (${ENDED.map(() => '?').join(',')})`, ENDED) : [];
  return rows.map((r) => (db.getOrderById ? db.getOrderById(r.id) : r)).filter(Boolean).map((o) => {
    const ended = toTime(o.updated_at);
    const days = Number.isFinite(ended) ? Math.floor((now - ended) / 86400000) : null;
    const files = uploadedFiles(o).filter((f) => fs.existsSync(path.join(UPLOADS, f)));
    return { id: o.id, status: o.status, endedAt: o.updated_at, days, hold: HOLD.test(o.notes || ''), files };
  }).filter((x) => x.days !== null && x.days >= DAYS && x.files.length && !x.hold);
}

/** Delete the uploads of the given orders, only if they are still due. */
function run(orderIds, now = Date.now()) {
  const want = new Set(orderIds || []);
  const results = [];
  for (const d of due(now)) {
    if (!want.has(d.id)) continue;
    const deleted = [];
    for (const f of d.files) {
      try { fs.unlinkSync(path.join(UPLOADS, f)); deleted.push(f); } catch (e) { /* already gone */ }
    }
    db.logAudit(d.id, 'uploads_deleted_retention', { files: deleted, days: d.days, policy: `${DAYS} days after handling ended` });
    results.push({ id: d.id, deleted: deleted.length });
  }
  return results;
}

module.exports = { DAYS, due, run, uploadedFiles };
