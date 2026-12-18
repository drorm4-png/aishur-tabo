/**
 * Request letter generator - אישורטאבו / DML
 * ------------------------------------------------------------------
 * Builds the cover letter that goes with every packet sent to an
 * authority: one letter to the municipality (אישור לפי סעיף 324 לפקודת
 * העיריות / סעיף 21 לפקודת המועצות המקומיות) and one to the local
 * planning committee (אישור לפי סעיף 10(א) לתוספת השלישית לחוק התכנון
 * והבנייה). Every field comes from what the client typed on the site.
 *
 * Rendering reuses the Hebrew pipeline of poa-generator.js (embedded
 * Frank Ruhl font + bidi visual reordering).
 */

const PDFDocument = require('pdfkit');
const fs = require('fs');
const path = require('path');
const { toVisual, FIRM, formatHebrewDate } = require('./poa-generator');

const FONT_DIR = path.join(__dirname, 'assets', 'fonts');
const FONTS = {
  frl: path.join(FONT_DIR, 'FrankRuhlLibre_400Regular.ttf'),
  'frl-med': path.join(FONT_DIR, 'FrankRuhlLibre_500Medium.ttf'),
  'frl-bold': path.join(FONT_DIR, 'FrankRuhlLibre_700Bold.ttf'),
};

const TRANSACTION_TYPES = {
  sale: 'מכר',
  gift: 'מתנה',
  inheritance: 'ירושה',
  divorce: 'איזון משאבים',
  other: 'העברת זכויות',
};

const PROPERTY_USE = {
  residential: 'מגורים',
  commercial: 'מסחר',
  office: 'משרדים',
  land: 'קרקע',
  other: 'אחר',
};

/** Splits "25/3" into parcel 25 and sub parcel 3 when no sub parcel was typed. */
function splitParcel(parcel, subParcel) {
  const p = String(parcel || '').trim();
  if (subParcel) return { parcel: p, subParcel: String(subParcel).trim() };
  const m = p.match(/^(\d+)\s*[/\\]\s*(\d+)$/);
  if (m) return { parcel: m[1], subParcel: m[2] };
  return { parcel: p, subParcel: '' };
}

/** Legal basis line for the municipality letter, by authority type. */
function municipalLegalBasis(authorityType) {
  if (authorityType === 'local_council') return 'סעיף 21 לפקודת המועצות המקומיות [נוסח חדש]';
  if (authorityType === 'regional_council') return 'הדין החל על המועצה האזורית';
  return 'סעיף 324 לפקודת העיריות [נוסח חדש]';
}

/**
 * order: camelCase fields (sellerName, sellerId, buyerName, buyerId, block,
 *        parcel, subParcel, propertyAddress, transactionType, municipality,
 *        orderId, questionnaire{...})
 * target: 'municipality' | 'committee'
 * authority: entry from authorities.json (may be null)
 */
