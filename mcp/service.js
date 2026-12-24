// The service terms as the site already publishes them (public/index.html,
// server.js). One place, so the MCP tools and the city pages say the same.

const SITE_URL = (process.env.BASE_URL || 'https://www.ishurtabu.co.il').replace(/\/+$/, '');

function servicePrice() {
  const n = parseInt(process.env.SERVICE_FEE || '199', 10);
  return Number.isFinite(n) && n > 0 ? n : 199;
}

function quote() {
  const price = servicePrice();
  return {
    price_ils: price,
    vat_included: true,
    covers_he: 'טיפול בהוצאת אישור העירייה ואישור הוועדה המקומית לרישום בטאבו, בתשלום אחד.',
    not_included_he: 'חובות לעירייה או לוועדה, למשל ארנונה, מים, היטלים או היטל השבחה, משולמים ישירות לרשות ואינם כלולים במחיר.',
    timing_he: 'הגשה לרשות תוך 2 ימי עסקים. זמן ההנפקה נקבע ברשות, ולרוב נע בין 7 ל-30 ימי עסקים.',
    cancellation_he: 'לפני הגשת הבקשה לרשות: החזר מלא בניכוי 9.95 ש"ח. אחרי ההגשה: החזר בניכוי 50 ש"ח.',
    how_to_order_he: 'ההזמנה נעשית באתר: ממלאים פרטים, מעלים מסמכים, חותמים על ייפוי כוח ומשלמים בקישור מאובטח.',
    order_url: SITE_URL + '/',
    terms_url: SITE_URL + '/terms',
  };
}

module.exports = { SITE_URL, servicePrice, quote };
