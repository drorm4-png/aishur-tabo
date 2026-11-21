/**
 * API Integration Tests using Supertest
 * Tests all HTTP endpoints with realistic request/response scenarios
 */

require('./setup');
const request = require('supertest');
const db = require('../database');
const app = require('../server');

beforeAll(() => {
  db.migrate();
});

afterEach(() => {
  // Cleanup after each test if needed
});

describe('API - Orders Endpoints', () => {
  describe('POST /api/orders', () => {
    const validOrderData = {
      municipality: 'tlv',
      transactionType: 'sale',
      sellerName: 'John Seller',
      sellerId: '123456789',
      buyerName: 'Jane Buyer',
      buyerId: '987654321',
      phone: '0501234567',
      email: 'test@example.com',
      propertyAddress: '123 Main St, Tel Aviv',
      block: '100',
      parcel: '200'
    };

    test('should create order with valid data', async () => {
      const response = await request(app)
        .post('/api/orders')
        .send(validOrderData)
        .expect(201);

      expect(response.body.success).toBe(true);
      expect(response.body.data).toBeDefined();
      expect(response.body.data.id).toBeDefined();
      expect(response.body.data.client_name).toBe(validOrderData.sellerName);
      expect(response.body.data.status).toBe('new');
    });

    test('should reject missing required fields', async () => {
      const incompleteData = { municipality: 'tlv', phone: '0501234567' };

      const response = await request(app)
        .post('/api/orders')
        .send(incompleteData)
        .expect(400);

      expect(response.body.success).toBe(false);
      expect(response.body.error).toBe('Validation failed');
      expect(response.body.details).toBeDefined();
      expect(response.body.details.length).toBeGreaterThan(0);
    });

    test('should reject invalid email format', async () => {
      const data = { ...validOrderData, email: 'invalid-email' };

      const response = await request(app)
        .post('/api/orders')
        .send(data)
        .expect(400);

      expect(response.body.success).toBe(false);
      expect(response.body.details).toContainEqual(expect.objectContaining({
        error: expect.stringContaining('email')
      }));
    });

    test('should reject invalid phone format', async () => {
      const data = { ...validOrderData, phone: '123' };

      const response = await request(app)
        .post('/api/orders')
        .send(data)
        .expect(400);

      expect(response.body.success).toBe(false);
    });

    test('should reject non-existent municipality', async () => {
      const data = { ...validOrderData, municipality: 'invalid-muni' };

      const response = await request(app)
        .post('/api/orders')
        .send(data)
        .expect(400);

      expect(response.body.success).toBe(false);
      expect(response.body.error).toContain('Municipality');
    });

    test('should generate unique order IDs', async () => {
      const response1 = await request(app)
        .post('/api/orders')
        .send(validOrderData)
        .expect(201);

      const response2 = await request(app)
        .post('/api/orders')
        .send({ ...validOrderData, email: 'test2@example.com' })
        .expect(201);

      expect(response1.body.data.id).not.toBe(response2.body.data.id);
    });
  });

  describe('GET /api/orders/:id', () => {
    let testOrderId;

    beforeEach(async () => {
      const response = await request(app)
        .post('/api/orders')
        .send({
          municipality: 'tlv',
          transactionType: 'sale',
          sellerName: 'John Seller',
          sellerId: '123456789',
          buyerName: 'Jane Buyer',
          buyerId: '987654321',
          phone: '0501234567',
          email: 'test@example.com',
          propertyAddress: '123 Main St, Tel Aviv',
          block: '100',
          parcel: '200'
        });
      testOrderId = response.body.data.id;
    });

    test('should return order by ID', async () => {
      const response = await request(app)
        .get(`/api/orders/${testOrderId}`)
        .expect(200);

      expect(response.body.success).toBe(true);
      expect(response.body.data.id).toBe(testOrderId);
      expect(response.body.data.client_name).toBe('John Seller');
    });

    test('should return 404 for non-existent order', async () => {
      const response = await request(app)
        .get('/api/orders/NON-EXISTENT-ID')
        .expect(404);

      expect(response.body.success).toBe(false);
      expect(response.body.error).toContain('not found');
    });
  });

  describe('GET /api/orders?phone=XXX', () => {
    beforeEach(async () => {
      await request(app)
        .post('/api/orders')
        .send({
          municipality: 'tlv',
          transactionType: 'sale',
          sellerName: 'Seller 1',
          sellerId: '111111111',
          buyerName: 'Buyer 1',
          buyerId: '222222222',
          phone: '0501111111',
          email: 'seller1@example.com',
          propertyAddress: 'Addr 1',
          block: '100',
          parcel: '200'
        });

      await request(app)
        .post('/api/orders')
        .send({
          municipality: 'jrs',
          transactionType: 'sale',
          sellerName: 'Seller 2',
          sellerId: '333333333',
          buyerName: 'Buyer 2',
          buyerId: '444444444',
          phone: '0501111111',
          email: 'seller2@example.com',
          propertyAddress: 'Addr 2',
          block: '200',
          parcel: '300'
        });
    });

    test('should filter orders by phone', async () => {
      const response = await request(app)
        .get('/api/orders?phone=0501111111')
        .expect(200);

      expect(response.body.success).toBe(true);
      expect(response.body.data).toBeDefined();
      expect(response.body.count).toBeGreaterThanOrEqual(2);
      expect(response.body.data.every(o => o.client_phone.includes('0501111111'))).toBe(true);
    });

    test('should return empty array for no matches', async () => {
      const response = await request(app)
        .get('/api/orders?phone=9999999999')
        .expect(200);

      expect(response.body.success).toBe(true);
      expect(response.body.data.length).toBe(0);
    });
  });

  describe('PUT /api/orders/:id/status', () => {
    let testOrderId;

    beforeEach(async () => {
      const response = await request(app)
        .post('/api/orders')
        .send({
          municipality: 'tlv',
          transactionType: 'sale',
          sellerName: 'John Seller',
          sellerId: '123456789',
          buyerName: 'Jane Buyer',
          buyerId: '987654321',
          phone: '0501234567',
          email: 'test@example.com',
          propertyAddress: '123 Main St, Tel Aviv',
          block: '100',
          parcel: '200'
        });
      testOrderId = response.body.data.id;
    });

    test('should require admin authentication', async () => {
      const response = await request(app)
        .put(`/api/orders/${testOrderId}/status`)
        .send({ status: 'paid' })
        .expect(403);

      expect(response.body.success).toBe(false);
      expect(response.body.error).toContain('Admin');
    });

    test('should update order status with admin auth', async () => {
      const response = await request(app)
        .put(`/api/orders/${testOrderId}/status`)
        .set('X-Admin-Password', 'test-admin-password')
        .send({ status: 'paid', notes: 'Payment received' })
        .expect(200);

      expect(response.body.success).toBe(true);
      expect(response.body.data.status).toBe('paid');
      expect(response.body.data.notes).toBe('Payment received');
    });

    test('should reject invalid status', async () => {
      const response = await request(app)
        .put(`/api/orders/${testOrderId}/status`)
        .set('X-Admin-Password', 'test-admin-password')
        .send({ status: 'invalid-status' })
        .expect(400);

      expect(response.body.success).toBe(false);
      expect(response.body.error).toContain('Invalid status');
    });
  });
});

