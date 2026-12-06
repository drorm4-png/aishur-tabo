const PDFDocument = require('pdfkit');
const fs = require('fs');
const path = require('path');
const bidiFactory = require('bidi-js');
const POAText = require('./public/js/poa-text');

/**
 * Power of Attorney (ייפוי כוח) PDF Generator - אישורטאבו / DML
 * ------------------------------------------------------------------
 * Generates a professional, legally-formatted Hebrew Power of Attorney
 * authorizing עו"ד דרור מנור (DML Law Office) to obtain a municipal
 * approval certificate (אישור עירייה) for real-estate title registration
 * (טאבו) on behalf of the client.
 *
 * Hebrew is rendered correctly using:
 *  - An embedded Hebrew TrueType font (Frank Ruhl Libre). pdfkit's built-in
 *    fonts (Helvetica) cannot render Hebrew glyphs at all.
 *  - The Unicode Bidi Algorithm (bidi-js) to convert logical-order text
 *    into the visual order pdfkit draws left-to-right.
 *  - A controlled single-line draw primitive (`place`) with manual word
 *    wrapping and manual pagination - pdfkit's own line wrapper is bypassed
 *    entirely so layout is deterministic.
 *
 * A client digital signature (PNG) can be embedded into the document.
 */

const bidi = bidiFactory();

// ---------------------------------------------------------------------------
// Firm details - DML Law Office (verified)
// ---------------------------------------------------------------------------
const FIRM = {
  attorney: 'דרור מנור, עו"ד',
  attorneyInline: 'עו"ד דרור מנור',
  license: '99355',
  office: 'משרד עורכי דין DML',
  specialty: 'עורך דין מקרקעין',
  address: 'רח\' עפרוני 32, קדימה-צורן',
  phone: '054-777-3789',
  fax: '03-9008677',
  email: 'Dror@Manor.Law',
};

/** Hebrew forms for "my client(s)" in the attorney certification. */
const CERT_FORMS = ['מרשי', 'מרשתי', 'מרשיי', 'מרשותיי'];

// ---------------------------------------------------------------------------
// Fonts
// ---------------------------------------------------------------------------
const FONT_DIR = path.join(__dirname, 'assets', 'fonts');
const FONTS = {
  regular: path.join(FONT_DIR, 'FrankRuhlLibre_400Regular.ttf'),
  medium: path.join(FONT_DIR, 'FrankRuhlLibre_500Medium.ttf'),
  bold: path.join(FONT_DIR, 'FrankRuhlLibre_700Bold.ttf'),
};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Formats a date as DD/MM/YYYY. */
function formatHebrewDate(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date);
  const day = String(d.getDate()).padStart(2, '0');
  const month = String(d.getMonth() + 1).padStart(2, '0');
  return `${day}/${month}/${d.getFullYear()}`;
}

/**
 * Converts a logical-order string into the visual order pdfkit must receive
 * to display Hebrew / mixed Hebrew-Latin-numeric text correctly.
 */
function toVisual(str) {
  if (str === null || str === undefined) return '';
  const text = String(str);
  if (!text) return '';
  try {
    const levels = bidi.getEmbeddingLevels(text, 'rtl');
    const segments = bidi.getReorderSegments(text, levels);
    const chars = text.split('');
    // Bidi rule L4: brackets inside right-to-left runs are drawn mirrored
    for (let i = 0; i < chars.length; i++) {
      if (levels.levels[i] & 1) {
        const mirrored = bidi.getMirroredCharacter(chars[i]);
        if (mirrored) chars[i] = mirrored;
      }
    }
    for (const [start, end] of segments) {
      const slice = chars.slice(start, end + 1).reverse();
      for (let i = start; i <= end; i++) chars[i] = slice[i - start];
    }
    return chars.join('');
  } catch (err) {
    return text;
  }
}

const TRANSACTION_TYPES = {
  sale: 'מכירה',
  gift: 'מתנה',
  inheritance: 'ירושה',
  divorce: 'איזון משאבים / גירושין',
  other: 'אחר',
};

function translateTransaction(type) {
  if (!type) return '';
  return TRANSACTION_TYPES[String(type).toLowerCase()] || String(type);
}

