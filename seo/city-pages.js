// City landing pages: "אישור עירייה לטאבו ב<עיר>".
//
// Off until Dror approves: routes and sitemap entries exist only when
// CITY_PAGES_ENABLED=1. A page states city-specific details only where the
// record was checked on the authority's own site (see mcp/data.js), always
// with the source and date. Every other page stays generic for that city.

const data = require('../mcp/data');
const service = require('../mcp/service');

const BASE_PATH = '/ishur-tabu';

function enabled(env = process.env) {
  return env.CITY_PAGES_ENABLED === '1';
}

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

/** JSON for a <script> block: no "<" that could close it. */
function jsonForScript(obj) {
  return JSON.stringify(obj).replace(/</g, '\\u003c');
}

function orgWord(a) {
  if (a.type === 'city') return 'עירייה';
  if (a.type === 'regional_council') return 'מועצה אזורית';
  return 'מועצה';
}

function pathOf(a) {
  return `${BASE_PATH}/${encodeURIComponent(data.slugOf(a))}`;
}

function titleOf(a) {
  return `אישור ${orgWord(a)} לטאבו ב${a.name}`;
}

function descriptionOf(a) {
  const price = service.servicePrice();
  return `הוצאת אישור ${orgWord(a)} לטאבו ב${a.name} באופן מקוון: ממלאים פרטים, חותמים על ייפוי כוח ומשלמים ${price} ש"ח כולל מע"מ. אנחנו מגישים לרשות ומעדכנים עד קבלת האישור.`;
}

function faqFor(a, facts) {
  const q = service.quote();
  const items = [
    {
      q: `מה זה אישור ${orgWord(a)} לטאבו?`,
      a: 'כדי לרשום העברת זכויות בנכס בלשכת רישום המקרקעין (הטאבו) צריך אישור מהרשות המקומית שאין על הנכס חובות לרשות, ולרוב גם אישור מהוועדה המקומית לתכנון ולבנייה לעניין היטל השבחה.',
    },
    {
      q: 'כמה עולה השירות?',
      a: `${q.price_ils} ש"ח כולל מע"מ, לשני האישורים. ${q.not_included_he}`,
    },
    {
      q: 'כמה זמן זה לוקח?',
      a: q.timing_he,
    },
    {
      q: 'מה קורה אם יש חוב על הנכס?',
      a: 'הרשות לא מנפיקה אישור לטאבו כל עוד יש חוב על הנכס. אם יתברר שיש חוב, נעביר אליכם את דרישת התשלום מהרשות. את החוב משלמים ישירות לרשות, ואחרי התשלום נמשיך בטיפול עד קבלת האישור.',
    },
  ];
  if (facts.has_sourced_details && facts.details && facts.details.turnaround_he) {
    items.splice(3, 0, {
      q: `כמה זמן לוקח ב${a.name}?`,
      a: `לפי אתר הרשות, בבדיקה מ-${facts.checked_on}: ${facts.details.turnaround_he}. זה עשוי להשתנות, והמחייב הוא מה שהרשות מפרסמת.`,
    });
  }
  return items;
}

function cityDetailsHtml(a, facts) {
  if (!facts.has_sourced_details) {
    return `<p>הדרישות והאגרות משתנות בין רשויות. בעת הטיפול בהזמנה אנחנו פועלים לפי מה שהרשות ב${esc(a.name)} דורשת.</p>`;
  }
  const d = facts.details || {};
  const rows = [];
  if (d.channel_he) rows.push(['דרך ההגשה', d.channel_he]);
  if (d.required_docs_he) rows.push(['מסמכים נדרשים', d.required_docs_he]);
  if (d.fee_he) rows.push(['אגרה', d.fee_he]);
  if (d.turnaround_he) rows.push(['זמן טיפול', d.turnaround_he]);
  if (d.poa_accepted_he) rows.push(['ייפוי כוח', d.poa_accepted_he]);
  if (d.notes_he) rows.push(['הערות', d.notes_he]);
  const list = rows.map(([k, v]) => `<li><strong>${esc(k)}:</strong> ${esc(v)}</li>`).join('');
  return `<ul>${list}</ul>` +
    `<p class="src">המידע נאסף מ<a href="${esc(facts.source_url)}" rel="nofollow noopener" target="_blank">אתר הרשות</a> בבדיקה מ-${esc(facts.checked_on || '')}. הוא עשוי להשתנות, והמחייב הוא מה שהרשות מפרסמת.</p>`;
}

