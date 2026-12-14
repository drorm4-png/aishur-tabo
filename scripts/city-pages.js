// Builds static information pages per authority (public/ishur-tabu/<slug>.html) from authorities.json.
// A page is built only when the record has requiredDocs, fee, turnaround and infoUrl (no "לא פורסם"),
// so every statement on the page has a source. Run: node scripts/city-pages.js
const fs = require('fs');
const path = require('path');

const SLUGS = { 'פתח תקווה': 'petah-tikva', 'באר שבע': 'beer-sheva', 'חולון': 'holon', 'כפר סבא': 'kfar-saba', 'חיפה': 'haifa', 'נתיבות': 'netivot' };
const esc = (s) => String(s || '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const ok = (v) => v && !/לא פורסם|לא צוין/.test(String(v));

const data = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'authorities.json'), 'utf8')).authorities;
const outDir = path.join(__dirname, '..', 'public', 'ishur-tabu');
fs.mkdirSync(outDir, { recursive: true });

const built = [];
for (const a of data) {
  const m = a.municipality || {};
  const slug = SLUGS[a.name];
  if (!slug || !['requiredDocs', 'fee', 'turnaround', 'infoUrl'].every((k) => ok(m[k]))) continue;
  const how = m.channel === 'email' ? 'בדואר אלקטרוני למחלקה המטפלת' : m.channel === 'portal' ? 'בטופס מקוון באתר הרשות' : 'לפי הנחיות הרשות';
  const title = `אישור עירייה לטאבו ב${a.name}: מסמכים, אגרה וזמן טיפול`;
  const html = `<!DOCTYPE html>
<html lang="he" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)} | אישורטאבו</title>
<meta name="description" content="${esc(`איך מקבלים אישור לרשם המקרקעין מעיריית ${a.name}: אילו מסמכים צריך, כמה עולה האגרה וכמה זמן לוקח הטיפול.`)}">
<link rel="canonical" href="https://www.ishurtabu.co.il/ishur-tabu/${slug}.html">
<style>body{font-family:Arial,"Segoe UI",sans-serif;direction:rtl;text-align:right;max-width:820px;margin:0 auto;padding:24px;line-height:1.7;color:#1a1a1a}h1,h2{text-align:right}h1{color:#1e3a8a}ol{padding-right:1.4em}.src{color:#666;font-size:.9em}.cta{display:inline-block;background:#1e3a8a;color:#fff;padding:12px 28px;border-radius:8px;text-decoration:none;font-weight:bold}</style></head>
<body><nav><a href="/" style="color:#1e3a8a;font-weight:bold;text-decoration:none">📋 אישורטאבו</a></nav><main>
<h1>${esc(title)}</h1>
<p>כדי לרשום העברת זכויות בטאבו צריך אישור מהעירייה שאין חובות על הנכס, ובדרך כלל גם אישור מהוועדה המקומית לעניין היטל השבחה. כך זה עובד ב${esc(a.name)}:</p>
<ol>
<li><b>איך מגישים:</b> ${esc(how)}.</li>
<li><b>מסמכים נדרשים:</b> ${esc(m.requiredDocs)}.</li>
<li><b>אגרה:</b> ${esc(m.fee)}.</li>
<li><b>זמן טיפול:</b> ${esc(m.turnaround)}. הזמן נקבע ברשות.</li>
</ol>
<p class="src">מקור: <a href="${esc(m.infoUrl)}" rel="nofollow">דף המידע של הרשות</a>, נבדק ב-${esc(m.checked || '')}. בכל סתירה, הנוסח של הרשות קובע.</p>
<h2>רוצים שנטפל בזה בשבילכם?</h2>
<p>ממלאים פרטים, מעלים מסמכים וחותמים דיגיטלית על ייפוי כוח. אנחנו מגישים לרשות ולוועדה תוך 2 ימי עסקים ועוקבים עד קבלת האישור.</p>
<p><a class="cta" href="/#order">להזמנה</a></p>
</main><footer style="margin-top:30px;border-top:1px solid #ddd;padding-top:12px;font-size:.9em;color:#555"><a href="/terms.html">תנאי שימוש</a> | <a href="/privacy.html">מדיניות פרטיות</a> | <a href="/accessibility.html">הצהרת נגישות</a></footer></body></html>
`;
  fs.writeFileSync(path.join(outDir, `${slug}.html`), html);
  built.push(`${a.name} -> /ishur-tabu/${slug}.html`);
}
console.log(built.join('\n') || 'no pages');