// ---------------------------------------------------------------------------
// Core PDF generation
// ---------------------------------------------------------------------------

const REQUIRED_FIELDS = ['sellerName']; // other details may be completed later; blanks print as a line

/**
 * Generates the Power of Attorney PDF document (returns a PDFDocument stream).
 */
function generatePOA(orderData) {
  if (!orderData || typeof orderData !== 'object') {
    throw new Error('orderData must be a valid object');
  }
  for (const field of REQUIRED_FIELDS) {
    if (!orderData[field] || String(orderData[field]).trim() === '') {
      throw new Error(`Missing required field: ${field}`);
    }
  }
  for (const key of ['regular', 'medium', 'bold']) {
    if (!fs.existsSync(FONTS[key])) {
      throw new Error(`Hebrew font missing: ${FONTS[key]}`);
    }
  }

  const doc = new PDFDocument({ size: 'A4', margin: 56, bufferPages: true });
  doc.registerFont('frl', FONTS.regular);
  doc.registerFont('frl-med', FONTS.medium);
  doc.registerFont('frl-bold', FONTS.bold);

  // The text is converted to visual order by toVisual() (full bidi algorithm).
  // Newer fontkit versions also reverse Hebrew glyph runs on their own, which
  // would mirror every word. Force plain left-to-right glyph placement.
  for (const name of ['frl', 'frl-med', 'frl-bold']) {
    doc.font(name);
    const fk = doc._font && doc._font.font;
    if (fk && typeof fk.layout === 'function' && !fk.__forcedLtr) {
      const original = fk.layout.bind(fk);
      fk.layout = (str, features, script, language) => original(str, features, script, language, 'ltr');
      fk.__forcedLtr = true;
    }
  }

  const margin = 56;
  const pageWidth = doc.page.width;
  const pageHeight = doc.page.height;
  const contentWidth = pageWidth - 2 * margin;
  const right = pageWidth - margin;
  const bottomLimit = pageHeight - margin - 46; // leave room for footer

  const today = formatHebrewDate();
  const signedAt = orderData.signedAt
    ? `${new Date(orderData.signedAt).toLocaleDateString('he-IL', { timeZone: 'Asia/Jerusalem' })} בשעה ${new Date(orderData.signedAt).toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Jerusalem' })}`
    : today;

  // -- primitives -----------------------------------------------------------

  /** Adds a page when fewer than `needed` px remain. */
  function ensureSpace(needed) {
    if (doc.y + needed > bottomLimit) {
      doc.addPage();
      doc.y = margin;
    }
  }

  /**
   * Draws ONE already-visual line at the current doc.y. Does not advance y,
   * does not wrap, does not auto-paginate. Font/size must be set beforehand.
   */
  function place(visual, align = 'right', indent = 0) {
    const w = doc.widthOfString(visual);
    let x;
    if (align === 'center') x = margin + (contentWidth - w) / 2;
    else if (align === 'left') x = margin + indent;
    else x = right - w - indent;
    doc.text(visual, x, doc.y, { lineBreak: false });
  }

  /** Word-wraps a logical string to fit `maxWidth` at the current font. */
  function wrap(text, maxWidth) {
    const words = String(text).split(/\s+/).filter(Boolean);
    const lines = [];
    let cur = '';
    for (const w of words) {
      const candidate = cur ? `${cur} ${w}` : w;
      if (cur && doc.widthOfString(candidate) > maxWidth) {
        lines.push(cur);
        cur = w;
      } else {
        cur = candidate;
      }
    }
    if (cur) lines.push(cur);
    return lines.length ? lines : [''];
  }

  /** Renders a wrapped RTL paragraph. opts: font,size,lineGap,gapAfter,indent,color,align */
  function rtlText(text, opts = {}) {
    const font = opts.font || 'frl';
    const size = opts.size || 11.5;
    const lineGap = opts.lineGap != null ? opts.lineGap : 4;
    const indent = opts.indent || 0;
    const color = opts.color || '#1a1a1a';
    const align = opts.align || 'right';
    doc.font(font).fontSize(size).fillColor(color);
    const lh = doc.currentLineHeight();
    const lines = wrap(text, contentWidth - indent);
    for (const line of lines) {
      ensureSpace(lh);
      place(toVisual(line), align, indent);
      doc.y += lh + lineGap;
    }
    if (opts.gapAfter) doc.y += opts.gapAfter;
  }

  /** Renders a numbered RTL list. */
  function rtlList(items, opts = {}) {
    items.forEach((item, idx) => {
      rtlText(`${idx + 1}.  ${item}`, { size: opts.size || 11.5, lineGap: 3, gapAfter: 5 });
    });
  }

  /** Horizontal rule at current y. */
  function rule(color = '#c9a84a', width = 0.7) {
    ensureSpace(8);
    doc.moveTo(margin, doc.y).lineTo(right, doc.y).lineWidth(width).strokeColor(color).stroke();
  }

  // =========================================================================
  // HEADER
  // =========================================================================
  doc.y = margin;
  doc.font('frl-bold').fontSize(20).fillColor('#0d2c54');
  place(toVisual(FIRM.office), 'center');
  doc.y += doc.currentLineHeight() + 2;

  doc.font('frl-med').fontSize(10.5).fillColor('#555');
  place(toVisual(`${FIRM.attorney}   |   ${FIRM.specialty}   |   מ.ר. ${FIRM.license}`), 'center');
  doc.y += doc.currentLineHeight() + 8;

  rule();
  doc.y += 22;

  // =========================================================================
  // TITLE
  // =========================================================================
  const poa = POAText.build({
    ownerName: orderData.sellerName,
    ownerId: orderData.sellerId,
    ownerAddress: orderData.sellerAddress,
    ownerPhone: orderData.phone,
    additionalOwners: orderData.additionalOwners || [],
    propertyAddress: orderData.propertyAddress,
    block: orderData.block,
    parcel: orderData.parcel,
    subParcel: orderData.subParcel,
    municipality: orderData.municipality,
    planningCommittee: orderData.planningCommittee
  });

  doc.font('frl-bold').fontSize(27).fillColor('#0d2c54');
  place(toVisual(poa.title), 'center');
  doc.y += doc.currentLineHeight() + 4;

  doc.font('frl-med').fontSize(10.5).fillColor('#8a8a8a');
  place(toVisual(poa.subtitle), 'center');
  doc.y += doc.currentLineHeight() + 18;

  // Reference line
  doc.font('frl').fontSize(10).fillColor('#666');
  const refParts = [];
  if (orderData.orderId) refParts.push(`מס' הזמנה: ${orderData.orderId}`);
  refParts.push(`תאריך: ${today}`);
  place(toVisual(refParts.join('       ')), 'right');
  doc.y += doc.currentLineHeight() + 14;

  // =========================================================================
  // GRANTOR AND PROPERTY
  // =========================================================================
  rtlText(poa.grantorHeading, { font: 'frl-bold', size: 12.5, gapAfter: 7 });
  poa.grantorLines.forEach((l) => rtlText(l, { lineGap: 3, indent: 14 }));
  doc.y += 10;
  rtlText(poa.propertyHeading, { font: 'frl-bold', size: 12.5, gapAfter: 7 });
  poa.propertyLines.forEach((l) => rtlText(l, { lineGap: 3, indent: 14 }));
  doc.y += 14;

  // =========================================================================
  // NUMBERED SECTIONS (1. / 1.1. / 1.1.1.)
  // =========================================================================
  for (const line of POAText.numbered(poa.sections)) {
    if (line.level === 0) {
      doc.y += 4;
      ensureSpace(70); // keep a heading together with its first clause
      rtlText(`${line.num}  ${line.text}`, { font: 'frl-bold', size: 12.5, gapAfter: 5 });
    } else {
      rtlText(`${line.num}  ${line.text}`, { lineGap: 3, gapAfter: 4, indent: line.level === 2 ? 28 : 14 });
    }
  }
  doc.y += 14;

  // =========================================================================
  // SIGNATURE BLOCK
  // =========================================================================
  ensureSpace(170);
  rule('#dddddd', 0.6);
  doc.y += 18;

  doc.font('frl').fontSize(11).fillColor('#1a1a1a');
  place(toVisual(`תאריך החתימה:  ${signedAt}`), 'right');
  doc.y += doc.currentLineHeight() + 16;

  doc.font('frl-bold').fontSize(11).fillColor('#1a1a1a');
  place(toVisual('חתימת הממנה:'), 'right');
  doc.y += doc.currentLineHeight() + 6;

  const sigBoxWidth = 230;
  const sigBoxHeight = 64;
  const sigX = right - sigBoxWidth;
  const sigTopY = doc.y;
  let signaturePlaced = false;

  if (orderData.signatureData) {
    try {
      const base64 = String(orderData.signatureData).replace(/^data:image\/\w+;base64,/, '');
      const sigBuffer = Buffer.from(base64, 'base64');
      doc.image(sigBuffer, sigX + 15, sigTopY, { fit: [sigBoxWidth - 30, sigBoxHeight] });
      signaturePlaced = true;
    } catch (err) {
      signaturePlaced = false;
    }
  }

  const lineY = sigTopY + sigBoxHeight + 2;
  doc.moveTo(sigX, lineY).lineTo(right, lineY).lineWidth(0.8).strokeColor('#1a1a1a').stroke();
  doc.y = lineY + 7;

  doc.font('frl-med').fontSize(11).fillColor('#1a1a1a');
  const nameVis = toVisual(orderData.sellerName);
  doc.text(nameVis, right - sigBoxWidth / 2 - doc.widthOfString(nameVis) / 2, doc.y, { lineBreak: false });
  doc.y += doc.currentLineHeight() + 2;

  doc.font('frl').fontSize(9).fillColor('#666');
  const idVis = toVisual(`ת.ז. ${orderData.sellerId || "____________"}`);
  doc.text(idVis, right - sigBoxWidth / 2 - doc.widthOfString(idVis) / 2, doc.y, { lineBreak: false });
  doc.y += doc.currentLineHeight() + 18;

  if (orderData.signedAt) {
    const sd = new Date(orderData.signedAt);
    const dStr = sd.toLocaleDateString('he-IL', { timeZone: 'Asia/Jerusalem' });
    const tStr = sd.toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Jerusalem' });
    doc.font('frl').fontSize(9).fillColor('#555');
    rtlText(poa.signatureNote(orderData.orderId, dStr, tStr, orderData.signIp), { size: 9, color: '#555', lineGap: 2 });
    doc.y += 6;
  }

  // =========================================================================
  // ATTORNEY CERTIFICATION (only after the office approved it in the admin)
  // =========================================================================
  const cert = orderData.attorneyCert;
  if (cert && cert.certifiedAt) {
    ensureSpace(cert.stampImage ? 128 : 180);
    rule('#dddddd', 0.6);
    doc.y += 8;
    rtlText('אישור עורך דין', { font: 'frl-bold', size: 12, gapAfter: 4 });
    const form = CERT_FORMS.includes(cert.form) ? cert.form : 'מרשי';
    const cd = new Date(cert.certifiedAt);
    const cDate = cd.toLocaleDateString('he-IL', { timeZone: 'Asia/Jerusalem' });
    rtlText(`אני הח"מ, ${FIRM.attorneyInline}, מ"ר ${FIRM.license}, הריני מאשר את חתימת ${form} על ייפוי כוח זה.`, { lineGap: 3, gapAfter: 2 });

    const boxH = cert.stampImage ? 48 : 100; // one combined signature-and-stamp image gets more room
    const topY = doc.y;
    const sigW = 180;
    const sigImgX = right - sigW;
    const stampW = 80;
    const stampX = sigImgX - 20 - stampW;
    let placedAny = false;
    for (const [img, x, w] of [[cert.signatureImage, sigImgX, sigW], [cert.stampImage, stampX, stampW]]) {
      if (!img) continue;
      try {
        doc.image(img, x, topY, { fit: [w, boxH], align: 'center', valign: 'bottom' });
        placedAny = true;
      } catch (e) { /* unreadable image: leave the space empty */ }
    }
    const lY = topY + boxH + 2;
    doc.moveTo(sigImgX, lY).lineTo(right, lY).lineWidth(0.8).strokeColor('#1a1a1a').stroke();
    doc.y = lY + 7;
    doc.font('frl-med').fontSize(11).fillColor('#1a1a1a');
    const aVis = toVisual(`${FIRM.attorney}, מ"ר ${FIRM.license}`);
    doc.text(aVis, right - sigW / 2 - doc.widthOfString(aVis) / 2, doc.y, { lineBreak: false });
    doc.y += doc.currentLineHeight() + 2;
    doc.font('frl').fontSize(9).fillColor('#666');
    const dVis = toVisual(`תאריך: ${cDate}`);
    doc.text(dVis, right - sigW / 2 - doc.widthOfString(dVis) / 2, doc.y, { lineBreak: false });
    doc.y += doc.currentLineHeight() + 6;
    if (!placedAny) {
      doc.font('frl').fontSize(8.5).fillColor('#aa7a2a');
      place(toVisual('* חתימת עורך הדין וחותמתו טרם הועלו למערכת.'), 'right');
      doc.y += doc.currentLineHeight() + 4;
    }
  }

  if (!signaturePlaced) {
    doc.font('frl').fontSize(8.5).fillColor('#aa7a2a');
    place(toVisual('* המסמך ממתין לחתימה אלקטרונית של הממנה באתר אישורטאבו.'), 'right');
  }

  // =========================================================================
  // FOOTER - on every page
  // =========================================================================
  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i++) {
    doc.switchToPage(i);
    const fy = pageHeight - margin + 4;
    doc.moveTo(margin, fy).lineTo(right, fy).lineWidth(0.7).strokeColor('#c9a84a').stroke();

    doc.font('frl-med').fontSize(8.5).fillColor('#0d2c54');
    let t = toVisual(`${FIRM.office}   |   ${FIRM.attorney}   |   ${FIRM.address}`);
    doc.text(t, margin + (contentWidth - doc.widthOfString(t)) / 2, fy + 7, { lineBreak: false });

    doc.font('frl').fontSize(8).fillColor('#777');
    t = toVisual(`טלפון: ${FIRM.phone}   |   פקס: ${FIRM.fax}   |   דוא"ל: ${FIRM.email}`);
    doc.text(t, margin + (contentWidth - doc.widthOfString(t)) / 2, fy + 19, { lineBreak: false });

    doc.fontSize(7.5).fillColor('#aaa');
    t = toVisual('מסמך זה הופק באמצעות פלטפורמת אישורטאבו. החתימה הדיגיטלית מאומתת ונשמרת לצורכי תיעוד.');
    doc.text(t, margin + (contentWidth - doc.widthOfString(t)) / 2, fy + 31, { lineBreak: false });
  }

  doc.end();
  return doc;
}

