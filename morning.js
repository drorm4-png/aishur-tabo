/**
 * Morning (Green Invoice) + Grow payment integration for אישורטאבו.
 *
 * Flow:
 *  1. createPaymentForm() asks Morning for a hosted payment page (Grow clearing plugin).
 *  2. The client pays on that page. Morning then issues the invoice-receipt (type 320)
 *     automatically and e-mails it to the client.
 *  3. Morning POSTs to our notifyUrl. The URL carries an HMAC of the order id, so only a
 *     URL we generated is accepted. We also look the document up in Morning to confirm the amount.
 *  4. Optionally, an account webhook (Developer Tools -> Webhooks) can be pointed at
 *     /api/payment/webhook/morning-events. Its deliveries are verified with x-webhook-signature.
 *
 * Card details never reach our server.
 *
 * Environment variables (set in Railway, never in code):
 *   PAYMENT_PROVIDER=morning
 *   MORNING_API_KEY_ID, MORNING_API_SECRET   API key from Morning: Settings -> Developer tools -> API keys
 *   MORNING_ENV=production | sandbox         default production
 *   MORNING_PLUGIN_ID                        Grow plugin id (optional, default plugin of the business is used)
 *   MORNING_PAYMENT_GROUP                    100 credit card (default), 120 Bit, 150 Google Pay, 160 Apple Pay
 *   MORNING_MAX_PAYMENTS                     installments offered, default 1
 *   MORNING_DOC_TYPE                         320 invoice-receipt (default) or 400 receipt
 *   MORNING_WEBHOOK_SECRET                   secret set on the Morning account webhook (optional)
 *   PAYMENT_CALLBACK_SECRET                  HMAC key for notify URLs (falls back to SESSION_SECRET / ADMIN_PASSWORD)
 */

const crypto = require('crypto');
const axios = require('axios');

const ENVS = {
  production: { api: 'https://api.greeninvoice.co.il/api/v1', idp: 'https://api.morning.co' },
  sandbox: { api: 'https://sandbox.d.greeninvoice.co.il/api/v1', idp: 'https://api.sandbox.morning.dev' }
};

function env() {
  const name = (process.env.MORNING_ENV || 'production').toLowerCase() === 'sandbox' ? 'sandbox' : 'production';
  const e = { name, ...ENVS[name] };
  // Overrides for local tests against a mock server
  if (process.env.MORNING_API_BASE) e.api = process.env.MORNING_API_BASE;
  if (process.env.MORNING_IDP_BASE) e.idp = process.env.MORNING_IDP_BASE;
  return e;
}

function isConfigured() {
  return Boolean(process.env.MORNING_API_KEY_ID && process.env.MORNING_API_SECRET);
}

const CALLBACK_SECRET = process.env.PAYMENT_CALLBACK_SECRET || process.env.SESSION_SECRET || process.env.ADMIN_PASSWORD || crypto.randomBytes(32).toString('hex');

/** HMAC that authorises a notify URL for one order. */
function callbackToken(orderId) {
  return crypto.createHmac('sha256', CALLBACK_SECRET).update('morning-notify:' + String(orderId)).digest('hex').slice(0, 40);
}

function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  return crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
}

function verifyCallbackToken(orderId, token) {
  return Boolean(orderId) && safeEqual(String(token || ''), callbackToken(orderId));
}

/** Verify an account-webhook delivery: HMAC-SHA256 of the raw body, hex, keyed with MORNING_WEBHOOK_SECRET. */
function verifyWebhookSignature(rawBody, signature) {
  const secret = process.env.MORNING_WEBHOOK_SECRET;
  if (!secret || !rawBody || !signature) return false;
  const expected = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
  return safeEqual(String(signature).trim().toLowerCase(), expected);
}

// ---------- Authentication (token cached for ~55 minutes) ----------

let cachedToken = null;
let cachedUntil = 0;

async function getAccessToken() {
  if (!isConfigured()) throw new Error('Morning API keys are not set (MORNING_API_KEY_ID / MORNING_API_SECRET)');
  if (cachedToken && Date.now() < cachedUntil) return cachedToken;
  const e = env();
  let token = null;
  let lastError = null;

  // Current Morning identity endpoint (OAuth 2.0 client credentials)
  try {
    const r = await axios.post(`${e.idp}/idp/v1/oauth/token`, {
      grant_type: 'client_credentials',
      client_id: process.env.MORNING_API_KEY_ID,
      client_secret: process.env.MORNING_API_SECRET
    }, { timeout: 15000, headers: { 'Content-Type': 'application/json' } });
    token = r.data && (r.data.accessToken || r.data.access_token || r.data.token);
  } catch (err) {
    lastError = err;
  }

  // Older Green Invoice endpoint, for API keys issued before the move to OAuth
  if (!token) {
    try {
      const r = await axios.post(`${e.api}/account/token`, {
        id: process.env.MORNING_API_KEY_ID,
        secret: process.env.MORNING_API_SECRET
      }, { timeout: 15000, headers: { 'Content-Type': 'application/json' } });
      token = r.data && (r.data.token || r.data.accessToken);
    } catch (err) {
      lastError = lastError || err;
    }
  }

  if (!token) {
    const status = lastError && lastError.response ? lastError.response.status : 'no response';
    throw new Error(`Morning authentication failed (${status})`);
  }
  cachedToken = token;
  cachedUntil = Date.now() + 55 * 60 * 1000;
  return token;
}

