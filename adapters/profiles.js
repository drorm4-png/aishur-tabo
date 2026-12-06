/**
 * Provider profiles for form-engine.js - אישורטאבו / DML
 * ------------------------------------------------------------------
 * Labels were read live (read only, nothing sent) on 6.12.2026:
 *   CityForms  - Netanya lawyers' route (por138, SUG=4)
 *   Milgam     - Bat Yam form 326 (WordPress Gravity Forms, 6 pages)
 *   Bina       - Bnei Brak form 95 (single long page, c#### fields)
 *   MAST       - Beit Shemesh: needs a registered user (mobile + code)
 *   Metropolinet (tiktak) - Lod: app that loads behind a login
 * Every value comes from what the client typed on the site, except the
 * applicant (the office) details.
 */

const OFFICE = () => ({
  first: process.env.OFFICE_FIRST_NAME || 'דרור',
  last: process.env.OFFICE_LAST_NAME || 'מנור',
  id: process.env.OFFICE_APPLICANT_ID || '',
  phone: (process.env.OFFICE_PHONE || '0547773789').replace(/\D/g, ''),
  email: process.env.REPLY_TO_EMAIL || 'Dror@Manor.Law',
});

function splitName(full) {
  const parts = String(full || '').trim().split(/\s+/);
  if (parts.length < 2) return { first: parts[0] || '', last: '' };
  return { first: parts.slice(0, -1).join(' '), last: parts[parts.length - 1] };
}

function phoneParts(p) {
  const d = String(p || '').replace(/\D/g, '').replace(/^972/, '0');
  return { full: d, prefix: d.slice(0, 3), number: d.slice(3) };
}

/** One flat view of the order that every profile reads from. */
function canon(order) {
  const q = order.questionnaire || {};
  const seller = splitName(order.sellerName);
  const buyer = splitName(order.buyerName);
  const sp = phoneParts(q.sellerPhone || order.phone);
  const bp = phoneParts(q.buyerPhone);
  const op = phoneParts(OFFICE().phone);
  return {
    ...order,
    q,
    office: { ...OFFICE(), prefix: op.prefix, number: op.number },
    seller: { ...seller, id: order.sellerId, phone: sp.full, prefix: sp.prefix, number: sp.number, email: q.sellerEmail || order.email },
    buyer: { ...buyer, id: order.buyerId, phone: bp.full, prefix: bp.prefix, number: bp.number, email: q.buyerEmail },
    addr: {
      city: q.propertyCity || order.municipality,
      street: q.street, house: q.houseNumber, entrance: q.entrance || 'אין', apt: q.apartment,
      floor: q.floor, floors: q.totalFloors,
    },
  };
}

const PROPERTY_CLASS = {
  residential_building: /בניה רוויה|דירה|רוו/,
  residential_ground: /צמוד קרקע|בית פרטי/,
  commercial: /מסחר|עסק/,
  office: /משרד/,
  industry: /תעשי/,
  storage: /מחסן/,
  land: /מגרש|קרקע/,
};

const TX = { sale: /מכירה|מכר/, gift: /ללא תמורה|מתנה/, inheritance: /ירוש/, divorce: /גירושין|ללא תמורה/, other: /אחר/ };

function standardFiles(packet) {
  const of = (t) => packet.docs.filter((d) => d.type === t).map((d) => d.path);
  const officeId = process.env.OFFICE_ID_COPY_PATH ? [process.env.OFFICE_ID_COPY_PATH] : [];
  return [
    [/ייפוי כ(ו)?ח/, [packet.poaPath]],
    [/הסכם|חוזה/, of('contract')],
    [/נסח/, of('nesach')],
    [/תעודת זהות|ת\.ז|צילום ת/, of('id').concat(of('buyerId'), officeId)],
    [/שכירות/, of('lease')],
    [/ארנונה/, of('arnona')],
    [/טופס בקשה|מכתב|^אחר|מסמך נוסף/, [packet.letters.municipality].concat(of('txDocs'), of('other'))],
  ].filter(([, list]) => list.length);
}

const DEFAULTS = {
  errorSelector: '.error:not(:empty), .validation_message, .gfield_validation_message, .field-validation-error, [role=alert]',
  successText: /התקבל|נשלח בהצלחה|הבקשה נקלטה|הפנייה נקלטה|תודה/,
  lastStepText: /הצהרה|אישור ושליחה|סיכום/,
  declarations: true,
  files: standardFiles,
};