function renderCityPage(a, siteUrl = service.SITE_URL) {
  const facts = data.publicFacts(a);
  const title = titleOf(a);
  const desc = descriptionOf(a);
  const canonical = siteUrl + pathOf(a);
  const faq = faqFor(a, facts);
  const q = service.quote();
  const faqLd = {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: faq.map((f) => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a } })),
  };
  const faqHtml = faq.map((f) => `<details class="faq-item"><summary>${esc(f.q)}</summary><p>${esc(f.a)}</p></details>`).join('');
  return `<!DOCTYPE html>
<html lang="he" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} | אישורטאבו</title>
<meta name="description" content="${esc(desc)}">
<link rel="canonical" href="${esc(canonical)}">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:url" content="${esc(canonical)}">
<meta property="og:locale" content="he_IL">
<script type="application/ld+json">${jsonForScript(faqLd)}</script>
<style>
  body { margin:0; font-family: 'Heebo', Arial, sans-serif; color:#1e293b; background:#f8fafc; line-height:1.7; direction:rtl; text-align:right; }
  main { max-width:820px; margin:0 auto; padding:32px 20px 64px; }
  h1, h2 { color:#1a56db; text-align:right; }
  .cta { display:inline-block; background:#1a56db; color:#fff; padding:12px 22px; border-radius:10px; text-decoration:none; font-weight:700; }
  ol, ul { padding-inline-start:1.4em; }
  .src { color:#64748b; font-size:.95rem; }
  .faq-item { background:#fff; border:1px solid #e2e8f0; border-radius:10px; padding:12px 16px; margin-bottom:10px; }
  .faq-item summary { cursor:pointer; font-weight:600; }
  footer { margin-top:40px; font-size:.9rem; color:#64748b; }
</style>
</head>
<body>
<main>
<h1>${esc(title)}</h1>
<p>${esc(desc)}</p>
<p><a class="cta" href="${esc(q.order_url)}">להזמנה ב-${q.price_ils} ש"ח</a></p>
<h2>איך זה עובד</h2>
<ol>
<li>ממלאים פרטים: בוחרים את הרשות, סוג העסקה ופרטי הנכס והצדדים.</li>
<li>מעלים מסמכים וחותמים באתר על ייפוי כוח לפנייה לרשות ולוועדה המקומית.</li>
<li>משלמים ${q.price_ils} ש"ח כולל מע"מ בקישור מאובטח.</li>
<li>אנחנו מטפלים מול הרשות, והאישור זמין להורדה באזור המעקב.</li>
</ol>
<h2>מה ידוע על ${esc(a.name)}</h2>
${cityDetailsHtml(a, facts)}
<h2>שאלות נפוצות</h2>
${faqHtml}
<footer><a href="${esc(BASE_PATH)}">כל הרשויות</a> · <a href="/terms">תנאי שימוש</a> · <a href="/privacy">מדיניות פרטיות</a> · <a href="/">דף הבית</a></footer>
</main>
</body>
</html>`;
}

function renderIndexPage(siteUrl = service.SITE_URL) {
  const items = data.all()
    .slice()
    .sort((x, y) => x.name.localeCompare(y.name, 'he'))
    .map((a) => `<li><a href="${esc(pathOf(a))}">${esc(titleOf(a))}</a></li>`)
    .join('');
  return `<!DOCTYPE html>
<html lang="he" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>אישור עירייה לטאבו לפי רשות | אישורטאבו</title>
<meta name="description" content="אישור עירייה או מועצה לטאבו בכל הרשויות המקומיות בישראל. בחרו את הרשות שלכם.">
<link rel="canonical" href="${esc(siteUrl + BASE_PATH)}">
<style>body{margin:0;font-family:'Heebo',Arial,sans-serif;direction:rtl;text-align:right;background:#f8fafc;color:#1e293b;line-height:1.7}main{max-width:820px;margin:0 auto;padding:32px 20px}h1{color:#1a56db}ul{columns:2;padding-inline-start:1.2em}</style>
</head>
<body><main><h1>אישור עירייה לטאבו לפי רשות</h1><ul>${items}</ul><p><a href="/">לדף הבית</a></p></main></body>
</html>`;
}

/** Paths for the sitemap, only when the pages are enabled. */
function sitemapPaths(env = process.env) {
  if (!enabled(env)) return [];
  return [BASE_PATH, ...data.all().map(pathOf)];
}

/** Registers the routes only when enabled. Returns true when registered. */
function register(app, env = process.env) {
  if (!enabled(env)) return false;
  app.get(BASE_PATH, (req, res) => res.type('html').send(renderIndexPage()));
  app.get(`${BASE_PATH}/:slug`, (req, res, next) => {
    const a = data.findBySlug(req.params.slug);
    if (!a) return next();
    res.type('html').send(renderCityPage(a));
  });
  return true;
}

module.exports = {
  BASE_PATH, enabled, register, sitemapPaths, renderCityPage, renderIndexPage, titleOf, descriptionOf, pathOf,
};