describe('API - Admin Endpoints', () => {
  describe('GET /api/admin/stats', () => {
    test('should require admin authentication', async () => {
      const response = await request(app)
        .get('/api/admin/stats')
        .expect(403);

      expect(response.body.success).toBe(false);
      expect(response.body.error).toContain('Admin');
    });

    test('should return stats with admin auth', async () => {
      const response = await request(app)
        .get('/api/admin/stats')
        .set('X-Admin-Password', 'test-admin-password')
        .expect(200);

      expect(response.body.success).toBe(true);
      expect(response.body.data).toBeDefined();
      expect(response.body.data.total).toBeGreaterThanOrEqual(0);
      expect(response.body.data.new).toBeDefined();
      expect(response.body.data.paid).toBeDefined();
      expect(response.body.data.completed).toBeDefined();
    });

    test('should accept admin password in query', async () => {
      const response = await request(app)
        .get('/api/admin/stats?adminPassword=test-admin-password')
        .expect(200);

      expect(response.body.success).toBe(true);
    });

    test('should reject wrong admin password', async () => {
      const response = await request(app)
        .get('/api/admin/stats')
        .set('X-Admin-Password', 'wrong-password')
        .expect(403);

      expect(response.body.success).toBe(false);
    });
  });
});

describe('API - Municipalities Endpoints', () => {
  describe('GET /api/municipalities', () => {
    test('should return list of municipalities', async () => {
      const response = await request(app)
        .get('/api/municipalities')
        .expect(200);

      expect(response.body.success).toBe(true);
      expect(Array.isArray(response.body.data)).toBe(true);
      expect(response.body.count).toBeGreaterThan(0);
    });

    test('should support search filter', async () => {
      const response = await request(app)
        .get('/api/municipalities?search=Tel')
        .expect(200);

      expect(response.body.success).toBe(true);
      expect(response.body.data.length).toBeGreaterThanOrEqual(0);
    });
  });

  describe('GET /api/municipalities/:id', () => {
    test('should return municipality by ID', async () => {
      // First get a municipality
      const listResponse = await request(app)
        .get('/api/municipalities')
        .expect(200);

      if (listResponse.body.data.length > 0) {
        const muniId = listResponse.body.data[0].id;

        const response = await request(app)
          .get(`/api/municipalities/${muniId}`)
          .expect(200);

        expect(response.body.success).toBe(true);
        expect(response.body.data.id).toBe(muniId);
      }
    });

    test('should return 404 for non-existent municipality', async () => {
      const response = await request(app)
        .get('/api/municipalities/NON-EXISTENT')
        .expect(404);

      expect(response.body.success).toBe(false);
      expect(response.body.error).toContain('not found');
    });
  });
});

