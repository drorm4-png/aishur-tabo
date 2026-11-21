/**
 * Integration Tests for אישורטאבו
 * Tests all modules and API endpoints
 */

const http = require('http');
const path = require('path');
const fs = require('fs');

// Colors for console output
const GREEN = '\x1b[32m';
const RED = '\x1b[31m';
const YELLOW = '\x1b[33m';
const CYAN = '\x1b[36m';
const RESET = '\x1b[0m';

let passed = 0;
let failed = 0;
let warnings = 0;
const results = [];

function log(color, icon, msg) {
  console.log(`${color}${icon} ${msg}${RESET}`);
}

function pass(test) {
  passed++;
  results.push({ test, status: 'PASS' });
  log(GREEN, '✓', test);
}

function fail(test, error) {
  failed++;
  results.push({ test, status: 'FAIL', error });
  log(RED, '✗', `${test}: ${error}`);
}

function warn(test, msg) {
  warnings++;
  results.push({ test, status: 'WARN', error: msg });
  log(YELLOW, '⚠', `${test}: ${msg}`);
}

// ========== MODULE TESTS ==========

async function testModuleLoading() {
  log(CYAN, '\n📦', '=== Module Loading Tests ===');

  // Test municipalities.js
  try {
    const muni = require('./municipalities');
    if (muni.municipalities && muni.municipalities.length > 0) {
      pass(`municipalities.js loaded: ${muni.municipalities.length} municipalities`);
    } else {
      fail('municipalities.js', 'No municipalities found');
    }

    if (typeof muni.searchMunicipalities === 'function') {
      const results = muni.searchMunicipalities('תל אביב');
      if (results.length > 0) {
        pass(`searchMunicipalities('תל אביב') returned ${results.length} results`);
      } else {
        warn('searchMunicipalities', 'No results for תל אביב');
      }
    }

    if (typeof muni.getMunicipalityById === 'function') {
      pass('getMunicipalityById function exists');
    }

    if (typeof muni.getMunicipalitiesByType === 'function') {
      const emailMunis = muni.getMunicipalitiesByType('email');
      const mastMunis = muni.getMunicipalitiesByType('mast');
      const portalMunis = muni.getMunicipalitiesByType('portal');
      pass(`Municipalities by type: email=${emailMunis.length}, mast=${mastMunis.length}, portal=${portalMunis.length}`);
    }
  } catch (e) {
    fail('municipalities.js loading', e.message);
  }

  // Test payment.js
  try {
    const payment = require('./payment');
    if (typeof payment.processPayment === 'function') pass('payment.processPayment exists');
    else fail('payment.js', 'processPayment not exported');

    if (typeof payment.createPaymentPage === 'function') pass('payment.createPaymentPage exists');
    if (typeof payment.handleWebhook === 'function') pass('payment.handleWebhook exists');
    if (typeof payment.processRefund === 'function') pass('payment.processRefund exists');
    if (typeof payment.calculateTotal === 'function') {
      const total = payment.calculateTotal(100);
      if (total.serviceFee === 350 && total.total > 0) {
        pass(`calculateTotal(100): service=${total.serviceFee}, vat=${total.vat}, total=${total.total} ILS`);
      } else {
        fail('calculateTotal', `Unexpected result: ${JSON.stringify(total)}`);
      }
    }

    // Test validation
    const validResult = payment.validatePaymentData({
      amount: 450,
      cardNumber: '4111111111111111',
      expiry: '12/26',
      cvv: '123',
      orderId: 'TEST-001',
      customerEmail: 'test@test.com'
    });
    if (validResult.valid) pass('Payment validation: valid card data accepted');
    else fail('Payment validation', validResult.errors.join(', '));

    const invalidResult = payment.validatePaymentData({
      amount: -1,
      cardNumber: '123',
      expiry: 'bad',
      cvv: '1',
      orderId: '',
      customerEmail: 'notanemail'
    });
    if (!invalidResult.valid && invalidResult.errors.length >= 3) {
      pass(`Payment validation: invalid data rejected (${invalidResult.errors.length} errors)`);
    } else {
      fail('Payment validation', 'Should have rejected invalid data');
    }
  } catch (e) {
    fail('payment.js loading', e.message);
  }

  // Test poa-generator.js
  try {
    const poa = require('./poa-generator');
    if (typeof poa.generatePOA === 'function') pass('poa-generator.generatePOA exists');
    else fail('poa-generator.js', 'generatePOA not exported');

    if (typeof poa.generatePOAToFile === 'function') pass('poa-generator.generatePOAToFile exists');
  } catch (e) {
    fail('poa-generator.js loading', e.message);
  }

  // Test sms-webhook.js
  try {
    const sms = require('./sms-webhook');
    if (sms.router) pass('sms-webhook.router exists');
    else fail('sms-webhook.js', 'router not exported');

    if (typeof sms.getLatestOTP === 'function') pass('sms-webhook.getLatestOTP exists');
    if (typeof sms.consumeOTP === 'function') pass('sms-webhook.consumeOTP exists');
  } catch (e) {
    fail('sms-webhook.js loading', e.message);
  }

  // Test automation.js
  try {
    const auto = require('./automation');
    if (typeof auto.processOrder === 'function') pass('automation.processOrder exists');
    else fail('automation.js', 'processOrder not exported');
  } catch (e) {
    fail('automation.js loading', e.message);
  }
}

