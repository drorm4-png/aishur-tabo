/**
 * Signed download links for files in /uploads.
 * A link is valid only if it carries the HMAC of the file name, so files
 * cannot be fetched by guessing their names.
 */
const crypto = require('crypto');

const SECRET = process.env.SESSION_SECRET || process.env.ADMIN_PASSWORD || crypto.randomBytes(32).toString('hex');

function fileToken(filename) {
  return crypto.createHmac('sha256', SECRET).update(String(filename)).digest('hex').slice(0, 40);
}

function verifyFileToken(filename, token) {
  if (!token || typeof token !== 'string') return false;
  const expected = fileToken(filename);
  if (token.length !== expected.length) return false;
  return crypto.timingSafeEqual(Buffer.from(token), Buffer.from(expected));
}

module.exports = { fileToken, verifyFileToken };