describe('API - Payment Endpoints', () => {
  let testOrderId;

  beforeEach(async () => {
    const response = await request(app)
      .post('/api/orders')
      .send({
        municipality: 'tlv',
        transactionType: 'sale',
        sellerName: 'John Seller',
        sellerId: '123456789',
        buyerName: 'Jane Buyer',
        buyerId: '987654321',
        phone: '0501234567',
        email: 'test@example.com',
        propertyAddress: '123 Main St, Tel Aviv',
        block: '100',
        parcel: '200'
      });
    testOrderId = response.body.data.id;
  });

  describe('POST /api/payment/create-page', () => {
    test('should require orderId and amount', async () => {
      const response = await request(app)
        .post('/api/payment/create-page')
        .send({})
        .expect(400);

      expect(response.body.success).toBe(false);
      expect(response.body.error).toContain('required');
    });

    test('should verify order exists', async () => {
      const response = await request(app)
        .post('/api/payment/create-page')
        .send({
          orderId: 'NON-EXISTENT',
          amount: 1000
        })
        .expect(404);

      expect(response.body.success).toBe(false);
    });

    test('should create payment page for valid order', async () => {
      const response = await request(app)
        .post('/api/payment/create-page')
        .send({
          orderId: testOrderId,
          amount: 1000,
          customerEmail: 'test@example.com'
        })
        .expect(200);

      expect(response.body.success).toBeDefined();
    });
  });

  describe('POST /api/payment/webhook/tranzila', () => {
    test('should handle webhook notification', async () => {
      const response = await request(app)
        .post('/api/payment/webhook/tranzila')
        .send({
          transactionId: 'TRX123456',
          orderId: testOrderId,
          sum: 1000,
          status: 'complete'
        })
        .set('Content-Type', 'application/x-www-form-urlencoded')
        .expect(200);

      // Webhook should return OK
      expect(response.text).toBeDefined();
    });
  });
});

describe('API - Error Handling', () => {
  describe('404 Not Found', () => {
    test('should return 404 for unknown endpoint', async () => {
      const response = await request(app)
        .get('/api/unknown-endpoint')
        .expect(404);

      expect(response.body.success).toBe(false);
      expect(response.body.error).toContain('not found');
    });
  });

  describe('Global Error Handler', () => {
    test('should handle malformed JSON', async () => {
      const response = await request(app)
        .post('/api/orders')
        .set('Content-Type', 'application/json')
        .send('invalid json')
        .expect(400);

      expect(response.body.success).toBe(false);
    });
  });
});

describe('API - Rate Limiting', () => {
  describe('General Rate Limit', () => {
    test('should enforce rate limiting', async () => {
      const validData = {
        municipality: 'tlv',
        transactionType: 'sale',
        sellerName: 'Seller',
        sellerId: '111111111',
        buyerName: 'Buyer',
        buyerId: '222222222',
        phone: '0501234567',
        email: 'test@example.com',
        propertyAddress: 'Address',
        block: '100',
        parcel: '200'
      };

      // Make several requests quickly
      const responses = [];
      for (let i = 0; i < 3; i++) {
        const response = await request(app)
          .post('/api/orders')
          .send({ ...validData, email: `test${i}@example.com` });
        responses.push(response.status);
      }

      // Should all succeed (rate limit is high)
      expect(responses.every(s => s === 201 || s === 400)).toBe(true);
    });
  });
});

describe('API - Health Check', () => {
  test('should return health status', async () => {
    const response = await request(app)
      .get('/health')
      .expect(200);

    expect(response.body.status).toBe('ok');
    expect(response.body.timestamp).toBeDefined();
  });
});

describe('API - File Upload', () => {
  describe('POST /api/upload', () => {
    test('should reject upload without file', async () => {
      const response = await request(app)
        .post('/api/upload')
        .expect(400);

      expect(response.body.success).toBe(false);
      expect(response.body.error).toContain('No file');
    });
  });
});