/** Generates the POA and resolves to a Buffer. */
function generatePOABuffer(orderData) {
  return new Promise((resolve, reject) => {
    try {
      const doc = generatePOA(orderData);
      const chunks = [];
      doc.on('data', (c) => chunks.push(c));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);
    } catch (err) {
      reject(err);
    }
  });
}

/** Generates the POA and writes it to `filePath`. */
function generatePOAToFile(orderData, filePath) {
  return new Promise((resolve, reject) => {
    try {
      const dir = path.dirname(filePath);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      const doc = generatePOA(orderData);
      const stream = fs.createWriteStream(filePath);
      doc.pipe(stream);
      stream.on('finish', () => resolve(filePath));
      stream.on('error', reject);
      doc.on('error', reject);
    } catch (err) {
      reject(err);
    }
  });
}

/** Validates order data; returns { valid, errors }. */
function validateOrderData(orderData) {
  const errors = [];
  if (!orderData || typeof orderData !== 'object') {
    return { valid: false, errors: ['orderData must be an object'] };
  }
  for (const field of REQUIRED_FIELDS) {
    if (!orderData[field] || String(orderData[field]).trim() === '') {
      errors.push(`Missing required field: ${field}`);
    }
  }
  return { valid: errors.length === 0, errors };
}

module.exports = {
  generatePOA,
  generatePOABuffer,
  generatePOAToFile,
  validateOrderData,
  formatHebrewDate,
  toVisual,
  FIRM,
  CERT_FORMS,
};
