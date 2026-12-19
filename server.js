const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const { v4: uuidv4 } = require('uuid');
require('dotenv').config();

// Import modules
const db = require('./database');
const { municipalities, getMunicipalityById, searchMunicipalities } = require('./municipalities');
// Lazy-load automation (requires Playwright which may not be installed in all environments)
let processOrder;
try {
  ({ processOrder } = require('./automation'));
} catch (e) {
  console.warn('⚠️  Automation module not loaded (Playwright not installed). Automation features disabled.');
  processOrder = async () => ({ success: false, error: 'Automation not available - install Playwright' });
}
const { generatePOA, generatePOAToFile, generatePOABuffer } = require('./poa-generator');
const attorneyCert = require('./attorney-cert');
const authorityDispatch = require('./authority-dispatch');

/** Whitelisted questionnaire answers, exactly as the client typed them. */
function cleanQuestionnaire(q) {
  const out = {};
  if (!q || typeof q !== 'object') return out;
  const allowed = ['payerNumber', 'propertyNumber', 'propertyCity', 'street', 'houseNumber', 'entrance', 'apartment', 'floor', 'totalFloors', 'apartmentArea', 'propertyClass', 'occupant', 'buyerPhone', 'buyerEmail', 'sellerPhone', 'sellerEmail', 'subParcel', 'propertyUse', 'arnonaAccount', 'contractDate', 'possessionDate', 'salePrice', 'buildingChanges', 'rmiRegistered', 'sellerIsRegisteredOwner', 'certificateDelivery', 'notes'];
  for (const k of allowed) {
    if (q[k] !== undefined && q[k] !== null && String(q[k]).trim() !== '') out[k] = String(q[k]).trim().slice(0, 500);
  }
  return out;
}
// Additional owners who sell together with the main seller. Each must sign the POA
// (remote signing link is phase 2, see product spec). Stored inside the questionnaire JSON.
function cleanCoOwners(list) {
  if (!Array.isArray(list)) return [];
  const s = (v, n) => String(v == null ? '' : v).trim().slice(0, n);
  return list.slice(0, 6).map(o => ({
    name: s(o && o.name, 120),
    id: s(o && o.id, 12).replace(/\D/g, ''),
    phone: s(o && o.phone, 20).replace(/\D/g, ''),
    email: s(o && o.email, 200),
    signed: false
  })).filter(o => o.name && (o.phone || o.email));
}
const coOwnersLib = require('./co-owners');
const { router: smsRouter } = require('./sms-webhook');
const { processPayment, createPaymentPage, handleWebhook: handlePaymentWebhook, processRefund, calculateTotal } = require('./payment');

// Import new modules built by teams
const { router: whatsappRouter, sendWhatsAppMessage, normalizePhoneNumber } = require('./whatsapp-handler');
const { sendNotification, getNotificationHistory, getNotificationStats, NOTIFICATION_TYPES, CHANNELS } = require('./notifications');
const { startPipeline, retryStep, getPipelineStatus, markPOAAsReceived, markSubmissionAsCompleted, PIPELINE_STEPS, ORDER_STATUSES } = require('./pipeline');
const { generatePaymentReceiptPDF, generatePaymentReceiptHTML } = require('./payment-receipt');
const morning = require('./morning');

// Import monitoring and logging modules
const monitoring = require('./monitoring');
const { logger, requestLogger, errorLoggingMiddleware } = require('./logger');

// Initialize Express app
const app = express();
const PORT = process.env.PORT || 3000;
const NODE_ENV = process.env.NODE_ENV || 'development';
const IS_PROD = NODE_ENV === 'production';
const crypto = require('crypto');
const { fileToken, verifyFileToken } = require('./file-token');

// Final price charged to the client, VAT included (ILS)
const SERVICE_PRICE = parseInt(process.env.SERVICE_FEE || '199', 10);

// Consent wording shown on the order form (legal-docs/site/consents.html). Saved with each order.
const CONSENT_VERSION = '2026-12-06';
const CONSENT_TEXTS = {
  terms: 'קראתי ואני מסכים לתנאי השימוש, למדיניות הפרטיות ולמדיניות הביטולים.',
  ownerImmediateStart: 'אני מאשר כי אני בעל הזכויות בנכס או מוסמך לפעול בשמו, ומבקש שהטיפול בהזמנה יחל מיד, לרבות הגשת הבקשה לרשות לפני תום תקופת הביטול. ידוע לי כי ביטול לאחר הגשת הבקשה יזכה אותי בהחזר חלקי לפי מדיניות הביטולים.',
  marketing: 'אני מסכים לקבל מאישורטאבו (דרור מנור) עדכונים, מידע מקצועי והצעות בנושאי מקרקעין ונדל"ן בדואר אלקטרוני, במסרון ובוואטסאפ. ניתן להסיר את ההסכמה בכל עת.'
};
// Payment mode: 'manual' (payment link sent by the office) | 'morning' (Morning + Grow) | 'tranzila' | 'cardcom'
//   | 'free' (launch period: no charge, the order is marked paid at 0 and continues to the authority)
let PAYMENT_MODE = (process.env.PAYMENT_PROVIDER || 'manual').toLowerCase();
if (PAYMENT_MODE === 'morning' && !morning.isConfigured()) {
  console.warn('[PAYMENT] PAYMENT_PROVIDER=morning but MORNING_API_KEY_ID / MORNING_API_SECRET are missing. Falling back to manual payment.');
  PAYMENT_MODE = 'manual';
}

// Refuse to start in production with unsafe settings
if (IS_PROD) {
  const problems = [];
  if (!process.env.ADMIN_PASSWORD || process.env.ADMIN_PASSWORD.length < 12) problems.push('ADMIN_PASSWORD must be set (12+ characters)');
  if (process.env.PAYMENT_TEST_MODE === 'true') problems.push('PAYMENT_TEST_MODE must not be true in production');
  if (!process.env.BASE_URL || !/^https:\/\//.test(process.env.BASE_URL)) problems.push('BASE_URL must be the public https address of the site');
  if (problems.length) {
    console.error('Refusing to start in production:\n - ' + problems.join('\n - '));
    process.exit(1);
  }
}

/**
 * E-mail the office (non-blocking helper). Silent no-op until SMTP is configured.
 */
async function sendMailTo(to, subject, text, attachments) {
  try {
    if (!to || !process.env.SMTP_USER || !process.env.SMTP_PASS) return false;
    if (process.env.SMTP_USER === 'test@test.com') return false;
    const nodemailer = require('nodemailer');
    const port = parseInt(process.env.SMTP_PORT || '587', 10);
    const transport = nodemailer.createTransport({
      host: process.env.SMTP_HOST || 'smtp.gmail.com',
      port,
      secure: port === 465,
      auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }
    });
    await transport.sendMail({
      from: process.env.SENDER_EMAIL || process.env.SMTP_USER, to, subject, text,
      replyTo: process.env.REPLY_TO_EMAIL || undefined,
      attachments: (attachments || []).filter((a) => a && a.path && fs.existsSync(a.path)),
    });
    return true;
  } catch (e) {
    console.error('sendMailTo failed:', e.message);
    return false;
  }
}

async function notifyOffice(subject, text, attachments) {
  try {
    if (!process.env.SMTP_USER || !process.env.SMTP_PASS || !process.env.ADMIN_EMAIL) return;
    if (process.env.SMTP_USER === 'test@test.com') return;
    const nodemailer = require('nodemailer');
    const port = parseInt(process.env.SMTP_PORT || '587', 10);
    const transport = nodemailer.createTransport({
      host: process.env.SMTP_HOST || 'smtp.gmail.com',
      port,
      secure: port === 465,
      auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }
    });
    const info = await transport.sendMail({
      from: process.env.SENDER_EMAIL || process.env.SMTP_USER,
      to: process.env.ADMIN_EMAIL,
      subject,
      text,
      attachments: (attachments || []).filter((a) => a && a.path && fs.existsSync(a.path))
    });
    console.log(`[MAIL] office notified: ${subject} (${info.messageId})`);
  } catch (e) {
    console.error('notifyOffice failed:', e.message);
  }
}

/**
 * What an anonymous visitor may see about an order (status tracking only, no personal data)
 */
function publicOrderView(order) {
  if (!order) return null;
  const paid = order.payment_status === 'completed' || order.payment_status === 'paid';
  return {
    id: order.id,
    status: order.status,
    payment_status: order.payment_status,
    paymentStatus: paid ? 'paid' : order.payment_status,
    created_at: order.created_at
  };
}


// Admin view of an order: camelCase fields + signed links to every document
function adminOrderView(o) {
  if (!o) return null;
  const link = (filename) => `/api/uploads/${encodeURIComponent(filename)}?t=${fileToken(filename)}`;
  const docs = [];
  const labels = DOC_LABELS_HE;
  const files = o.documents || {};
  if (files && typeof files === 'object' && !Array.isArray(files)) {
    for (const [type, list] of Object.entries(files)) {
      (Array.isArray(list) ? list : []).forEach((u, i) => {
        const filename = path.basename(String(u || '').split('?')[0]);
        if (filename && fs.existsSync(path.join(__dirname, 'uploads', filename))) {
          docs.push({ label: (labels[type] || type) + (list.length > 1 ? ` ${i + 1}` : ''), url: link(filename) });
        }
      });
    }
  }
  const apprName = `approval-${o.id}.pdf`;
  if (fs.existsSync(path.join(__dirname, 'uploads', apprName))) {
    docs.push({ label: 'אישור עירייה (נשלח ללקוח)', url: link(apprName) });
  }
  const commName = `committee-approval-${o.id}.pdf`;
  if (fs.existsSync(path.join(__dirname, 'uploads', commName))) {
    docs.push({ label: 'אישור ועדה (נשלח ללקוח)', url: link(commName) });
  }
  const poaName = `poa-${o.id}.pdf`;
  if (fs.existsSync(path.join(__dirname, 'uploads', poaName))) {
    docs.unshift({ label: 'ייפוי כוח חתום', url: link(poaName) });
  }
  const paid = o.payment_status === 'completed' || o.payment_status === 'paid';
  return {
    id: o.id,
    sellerName: o.seller_name || o.client_name || '',
    sellerId: o.seller_id || o.client_id_number || '',
    buyerName: o.buyer_name || '',
    buyerId: o.buyer_id || '',
    phone: o.client_phone || '',
    email: o.client_email || '',
    propertyAddress: o.property_address || '',
    municipality: o.municipality_code || '',
    block: o.block_number || '',
    parcel: o.parcel_number || '',
    transactionType: o.transaction_type || '',
    status: o.status,
    paymentStatus: paid ? 'paid' : (o.payment_status || 'pending'),
    amount: o.total_amount || SERVICE_PRICE,
    notes: o.notes || '',
    createdAt: o.created_at ? String(o.created_at).replace(' ', 'T') + (String(o.created_at).includes('Z') ? '' : 'Z') : null,
    signedAt: o.signed_at || null,
    attorneyCert: attorneyCert.getCert(o),
    documents: docs
  };
}

// Create required directories
const requiredDirs = [
  path.join(__dirname, 'uploads'),
  path.join(__dirname, 'data'),
  path.join(__dirname, 'public')
];

requiredDirs.forEach(dir => {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
});

// Setup process-level error handlers
monitoring.setupProcessErrorHandlers();

// Logging and monitoring middleware
app.use(requestLogger());
app.use(monitoring.monitoringMiddleware());

// Security middleware
app.set('trust proxy', 1); // behind the hosting provider's HTTPS proxy
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", "'unsafe-inline'", 'https://cdn.jsdelivr.net'],
      scriptSrcAttr: ["'unsafe-inline'"],
      styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
      fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
      imgSrc: ["'self'", 'data:', 'blob:'],
      connectSrc: ["'self'"],
      frameSrc: ["'self'"].concat((process.env.PAYMENT_FRAME_ORIGINS || 'https://direct.tranzila.com https://secure.cardcom.solutions').split(/\s+/).filter(Boolean)),
      objectSrc: ["'none'"],
      baseUri: ["'self'"],
      formAction: ["'self'"]
    }
  }
}));
// Preflight for the parcel-file relay from data.gov.il (see /api/admin/parcels/upload)
app.use((req, res, next) => {
  if (req.method === 'OPTIONS' && req.path === '/api/admin/parcels/upload' && req.headers.origin === 'https://data.gov.il') {
    res.set({ 'Access-Control-Allow-Origin': 'https://data.gov.il', 'Access-Control-Allow-Methods': 'POST', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Max-Age': '600' });
    return res.sendStatus(204);
  }
  next();
});
app.use(cors({ origin: process.env.CORS_ORIGIN ? process.env.CORS_ORIGIN.split(',').map(x => x.trim()) : false }));

// Body parser middleware
// Keep the raw body: Morning webhook signatures are computed over the exact bytes received
app.use(express.json({ limit: '5mb', verify: (req, res, buf) => { req.rawBody = buf; } }));
app.use(express.urlencoded({ limit: '5mb', extended: true }));

// Static files
app.use(express.static(path.join(__dirname, 'public')));

// Multer configuration for file uploads
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, path.join(__dirname, 'uploads'));
  },
  filename: (req, file, cb) => {
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
    cb(null, uniqueSuffix + path.extname(file.originalname));
  }
});

