/**
 * Real handling time per authority, from our own orders: business days (Sunday to
 * Thursday) from filing (submitted_at) to the uploaded municipality approval.
 * Feeds an honest per-city estimate later, once there are enough orders.
 */
const db = require('./database');

const toTime = (v) => Date.parse(String(v || '').replace(' ', 'T') + (/[zZ]|[+-]\d\d:?\d\d$/.test(String(v || '')) ? '' : 'Z'));

function businessDays(from, to) {
  const d = new Date(from); d.setUTCHours(12, 0, 0, 0);
  const end = new Date(to); end.setUTCHours(12, 0, 0, 0);
  let n = 0;
  while (d < end) { d.setUTCDate(d.getUTCDate() + 1); const wd = d.getUTCDay(); if (wd !== 5 && wd !== 6) n++; }
  return n;
}

function median(xs) {
  const s = xs.slice().sort((a, b) => a - b);
  return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : null;
}

/** One row per authority: how many approvals, median and max business days. */
function byAuthority() {
  const rows = db.queryAll("SELECT id, municipality_code, submitted_at FROM orders WHERE status = 'completed' AND submitted_at IS NOT NULL AND submitted_at != ''");
  const groups = {};
  for (const r of rows) {
    const approved = (db.getAuditLog(r.id, 500).find((a) => a.action === 'approval_uploaded') || {}).created_at;
    const a = toTime(r.submitted_at), b = toTime(approved);
    if (!Number.isFinite(a) || !Number.isFinite(b) || b < a) continue;
    (groups[r.municipality_code || 'לא ידוע'] = groups[r.municipality_code || 'לא ידוע'] || []).push(businessDays(a, b));
  }
  return Object.entries(groups).map(([authority, days]) => ({ authority, count: days.length, median: median(days), max: Math.max(...days) }))
    .sort((x, y) => y.count - x.count);
}

module.exports = { byAuthority, businessDays, median };