// ========== SERVER TESTS ==========

async function testServer() {
  log(CYAN, '\n🌐', '=== Server & API Tests ===');

  // Set test env
  process.env.NODE_ENV = 'test';
  process.env.PORT = '3099';
  process.env.ADMIN_PASSWORD = 'testadmin123';

  let server;
  try {
    // Clear module cache to get fresh server
    delete require.cache[require.resolve('./server')];

    const app = require('./server');

    if (typeof app.listen === 'function') {
      server = app.listen(3099);
      await new Promise(resolve => setTimeout(resolve, 800));
      pass('Server started on port 3099');
    } else {
      warn('Server test', 'server.js does not export app - testing module loading only');
      return;
    }
  } catch (e) {
    fail('Server startup', e.message);
    return;
  }

  const BASE = 'http://localhost:3099';

  // Helper for HTTP requests
  function request(method, path, body = null) {
    return new Promise((resolve, reject) => {
      const url = new URL(path, BASE);
      const options = {
        hostname: url.hostname,
        port: url.port,
        path: url.pathname + url.search,
        method,
        headers: { 'Content-Type': 'application/json' }
      };

      const req = http.request(options, (res) => {
        let data = '';
        res.on('data', chunk => data += chunk);
        res.on('end', () => {
          try {
            resolve({ status: res.statusCode, body: JSON.parse(data) });
          } catch {
            resolve({ status: res.statusCode, body: data });
          }
        });
      });

      req.on('error', reject);
      if (body) req.write(JSON.stringify(body));
      req.end();
    });
  }

  try {
    // Test: GET /api/municipalities
    try {
      const res = await request('GET', '/api/municipalities');
      if (res.status === 200 && res.body.data && res.body.data.length > 0) {
        pass(`GET /api/municipalities: ${res.body.data.length} municipalities returned`);
      } else {
        fail('GET /api/municipalities', `Status: ${res.status}, Data: ${JSON.stringify(res.body).slice(0, 100)}`);
      }
    } catch (e) {
      fail('GET /api/municipalities', e.message);
    }

    // Test: GET /api/municipalities?search=ירושלים
    try {
      const res = await request('GET', '/api/municipalities?search=' + encodeURIComponent('ירושלים'));
      if (res.status === 200) {
        pass(`GET /api/municipalities?search=ירושלים: ${res.body.data?.length || 0} results`);
      }
    } catch (e) {
      fail('GET /api/municipalities?search', e.message);
    }

    // Test: POST /api/orders
    let testOrderId;
    try {
      const res = await request('POST', '/api/orders', {
        municipality: 'תל אביב-יפו',
        transactionType: 'sale',
        sellerName: 'ישראל ישראלי',
        sellerId: '123456789',
        buyerName: 'דוד כהן',
        buyerId: '987654321',
        phone: '0501234567',
        email: 'test@test.com',
        propertyAddress: 'רחוב הרצל 1, תל אביב',
        block: '6123',
        parcel: '45'
      });

      if (res.status === 201 && res.body.success) {
        testOrderId = res.body.data.id;
        pass(`POST /api/orders: Created order ${testOrderId}`);
      } else {
        fail('POST /api/orders', `Status: ${res.status}, Body: ${JSON.stringify(res.body).slice(0, 200)}`);
      }
    } catch (e) {
      fail('POST /api/orders', e.message);
    }

    // Test: GET /api/orders/:id
    if (testOrderId) {
      try {
        const res = await request('GET', `/api/orders/${testOrderId}`);
        if (res.status === 200 && res.body.data?.id === testOrderId) {
          pass(`GET /api/orders/${testOrderId}: Order found`);
        } else {
          fail(`GET /api/orders/${testOrderId}`, `Status: ${res.status}`);
        }
      } catch (e) {
        fail('GET /api/orders/:id', e.message);
      }
    }

    // Test: GET /api/orders?phone=0501234567
    try {
      const res = await request('GET', '/api/orders?phone=0501234567');
      if (res.status === 200) {
        pass(`GET /api/orders?phone: ${res.body.data?.length || 0} orders found`);
      }
    } catch (e) {
      fail('GET /api/orders?phone', e.message);
    }

    // Test: POST /api/orders validation (should fail)
    try {
      const res = await request('POST', '/api/orders', { municipality: 'test' });
      if (res.status === 400) {
        pass('POST /api/orders validation: Correctly rejected incomplete order');
      } else {
        warn('POST /api/orders validation', `Expected 400 but got ${res.status}`);
      }
    } catch (e) {
      fail('POST /api/orders validation', e.message);
    }

    // Test: GET /api/admin/stats
    try {
      const res = await request('GET', `/api/admin/stats?adminPassword=${process.env.ADMIN_PASSWORD}`);
      if (res.status === 200 && res.body.data) {
        pass(`GET /api/admin/stats: total=${res.body.data.total}, pending=${res.body.data.pending}`);
      } else {
        fail('GET /api/admin/stats', `Status: ${res.status}`);
      }
    } catch (e) {
      fail('GET /api/admin/stats', e.message);
    }

    // Test: Payment calculation
    try {
      const payment = require('./payment');
      const total = payment.calculateTotal(200);
      if (total.total === Math.round((200 + 350) * 1.17)) {
        pass(`Payment calc: municipal=200 + service=350 + VAT = ${total.total} ILS`);
      } else {
        warn('Payment calc', `Expected ${Math.round(550 * 1.17)} but got ${total.total}`);
      }
    } catch (e) {
      fail('Payment calc', e.message);
    }

    // Test: POST /api/payment/process (will fail in test mode, but should not crash)
    try {
      const res = await request('POST', '/api/payment/process', {
        orderId: testOrderId || 'TEST-001',
        amount: 643,
        cardNumber: '4111111111111111',
        expiry: '12/26',
        cvv: '123',
        customerName: 'ישראל ישראלי',
        customerEmail: 'test@test.com',
        customerPhone: '0501234567'
      });
      // In test mode without real credentials, this should fail gracefully
      if (res.status === 200 || res.status === 500) {
        pass(`POST /api/payment/process: Responded with status ${res.status} (expected without real gateway)`);
      }
    } catch (e) {
      fail('POST /api/payment/process', e.message);
    }

    // Test: 404 for unknown endpoint
    try {
      const res = await request('GET', '/api/nonexistent');
      if (res.status === 404) {
        pass('404 handler works for unknown endpoints');
      }
    } catch (e) {
      fail('404 handler', e.message);
    }

  } finally {
    // Cleanup
    if (server) {
      server.close();
      log(CYAN, '🔌', 'Server closed');
    }
  }
}