const upload = multer({
  storage,
  limits: { fileSize: 10 * 1024 * 1024 }, // 10MB per file
  fileFilter: (req, file, cb) => {
    // First pass by extension; the real type is checked from the file bytes after saving
    const ext = path.extname(file.originalname || '').toLowerCase();
    if (['.pdf', '.jpg', '.jpeg', '.png', '.heic', '.heif', '.doc', '.docx'].includes(ext)) cb(null, true);
    else cb(new Error('UNSUPPORTED_TYPE'));
  }
});

/** Real file type from its first bytes (never trust the client's mimetype or name). */
function sniffFileType(filepath) {
  const fd = fs.openSync(filepath, 'r');
  const b = Buffer.alloc(16);
  fs.readSync(fd, b, 0, 16, 0);
  fs.closeSync(fd);
  if (b.slice(0, 4).toString('latin1') === '%PDF') return 'pdf';
  if (b[0] === 0xFF && b[1] === 0xD8 && b[2] === 0xFF) return 'jpg';
  if (b.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]))) return 'png';
  if (b.slice(4, 8).toString('latin1') === 'ftyp' && /^(heic|heix|hevc|mif1|msf1|heim|heis)/.test(b.slice(8, 12).toString('latin1'))) return 'heic';
  if (b.slice(0, 4).equals(Buffer.from([0xD0, 0xCF, 0x11, 0xE0]))) return 'doc';
  if (b[0] === 0x50 && b[1] === 0x4B && b[2] === 0x03 && b[3] === 0x04) return 'docx';
  return null;
}

/** Keep only files this site uploaded and signed (blocks attaching other orders' files). */
// Document types the client can attach (6.12.2026: the seller's ID is required, the rest optional)
const DOC_TYPES = ['id', 'buyerId', 'contract', 'nesach', 'arnona', 'lease', 'txDocs', 'other'];
const DOC_LABELS_HE = { id: 'ת"ז מוכר', buyerId: 'ת"ז קונה', contract: 'חוזה', nesach: 'נסח', arnona: 'ארנונה', lease: 'חוזה שכירות', txDocs: 'מסמך עסקה', other: 'מסמך נוסף' };

function cleanUploadedFiles(files) {
  const out = Object.fromEntries(DOC_TYPES.map((t) => [t, []]));
  if (!files || typeof files !== 'object' || Array.isArray(files)) return out;
  for (const type of DOC_TYPES) {
    out[type] = [].concat(files[type] || []).filter((u) => {
      const str = String(u || '');
      const fname = decodeURIComponent(str.split('?')[0].split('/').pop() || '');
      const t = (str.split('?')[1] || '').split('&').map((kv) => kv.split('=')).find(([k]) => k === 't');
      return /^upl-[\w-]+\.(pdf|jpg|png|heic|doc|docx)$/.test(fname) && t && verifyFileToken(fname, t[1]);
    }).slice(0, 10).map((u) => {
      const fname = decodeURIComponent(String(u).split('?')[0].split('/').pop());
      return `/api/uploads/${encodeURIComponent(fname)}?t=${fileToken(fname)}`;
    });
  }
  return out;
}

// Rate limiting
const limiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 100, // limit each IP to 100 requests per windowMs
  message: 'Too many requests from this IP, please try again later.'
});

const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 50,
  skipSuccessfulRequests: true
});

app.use('/api/', limiter);
app.use('/api/orders', apiLimiter);

// ============ Helper Functions ============

/**
 * Initialize database on startup (async for sql.js)
 */
async function initializeDatabase() {
  try {
    await db.migrate();
    console.log('Database initialized successfully');
  } catch (err) {
    console.error('Failed to initialize database:', err);
    process.exit(1);
  }
}

/**
 * Generate unique order ID
 */
function generateOrderId() {
  return 'ORD-' + Date.now() + '-' + Math.random().toString(36).substr(2, 9).toUpperCase();
}

/**
 * Validate required fields in order
 */
/** Details still needed before the packet can go to the authority (order is accepted without them). */
function missingOrderDetails(b, municipality) {
  const has = (f) => b[f] != null && String(b[f]).trim() !== '';
  const labels = {
    municipality: 'רשות מקומית', transactionType: 'סוג עסקה', sellerId: 'ת"ז מייפה הכוח',
    sellerAddress: 'כתובת מייפה הכוח', buyerName: 'שם הקונה', buyerId: 'ת"ז הקונה',
    phone: 'טלפון', email: 'דוא"ל', propertyAddress: 'כתובת הנכס', block: 'גוש', parcel: 'חלקה'
  };
  const out = [];
  for (const f of Object.keys(labels)) {
    if (f === 'municipality') { if (!municipality || !municipality.name) out.push(labels[f]); continue; }
    if (!has(f)) out.push(labels[f]);
  }
  const files = b.files || {};
  if (!files.contract || !files.contract.length) out.push('חוזה מכר');
  if (!files.id || !files.id.length) out.push('צילום ת"ז');
  return out;
}

function validateOrderData(data) {
  // Minimum to open an order (Dror, 6.12.2026): a name, a phone or an email,
  // and a property address or block and parcel. Everything else can follow later.
  const has = (f) => data[f] != null && String(data[f]).trim() !== '';
  const errors = [];
  if (!has('sellerName')) errors.push('Missing required field: sellerName');
  if (!has('phone') && !has('email')) errors.push('Missing required field: phone or email');
  if (!has('propertyAddress') && !(has('block') && has('parcel'))) errors.push('Missing required field: propertyAddress or block and parcel');

  // Validate email format
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  if (data.email && !emailRegex.test(data.email)) {
    errors.push('Invalid email format');
  }

  // Validate phone format (basic Israeli format)
  // Israeli phone: mobile (10 digits) or landline (9 digits), with or without +972
  if (has('phone')) {
    const d = String(data.phone).replace(/\D/g, '').replace(/^972/, '0');
    if (!/^0[2-9]\d{7,8}$/.test(d)) errors.push('Invalid phone format');
  }

  return errors;
}

/**
 * Check admin authorization
 */
/**
 * A real handwritten signature, not a tap or a blank canvas (QA 6.12).
 * Counts drawn pixels and the width they span.
 */
function signatureLooksReal(dataUrl) {
  return new Promise((resolve) => {
    try {
      const PNG = require('png-js');
      const png = new PNG(Buffer.from(String(dataUrl).split(',')[1] || '', 'base64'));
      png.decode((px) => {
        let ink = 0, minX = Infinity, maxX = -1;
        for (let i = 3, p = 0; i < px.length; i += 4, p++) {
          if (px[i] > 0) {
            ink++;
            const x = p % png.width;
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
          }
        }
        const area = png.width * png.height || 1;
        resolve(ink / area >= 0.0015 && (maxX - minX) >= png.width * 0.1);
      });
    } catch (e) {
      resolve(false);
    }
  });
}

// Public, non-secret settings for the browser (the GovMap token is bound to this domain)
app.get('/api/public-config', (req, res) => {
  res.json({ govmapToken: process.env.GOVMAP_TOKEN || null, paymentMode: PAYMENT_MODE, price: PAYMENT_MODE === 'free' ? 0 : SERVICE_PRICE });
});

/*
 * Block/parcel completion from the Survey of Israel open parcels layer
 * (data.gov.il, open licence). No GovMap key needed. Address search uses
 * Nominatim (OSM) or Google when GOOGLE_GEOCODING_KEY is set.
 */
const parcels = require('./parcels');
const geocoder = require('./parcels/geocode');
const parcelBuilder = require('./parcels/build');
const parcelBuild = { running: false, startedAt: null, finishedAt: null, log: [], error: null };
const geoLimiter = rateLimit({ windowMs: 60 * 1000, max: 30 });

function sameTown(a, b) {
  const n = (s) => geocoder.norm(s).replace(/^(עיריית|עירית|מועצה מקומית|מועצה אזורית|מ\.?א\.?|מ\.?מ\.?)\s*/, '').replace(/[־\s]+/g, ' ').replace(/יי/g, 'י').replace(/וו/g, 'ו');
  const x = n(a), y = n(b);
  return !!x && !!y && (x === y || x.includes(y) || y.includes(x));
}

function loadParcels() {
  try {
    const s = parcels.load();
    if (s && s.ready) logger.info('Parcel index loaded', { count: s.count, builtAt: s.builtAt });
  } catch (e) { logger.error('Parcel index failed to load', { error: e.message }); }
}

function startParcelBuild(source, onDone) {
  if (parcelBuild.running) return false;
  Object.assign(parcelBuild, { running: true, startedAt: new Date().toISOString(), finishedAt: null, log: [], error: null });
  const log = (m) => { parcelBuild.log.push(`${new Date().toISOString().slice(11, 19)} ${m}`); if (parcelBuild.log.length > 60) parcelBuild.log.shift(); };
  parcelBuilder.build(source || parcelBuilder.DEFAULT_SOURCE, parcels.DIR, log)
    .then(() => { parcels.close(); loadParcels(); log('המאגר נטען ופעיל'); })
    .catch((e) => { parcelBuild.error = e.message; log('שגיאה: ' + e.message); logger.error('Parcel build failed', { error: e.message }); })
    .then(() => { parcelBuild.running = false; parcelBuild.finishedAt = new Date().toISOString(); if (onDone) onDone(); });
  return true;
}

app.get('/api/geo/status', (req, res) => {
  res.json({ parcels: parcels.status(), geocoder: process.env.GOOGLE_GEOCODING_KEY ? 'google+osm' : 'osm' });
});

// Block + parcel -> locality, authority and an approximate street address
app.get('/api/geo/by-parcel', geoLimiter, async (req, res) => {
  const st = parcels.status();
  if (!st.ready) return res.json({ found: false, reason: 'not_ready' });
  const gush = String(req.query.gush || '').replace(/\D/g, '');
  const helka = String(req.query.helka || '').split(/[\/\\\-\s]/)[0].replace(/\D/g, '');
  if (!gush || !helka) return res.status(400).json({ found: false, reason: 'bad_input' });
  const rows = parcels.byParcel(gush, helka) || [];
  if (!rows.length) return res.json({ found: false, reason: 'no_parcel' });
  const p = rows[0];
  let address = null;
  if (p.point && req.query.address !== '0') {
    const r = await geocoder.reverse(p.point.lat, p.point.lon);
    if (r && r.street) address = { street: r.street, number: r.number, city: p.locality || r.city, approx: true };
  }
  res.json({ found: true, gush: p.gush, helka: p.helka, locality: p.locality, authority: p.authority, legalArea: p.legalArea, multiple: rows.length > 1, address, attribution: st.attribution });
});

// Street address -> block + parcel (only when the address resolves to a building)
app.get('/api/geo/by-address', geoLimiter, async (req, res) => {
  const st = parcels.status();
  if (!st.ready) return res.json({ found: false, reason: 'not_ready' });
  const a = geocoder.parseAddress(String(req.query.address || '').slice(0, 200), String(req.query.city || '').slice(0, 80));
  if (req.query.street) a.street = String(req.query.street).slice(0, 80);
  if (req.query.number) a.number = String(req.query.number).replace(/\D/g, '').slice(0, 5);
  if (!a.street || !a.number || !a.city) return res.json({ found: false, reason: 'incomplete_address' });
  const g = await geocoder.geocode(a);
  if (!g) return res.json({ found: false, reason: 'address_not_found' });
  if (g.precision === 'street') return res.json({ found: false, reason: 'house_not_found' });
  const p = parcels.byPoint(g.lat, g.lon);
  if (!p) return res.json({ found: false, reason: 'no_parcel' });
  if (!sameTown(p.locality, a.city) && !sameTown(p.authority, a.city)) {
    return res.json({ found: false, reason: 'town_mismatch' });
  }
  res.json({ found: true, gush: p.gush, helka: p.helka, locality: p.locality, authority: p.authority, precision: g.precision, provider: g.provider, attribution: st.attribution });
});