const profiles = {
  cityforms: {
    ...DEFAULTS,
    name: 'cityforms',
    match: /cityforms\.co\.il/i,
    next: ['input[id^=btnNextStep]', 'input[value*="לשלב הבא"]', 'button:has-text("לשלב הבא")'],
    submit: ['input[type=submit][value*="שלח"]', 'input[type=submit][value*="שליחה"]', 'button:has-text("שליחה")', 'input[value*="שליחת"]', 'button:has-text("שלח")', 'input[type=submit]'],
    precheck: (p, contact) => {
      // ProcessOneClick without a subject (SUG) is City4U's general payment gateway, not the tabu form
      const url = String((contact && contact.portalUrl) || '');
      if (!/Process=[A-Za-z]*Tabo|SUG=\d+/i.test(url)) return 'קישור CityForms ללא קוד תהליך של טאבו. יש להשלים במאגר הרשויות את הקישור לטופס הטאבו עצמו';
      const q = p.order.questionnaire || {};
      return (q.payerNumber || q.arnonaAccount) && q.propertyNumber ? null : 'חסרים מספר משלם ומספר נכס מחשבון הארנונה, שנדרשים לזיהוי בטופס';
    },
    rules: (o) => {
      const c = canon(o);
      return [
        { kind: 'radio', label: /מספר משלם ומספר נכס/ },
        { kind: 'radio', group: /מוגשת ע"י המשלם/, label: /^לא$/ },
        { kind: 'radio', group: /משרד עורכי דין|עורך דין/, label: /^כן$/ },
        { kind: 'select', label: /מיהו מגיש הבקשה|מגיש הבקשה/, option: /עורך דין|עו"ד/ },
        { kind: 'radio', group: /מיהו מגיש הבקשה|מגיש הבקשה/, label: /עורך דין|עו"ד/ },
        { label: /מספר משלם/, value: c.q.payerNumber || c.q.arnonaAccount },
        { label: /מספר נכס/, value: c.q.propertyNumber },
        { label: /שם פרטי.*(פונה|מגיש)|^שם פרטי$/, value: c.office.first },
        { label: /שם משפחה.*(פונה|מגיש)|^שם משפחה$/, value: c.office.last },
        { label: /שם מלא.*(פונה|מגיש)|^שם הפונה/, value: `${c.office.first} ${c.office.last}` },
        { label: /ת(עודת)?\.? ?ז(הות)?.*(פונה|מגיש)/, value: c.office.id },
        { label: /נייד|טלפון/, notLabel: /מוכר|קונה|רוכש/, value: c.office.phone },
        { label: /דוא"?ל|אימייל|מייל/, notLabel: /מוכר|קונה|רוכש/, value: c.office.email },
        { label: /שם.*(מוכר|בעל הנכס)/, value: o.sellerName },
        { label: /ת(עודת)?\.? ?ז.*(מוכר|בעל)/, value: o.sellerId },
        { label: /שם.*(קונה|רוכש|מחזיק החדש)/, value: o.buyerName },
        { label: /ת(עודת)?\.? ?ז.*(קונה|רוכש|מחזיק החדש)/, value: o.buyerId },
        { label: /^גוש/, value: o.block },
        { label: /^חלקה/, value: o.parcel },
        { label: /תת.?חלקה/, value: o.subParcel },
        { label: /תאריך.*(מסירה|חזקה)/, value: c.q.possessionDate },
        { label: /תאריך.*(חוזה|הסכם|עסקה)/, value: c.q.contractDate },
        { label: /סכום|תמורה/, value: c.q.salePrice },
      ];
    },
  },

  milgam: {
    ...DEFAULTS,
    name: 'milgam',
    match: /milgam\.co\.il/i,
    next: ['.gform_next_button', 'input[type=button][value="הבא"]', 'input[type=button][value*="שמור והמשך"]'],
    submit: ['.gform_footer input[type=submit]', 'input[type=submit][value*="שלח"]', 'button[type=submit]'],
    precheck: (p) => {
      const q = p.order.questionnaire || {};
      const need = [];
      if (!(q.payerNumber || q.arnonaAccount)) need.push('מספר לקוח בארנונה');
      if (!q.propertyNumber) need.push('מספר נכס בארנונה');
      if (!q.street || !q.houseNumber) need.push('רחוב ומספר בית');
      if (!q.buyerPhone || !q.buyerEmail) need.push('טלפון ודוא"ל של הקונה');
      return need.length ? `חסרים נתונים לטופס: ${need.join(', ')}` : null;
    },
    rules: (o) => {
      const c = canon(o);
      return [
        { kind: 'select', label: /^מידע/, option: /דלג/ },
        { kind: 'radio', label: /העברה של הנכס/ },
        { kind: 'radio', label: TX[String(o.transactionType || 'sale')] || TX.sale },
        { kind: 'select', label: /סיווג הנכס/, option: PROPERTY_CLASS[c.q.propertyClass] || PROPERTY_CLASS.residential_building },
        { label: /מספר לקוח/, value: c.q.payerNumber || c.q.arnonaAccount },
        { label: /מספר נכס/, value: c.q.propertyNumber },
        { label: /^גוש/, value: o.block },
        { label: /^חלקה/, value: o.parcel },
        { label: /^תת חלקה/, value: o.subParcel },
        { label: /תאריך מסירת/, value: c.q.possessionDate },
        { label: /^עיר/, value: c.addr.city },
        { label: /^רחוב/, value: c.addr.street },
        { label: /^מספר בית/, value: c.addr.house },
        { label: /^כניסה/, value: c.addr.entrance },
        { label: /^דירה/, value: c.addr.apt },
        { label: /^מספר קומה/, value: c.addr.floor },
        { label: /סך הכל קומות/, value: c.addr.floors },
        { kind: 'radio', label: /^כתובת הנכס$/ },
        // seller page then buyer page: the engine fills the page that is open
        { label: /^פרטי/, value: c.seller.first, page: 'seller' },
        { label: /^משפחה/, value: c.seller.last, page: 'seller' },
        { label: /ת\.ז\/ח\.פ/, value: c.seller.id, page: 'seller' },
        { kind: 'select', label: /קידומת/, option: new RegExp(`^${c.seller.prefix}$`), page: 'seller' },
        { label: /מספר טלפון נייד/, value: c.seller.number, page: 'seller' },
        { label: /טלפון לעדכון פניה/, value: c.office.phone },
        { label: /דואר אלקטרוני/, value: c.seller.email, page: 'seller' },
        { label: /^פרטי/, value: c.buyer.first, page: 'buyer' },
        { label: /^משפחה/, value: c.buyer.last, page: 'buyer' },
        { label: /ת\.ז\/ח\.פ/, value: c.buyer.id, page: 'buyer' },
        { kind: 'select', label: /קידומת/, option: new RegExp(`^${c.buyer.prefix}$`), page: 'buyer' },
        { label: /מספר טלפון נייד/, value: c.buyer.number, page: 'buyer' },
        { label: /דואר אלקטרוני/, value: c.buyer.email, page: 'buyer' },
        { label: /^הערות/, value: `הבקשה מוגשת באמצעות ${c.office.first} ${c.office.last}, עו"ד, בא כוח המוכר, לפי ייפוי כוח מצורף. לפניות: ${c.office.email}` },
      ];
    },
    // Gravity Forms shows the seller page before the buyer page
    pageSelector: '.gform_page',
    pageOf: (text) => (/טלפון קונה|רוכש/.test(text) ? 'buyer' : 'seller'),
  },

  bina: {
    ...DEFAULTS,
    name: 'bina',
    match: /binaa\.co\.il|bbm\.org\.il/i,
    next: ['button:has-text("הבא")', 'input[value="הבא"]'],
    submit: ['button:has-text("שליחת הטופס")', 'button:has-text("שלח")', 'input[type=submit]'],
    lastStepText: /שליחת הטופס|שלח/,
    precheck: (p) => {
      const q = p.order.questionnaire || {};
      const need = [];
      if (!q.propertyNumber) need.push('מספר נכס בארנונה');
      if (!q.street || !q.houseNumber) need.push('רחוב ומספר בית');
      if (!q.apartmentArea || !q.totalFloors || !q.floor) need.push('שטח הדירה, קומה ומספר קומות');
      if (!q.buyerPhone || !q.buyerEmail) need.push('טלפון ודוא"ל של הקונה');
      return need.length ? `חסרים נתונים לטופס: ${need.join(', ')}` : null;
    },
    rules: (o) => {
      const c = canon(o);
      return [
        { kind: 'select', label: /מיהו מגיש הבקשה/, option: /עו"ד|עורך דין|מיופה/ },
        { label: /עו"ד.*שם פרטי/, value: c.office.first },
        { label: /עו"ד.*שם משפחה/, value: c.office.last },
        { label: /עו"ד.*דוא"ל/, value: c.office.email },
        { label: /עו"ד.*נייד/, value: c.office.phone },
        { kind: 'select', label: /עבור מי הפניה/, option: /מוכר/ },
        { label: /^ת\.ז \/ ח\.פ \(חובה\)$/, value: o.sellerId },
        { label: /^שם פרטי \(חובה\)$/, value: c.seller.first },
        { label: /^שם משפחה \(חובה\)$/, value: c.seller.last },
        { label: /^דוא"ל \(חובה\)$/, value: c.office.email },
        { label: /^מספר נייד \(חובה\)$/, value: c.office.phone },
        { label: /תאריך הסכם המכר/, value: c.q.contractDate },
        { label: /שם פרטי.*המוכר/, value: c.seller.first },
        { label: /שם משפחה.*המוכר/, value: c.seller.last },
        { label: /טלפון נייד.*המוכר/, value: c.seller.phone },
        { label: /ת\.ז.*המוכר/, value: o.sellerId },
        { kind: 'select', label: /^רחוב/, option: c.addr.street ? new RegExp(c.addr.street.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')) : /^$/ },
        { label: /^מס' בית/, value: c.addr.house },
        { label: /^קומה/, value: c.addr.floor },
        { label: /^גוש/, value: o.block },
        { label: /^חלקה/, value: o.parcel },
        { label: /^תת חלקה/, value: o.subParcel || '0' },
        { label: /^מספר נכס \(/, value: c.q.propertyNumber },
        { kind: 'radio', group: /מחסן/, label: /^לא$/ },
        { label: /שטח הדירה/, value: c.q.apartmentArea },
        { label: /מספר קומות במבנה/, value: c.addr.floors },
        { kind: 'select', label: /תיאור הנכס/, option: PROPERTY_CLASS[c.q.propertyClass] || /דירה|רגילה|בניין/ },
        { label: /מועד המסירה/, value: c.q.possessionDate },
        { kind: 'select', label: /מי מתגורר בנכס/, option: c.q.occupant === 'tenant' ? /שוכר/ : c.q.occupant === 'buyer' ? /רוכש|קונה/ : /בעל|מוכר/ },
        { label: /שם פרטי רוכש/, value: c.buyer.first },
        { label: /שם משפחה רוכש/, value: c.buyer.last },
        { label: /ת\.ז.*רוכש/, value: o.buyerId },
        { label: /טלפון נייד רוכש/, value: c.buyer.phone },
        { label: /מייל רוכש/, value: c.buyer.email },
        { kind: 'select', label: /מהות הבקשה/, option: TX[String(o.transactionType || 'sale')] || TX.sale },
      ];
    },
  },

  mast: {
    ...DEFAULTS,
    name: 'mast',
    match: /mast\.co\.il/i,
    loginWall: /התחברות|הרשמה|הזן מספר נייד/,
    next: ['button:has-text("הבא")'],
    submit: ['button:has-text("שלח")'],
    precheck: () => (process.env.MAST_SESSION_PATH ? null : 'MAST דורש חשבון משתמש של המשרד (נייד וקוד). יש לפתוח חשבון פעם אחת ולשמור את ההתחברות'),
    rules: () => [],
  },

  metropolinet: {
    ...DEFAULTS,
    name: 'metropolinet',
    match: /metropolinet\.co\.il/i,
    loginWall: /התחבר|כניסה לאזור האישי/,
    next: ['button:has-text("הבא")'],
    submit: ['button:has-text("שלח")'],
    precheck: () => (process.env.METROPOLINET_SESSION_PATH ? null : 'מטרופולינט (טיקטק) נטען רק אחרי כניסה לאזור אישי. יש לפתוח חשבון משרד פעם אחת'),
    rules: () => [],
  },
};

function profileFor(url) {
  return Object.values(profiles).find((p) => p.match.test(String(url || ''))) || null;
}

module.exports = { profiles, profileFor, canon, splitName, phoneParts };