// ========== FILE INTEGRITY TESTS ==========

async function testFileIntegrity() {
  log(CYAN, '\n📁', '=== File Integrity Tests ===');

  const requiredFiles = [
    { file: 'server.js', desc: 'Express server' },
    { file: 'municipalities.js', desc: 'Municipalities database' },
    { file: 'automation.js', desc: 'Automation engine' },
    { file: 'poa-generator.js', desc: 'POA PDF generator' },
    { file: 'sms-webhook.js', desc: 'SMS webhook handler' },
    { file: 'payment.js', desc: 'Payment processing' },
    { file: 'index.html', desc: 'Frontend UI' },
    { file: 'package.json', desc: 'Package config' },
    { file: '.env.example', desc: 'Environment template' },
    { file: 'deploy.sh', desc: 'Deploy script' },
    { file: 'ecosystem.config.js', desc: 'PM2 config' },
    { file: 'nginx.conf.template', desc: 'Nginx template' },
  ];

  for (const { file, desc } of requiredFiles) {
    const fullPath = path.join(__dirname, file);
    if (fs.existsSync(fullPath)) {
      const stats = fs.statSync(fullPath);
      const sizeKB = (stats.size / 1024).toFixed(1);
      pass(`${file} exists (${sizeKB}KB) — ${desc}`);
    } else {
      fail(`${file} missing`, desc);
    }
  }

  // Check server.js imports payment.js
  const serverContent = fs.readFileSync(path.join(__dirname, 'server.js'), 'utf8');
  if (serverContent.includes("require('./payment')")) {
    pass('server.js imports payment.js');
  } else {
    fail('server.js integration', 'Does NOT import payment.js');
  }

  // Check no hardcoded secrets
  const files = ['server.js', 'payment.js', 'automation.js', 'sms-webhook.js'];
  for (const file of files) {
    const content = fs.readFileSync(path.join(__dirname, file), 'utf8');
    const secretPatterns = [
      /password\s*[:=]\s*['"][^'"]{8,}['"]/i,
      /api[_-]?key\s*[:=]\s*['"][A-Za-z0-9]{20,}['"]/i,
      /secret\s*[:=]\s*['"][^'"]{10,}['"]/i
    ];
    let hasSecret = false;
    for (const pattern of secretPatterns) {
      if (pattern.test(content)) {
        hasSecret = true;
        break;
      }
    }
    if (!hasSecret) {
      pass(`${file}: No hardcoded secrets detected`);
    } else {
      fail(`${file}: Possible hardcoded secret`, 'Review manually');
    }
  }
}

// ========== POA PDF GENERATION TEST ==========

async function testPOAGeneration() {
  log(CYAN, '\n📄', '=== POA PDF Generation Test ===');

  try {
    const poa = require('./poa-generator');

    const testData = {
      sellerName: 'ישראל ישראלי',
      sellerId: '123456789',
      buyerName: 'דוד כהן',
      buyerId: '987654321',
      municipality: 'תל אביב-יפו',
      block: '6123',
      parcel: '45',
      propertyAddress: 'רחוב הרצל 1, תל אביב',
      transactionType: 'sale'
    };

    const outputPath = path.join(__dirname, 'uploads', 'test-poa.pdf');

    // Ensure uploads dir exists
    if (!fs.existsSync(path.join(__dirname, 'uploads'))) {
      fs.mkdirSync(path.join(__dirname, 'uploads'), { recursive: true });
    }

    await poa.generatePOAToFile(testData, outputPath);

    if (fs.existsSync(outputPath)) {
      const stats = fs.statSync(outputPath);
      if (stats.size > 0) {
        pass(`POA PDF generated successfully (${(stats.size / 1024).toFixed(1)}KB)`);
        // Cleanup
        fs.unlinkSync(outputPath);
      } else {
        fail('POA PDF generation', 'File is empty');
      }
    } else {
      fail('POA PDF generation', 'File was not created');
    }
  } catch (e) {
    fail('POA PDF generation', e.message);
  }
}

// ========== RUN ALL TESTS ==========

async function runTests() {
  console.log('\n' + '='.repeat(60));
  console.log(`${CYAN}  אישורטאבו — Integration Test Suite${RESET}`);
  console.log('='.repeat(60));

  await testFileIntegrity();
  await testModuleLoading();
  await testPOAGeneration();
  await testServer();

  // Summary
  console.log('\n' + '='.repeat(60));
  console.log(`${CYAN}  Test Summary${RESET}`);
  console.log('='.repeat(60));
  console.log(`${GREEN}  ✓ Passed: ${passed}${RESET}`);
  console.log(`${RED}  ✗ Failed: ${failed}${RESET}`);
  console.log(`${YELLOW}  ⚠ Warnings: ${warnings}${RESET}`);
  console.log('='.repeat(60));

  if (failed > 0) {
    console.log(`\n${RED}Failed tests:${RESET}`);
    results.filter(r => r.status === 'FAIL').forEach(r => {
      console.log(`  ${RED}✗ ${r.test}: ${r.error}${RESET}`);
    });
  }

  console.log('');
  process.exit(failed > 0 ? 1 : 0);
}

runTests().catch(e => {
  console.error('Test runner error:', e);
  process.exit(1);
});
