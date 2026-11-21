/**
 * Test Setup and Configuration
 * Initializes test database and environment variables for unit and integration tests
 */

const path = require('path');
const fs = require('fs');
const os = require('os');

// Create temp directory for test database
const tempDir = path.join(os.tmpdir(), 'ashurtabo-tests-' + Date.now());
if (!fs.existsSync(tempDir)) {
  fs.mkdirSync(tempDir, { recursive: true });
}

// Set test environment variables BEFORE requiring modules
process.env.NODE_ENV = 'test';
process.env.DB_PATH = path.join(tempDir, 'test.db');
process.env.ADMIN_PASSWORD = 'test-admin-password';
process.env.SMTP_USER = 'test@example.com';
process.env.SMTP_PASS = 'test-password';
process.env.TWILIO_ACCOUNT_SID = 'test-account';
process.env.TWILIO_AUTH_TOKEN = 'test-token';
process.env.TWILIO_PHONE_NUMBER = '+9720000000';
process.env.ENABLE_NOTIFICATIONS = 'false';
process.env.PAYMENT_TEST_MODE = 'true';

console.log(`Test database: ${process.env.DB_PATH}`);

// Export test utilities
module.exports = {
  tempDir,
  getTestDbPath() {
    return process.env.DB_PATH;
  },
  cleanupTestDb() {
    try {
      const dbPath = process.env.DB_PATH;
      if (fs.existsSync(dbPath)) {
        fs.unlinkSync(dbPath);
      }
      const walPath = dbPath + '-wal';
      const shmPath = dbPath + '-shm';
      if (fs.existsSync(walPath)) fs.unlinkSync(walPath);
      if (fs.existsSync(shmPath)) fs.unlinkSync(shmPath);
    } catch (err) {
      console.error('Error cleaning up test database:', err);
    }
  },
  cleanupTempDir() {
    try {
      if (fs.existsSync(tempDir)) {
        fs.rmSync(tempDir, { recursive: true, force: true });
      }
    } catch (err) {
      console.error('Error cleaning up temp directory:', err);
    }
  }
};