function generateRequestLetter(order, target, authority) {
  for (const f of Object.values(FONTS)) {
    if (!fs.existsSync(f)) throw new Error(`Hebrew font missing: ${f}`);
  }
  const q = order.questionnaire || {};
  const { parcel, subParcel } = splitParcel(order.parcel, order.subParcel || q.subParcel);

  const doc = new PDFDocument({ size: 'A4', margin: 56, bufferPages: true });
  for (const [name, file] of Object.entries(FONTS)) {
    doc.registerFont(name, file);
    doc.font(name);
    const fk = doc._font && doc._font.font;
    if (fk && typeof fk.layout === 'function' && !fk.__forcedLtr) {
      const original = fk.layout.bind(fk);
      fk.layout = (str, features, script, language) => original(str, features, script, language, 'ltr');
      fk.__forcedLtr = true;
    }
  }

  const margin = 56;
  const contentWidth = doc.page.width - 2 * margin;
  const right = doc.page.width - margin;
  const bottomLimit = doc.page.height - margin - 40;

  function ensureSpace(h) {
    if (doc.y + h > bottomLimit) { doc.addPage(); doc.y = margin; }
  }
  function place(visual, align = 'right', indent = 0) {
    const w = doc.widthOfString(visual);
    const x = align === 'center' ? margin + (contentWidth - w) / 2 : right - w - indent;
    doc.text(visual, x, doc.y, { lineBreak: false });
  }
  function wrap(text, maxWidth) {
    const words = String(text).split(/\s+/).filter(Boolean);
    const lines = [];
    let cur = '';
    for (const w of words) {
      const c = cur ? `${cur} ${w}` : w;
      if (cur && doc.widthOfString(c) > maxWidth) { lines.push(cur); cur = w; } else { cur = c; }
    }
    if (cur) lines.push(cur);
    return lines.length ? lines : [''];
  }
  function para(text, o = {}) {
    doc.font(o.font || 'frl').fontSize(o.size || 11.5).fillColor(o.color || '#1a1a1a');
    const lh = doc.currentLineHeight();
    for (const line of wrap(text, contentWidth - (o.indent || 0))) {
      ensureSpace(lh);
      place(toVisual(line), o.align || 'right', o.indent || 0);
      doc.y += lh + (o.lineGap != null ? o.lineGap : 4);
    }
    if (o.gapAfter) doc.y += o.gapAfter;
  }
  function rule() {
    doc.moveTo(margin, doc.y).lineTo(right, doc.y).lineWidth(0.7).strokeColor('#c9a84a').stroke();
  }

  // Letterhead
  doc.y = margin;
  doc.font('frl-bold').fontSize(19).fillColor('#0d2c54');
  place(toVisual(FIRM.office), 'center');
  doc.y += doc.currentLineHeight() + 2;
  doc.font('frl-med').fontSize(10).fillColor('#555');
  place(toVisual(`${FIRM.attorney}   |   ${FIRM.address}   |   טל' ${FIRM.phone}   |   ${FIRM.email}`), 'center');
  doc.y += doc.currentLineHeight() + 8;
  rule();
  doc.y += 18;

  para(`תאריך: ${formatHebrewDate()}`, { size: 11 });
  if (order.orderId) para(`מספרנו: ${order.orderId}`, { size: 10.5, color: '#555', gapAfter: 10 });

  const muniName = (authority && authority.name) || order.municipality;
  let addressee;
  if (target === 'committee') {
    const c = (authority && authority.committee) || {};
    addressee = [c.name || `הוועדה המקומית לתכנון ולבנייה ${muniName}`, c.department || 'מחלקת היטלי השבחה ואישורים לטאבו'];
  } else {
    const m = (authority && authority.municipality) || {};
    const prefix = authority && authority.type === 'local_council' ? 'המועצה המקומית' : authority && authority.type === 'regional_council' ? 'המועצה האזורית' : 'עיריית';
    addressee = [m.addressee || `${prefix} ${muniName}`, m.department || 'מחלקת גבייה, אישורים לטאבו'];
  }
  para('לכבוד', { font: 'frl-bold' , lineGap: 2 });
  addressee.forEach((l) => para(l, { lineGap: 2 }));
  doc.y += 12;

  const parcelText = subParcel ? `גוש ${order.block} חלקה ${parcel} תת חלקה ${subParcel}` : `גוש ${order.block} חלקה ${parcel}`;
  // Where the property is registered decides who the certificate is addressed to
  const REGISTRY = {
    rmi: { to: 'לרשות מקרקעי ישראל', at: 'ברשות מקרקעי ישראל' },
    company: { to: 'לחברה המשכנת', at: 'בחברה המשכנת' },
  }[q.rmiRegistered] || { to: 'לרשם המקרקעין', at: 'בלשכת רישום המקרקעין' };
  para(`הנדון: בקשה למתן אישור ${REGISTRY.to}, ${parcelText}, ${order.propertyAddress}`, { font: 'frl-bold', size: 12.5, gapAfter: 10 });

  const txType = TRANSACTION_TYPES[String(order.transactionType || '').toLowerCase()] || 'העברת זכויות';
  // All owners who sign: the main seller plus co-owners who signed their own POA
  const coSigned = (Array.isArray(q.coOwners) ? q.coOwners : []).filter((o) => o && o.signed && o.name);
  const owners = [`${order.sellerName} (ת.ז. ${order.sellerId || 'לא צוין'})`, ...coSigned.map((o) => `${o.name}${o.id ? ` (ת.ז. ${o.id})` : ''}`)];
  const joinHe = (a) => (a.length < 2 ? a[0] : `${a.slice(0, -1).join(', ')} ו${a[a.length - 1]}`);
  const clientsPart = owners.length > 1
    ? `בשם מרשיי ${joinHe(owners)}, ובהתאם לייפויי הכוח החתומים המצורפים, `
    : `בשם מרשי/מרשתי ${order.sellerName}, ת.ז. ${order.sellerId}, ובהתאם לייפוי הכוח החתום המצורף, `;
  const buyerPart = order.buyerName ? ` לטובת ${order.buyerName}${order.buyerId ? `, ת.ז. ${order.buyerId}` : ''}` : '';

  if (target === 'committee') {
    para(
      clientsPart +
      `הריני לבקש להנפיק אישור לפי סעיף 10(א) לתוספת השלישית לחוק התכנון והבנייה, התשכ"ה-1965, ` +
      `בדבר תשלום היטל השבחה או העדר חבות בהיטל, לצורך רישום עסקת ${txType} בנכס שבנדון${buyerPart}.`,
      { lineGap: 5, gapAfter: 10 }
    );
  } else {
    para(
      clientsPart +
      `הריני לבקש להנפיק אישור לפי ${municipalLegalBasis(authority && authority.type)}, ` +
      `לצורך רישום עסקת ${txType} בנכס שבנדון ${REGISTRY.at}${buyerPart}.`,
      { lineGap: 5, gapAfter: 10 }
    );
  }

  para('פרטי הנכס והעסקה:', { font: 'frl-bold', gapAfter: 2 });
  const details = [
    `כתובת הנכס: ${order.propertyAddress}`,
    `${parcelText}`,
    `סוג העסקה: ${txType}`,
  ];
  if (q.propertyUse) details.push(`שימוש בנכס: ${PROPERTY_USE[q.propertyUse] || q.propertyUse}`);
  if (q.payerNumber || q.arnonaAccount) details.push(`מספר משלם בארנונה: ${q.payerNumber || q.arnonaAccount}`);
  if (q.propertyNumber) details.push(`מספר נכס בארנונה: ${q.propertyNumber}`);
  if (q.possessionDate) details.push(`תאריך מסירת החזקה: ${formatHebrewDate(q.possessionDate)}`);
  if (q.contractDate) details.push(`תאריך ההסכם: ${formatHebrewDate(q.contractDate)}`);
  if (q.salePrice && target === 'committee') details.push(`תמורה לפי ההסכם: ${Number(q.salePrice).toLocaleString('he-IL')} ש"ח`);
  if (target === 'committee' && q.buildingChanges) {
    const bc = { no: 'לא בוצעו', yes: 'בוצעו', unknown: 'לא ידוע למוכר/ת' }[q.buildingChanges] || q.buildingChanges;
    details.push(`תוספות או שינויי בנייה מאז הרכישה, לפי הצהרת המוכר/ת: ${bc}`);
  }
  details.forEach((d, i) => para(`${i + 1}.  ${d}`, { indent: 12, lineGap: 3 }));
  doc.y += 8;

  para(
    'ככל שקיימים חובות או תשלומים הנדרשים לשם מתן האישור, נבקש לקבל דרישת תשלום מפורטת ' +
    `לכתובת הדוא"ל ${FIRM.email}, ונדאג להסדרתה. כל פנייה בעניין זה נא להפנות לח"מ.`,
    { lineGap: 5, gapAfter: 10 }
  );

  para('מצורפים:', { font: 'frl-bold', gapAfter: 2 });
  const att = [coSigned.length ? `ייפויי כוח חתומים על ידי מרשיי (${coSigned.length + 1})` : 'ייפוי כוח חתום על ידי מרשי/מרשתי'];
  (order.attachmentLabels || []).forEach((l) => att.push(l));
  att.forEach((a, i) => para(`${i + 1}.  ${a}`, { indent: 12, lineGap: 3 }));
  doc.y += 26;

  ensureSpace(80);
  para('בכבוד רב,', { gapAfter: 18 });
  para(FIRM.attorney, { font: 'frl-bold' });
  para(FIRM.office, { size: 10.5, color: '#555' });

  doc.end();
  return doc;
}

function generateRequestLetterToFile(order, target, authority, filePath) {
  return new Promise((resolve, reject) => {
    try {
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      const doc = generateRequestLetter(order, target, authority);
      const out = fs.createWriteStream(filePath);
      doc.pipe(out);
      out.on('finish', () => resolve(filePath));
      out.on('error', reject);
      doc.on('error', reject);
    } catch (e) { reject(e); }
  });
}

module.exports = { generateRequestLetter, generateRequestLetterToFile, splitParcel, TRANSACTION_TYPES, PROPERTY_USE };