app.get('/api/admin/parcels', (req, res) => {
  if (!isAdmin(req)) return res.status(403).json({ success: false, error: 'Admin access required' });
  res.json({ success: true, data: { index: parcels.status(), build: parcelBuild } });
});

/*
 * data.gov.il blocks requests from cloud servers, so the admin's browser can
 * fetch the zip and pass it on here in pieces. The file is kept only until
 * the index is built.
 */
const PARCEL_ZIP = path.join(path.dirname(parcels.DIR), 'parcels-source.zip');
// A short-lived upload token lets a data.gov.il page (where the browser may
// read the file) send it here without the admin password
const parcelUpload = { token: null, expires: 0 };
const UPLOAD_ORIGIN = 'https://data.gov.il';
app.post('/api/admin/parcels/upload-token', (req, res) => {
  if (!isAdmin(req)) return res.status(403).json({ success: false, error: 'Admin access required' });
  parcelUpload.token = crypto.randomBytes(24).toString('hex');
  parcelUpload.expires = Date.now() + 2 * 60 * 60 * 1000;
  res.json({ success: true, token: parcelUpload.token, expires: new Date(parcelUpload.expires).toISOString() });
});
function uploadAllowed(req) {
  if (isAdmin(req)) return true;
  const t = String(req.query.token || '');
  return !!parcelUpload.token && Date.now() < parcelUpload.expires && t.length === parcelUpload.token.length &&
    crypto.timingSafeEqual(Buffer.from(t), Buffer.from(parcelUpload.token));
}
app.post('/api/admin/parcels/upload', (req, res, next) => {
  if (req.headers.origin === UPLOAD_ORIGIN) res.set('Access-Control-Allow-Origin', UPLOAD_ORIGIN);
  if (!uploadAllowed(req)) return res.status(403).json({ success: false, error: 'Admin access required' });
  next();
}, express.raw({ type: 'application/octet-stream', limit: '20mb' }), (req, res) => {
  if (parcelBuild.running) return res.status(409).json({ success: false, error: 'בנייה רצה כרגע' });
  const offset = parseInt(req.query.offset, 10);
  const total = parseInt(req.query.total, 10);
  const body = req.body;
  if (!Buffer.isBuffer(body) || !body.length || !(offset >= 0) || !(total > 0) || total > 2e9 || offset + body.length > total) {
    return res.status(400).json({ success: false, error: 'חלק לא תקין' });
  }
  try {
    fs.mkdirSync(path.dirname(PARCEL_ZIP), { recursive: true });
    if (offset === 0) fs.writeFileSync(PARCEL_ZIP, Buffer.alloc(0));
    const fd = fs.openSync(PARCEL_ZIP, 'r+');
    try { fs.writeSync(fd, body, 0, body.length, offset); } finally { fs.closeSync(fd); }
    res.json({ success: true, received: offset + body.length, size: fs.statSync(PARCEL_ZIP).size });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

app.post('/api/admin/parcels/rebuild', (req, res) => {
  if (!isAdmin(req)) return res.status(403).json({ success: false, error: 'Admin access required' });
  if (req.body && req.body.uploaded === true) {
    if (!fs.existsSync(PARCEL_ZIP)) return res.status(400).json({ success: false, error: 'לא הועלה קובץ' });
    const started = startParcelBuild(PARCEL_ZIP, () => { try { fs.unlinkSync(PARCEL_ZIP); } catch (e) { /* ignore */ } });
    return res.json({ success: true, started, build: parcelBuild });
  }
  const src = req.body && req.body.source;
  if (src && !/^https:\/\/(e\.)?data\.gov\.il\//.test(src)) return res.status(400).json({ success: false, error: 'מקור לא מורשה' });
  const started = startParcelBuild(src);
  res.json({ success: true, started, build: parcelBuild });
});

function isAdmin(req) {
  const expected = process.env.ADMIN_PASSWORD;
  const given = req.headers['x-admin-password'];
  if (!expected || !given || typeof given !== 'string') return false;
  const a = crypto.createHash('sha256').update(given).digest();
  const b = crypto.createHash('sha256').update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}

// ============ API Endpoints ============

// Health check endpoint with detailed monitoring
app.get('/health', (req, res) => {
  try {
    const health = monitoring.healthCheck();
    const statusCode = health.status === 'error' ? 503 : 200;
    // Public view: status only. Order counts and internals are for the admin.
    if (!isAdmin(req)) return res.status(statusCode).json({ status: health.status, timestamp: health.timestamp || new Date().toISOString() });
    res.status(statusCode).json(health);
  } catch (err) {
    logger.error('Health check failed', { error: err.message });
    res.status(503).json({
      status: 'error',
      timestamp: new Date().toISOString(),
      error: err.message
    });
  }
});

// Metrics endpoint (admin only)
app.get('/api/admin/metrics', (req, res) => {
  try {
    if (!isAdmin(req)) {
      return res.status(403).json({
        success: false,
        error: 'Admin access required'
      });
    }

    const metrics = monitoring.getMetrics();
    res.json({
      success: true,
      data: metrics
    });
  } catch (err) {
    logger.error('Metrics endpoint error', { error: err.message });
    res.status(500).json({ success: false, error: 'Failed to fetch metrics' });
  }
});

// ============ Municipalities Endpoints ============

/**
 * GET /api/municipalities
 * List all municipalities with optional search
 */
app.get('/api/municipalities', (req, res) => {
  try {
    const { search } = req.query;

    // Real directory of all 256 local authorities (authorities.json)
    const result = authorityDispatch.listAuthorities(search);

    res.json({
      success: true,
      data: result,
      count: result.length
    });
  } catch (err) {
    console.error('Error fetching municipalities:', err);
    res.status(500).json({ success: false, error: 'Failed to fetch municipalities' });
  }
});

/**
 * GET /api/municipalities/:id
 * Get municipality by ID
 */
app.get('/api/municipalities/:id', (req, res) => {
  try {
    const municipality = getMunicipalityById(req.params.id);

    if (!municipality) {
      return res.status(404).json({ success: false, error: 'Municipality not found' });
    }

    res.json({ success: true, data: municipality });
  } catch (err) {
    console.error('Error fetching municipality:', err);
    res.status(500).json({ success: false, error: 'Failed to fetch municipality' });
  }
});

// ============ Orders Endpoints ============

/**
 * POST /api/orders
 * Create new order
 */
app.post('/api/orders', async (req, res) => {
  try {
    // Validate input
    const errors = validateOrderData(req.body);
    if (!cleanUploadedFiles(req.body.files).id.length) errors.push('Missing required document: id');
    if (errors.length > 0) {
      return res.status(400).json({
        success: false,
        error: 'Validation failed',
        details: errors,
        message: errors.map((e) => ({
          'Missing required field: sellerName': 'יש למלא את שם המוכר',
          'Missing required field: phone or email': 'יש למלא טלפון או דוא"ל',
          'Missing required field: propertyAddress or block and parcel': 'יש למלא כתובת נכס, או גוש וחלקה',
          'Invalid email format': 'כתובת הדוא"ל אינה תקינה',
          'Invalid phone format': 'מספר הטלפון אינו תקין',
          'Missing required document: id': 'יש לצרף צילום תעודת זהות של המוכר'
        })[e] || e).join('. ')
      });
    }

    // A signed power of attorney is a precondition for opening an order
    const sig = req.body.signatureData;
    const consents = req.body.consents || {};
    if (consents.terms !== true || consents.ownerImmediateStart !== true) {
      return res.status(400).json({
        success: false,
        error: 'Consent required',
        message: 'יש לאשר את תנאי השימוש, מדיניות הפרטיות ומדיניות הביטולים, ואת ההצהרה על בעלות והתחלת טיפול מיידית'
      });
    }
    if (req.body.termsAccepted !== true || typeof sig !== 'string' ||
        !/^data:image\/png;base64,/.test(sig) || sig.length < 1500 || sig.length > 1500000) {
      return res.status(400).json({
        success: false,
        error: 'Signature required',
        message: 'יש לאשר את תנאי השימוש ולחתום על ייפוי הכוח לפני פתיחת ההזמנה'
      });
    }
    if (!(await signatureLooksReal(sig))) {
      return res.status(400).json({
        success: false,
        error: 'Signature too short',
        message: 'החתימה קצרה מדי. יש לחתום בחתימה מלאה בתיבת החתימה'
      });
    }
    const signedAt = new Date().toISOString();
    const questionnaire = cleanQuestionnaire(req.body.questionnaire);
    const coOwners = cleanCoOwners(req.body.coOwners);
    if (coOwners.length) questionnaire.coOwners = coOwners;
    const sellerAddress = String(req.body.sellerAddress || '').trim().slice(0, 200);
    const cleanPhone = String(req.body.phone || '').replace(/\D/g, '');

    // Resolve the authority only against the real directory (authorities.json).
    // The client sends the authority name; numeric ids are directory positions only.
    let municipality = authorityDispatch.resolveAuthority(req.body.municipalityName || req.body.municipality);
    // Municipality is optional at order time; the office completes it later
    if (!municipality) {
      municipality = { name: '' };
    }
    const cleanFiles = cleanUploadedFiles(req.body.files);
    const missingDetails = missingOrderDetails({ ...req.body, files: cleanFiles }, municipality);

    // Create new order
    const orderId = generateOrderId();
    const newOrder = db.createOrder({
      id: orderId,
      client_name: req.body.sellerName,
      client_email: req.body.email,
      client_phone: cleanPhone,
      client_id_number: req.body.sellerId,
      property_address: req.body.propertyAddress,
      parcel_number: req.body.parcel,
      block_number: req.body.block,
      municipality_code: municipality.name || String(req.body.municipality || ''),
      status: 'new',
      payment_status: 'pending',
      notes: [req.body.sellerAddress ? `כתובת מייפה הכוח: ${String(req.body.sellerAddress).slice(0, 200)}` : '', req.body.notes || ''].filter(Boolean).join(' | '),
      seller_name: req.body.sellerName,
      seller_id: req.body.sellerId,
      buyer_name: req.body.buyerName,
      buyer_id: req.body.buyerId,
      transaction_type: req.body.transactionType,
      signature_data: sig,
      terms_accepted: true,
      signed_at: signedAt,
      documents: cleanFiles
    });

    // Log audit entry
    db.logAudit(orderId, 'order_created', {
      client_email: req.body.email,
      municipality: req.body.municipality
    });
    // Evidence trail for each consent: time, IP and the exact wording approved
    const consentBase = { at: signedAt, ip: req.ip, userAgent: req.headers['user-agent'] || '' };
    db.logAudit(orderId, 'consent_terms', Object.assign({ text: CONSENT_TEXTS.terms, version: CONSENT_VERSION }, consentBase));
    db.logAudit(orderId, 'consent_owner_immediate_start', Object.assign({ text: CONSENT_TEXTS.ownerImmediateStart, version: CONSENT_VERSION }, consentBase));
    db.logAudit(orderId, consents.marketing === true ? 'consent_marketing_given' : 'consent_marketing_declined',
      Object.assign({ text: CONSENT_TEXTS.marketing, version: CONSENT_VERSION, channels: ['email', 'sms', 'whatsapp'] }, consentBase));
    // Evidence trail for the electronic signature
    db.logAudit(orderId, 'poa_signed', {
      signedAt,
      ip: req.ip,
      userAgent: req.headers['user-agent'] || '',
      signatureSha256: crypto.createHash('sha256').update(sig).digest('hex')
    });
    try { db.updateOrder(orderId, { total_amount: SERVICE_PRICE }); } catch (e) { /* column may not exist on old DBs */ }
    try {
      db.updateOrder(orderId, { seller_address: sellerAddress, sub_parcel: questionnaire.subParcel || null, questionnaire: JSON.stringify(questionnaire) });
    } catch (e) { console.error('Failed to store questionnaire:', e.message); }
    if (coOwners.length) {
      db.logAudit(orderId, 'co_owners_listed', { count: coOwners.length, names: coOwners.map(o => o.name) });
      try {
        const cur = db.getOrderById(orderId);
        db.updateOrder(orderId, { notes: [cur && cur.notes, `בעלים נוספים שטרם חתמו: ${coOwners.map(o => o.name).join(', ')}`].filter(Boolean).join(' | ') });
      } catch (e) { /* non-blocking */ }
    }
    if (missingDetails.length) {
      db.logAudit(orderId, 'details_missing', { fields: missingDetails });
      try {
        const cur = db.getOrderById(orderId);
        db.updateOrder(orderId, { notes: [cur && cur.notes, `חסרים פרטים: ${missingDetails.join(', ')}`].filter(Boolean).join(' | ') });
      } catch (e) { /* non-blocking */ }
    }

    // Generate POA PDF automatically (with digital signature if available)
    try {
      const poaPath = path.join(__dirname, 'uploads', `poa-${orderId}.pdf`);
      await generatePOAToFile({
        orderId,
        sellerAddress,
        subParcel: questionnaire.subParcel,
        municipality: municipality.name || req.body.municipality || '',
        sellerName: req.body.sellerName,
        sellerId: req.body.sellerId,
        buyerName: req.body.buyerName,
        buyerId: req.body.buyerId,
        block: req.body.block,
        parcel: req.body.parcel,
        propertyAddress: req.body.propertyAddress,
        transactionType: req.body.transactionType,
        phone: cleanPhone,
        planningCommittee: (municipality.committee && municipality.committee.name) || municipality.planningCommittee,
        signIp: req.ip,
        signatureData: sig,
        signedAt
      }, poaPath);
      console.log(`POA generated for order ${orderId}: ${poaPath}`);
      if (attorneyCert.mode() === 'auto' && attorneyCert.getAssets().signature) {
        try {
          await attorneyCert.certifyOrder(orderId, { form: 'מרשי', approvedBy: 'auto', extra: { planningCommittee: (municipality.committee && municipality.committee.name) || municipality.planningCommittee } });
        } catch (e) { console.error('Auto certification failed:', e.message); }
      }
    } catch (poaErr) {
      console.error('Failed to generate POA:', poaErr.message);
      // Non-blocking: order still created even if POA generation fails
    }

    console.log('New order created:', orderId);

    // Trigger pipeline for the new order (async, non-blocking)
    try {
      startPipeline(orderId).catch(err => {
        console.error('Error starting pipeline for order:', orderId, err);
      });
    } catch (pipelineErr) {
      console.warn('Failed to start pipeline:', pipelineErr.message);
      // Non-blocking: order still created even if pipeline start fails
    }

    // New lead -> office mailbox, with the signed POA and the client's files attached
    {
      const val = (v) => (v == null || String(v).trim() === '' ? '-' : String(v).trim());
      const uploadsDir = path.join(__dirname, 'uploads');
      const docLabel = Object.fromEntries(Object.entries(DOC_LABELS_HE).map(([k, v]) => [k, v.replace(/[\s"]/g, '-')]));
      const attachments = [{ filename: `ייפוי-כוח-חתום-${orderId}.pdf`, path: path.join(uploadsDir, `poa-${orderId}.pdf`) }];
      for (const [type, list] of Object.entries(cleanFiles)) {
        list.forEach((u, i) => {
          const fname = decodeURIComponent(String(u).split('?')[0].split('/').pop());
          attachments.push({ filename: `${docLabel[type] || type}-${i + 1}${path.extname(fname)}`, path: path.join(uploadsDir, fname) });
        });
      }
      notifyOffice(
        `ליד חדש באישורטאבו: ${val(req.body.sellerName)} | ${val(municipality.name || req.body.municipality)} | ${orderId}`,
        [
          'התקבלה הזמנה חדשה באתר, וייפוי הכוח החתום מצורף.',
          attorneyCert.mode() === 'manual' ? 'ייפוי הכוח ממתין לאישור החתימה שלך (כפתור "אישור חתימת עו\"ד" בהזמנה במסך הניהול). המשלוח לרשות ייצא רק אחרי האישור.' : '',
          missingDetails.length ? `\nחסרים פרטים להשלמה: ${missingDetails.join(', ')}` : '',
          '',
          `מספר הזמנה: ${orderId}`,
          `שם: ${val(req.body.sellerName)}`,
          `ת.ז.: ${val(req.body.sellerId)}`,
          `טלפון: ${val(cleanPhone)}`,
          `דוא"ל: ${val(req.body.email)}`,
          `רשות: ${val(municipality.name || req.body.municipality)}`,
          `נכס: ${val(req.body.propertyAddress)}`,
          `גוש: ${val(req.body.block)}  חלקה: ${val(req.body.parcel)}${req.body.subParcel ? `  תת חלקה: ${req.body.subParcel}` : ''}`,
          `קונה: ${val(req.body.buyerName)}`,
          `סכום: ${SERVICE_PRICE} ש"ח כולל מע"מ (מצב תשלום: ממתין)`,
          `קבצים מצורפים: ${attachments.length}`,
          '',
          `לניהול ההזמנה: ${(process.env.BASE_URL || 'https://www.ishurtabu.co.il')}/admin`
        ].join('\n'),
        attachments
      );
    }

    res.status(201).json({
      success: true,
      message: 'Order created successfully',
      data: { id: newOrder.id, status: newOrder.status, payment_status: newOrder.payment_status, amount: SERVICE_PRICE }
    });
  } catch (err) {
    console.error('Error creating order:', err);
    res.status(500).json({
      success: false,
      error: 'Failed to create order',
      message: err.message
    });
  }
});

/**
 * GET /api/orders/:id
 * Get order by ID
 */
app.get('/api/orders/:id', (req, res) => {
  try {
    const order = db.getOrderById(req.params.id);

    if (!order) {
      return res.status(404).json({
        success: false,
        error: 'Order not found'
      });
    }

    res.json({ success: true, data: isAdmin(req) ? order : publicOrderView(order) });
  } catch (err) {
    console.error('Error fetching order:', err);
    res.status(500).json({ success: false, error: 'Failed to fetch order' });
  }
});

/**
 * GET /api/orders?phone=XXX
 * Get orders by phone number or list all (with admin check)
 */
app.get('/api/orders', (req, res) => {
  try {
    const { phone } = req.query;

    if (phone && !isAdmin(req)) {
      // A phone number alone must never reveal orders (QA 6.12). Clients track with order id + phone.
      return res.status(403).json({ success: false, error: 'Order id required', message: 'למעקב יש להזין מספר הזמנה וטלפון בעמוד מעקב הזמנה' });
    }
    if (phone) {
      // Search by phone (admin only)
      const digits = String(phone).replace(/\D/g, '');
      if (digits.length < 9) {
        return res.status(400).json({ success: false, error: 'Full phone number required', message: 'יש להזין מספר טלפון מלא' });
      }
      const found = db.getOrdersByPhone(digits);
      const filtered = isAdmin(req) ? found : found.map(publicOrderView);
      return res.json({
        success: true,
        data: filtered,
        count: filtered.length
      });
    }

    // If no phone query and not admin, return error
    if (!isAdmin(req)) {
      return res.status(403).json({
        success: false,
        error: 'Admin access required to list all orders'
      });
    }

    // Admin: return all orders with pagination
    const page = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 20;

    const result = db.getAllOrders(page, limit);

    res.json({
      success: true,
      data: result.data,
      pagination: result.pagination
    });
  } catch (err) {
    console.error('Error fetching orders:', err);
    res.status(500).json({ success: false, error: 'Failed to fetch orders' });
  }
});

/**
 * PUT /api/orders/:id/status
 * Update order status (admin only)
 */
app.put('/api/orders/:id/status', (req, res) => {
  try {
    if (!isAdmin(req)) {
      return res.status(403).json({
        success: false,
        error: 'Admin access required'
      });
    }

    const { status, notes } = req.body;
    const validStatuses = ['new', 'paid', 'processing', 'submitted', 'completed', 'failed', 'rejected', 'cancelled', 'cancel_requested'];

    if (!status || !validStatuses.includes(status)) {
      return res.status(400).json({
        success: false,
        error: `Invalid status. Must be one of: ${validStatuses.join(', ')}`
      });
    }

    const order = db.getOrderById(req.params.id);
    if (!order) {
      return res.status(404).json({
        success: false,
        error: 'Order not found'
      });
    }

    const updatedOrder = db.updateOrderStatus(req.params.id, status, notes);
    // The office filed it by hand: tell the client once (cancellation policy 2.2)
    if (status === 'submitted' && order.status !== 'submitted') require('./submission-notice').send(req.params.id).catch(() => {});

    // Log audit entry
    db.logAudit(req.params.id, 'status_changed', {
      oldStatus: order.status,
      newStatus: status,
      notes: notes
    });

    res.json({
      success: true,
      message: 'Order status updated',
      data: updatedOrder
    });
  } catch (err) {
    console.error('Error updating order status:', err);
    res.status(500).json({
      success: false,
      error: 'Failed to update order status'
    });
  }
});

// ============ File Upload Endpoints ============

/**
 * POST /api/upload
 * Upload documents
 */
app.post('/api/upload', (req, res) => {
  upload.single('file')(req, res, (uploadErr) => {
    if (uploadErr) {
      const tooBig = uploadErr.code === 'LIMIT_FILE_SIZE';
      return res.status(400).json({
        success: false,
        error: tooBig ? 'File too large' : 'Unsupported file type',
        message: tooBig ? 'הקובץ גדול מ-10MB' : 'סוג הקובץ אינו נתמך. אפשר להעלות PDF, תמונה (JPG, PNG, HEIC) או Word'
      });
    }
    try {
      if (!req.file) {
        return res.status(400).json({ success: false, error: 'No file uploaded', message: 'לא נבחר קובץ' });
      }
      const kind = sniffFileType(req.file.path);
      if (!kind) {
        try { fs.unlinkSync(req.file.path); } catch (e) { /* ignore */ }
        return res.status(400).json({
          success: false,
          error: 'Unsupported file type',
          message: 'הקובץ אינו PDF, תמונה או מסמך Word תקין'
        });
      }
      const safeName = `upl-${Date.now()}-${crypto.randomBytes(6).toString('hex')}.${kind}`;
      fs.renameSync(req.file.path, path.join(path.dirname(req.file.path), safeName));
      const url = `/api/uploads/${safeName}?t=${fileToken(safeName)}`;

      res.status(201).json({
        success: true,
        message: 'File uploaded successfully',
        data: {
          filename: safeName,
          originalName: req.file.originalname,
          size: req.file.size,
          type: kind,
          uploadedAt: new Date().toISOString(),
          url
        }
      });
    } catch (err) {
      console.error('Error uploading file:', err);
      res.status(500).json({ success: false, error: 'Failed to upload file', message: 'שגיאה בהעלאת הקובץ, נסו שוב' });
    }
  });
});

/**
 * POST /api/payment/receipt
 * Generate payment receipt PDF
 */
app.post('/api/payment/receipt', async (req, res) => {
  // Admin only: this endpoint renders order details into a PDF (QA 6.12)
  if (!isAdmin(req)) return res.status(403).json({ success: false, error: 'Admin access required' });
  try {
    let { orderId, amount, customerName, customerEmail, customerPhone, subtotal, serviceFee, vat } = req.body;

    if (!orderId) {
      return res.status(400).json({
        success: false,
        error: 'orderId is required'
      });
    }

    // Fill missing details from the order and its payment record
    const order = db.getOrderById(orderId);
    if (order) {
      customerName = customerName || order.client_name;
      customerEmail = customerEmail || order.client_email;
      customerPhone = customerPhone || order.client_phone;
      if (!amount) {
        const payments = db.getPaymentsByOrderId(orderId) || [];
        const paid = payments.find(p => p.status === 'completed');
        amount = paid ? paid.amount : order.total_amount;
      }
    }

    if (!amount) {
      return res.status(400).json({
        success: false,
        error: 'amount is required (no completed payment found for this order)'
      });
    }

    // Generate receipt PDF
    const pdfBuffer = await generatePaymentReceiptPDF({
      orderId,
      amount,
      customerName: customerName || 'N/A',
      customerEmail: customerEmail || 'N/A',
      customerPhone: customerPhone || 'N/A',
      subtotal: subtotal || 0,
      serviceFee: serviceFee || 350,
      vat: vat || 0
    });

    // Send as downloadable PDF
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="receipt-${orderId}.pdf"`,
      'Content-Length': pdfBuffer.length
    });
    res.send(pdfBuffer);
  } catch (err) {
    console.error('Error generating payment receipt:', err);
    res.status(500).json({
      success: false,
      error: 'Failed to generate payment receipt'
    });
  }
});

/**
 * GET /api/uploads/:filename
 * Serve uploaded files
 */
app.get('/api/uploads/:filename', (req, res) => {
  try {
    const filename = req.params.filename;
    // Security: prevent directory traversal
    if (filename.includes('..') || filename.includes('/')) {
      return res.status(400).json({
        success: false,
        error: 'Invalid filename'
      });
    }

    if (!isAdmin(req) && !verifyFileToken(filename, req.query.t)) {
      return res.status(403).json({ success: false, error: 'Access denied' });
    }

    const filepath = path.join(__dirname, 'uploads', filename);

    if (!fs.existsSync(filepath)) {
      return res.status(404).json({
        success: false,
        error: 'File not found'
      });
    }

    res.download(filepath);
  } catch (err) {
    console.error('Error serving file:', err);
    res.status(500).json({
      success: false,
      error: 'Failed to serve file'
    });
  }
});

// ============ POA Endpoints ============

/**
 * POST /api/poa/generate
 * Generate POA PDF from order data
 */
app.post('/api/poa/generate', (req, res) => {
  try {
    if (!isAdmin(req)) {
      return res.status(403).json({ success: false, error: 'Admin access required' });
    }
    const { orderId } = req.body;

    if (!orderId) {
      return res.status(400).json({
        success: false,
        error: 'orderId is required'
      });
    }

    // Load order
    const order = db.getOrderById(orderId);

    if (!order) {
      return res.status(404).json({
        success: false,
        error: 'Order not found'
      });
    }

    // Generate POA (map DB snake_case row to POA generator fields)
    const poaPath = path.join(__dirname, 'uploads', `POA-${orderId}.pdf`);
    generatePOAToFile({
      orderId: order.id,
      sellerName: order.seller_name || order.client_name,
      sellerId: order.seller_id || order.client_id_number,
      buyerName: order.buyer_name,
      buyerId: order.buyer_id,
      municipality: order.municipality_code,
      block: order.block_number,
      parcel: order.parcel_number,
      propertyAddress: order.property_address,
      phone: order.client_phone,
      email: order.client_email,
      signatureData: order.signature_data,
      signedAt: order.signed_at,
      sellerAddress: order.seller_address || ((order.notes || '').match(/כתובת מייפה הכוח: ([^|]*)/) || [])[1]?.trim(),
      subParcel: order.sub_parcel || undefined,
      signIp: ((db.getAuditLog(order.id, 200) || []).find(a => a.action === 'poa_signed') || {}).details?.ip
    }, poaPath).catch(err => {
      console.error('POA generation failed for order', orderId, err.message);
    });

    const downloadUrl = `${process.env.BASE_URL || 'http://localhost:' + PORT}/api/uploads/POA-${orderId}.pdf`;

    res.json({
      success: true,
      message: 'POA generated successfully',
      data: {
        filename: `POA-${orderId}.pdf`,
        downloadUrl
      }
    });
  } catch (err) {
    console.error('Error generating POA:', err);
    res.status(500).json({
      success: false,
      error: 'Failed to generate POA',
      message: err.message
    });
  }
});

/**
 * POST /api/poa/received
 * Mark a signed POA as received (manual/admin flow) and resume the pipeline
 */
app.post('/api/poa/received', (req, res) => {
  try {
    if (!isAdmin(req)) {
      return res.status(403).json({ success: false, error: 'Admin access required' });
    }
    const { orderId } = req.body;
    if (!orderId) {
      return res.status(400).json({ success: false, error: 'orderId is required' });
    }
    const order = db.getOrderById(orderId);
    if (!order) {
      return res.status(404).json({ success: false, error: 'Order not found' });
    }
    const success = markPOAAsReceived(orderId);
    db.logAudit(orderId, 'poa_received', { via: 'manual' });

    // Resume pipeline (submission step)
    if (success) {
      startPipeline(orderId).catch(err => {
        console.error('Pipeline start error after POA received:', orderId, err);
      });
    }
    res.json({ success, message: 'POA marked as received' });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// ============ Payment Endpoints ============

/**
 * POST /api/payment/create-page
 * Create a hosted payment page (Tranzila iframe URL)
 * This is the primary payment flow - card details never touch our server
 */
app.post('/api/payment/create-page', async (req, res) => {
  try {
    const { orderId, customerEmail, customerName, customerPhone } = req.body;
    const amount = PAYMENT_MODE === 'free' ? 0 : SERVICE_PRICE; // never trust an amount sent by the browser

    if (!orderId || (!amount && PAYMENT_MODE !== 'free')) {
      return res.status(400).json({
        success: false,
        error: 'orderId and amount are required'
      });
    }

    // Verify order exists
    const order = db.getOrderById(orderId);
    if (!order) {
      return res.status(404).json({
        success: false,
        error: 'Order not found'
      });
    }

    // Launch period: the service is free. Mark the order paid at 0 and let it continue to the authority.
    if (PAYMENT_MODE === 'free') {
      if (order.payment_status !== 'completed' && order.payment_status !== 'paid') {
        if (['cancelled', 'cancel_requested'].includes(order.status)) {
          return res.status(409).json({ success: false, error: 'ההזמנה בוטלה' });
        }
        db.updateOrder(orderId, { payment_status: 'completed', total_amount: 0, status: order.status === 'new' ? 'paid' : order.status });
        db.logAudit(orderId, 'payment_waived_launch', { amount: 0, listPrice: SERVICE_PRICE });
        startPipeline(orderId).catch(err => console.error('Pipeline start error after free launch:', orderId, err));
      }
      return res.json({ success: true, data: { mode: 'free', amount: 0 } });
    }

    // No online gateway connected yet: the office sends a secure payment link
    if (PAYMENT_MODE === 'manual' || PAYMENT_MODE === 'none') {
      db.logAudit(orderId, 'payment_link_pending', { amount });
      return res.json({ success: true, data: { mode: 'manual', amount } });
    }

    const baseUrl = process.env.BASE_URL || `http://localhost:${PORT}`;

    // Morning (Green Invoice) + Grow: hosted payment page, invoice-receipt issued automatically
    if (PAYMENT_MODE === 'morning') {
      if (order.payment_status === 'completed' || order.payment_status === 'paid') {
        return res.json({ success: true, data: { mode: 'paid' } });
      }
      const enc = encodeURIComponent(orderId);
      try {
        const form = await morning.createPaymentForm({
          orderId,
          amount,
          // Client details come from the order only, never from the browser
          client: {
            name: order.client_name,
            email: order.client_email,
            phone: order.client_phone,
            taxId: order.client_id_number || order.seller_id || undefined
          },
          description: `אישור עירייה לטאבו ואישור ועדה, הזמנה ${orderId}`,
          itemDescription: `שירות הנפקת אישור עירייה לטאבו ואישור ועדה (${order.property_address || ''})`.replace(' ()', ''),
          successUrl: `${baseUrl}/payment-success.html?order=${enc}`,
          failureUrl: `${baseUrl}/payment-success.html?order=${enc}&status=failed`,
          notifyUrl: `${baseUrl}/api/payment/webhook/morning?order=${enc}&t=${morning.callbackToken(orderId)}`
        });
        db.logAudit(orderId, 'payment_page_created', { provider: 'morning', amount });
        return res.json({ success: true, data: { url: form.url, gateway: 'morning', redirect: true } });
      } catch (err) {
        console.error('[PAYMENT] Morning payment page failed for order', orderId, err.message);
        db.logAudit(orderId, 'payment_page_failed', { provider: 'morning', error: err.message });
        return res.status(502).json({ success: false, error: 'Payment page unavailable' });
      }
    }

    // Build webhook URL for Tranzila to notify us on payment
    const notifyUrl = `${baseUrl}/api/payment/webhook/tranzila`;
    const successUrl = `${baseUrl}/payment-success.html?order=${orderId}`;

    const result = await createPaymentPage({
      orderId,
      amount,
      customerEmail: customerEmail || order.client_email,
      customerName: customerName || order.client_name,
      customerPhone: customerPhone || order.client_phone,
      notifyUrl,
      successUrl,
      description: `אישור עירייה לטאבו - הזמנה ${orderId}`
    });

    if (result.success) {
      console.log(`[PAYMENT] Payment page created for order ${orderId}`);
    }

    res.json({
      success: result.success,
      data: result.success ? { url: result.url, gateway: result.gateway } : null,
      error: result.error
    });
  } catch (err) {
    console.error('Error creating payment page:', err);
    res.status(500).json({
      success: false,
      error: 'Failed to create payment page'
    });
  }
});

/**
 * Record a confirmed online payment and start the pipeline. Idempotent: a repeated
 * notification for an order that is already paid changes nothing.
 */
function confirmOrderPayment(orderId, info) {
  const order = db.getOrderById(orderId);
  if (!order) return { ok: false, reason: 'order not found' };
  if (order.payment_status === 'completed' || order.payment_status === 'paid') {
    return { ok: true, duplicate: true };
  }
  const paymentId = `PAY-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
  db.createPayment({
    id: paymentId,
    order_id: orderId,
    amount: Math.round(info.amount || SERVICE_PRICE),
    currency: 'ILS',
    provider: info.provider,
    transaction_id: info.transactionId || null,
    status: 'completed',
    payment_data: info.data || null
  });
  db.updateOrder(orderId, {
    payment_status: 'completed',
    status: order.status === 'new' ? 'paid' : order.status,
    transaction_id: info.transactionId || null
  });
  db.logAudit(orderId, 'payment_confirmed', {
    provider: info.provider,
    via: info.via,
    amount: info.amount,
    documentNumber: info.documentNumber || null,
    documentUrl: info.documentUrl || null,
    verified: info.verified
  });
  console.log(`[PAYMENT] Order ${orderId} paid via ${info.provider} (${info.via})${info.documentNumber ? ', document ' + info.documentNumber : ''}`);
  sendMailTo(process.env.ADMIN_EMAIL, `תשלום התקבל: הזמנה ${orderId}`,
    `התקבל תשלום של ${info.amount || SERVICE_PRICE} ש"ח עבור הזמנה ${orderId}.\n${info.documentNumber ? 'חשבונית מס קבלה מספר ' + info.documentNumber + ' הופקה במורנינג ונשלחה ללקוח.\n' : ''}${info.documentUrl ? info.documentUrl + '\n' : ''}\nהטיפול בהזמנה ממשיך אוטומטית.`).catch(() => {});
  startPipeline(orderId).catch(err => console.error('Pipeline start error after payment:', orderId, err));
  return { ok: true };
}

/**
 * Hold a payment notification that could not be verified, for the office to check.
 */
function holdForReview(orderId, info, reason) {
  db.logAudit(orderId, 'payment_needs_review', { provider: info.provider, reason, amount: info.amount, documentNumber: info.documentNumber || null });
  console.warn(`[PAYMENT] Notification for ${orderId} held for review: ${reason}`);
  sendMailTo(process.env.ADMIN_EMAIL, `תשלום לבדיקה: הזמנה ${orderId}`,
    `התקבלה הודעת תשלום ממורנינג עבור הזמנה ${orderId} שלא ניתן היה לאמת אוטומטית (${reason}).\nיש לבדוק במורנינג, ואם התשלום תקין לסמן "שולם" במסך הניהול.`).catch(() => {});
}

/**
 * Shared handling for a Morning notification about an order.
 */
async function handleMorningNotification(orderId, body, via) {
  const n = morning.parseNotification(body);
  const info = {
    provider: 'morning', via,
    amount: n.amount, transactionId: n.transactionId,
    documentNumber: n.documentNumber, documentUrl: n.documentUrl,
    data: { documentId: n.documentId, documentNumber: n.documentNumber, documentType: n.documentType, transactionId: n.transactionId, amount: n.amount }
  };
  if (n.custom && n.custom !== String(orderId)) {
    holdForReview(orderId, info, 'order id mismatch');
    return;
  }
  // Confirm against Morning's own record of the document when we can
  const check = await morning.verifyDocument(n.documentId, SERVICE_PRICE, orderId);
  if (check.verified === false) {
    holdForReview(orderId, info, check.reason || 'document check failed');
    return;
  }
  if (check.verified === true) {
    info.verified = 'document';
    info.amount = check.amount;
    info.documentNumber = info.documentNumber || check.number;
    info.documentUrl = info.documentUrl || check.url;
  } else if (n.amount && Math.abs(n.amount - SERVICE_PRICE) < 0.01) {
    info.verified = 'notification';
  } else {
    holdForReview(orderId, info, n.amount ? 'amount mismatch' : 'no amount to verify');
    return;
  }
  confirmOrderPayment(orderId, info);
}

/**
 * POST /api/payment/webhook/morning?order=...&t=...
 * Called by Morning (notifyUrl) once the client paid and the invoice-receipt was created.
 */
app.post('/api/payment/webhook/morning', async (req, res) => {
  const orderId = String(req.query.order || '');
  if (PAYMENT_MODE !== 'morning' || !morning.verifyCallbackToken(orderId, String(req.query.t || ''))) {
    return res.status(404).send('Not found');
  }
  try {
    if (!db.getOrderById(orderId)) return res.status(200).send('OK');
    await handleMorningNotification(orderId, req.body, 'notifyUrl');
    res.status(200).send('OK');
  } catch (err) {
    console.error('[PAYMENT] Morning notification error:', orderId, err.message);
    res.status(500).send('Error');
  }
});

/**
 * POST /api/payment/webhook/morning-events
 * Optional account webhook (Morning -> Developer tools -> Webhooks), events
 * payment/received or document/created. Signed with MORNING_WEBHOOK_SECRET.
 */
app.post('/api/payment/webhook/morning-events', async (req, res) => {
  if (PAYMENT_MODE !== 'morning' || !morning.verifyWebhookSignature(req.rawBody, req.get('x-webhook-signature'))) {
    return res.status(404).send('Not found');
  }
  try {
    const topic = String(req.get('x-webhook-topic') || '');
    if (topic && !/^(payment\/received|document\/created)$/.test(topic)) return res.status(200).send('OK');
    const n = morning.parseNotification(req.body);
    const orderId = n.custom;
    if (!orderId || !db.getOrderById(orderId)) return res.status(200).send('OK');
    await handleMorningNotification(orderId, req.body, 'webhook:' + (topic || 'unknown'));
    res.status(200).send('OK');
  } catch (err) {
    console.error('[PAYMENT] Morning webhook error:', err.message);
    res.status(500).send('Error');
  }
});

/**
 * GET /api/admin/payment/status
 * Shows which payment mode is active and whether the Morning keys work. Never returns secrets.
 */
app.get('/api/admin/payment/status', async (req, res) => {
  if (!isAdmin(req)) return res.status(403).json({ success: false, error: 'Admin access required' });
  const requested = (process.env.PAYMENT_PROVIDER || 'manual').toLowerCase();
  const data = { mode: PAYMENT_MODE, requested, price: SERVICE_PRICE };
  if (requested === 'morning') data.morning = await morning.checkConnection();
  res.json({ success: true, data });
});

/**
 * POST /api/payment/process
 * Process payment directly (legacy - for server-side processing if needed)
 */
app.post('/api/payment/process', (req, res) => {
  // Card details are never handled by this server (PCI). Payments go through a hosted payment page only.
  res.status(410).json({ success: false, error: 'Direct card processing is disabled' });
});

/**
 * POST /api/payment/webhook/tranzila
 * Tranzila payment notification webhook (notify_url)
 * Tranzila sends POST with form-urlencoded data after payment
 */
app.post('/api/payment/webhook/tranzila', express.urlencoded({ extended: true }), (req, res) => {
  try {
    if (PAYMENT_MODE !== 'tranzila') {
      return res.status(404).send('Not found');
    }
    console.log('[PAYMENT WEBHOOK] Tranzila notification received for order:', req.body && req.body.order_id);
    if (Number(req.body.sum) !== SERVICE_PRICE) {
      console.warn('[PAYMENT WEBHOOK] Amount mismatch, ignoring:', req.body.sum);
      return res.send('OK');
    }

    const webhookResult = handlePaymentWebhook(req.body, req.headers, 'tranzila');

    const { orderId, status, transactionId } = webhookResult;

    if (orderId && (status === 'completed' || status === 'success')) {
      // Check if order exists
      const order = db.getOrderById(orderId);
      if (order) {
        // Create payment record
        const paymentId = `PAY-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
        db.createPayment({
          id: paymentId,
          order_id: orderId,
          amount: req.body.sum || 0,
          currency: 'ILS',
          provider: 'tranzila',
          transaction_id: transactionId,
          status: 'completed',
          payment_data: req.body
        });

        // Update order payment status
        db.updateOrder(orderId, {
          payment_status: 'completed',
          status: 'paid',
          transaction_id: transactionId
        });

        db.logAudit(orderId, 'webhook_payment_confirmed', {
          transactionId,
          method: 'tranzila',
          webhookData: req.body
        });

        console.log(`[PAYMENT] Payment confirmed for order ${orderId} (transaction: ${transactionId})`);

        // Resume processing pipeline now that payment is confirmed
        startPipeline(orderId).catch(err => {
          console.error('Pipeline start error after webhook payment:', orderId, err);
        });
      } else {
        console.warn(`[PAYMENT] Order not found for webhook: ${orderId}`);
      }
    } else {
      console.log(`[PAYMENT] Payment not confirmed. Order: ${orderId}, Status: ${status}`);
    }

    // Tranzila expects a simple response
    res.send('OK');
  } catch (err) {
    console.error('[PAYMENT WEBHOOK] Error:', err);
    res.status(500).send('Error');
  }
});

/**
 * POST /api/payment/webhook
 * Generic payment gateway webhook (legacy)
 */
app.post('/api/payment/webhook', (req, res) => {
  try {
    if (PAYMENT_MODE === 'manual' || PAYMENT_MODE === 'none') {
      return res.status(404).json({ success: false, error: 'Not found' });
    }
    const webhookResult = handlePaymentWebhook(req.body, req.headers);
    if (!webhookResult.verified) {
      console.warn('Payment webhook signature verification failed');
      return res.status(403).json({ success: false, error: 'Webhook verification failed' });
    }

    const { orderId, status, transactionId } = webhookResult;

    if (status === 'completed' || status === 'approved' || status === 'success') {
      const order = db.getOrderById(orderId);
      if (order) {
        // Create payment record
        const paymentId = `PAY-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
        db.createPayment({
          id: paymentId,
          order_id: orderId,
          amount: 0,
          currency: 'ILS',
          provider: webhookResult.gateway || 'unknown',
          transaction_id: transactionId,
          status: 'completed',
          payment_data: req.body
        });

        // Update order
        db.updateOrder(orderId, {
          payment_status: 'completed',
          status: 'paid',
          confirmation_number: transactionId
        });

        db.logAudit(orderId, 'payment_confirmed', {
          transactionId,
          gateway: webhookResult.gateway
        });

        console.log(`Payment confirmed for order ${orderId}`);

        // Resume processing pipeline now that payment is confirmed
        startPipeline(orderId).catch(err => {
          console.error('Pipeline start error after webhook payment:', orderId, err);
        });
      }
    }

    res.json({ success: true, message: 'Webhook processed' });
  } catch (err) {
    console.error('Error processing webhook:', err);
    res.status(500).json({ success: false, error: 'Webhook processing failed' });
  }
});

// ============ Admin Endpoints ============

/**
 * GET /api/admin/stats
 * Dashboard stats (admin only)
 */
app.get('/api/admin/stats', (req, res) => {
  try {
    if (!isAdmin(req)) {
      return res.status(403).json({
        success: false,
        error: 'Admin access required'
      });
    }

    const stats = db.getOrderStats();
    const recent = db.getRecentOrders(5000);
    const today = new Date().toISOString().slice(0, 10);
    stats.today = recent.filter(o => String(o.created_at || '').slice(0, 10) === today).length;
    const paidOrders = recent.filter(o => o.payment_status === 'completed' || o.payment_status === 'paid');
    stats.paidCount = paidOrders.length;
    stats.revenue = paidOrders.reduce((sum, o) => sum + (Number(o.total_amount) || SERVICE_PRICE), 0);

    res.json({
      success: true,
      data: stats
    });
  } catch (err) {
    console.error('Error fetching stats:', err);
    res.status(500).json({
      success: false,
      error: 'Failed to fetch stats'
    });
  }
});

/**
 * GET /api/admin/orders
 * All orders with filters (admin only)
 */
app.get('/api/admin/orders', (req, res) => {
  try {
    if (!isAdmin(req)) {
      return res.status(403).json({
        success: false,
        error: 'Admin access required'
      });
    }

    const { status, paymentStatus, municipality } = req.query;
    let orders = db.getRecentOrders(1000); // Get recent orders (sufficient for most cases)

    // Apply filters
    if (status) {
      orders = orders.filter(o => o.status === status);
    }
    if (paymentStatus) {
      orders = orders.filter(o => o.payment_status === paymentStatus);
    }
    if (municipality) {
      orders = orders.filter(o => o.municipality_code === municipality);
    }

    res.json({
      success: true,
      data: orders.map(adminOrderView),
      count: orders.length
    });
  } catch (err) {
    console.error('Error fetching admin orders:', err);
    res.status(500).json({
      success: false,
      error: 'Failed to fetch orders'
    });
  }
});

/**
 * POST /api/admin/orders/:id/approval
 * Office uploads the municipality approval (PDF); the client can then download it
 */
// ---------------------------------------------------------------------------
// Co-owner remote signing (personal link per additional owner)
// ---------------------------------------------------------------------------
const TX_LABELS = { sale: 'מכירה', gift: 'מתנה', inheritance: 'ירושה', divorce: 'גירושין', other: 'אחר' };
function cosignContext(req) {
  const row = db.getOrderById(String(req.params.orderId || ''));
  const idx = parseInt(req.params.idx, 10);
  if (!row || !Number.isInteger(idx) || idx < 0) return null;
  const owner = coOwnersLib.verify(row, idx, req.query.t);
  return owner ? { row, idx, owner } : null;
}
function cosignPoaData(row, owner) {
  const q = (() => { try { return JSON.parse(row.questionnaire || '{}'); } catch (e) { return {}; } })();
  const muni = authorityDispatch.findAuthority(row.municipality_code) || {};
  return {
    orderId: row.id, sellerName: owner.name, sellerId: owner.id, sellerAddress: '',
    subParcel: q.subParcel, municipality: row.municipality_code || '',
    buyerName: row.buyer_name, buyerId: row.buyer_id, block: row.block_number, parcel: row.parcel_number,
    propertyAddress: row.property_address, transactionType: row.transaction_type, phone: owner.phone,
    planningCommittee: (muni.committee && muni.committee.name) || muni.planningCommittee
  };
}
// Unsigned preview of the co-owner's own POA, so they read exactly what they sign
app.get('/api/cosign/:orderId/:idx/poa.pdf', async (req, res) => {
  const c = cosignContext(req);
  if (!c) return res.status(404).send('הקישור אינו תקין');
  try {
    const buf = await generatePOABuffer(cosignPoaData(c.row, c.owner));
    res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': 'inline; filename="poa-preview.pdf"', 'Cache-Control': 'no-store' });
    res.send(buf);
  } catch (e) { res.status(500).send('תקלה בהפקת ייפוי הכוח'); }
});
app.get('/api/cosign/:orderId/:idx', (req, res) => {
  const c = cosignContext(req);
  if (!c) return res.status(404).json({ success: false, message: 'הקישור אינו תקין או שפג תוקפו' });
  const { row, owner } = c;
  res.json({ success: true, data: {
    name: owner.name, idNumber: owner.id ? `${'*'.repeat(Math.max(0, owner.id.length - 3))}${owner.id.slice(-3)}` : '',
    signed: !!owner.signed, mainSeller: row.seller_name || row.client_name || '',
    propertyAddress: row.property_address || '', block: row.block_number || '', parcel: row.parcel_number || '',
    municipality: row.municipality_code || '', transactionType: TX_LABELS[row.transaction_type] || '',
    cancelled: ['cancelled', 'cancel_requested'].includes(row.status)
  } });
});
app.post('/api/cosign/:orderId/:idx', async (req, res) => {
  try {
    const c = cosignContext(req);
    if (!c) return res.status(404).json({ success: false, message: 'הקישור אינו תקין או שפג תוקפו' });
    const { row, idx, owner } = c;
    if (['cancelled', 'cancel_requested'].includes(row.status)) return res.status(409).json({ success: false, message: 'ההזמנה בוטלה' });
    if (owner.signed) return res.json({ success: true, already: true });
    const sig = req.body && req.body.signatureData;
    if (!req.body || req.body.consent !== true) return res.status(400).json({ success: false, message: 'יש לאשר את ההצהרה לפני החתימה' });
    if (typeof sig !== 'string' || !/^data:image\/png;base64,/.test(sig) || sig.length < 1500 || sig.length > 1500000 || !(await signatureLooksReal(sig))) {
      return res.status(400).json({ success: false, message: 'יש לחתום בחתימה מלאה בתיבת החתימה' });
    }
    const signedAt = new Date().toISOString();
    await generatePOAToFile(Object.assign(cosignPoaData(row, owner), { signIp: req.ip, signatureData: sig, signedAt }),
      path.join(__dirname, 'uploads', coOwnersLib.poaName(row.id, idx)));
    const sha = crypto.createHash('sha256').update(sig).digest('hex');
    coOwnersLib.markSigned(row, idx, { signedAt, sha });
    db.logAudit(row.id, 'poa_signed_co_owner', { index: idx, name: owner.name, signedAt, ip: req.ip, userAgent: req.headers['user-agent'] || '', signatureSha256: sha, consentText: COSIGN_CONSENT });
    res.json({ success: true });
  } catch (e) {
    console.error('cosign failed:', e.message);
    res.status(500).json({ success: false, message: 'אירעה תקלה בשמירת החתימה. נסו שוב.' });
  }
});
const COSIGN_CONSENT = 'אני מאשר/ת כי אני מבעלי הזכויות בנכס, קראתי את ייפוי הכוח ואני חותם/ת עליו מרצוני.';
app.get('/api/admin/orders/:id/cosign-links', (req, res) => {
  if (!isAdmin(req)) return res.status(403).json({ success: false, error: 'Admin access required' });
  const row = db.getOrderById(req.params.id);
  if (!row) return res.status(404).json({ success: false, message: 'Order not found' });
  const base = (process.env.BASE_URL || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');
  res.json({ success: true, data: coOwnersLib.links(row, base) });
});
// Submitted orders with no answer after 10 business days: list, and send the client an update on the office's click
app.get('/api/admin/overdue', (req, res) => {
  if (!isAdmin(req)) return res.status(403).json({ success: false, error: 'Admin access required' });
  res.json({ success: true, days: require('./submission-notice').INTERIM_DAYS, data: require('./submission-notice').overdue() });
});
app.post('/api/admin/orders/:id/interim-update', async (req, res) => {
  if (!isAdmin(req)) return res.status(403).json({ success: false, error: 'Admin access required' });
  const r = await require('./submission-notice').sendInterim(req.params.id);
  res.status(r.sent ? 200 : 400).json({ success: r.sent, data: r, error: r.sent ? undefined : r.reason });
});
// Privacy policy retention (90 days after handling ended): list what is due, then delete on the office's confirmation
const retention = require('./retention');
app.get('/api/admin/retention', (req, res) => {
  if (!isAdmin(req)) return res.status(403).json({ success: false, error: 'Admin access required' });
  res.json({ success: true, days: retention.DAYS, data: retention.due() });
});
app.post('/api/admin/retention/run', (req, res) => {
  if (!isAdmin(req)) return res.status(403).json({ success: false, error: 'Admin access required' });
  const ids = Array.isArray(req.body && req.body.orderIds) ? req.body.orderIds.map(String) : [];
  if (!ids.length || !(req.body && req.body.confirm === true)) return res.status(400).json({ success: false, error: 'orderIds and confirm:true required' });
  res.json({ success: true, data: retention.run(ids) });
});
// Real handling time per authority, from our own completed orders
app.get('/api/admin/turnaround', (req, res) => {
  if (!isAdmin(req)) return res.status(403).json({ success: false, error: 'Admin access required' });
  res.json({ success: true, data: require('./turnaround').byAuthority() });
});

app.post('/api/admin/orders/:id/approval', (req, res, next) => {
  if (!isAdmin(req)) return res.status(403).json({ success: false, error: 'Admin access required' });
  next();
}, upload.single('file'), (req, res) => {
  try {
    const order = db.getOrderById(req.params.id);
    if (!order) return res.status(404).json({ success: false, error: 'Order not found' });
    if (!req.file) return res.status(400).json({ success: false, error: 'No file uploaded' });
    const isPdf = /pdf$/i.test(req.file.mimetype) || /\.pdf$/i.test(req.file.originalname || '');
    if (!isPdf) {
      try { fs.unlinkSync(req.file.path); } catch (e) { /* ignore */ }
      return res.status(400).json({ success: false, error: 'יש להעלות קובץ PDF' });
    }
    const isCommittee = String(req.query.kind || '') === 'committee';
    const target = path.join(__dirname, 'uploads', isCommittee ? `committee-approval-${order.id}.pdf` : `approval-${order.id}.pdf`);
    fs.renameSync(req.file.path, target);
    // The order is completed when the municipality approval is uploaded; the committee approval does not change the status
    if (!isCommittee) db.updateOrderStatus(order.id, 'completed');
    db.logAudit(order.id, isCommittee ? 'committee_approval_uploaded' : 'approval_uploaded', { originalName: req.file.originalname, size: req.file.size });
    notifyOffice(`אישורטאבו: ${isCommittee ? 'אישור ועדה' : 'אישור עירייה'} הועלה להזמנה ${order.id}`, `האישור הועלה והלקוח יכול להוריד אותו מעמוד המעקב.`);
    res.json({ success: true, data: adminOrderView(db.getOrderById(order.id)) });
  } catch (err) {
    console.error('Error uploading approval:', err);
    res.status(500).json({ success: false, error: 'Failed to upload approval' });
  }
});

/**
 * POST /api/admin/orders/:id/debt-notice
 * Passes the authority's payment demand on to the client (the debt is paid
 * by the client directly to the authority, not through the site)
 */
app.post('/api/admin/orders/:id/debt-notice', (req, res, next) => {
  if (!isAdmin(req)) return res.status(403).json({ success: false, error: 'Admin access required' });
  next();
}, upload.single('file'), async (req, res) => {
  const tmp = req.file && req.file.path;
  try {
    const order = db.getOrderById(req.params.id);
    if (!order) return res.status(404).json({ success: false, error: 'Order not found' });
    if (!order.client_email) return res.status(400).json({ success: false, error: 'להזמנה אין כתובת מייל' });
    const b = req.body || {};
    const amount = String(b.amount || '').replace(/[^\d.,]/g, '').slice(0, 20);
    if (!amount) return res.status(400).json({ success: false, error: 'יש להזין סכום' });
    const authority = String(b.authority || order.municipality_code || '').slice(0, 80) || 'הרשות';
    const address = String(b.propertyAddress || order.property_address || '').slice(0, 200);
    const attachments = [];
    if (req.file) {
      const ext = (path.extname(req.file.originalname || '').toLowerCase().match(/^\.(pdf|png|jpe?g)$/) || ['.pdf'])[0];
      attachments.push({ filename: `דרישת-תשלום-${authority}${ext}`, path: tmp });
    }
    const name = order.seller_name || order.client_name || '';
    const text = `שלום${name ? ' ' + name : ''},\n\n` +
      `התקבלה מהרשות ${authority} דרישת תשלום בסך ${amount} ש"ח בגין הנכס ב${address || 'נכס שבהזמנה'}. האישור יונפק לאחר התשלום. ` +
      `התשלום נעשה ישירות לרשות, לפי הפרטים במסמך המצורף. אחרי התשלום שלח לנו את האסמכתה במענה להודעה זו, ונמשיך בטיפול.\n\n` +
      `מספר הזמנה: ${order.id}\n\nאישורטאבו, דרור מנור\nטלפון 054-7773789 | dror@manor.law`;
    const sent = await sendMailTo(order.client_email, `דרישת תשלום מ${authority} לפני הנפקת האישור | הזמנה ${order.id}`, text, attachments);
    if (!sent) return res.status(502).json({ success: false, error: 'שליחת המייל נכשלה' });
    db.updateOrder(order.id, { notes: `${order.notes ? order.notes + '\n' : ''}${new Date().toISOString().slice(0, 10)}: נשלחה ללקוח דרישת תשלום מ${authority} בסך ${amount} ש"ח. ממתין לאסמכתה.` });
    db.logAudit(order.id, 'debt_notice_sent', { authority, amount, attached: !!req.file });
    res.json({ success: true, data: adminOrderView(db.getOrderById(order.id)) });
  } catch (err) {
    console.error('Error sending debt notice:', err);
    res.status(500).json({ success: false, error: 'Failed to send debt notice' });
  } finally {
    if (tmp) { try { fs.unlinkSync(tmp); } catch (e) { /* ignore */ } }
  }
});

/**
 * POST /api/admin/orders/:id/mark-paid
 * Manual payment flow: the office confirms the client paid
 */
app.post('/api/admin/orders/:id/mark-paid', (req, res) => {
  try {
    if (!isAdmin(req)) {
      return res.status(403).json({ success: false, error: 'Admin access required' });
    }
    const order = db.getOrderById(req.params.id);
    if (!order) {
      return res.status(404).json({ success: false, error: 'Order not found' });
    }
    db.updateOrder(order.id, { payment_status: 'completed', status: order.status === 'new' ? 'paid' : order.status });
    db.logAudit(order.id, 'payment_marked_paid', { via: 'admin', amount: order.total_amount || SERVICE_PRICE });
    startPipeline(order.id).catch(err => console.error('Pipeline start error after mark-paid:', order.id, err));
    res.json({ success: true, data: adminOrderView(db.getOrderById(order.id)) });
  } catch (err) {
    console.error('Error marking order paid:', err);
    res.status(500).json({ success: false, error: 'Failed to mark order as paid' });
  }
});

// ============ Authority dispatch (admin) ============

/**
 * Attorney signature and stamp images (admin only, never served publicly)
 */
app.get('/api/admin/attorney-assets', (req, res) => {
  if (!isAdmin(req)) return res.status(403).json({ success: false, error: 'Admin access required' });
  const a = attorneyCert.getAssets();
  const preview = (p) => (p ? `data:image/${p.endsWith('.png') ? 'png' : 'jpeg'};base64,${fs.readFileSync(p).toString('base64')}` : null);
  res.json({ success: true, data: { mode: attorneyCert.mode(), forms: attorneyCert.CERT_FORMS, signature: preview(a.signature), stamp: preview(a.stamp) } });
});

app.post('/api/admin/attorney-assets/:kind', (req, res, next) => {
  if (!isAdmin(req)) return res.status(403).json({ success: false, error: 'Admin access required' });
  next();
}, upload.single('file'), (req, res) => {
  const tmp = req.file && req.file.path;
  try {
    if (!req.file) return res.status(400).json({ success: false, error: 'לא נבחר קובץ' });
    attorneyCert.saveAsset(req.params.kind, fs.readFileSync(tmp));
    db.logAudit(null, 'attorney_asset_uploaded', { kind: req.params.kind });
    res.json({ success: true });
  } catch (err) {
    res.status(400).json({ success: false, error: err.message });
  } finally {
    if (tmp) { try { fs.unlinkSync(tmp); } catch (e) { /* ignore */ } }
  }
});

/**
 * POST /api/admin/orders/:id/certify
 * The attorney confirms the client's signature; the POA is regenerated with the certification
 */
app.post('/api/admin/orders/:id/certify', async (req, res) => {
  if (!isAdmin(req)) return res.status(403).json({ success: false, error: 'Admin access required' });
  try {
    const body = req.body || {};
    if (body.identityConfirmed !== true) return res.status(400).json({ success: false, error: 'יש לאשר שזהות החותם אומתה' });
    const row = db.getOrderById(req.params.id);
    if (!row) return res.status(404).json({ success: false, error: 'Order not found' });
    const muni = authorityDispatch.findAuthority(row.municipality_code) || {};
    const cert = await attorneyCert.certifyOrder(row.id, {
      form: body.form,
      approvedBy: 'admin',
      identityCheck: body.identityCheck,
      extra: { planningCommittee: (muni.committee && muni.committee.name) || muni.planningCommittee }
    });
    // Signed, paid and now certified: let the dispatch continue
    let dispatch = null;
    const fresh = db.getOrderById(row.id);
    if (fresh && (fresh.payment_status === 'completed' || fresh.payment_status === 'paid')) {
      try { dispatch = await authorityDispatch.onOrderReady(row.id); } catch (e) { dispatch = { error: e.message }; }
    }
    res.json({ success: true, data: { cert, dispatch, order: adminOrderView(db.getOrderById(row.id)) } });
  } catch (err) {
    res.status(400).json({ success: false, error: err.message });
  }
});

/** GET dispatch log, authority contact status and mode for an order */
app.get('/api/admin/orders/:id/dispatches', (req, res) => {
  if (!isAdmin(req)) return res.status(403).json({ success: false, error: 'Admin access required' });
  const order = db.getOrderById(req.params.id);
  if (!order) return res.status(404).json({ success: false, error: 'Order not found' });
  const authority = authorityDispatch.findAuthority(order.municipality_code);
  const contacts = {};
  for (const t of authorityDispatch.TARGETS) contacts[t] = authorityDispatch.resolveContact(authority, t);
  res.json({ success: true, data: { mode: authorityDispatch.mode(), authority: authority ? authority.name : null, contacts, dispatches: authorityDispatch.getDispatches(order.id) } });
});

/** POST send the full packet to the office mailbox again */
app.post('/api/admin/orders/:id/packet', async (req, res) => {
  if (!isAdmin(req)) return res.status(403).json({ success: false, error: 'Admin access required' });
  try {
    const r = await authorityDispatch.sendPacketToOffice(req.params.id, 'manual');
    res.json({ success: true, data: r });
  } catch (e) { res.status(400).json({ success: false, error: e.message }); }
});

/** POST approve and send the packet to the authority. body: { target: 'municipality'|'committee', resend?: bool } */
app.post('/api/admin/orders/:id/dispatch', async (req, res) => {
  if (!isAdmin(req)) return res.status(403).json({ success: false, error: 'Admin access required' });
  try {
    const target = (req.body && req.body.target) || 'municipality';
    const r = await authorityDispatch.dispatchToAuthority(req.params.id, target, { approvedBy: 'admin', resend: !!(req.body && req.body.resend) });
    res.json({ success: r.sent === true, data: r });
  } catch (e) { res.status(400).json({ success: false, error: e.message }); }
});

/** POST record the authority's answer. body: { dispatchId, status: approved|debt|missing_docs|rejected, note } */
app.post('/api/admin/orders/:id/dispatch-response', (req, res) => {
  if (!isAdmin(req)) return res.status(403).json({ success: false, error: 'Admin access required' });
  const { dispatchId, status, note } = req.body || {};
  if (!dispatchId || !status) return res.status(400).json({ success: false, error: 'dispatchId and status are required' });
  authorityDispatch.recordResponse(dispatchId, String(status).slice(0, 40), note ? String(note).slice(0, 1000) : null);
  db.logAudit(req.params.id, 'authority_response', { dispatchId, status, note });
  res.json({ success: true, data: authorityDispatch.getDispatches(req.params.id) });
});

/**
 * POST /api/admin/process/:orderId
 * Trigger automation for an order (admin only)
 */
app.post('/api/admin/process/:orderId', (req, res) => {
  try {
    if (!isAdmin(req)) {
      return res.status(403).json({
        success: false,
        error: 'Admin access required'
      });
    }

    const orderId = req.params.orderId;
    const order = db.getOrderById(orderId);

    if (!order) {
      return res.status(404).json({
        success: false,
        error: 'Order not found'
      });
    }

    // Check if order is paid
    if (order.payment_status !== 'completed') {
      return res.status(400).json({
        success: false,
        error: 'Order must be paid before processing'
      });
    }

    // Trigger automation
    const updatedOrder = db.updateOrderStatus(orderId, 'processing');

    db.logAudit(orderId, 'processing_initiated', {
      triggeredBy: 'admin'
    });

    // Call processOrder from automation module (async)
    processOrder(order).catch(err => {
      console.error('Error in order processing:', err);
    });

    res.json({
      success: true,
      message: 'Order processing initiated',
      data: updatedOrder
    });
  } catch (err) {
    console.error('Error processing order:', err);
    res.status(500).json({
      success: false,
      error: 'Failed to process order',
      message: err.message
    });
  }
});

// ============ Mount Routers ============

app.use('/sms', smsRouter);

// Mount WhatsApp routes
app.use('/api/whatsapp', whatsappRouter);

// Mount admin routes
const adminRouter = require('./admin-routes');
app.use('/api/admin', adminRouter);

// Mount client routes
const clientRouter = require('./client-routes');
app.use('/api/client', clientRouter);

// ============ HTML Page Routes ============

/**
 * GET /admin
 * Serve admin dashboard HTML page
 */
app.get('/admin', (req, res) => {
  // Admin HTML page handles its own authentication via JS
  res.sendFile(path.join(__dirname, 'public', 'admin.html'));
});

/**
 * GET /dashboard
 * Serve client dashboard HTML page
 */
app.get('/dashboard', (req, res) => {
  try {
    res.sendFile(path.join(__dirname, 'public', 'client-dashboard.html'));
  } catch (err) {
    console.error('Error serving dashboard page:', err);
    res.status(500).json({ success: false, error: 'Failed to load dashboard' });
  }
});

/**
 * POST /api/cancellation
 * Consumer cancellation notice (Consumer Protection Law, "ביטול עסקה" link on the home page)
 */
app.post('/api/cancellation', (req, res) => {
  try {
    const clip = (v, n) => String(v == null ? '' : v).replace(/[\r\n]+/g, ' ').trim().slice(0, n);
    const b = req.body || {};
    const data = {
      name: clip(b.name, 120),
      idNumber: clip(b.idNumber, 12).replace(/\D/g, ''),
      orderId: clip(b.orderId, 64),
      propertyAddress: clip(b.propertyAddress, 200),
      email: clip(b.email, 120),
      phone: clip(b.phone, 20),
      reason: clip(b.reason, 1000)
    };
    if (!data.name || !data.idNumber || (!data.orderId && !data.propertyAddress)) {
      return res.status(400).json({
        success: false,
        error: 'Missing fields',
        message: 'יש למלא שם, מספר תעודת זהות, ומספר הזמנה או כתובת נכס'
      });
    }
    const ref = 'CNL-' + Date.now().toString(36).toUpperCase();
    const receivedAt = new Date();
    const when = receivedAt.toLocaleString('he-IL', { timeZone: 'Asia/Jerusalem' });
    const order = data.orderId ? db.getOrderById(data.orderId) : null;
    db.logAudit(order ? order.id : null, 'cancellation_requested', Object.assign({ ref, ip: req.ip, at: receivedAt.toISOString() }, data));

    // Flag the order and stop any further sending, but only when the requester matches the order
    let flagged = false;
    if (order && !['cancelled', 'completed'].includes(order.status)) {
      const digits = (v) => String(v || '').replace(/\D/g, '').replace(/^972/, '0');
      const idMatch = data.idNumber && digits(order.seller_id) && digits(order.seller_id).padStart(9, '0') === data.idNumber.padStart(9, '0');
      const phoneMatch = digits(data.phone).length >= 9 && digits(data.phone) === digits(order.client_phone);
      const emailMatch = data.email && data.email.toLowerCase() === String(order.client_email || '').toLowerCase();
      if (idMatch || phoneMatch || emailMatch) {
        db.updateOrder(order.id, { status: 'cancel_requested', notes: `${order.notes ? order.notes + '\n' : ''}בקשת ביטול ${ref} (${when}). המשלוח לרשויות הופסק.` });
        flagged = true;
      }
    }

    notifyOffice(
      `אישורטאבו: הודעת ביטול עסקה ${ref}`,
      `התקבלה הודעת ביטול עסקה באתר.${flagged ? ' ההזמנה סומנה "בקשת ביטול" והמשלוח לרשויות הופסק.' : (order ? ' הפרטים לא תאמו להזמנה, ההזמנה לא סומנה. יש לבדוק ידנית.' : '')}\n\nאסמכתה: ${ref}\nהתקבלה: ${when}\nשם: ${data.name}\nת"ז: ${data.idNumber}\nמספר הזמנה: ${data.orderId || '-'}${order ? '' : (data.orderId ? ' (לא נמצאה במערכת)' : '')}\nכתובת נכס: ${data.propertyAddress || '-'}\nדוא"ל: ${data.email || '-'}\nטלפון: ${data.phone || '-'}\nסיבה: ${data.reason || '-'}\n\nיש להשיב את הכסף בתוך 14 ימים לפי מדיניות הביטולים.`
    );
    if (data.email) {
      sendMailTo(
        data.email,
        `אישור קבלת הודעת ביטול ${ref} | אישורטאבו`,
        `שלום ${data.name},\n\nהודעת הביטול שלך התקבלה ביום ${when}.\nמספר אסמכתה: ${ref}\nמספר הזמנה: ${data.orderId || '-'}\n\nההחזר יבוצע בתוך 14 ימים לפי מדיניות הביטולים: ${(process.env.BASE_URL || 'https://www.ishurtabu.co.il')}/cancellation.html\n\nאישורטאבו, דרור מנור\nטלפון 054-7773789 | dror@manor.law`
      );
    }
    res.status(201).json({ success: true, data: { ref, receivedAt: receivedAt.toISOString() } });
  } catch (err) {
    console.error('Error recording cancellation:', err);
    res.status(500).json({ success: false, error: 'Failed to record cancellation' });
  }
});

/**
 * GET /order/:id  (links sent in older emails and WhatsApp messages)
 */
app.get(['/terms', '/privacy', '/cancellation', '/accessibility', '/cancel'], (req, res) => {
  res.redirect(301, req.path + '.html');
});

app.get(['/order/:id', '/order/:id/sign-poa'], (req, res) => {
  const id = String(req.params.id || '').replace(/[^A-Za-z0-9-]/g, '').slice(0, 64);
  res.redirect(302, `/dashboard?order=${encodeURIComponent(id)}`);
});

/**
 * GET /robots.txt
 */
app.get('/robots.txt', (req, res) => {
  const base = process.env.BASE_URL || 'https://www.ishurtabu.co.il';
  res.type('text/plain').send(
    'User-agent: *\nDisallow: /admin\nDisallow: /api/\nDisallow: /dashboard\nAllow: /\n' +
    `Sitemap: ${base}/sitemap.xml\n`
  );
});

/**
 * GET /sitemap.xml
 */
app.get('/sitemap.xml', (req, res) => {
  const base = process.env.BASE_URL || 'https://www.ishurtabu.co.il';
  const pages = ['/', '/terms.html', '/privacy.html', '/cancellation.html', '/accessibility.html', '/cancel.html'];
  const urls = pages.map(p => `<url><loc>${base}${p}</loc></url>`).join('');
  res.type('application/xml').send(
    `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls}</urlset>`
  );
});

// ============ Error Handling Middleware ============

/**
 * 404 Not Found
 */
app.use((req, res) => {
  if (req.method === 'GET' && !req.path.startsWith('/api/') && req.accepts('html')) {
    return res.status(404).type('html').send(
      '<!DOCTYPE html><html lang="he" dir="rtl"><head><meta charset="utf-8">' +
      '<meta name="viewport" content="width=device-width,initial-scale=1"><title>הדף לא נמצא | אישורטאבו</title></head>' +
      '<body style="font-family:Arial,sans-serif;text-align:right;direction:rtl;max-width:640px;margin:60px auto;padding:0 20px">' +
      '<h1 style="color:#1e3a8a">הדף לא נמצא</h1><p>הדף שחיפשתם אינו קיים או שהועבר.</p>' +
      '<p><a href="/">לדף הבית</a> | <a href="/dashboard">מעקב הזמנה</a></p></body></html>'
    );
  }
  res.status(404).json({
    success: false,
    error: 'Endpoint not found',
    path: req.originalUrl
  });
});

// Error logging middleware
app.use(errorLoggingMiddleware());

/**
 * Global error handler
 */
app.use((err, req, res, next) => {
  const requestId = res.locals.requestId || 'unknown';

  logger.error('Unhandled error', {
    requestId,
    error: err.message,
    stack: err.stack,
    path: req.path,
    method: req.method
  });

  // Track error in monitoring
  monitoring.trackError(err, {
    requestId,
    path: req.path,
    method: req.method,
    ip: req.ip
  });

  // Multer errors
  if (err instanceof multer.MulterError) {
    return res.status(400).json({
      success: false,
      error: 'File upload error',
      message: err.message
    });
  }

  // Other errors
  const statusCode = err.status || 500;
  res.status(statusCode).json({
    success: false,
    error: err.message || 'Internal server error',
    requestId,
    ...(NODE_ENV === 'development' && { stack: err.stack })
  });
});

// ============ Start Server ============

// Only start listening if this is the main module (not required by tests)
if (require.main === module) {
  // Initialize database first (async)
  initializeDatabase().then(() => {
  setImmediate(() => {
    loadParcels();
    if (!parcels.status().ready && process.env.PARCELS_AUTOBUILD === '1') startParcelBuild();
  });
  const server = app.listen(PORT, () => {
    const message = `
╔════════════════════════════════════════════════════════════════╗
║          אישורטאבו - Municipal Approvals System               ║
║                                                                ║
║  Server running on: http://localhost:${PORT}
║  Environment: ${NODE_ENV}
║  Node.js: ${process.version}
║  Database: SQLite (sql.js)
║  Monitoring: Enabled
║  Logging: ${path.join(__dirname, 'logs')}
╚════════════════════════════════════════════════════════════════╝
    `;

    console.log(message);
    logger.info('Server started', {
      port: PORT,
      env: NODE_ENV,
      nodeVersion: process.version
    });
  });

  // Graceful shutdown
  process.on('SIGTERM', () => {
    logger.info('SIGTERM signal received: closing HTTP server');
    server.close(() => {
      logger.info('HTTP server closed');
      db.closeDatabase();
      logger.info('Database closed');
      process.exit(0);
    });
  });

  process.on('SIGINT', () => {
    logger.info('SIGINT signal received: closing HTTP server');
    server.close(() => {
      logger.info('HTTP server closed');
      db.closeDatabase();
      logger.info('Database closed');
      process.exit(0);
    });
  });
  }); // end initializeDatabase().then()
}


module.exports = app;