async function api(method, path, data) {
  const token = await getAccessToken();
  try {
    const r = await axios({
      method, url: `${env().api}${path}`, data, timeout: 20000,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }
    });
    return r.data;
  } catch (err) {
    if (err.response && err.response.status === 401) { cachedToken = null; cachedUntil = 0; }
    const d = err.response && err.response.data;
    const msg = d && (d.errorMessage || d.errorDescription || d.message);
    throw new Error(`Morning ${method.toUpperCase()} ${path} failed: ${err.response ? err.response.status : err.code}${msg ? ' ' + msg : ''}`);
  }
}

// ---------- Payment form ----------

/**
 * Create a hosted payment page.
 * @returns {Promise<{url: string}>}
 */
async function createPaymentForm({ orderId, amount, client, description, itemDescription, successUrl, failureUrl, notifyUrl }) {
  const group = parseInt(process.env.MORNING_PAYMENT_GROUP || '100', 10);
  const body = {
    description,
    type: parseInt(process.env.MORNING_DOC_TYPE || '320', 10),
    lang: 'he',
    currency: 'ILS',
    vatType: 0,
    amount,
    maxPayments: Math.max(1, Math.min(36, parseInt(process.env.MORNING_MAX_PAYMENTS || '1', 10) || 1)),
    group,
    client: {
      name: client.name,
      emails: client.email ? [client.email] : [],
      taxId: client.taxId || undefined,
      phone: client.phone || undefined,
      address: client.address || undefined,
      country: 'IL',
      add: true
    },
    income: [{
      description: itemDescription || description,
      quantity: 1,
      price: amount,
      currency: 'ILS',
      vatType: 1 // price already includes VAT
    }],
    remarks: `מספר הזמנה: ${orderId}`,
    successUrl,
    failureUrl,
    notifyUrl,
    custom: String(orderId)
  };
  if (process.env.MORNING_PLUGIN_ID) body.pluginId = process.env.MORNING_PLUGIN_ID;

  const res = await api('post', '/payments/form', body);
  if (!res || !res.url) {
    throw new Error(`Morning did not return a payment URL${res && res.errorDescription ? ': ' + res.errorDescription : ''}`);
  }
  return { url: res.url };
}

/** Fetch a document (invoice-receipt) by id. */
async function getDocument(id) {
  return api('get', `/documents/${encodeURIComponent(id)}`);
}

/**
 * Pull the useful facts out of whatever Morning posted (notifyUrl body or a webhook event).
 */
function parseNotification(body) {
  const b = body && typeof body === 'object' ? body : {};
  const doc = b.document && typeof b.document === 'object' ? b.document : b;
  const tx = Array.isArray(doc.transactions) && doc.transactions[0] ? doc.transactions[0] : (Array.isArray(b.transactions) && b.transactions[0]) || {};
  const amount = [doc.total, doc.amount, b.total, b.amount, b.sum, tx.total].map(Number).find(n => Number.isFinite(n) && n > 0);
  return {
    custom: doc.custom != null ? String(doc.custom) : (b.custom != null ? String(b.custom) : null),
    documentId: doc.id || b.documentId || null,
    documentNumber: doc.number || b.documentNumber || null,
    documentType: doc.type || null,
    documentUrl: (doc.url && (doc.url.he || doc.url.origin || doc.url)) || null,
    amount: amount || null,
    transactionId: tx.gatewayTransactionId || tx.id || doc.transactionId || b.transactionId || b.id || null
  };
}

/**
 * Confirm the amount with Morning's own record of the document.
 * Returns { verified: true|false|null, amount, number, url } (null = could not check).
 */
async function verifyDocument(documentId, expectedAmount, orderId) {
  if (!documentId || !isConfigured()) return { verified: null };
  try {
    const d = await getDocument(documentId);
    const amount = Number(d.amount);
    const text = `${d.description || ''} ${d.remarks || ''}`;
    const amountOk = Number.isFinite(amount) && Math.abs(amount - expectedAmount) < 0.01;
    const orderOk = !orderId || text.includes(String(orderId));
    return {
      verified: amountOk && orderOk,
      amount,
      number: d.number || null,
      url: d.url ? (d.url.he || d.url.origin || null) : null,
      reason: !amountOk ? 'amount mismatch' : (!orderOk ? 'order id not on document' : null)
    };
  } catch (err) {
    return { verified: null, error: err.message };
  }
}

/** Connectivity check for the admin panel: does authentication work? */
async function checkConnection() {
  if (!isConfigured()) return { ok: false, configured: false, env: env().name };
  try {
    cachedToken = null; cachedUntil = 0;
    await getAccessToken();
    return { ok: true, configured: true, env: env().name, pluginId: Boolean(process.env.MORNING_PLUGIN_ID) };
  } catch (err) {
    return { ok: false, configured: true, env: env().name, error: err.message };
  }
}

module.exports = {
  isConfigured,
  createPaymentForm,
  getDocument,
  parseNotification,
  verifyDocument,
  callbackToken,
  verifyCallbackToken,
  verifyWebhookSignature,
  checkConnection,
  _env: env
};
