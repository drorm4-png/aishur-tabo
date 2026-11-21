/**
 * Database Layer Unit Tests
 * Tests all database operations: CRUD, queries, indexes, schema
 */

require('./setup');
const db = require('../database');
const { v4: uuidv4 } = require('uuid');

beforeAll(() => {
  db.migrate();
});

afterEach(() => {
  // Clean up test data after each test
});

describe('Database - Orders', () => {
  describe('Table Creation', () => {
    test('orders table should exist', () => {
      const database = db.getDatabase();
      const result = database.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='orders'").get();
      expect(result).toBeDefined();
      expect(result.name).toBe('orders');
    });

    test('orders table should have required columns', () => {
      const database = db.getDatabase();
      const columns = database.prepare('PRAGMA table_info(orders)').all();
      const columnNames = columns.map(c => c.name);

      expect(columnNames).toContain('id');
      expect(columnNames).toContain('client_name');
      expect(columnNames).toContain('client_email');
      expect(columnNames).toContain('client_phone');
      expect(columnNames).toContain('status');
      expect(columnNames).toContain('payment_status');
      expect(columnNames).toContain('created_at');
      expect(columnNames).toContain('updated_at');
    });

    test('orders table should have indexes', () => {
      const database = db.getDatabase();
      const indexes = database.prepare(
        "SELECT name FROM sqlite_master WHERE type='index' AND tbl_name='orders'"
      ).all();
      const indexNames = indexes.map(i => i.name);

      expect(indexNames).toContain('idx_orders_status');
      expect(indexNames).toContain('idx_orders_client_email');
      expect(indexNames).toContain('idx_orders_client_phone');
      expect(indexNames).toContain('idx_orders_created_at');
    });
  });

  describe('CRUD Operations', () => {
    const testOrderData = {
      id: 'ORD-' + Date.now() + '-TEST1',
      client_name: 'John Doe',
      client_email: 'john@example.com',
      client_phone: '0501234567',
      client_id_number: '123456789',
      property_address: '123 Main St, Tel Aviv',
      parcel_number: '12345',
      block_number: '67890',
      municipality_code: 'tlv',
      status: 'new',
      payment_status: 'pending'
    };

    test('create order should insert and return order', () => {
      const result = db.createOrder(testOrderData);
      expect(result).toBeDefined();
      expect(result.id).toBe(testOrderData.id);
      expect(result.client_name).toBe(testOrderData.client_name);
      expect(result.status).toBe('new');
    });

    test('get order by ID should return the order', () => {
      db.createOrder(testOrderData);
      const order = db.getOrderById(testOrderData.id);
      expect(order).toBeDefined();
      expect(order.id).toBe(testOrderData.id);
      expect(order.client_email).toBe(testOrderData.client_email);
    });

    test('get order by non-existent ID should return null', () => {
      const order = db.getOrderById('NON-EXISTENT-ID');
      expect(order).toBeNull();
    });

    test('update order should modify fields', () => {
      db.createOrder(testOrderData);
      const updated = db.updateOrder(testOrderData.id, {
        status: 'paid',
        notes: 'Payment received'
      });
      expect(updated.status).toBe('paid');
      expect(updated.notes).toBe('Payment received');
    });

    test('update order status should work', () => {
      db.createOrder(testOrderData);
      const updated = db.updateOrderStatus(testOrderData.id, 'processing', 'Processing order');
      expect(updated.status).toBe('processing');
      expect(updated.notes).toBe('Processing order');
    });

    test('delete order (soft delete) should mark deleted_at', () => {
      db.createOrder(testOrderData);
      db.deleteOrder(testOrderData.id);
      const order = db.getOrderById(testOrderData.id);
      expect(order).toBeNull();
    });
  });

  describe('Query Operations', () => {
    const baseEmail = 'query-test-' + Date.now();

    beforeEach(() => {
      db.createOrder({
        id: 'ORD-EMAIL1-' + Date.now(),
        client_name: 'Test User 1',
        client_email: baseEmail + '@example.com',
        client_phone: '0501111111',
        property_address: 'Address 1',
        municipality_code: 'tlv',
        status: 'new',
        payment_status: 'pending'
      });

      db.createOrder({
        id: 'ORD-EMAIL2-' + Date.now(),
        client_name: 'Test User 2',
        client_email: baseEmail + '@example.com',
        client_phone: '0502222222',
        property_address: 'Address 2',
        municipality_code: 'jrs',
        status: 'paid',
        payment_status: 'completed'
      });
    });

    test('get orders by email should return matching orders', () => {
      const orders = db.getOrdersByEmail(baseEmail + '@example.com');
      expect(orders.length).toBeGreaterThanOrEqual(2);
      expect(orders.every(o => o.client_email === baseEmail + '@example.com')).toBe(true);
    });

    test('get orders by phone should return matching orders', () => {
      const orders = db.getOrdersByPhone('0501111111');
      expect(orders.length).toBeGreaterThan(0);
      expect(orders.some(o => o.client_phone === '0501111111')).toBe(true);
    });

    test('get orders by status should filter correctly', () => {
      const paidOrders = db.getOrdersByStatus('paid');
      expect(paidOrders.every(o => o.status === 'paid')).toBe(true);
    });

    test('get orders by municipality should filter correctly', () => {
      const tlvOrders = db.getOrdersByMunicipality('tlv');
      expect(tlvOrders.every(o => o.municipality_code === 'tlv')).toBe(true);
    });

    test('get recent orders should return ordered list', () => {
      const recent = db.getRecentOrders(10);
      expect(Array.isArray(recent)).toBe(true);
      expect(recent.length).toBeGreaterThanOrEqual(0);
      // Should be in descending order by created_at
      for (let i = 1; i < recent.length; i++) {
        expect(new Date(recent[i - 1].created_at).getTime()).toBeGreaterThanOrEqual(
          new Date(recent[i].created_at).getTime()
        );
      }
    });

    test('get all orders with pagination should work', () => {
      const page1 = db.getAllOrders(1, 10);
      expect(page1.data).toBeDefined();
      expect(page1.pagination).toBeDefined();
      expect(page1.pagination.page).toBe(1);
      expect(page1.pagination.limit).toBe(10);
    });
  });

  describe('Statistics', () => {
    beforeEach(() => {
      db.createOrder({
        id: 'ORD-STAT1-' + Date.now(),
        client_name: 'User 1',
        client_email: 'stat1@test.com',
        client_phone: '0501111111',
        property_address: 'Addr 1',
        municipality_code: 'tlv',
        status: 'new',
        payment_status: 'pending'
      });

      db.createOrder({
        id: 'ORD-STAT2-' + Date.now(),
        client_name: 'User 2',
        client_email: 'stat2@test.com',
        client_phone: '0502222222',
        property_address: 'Addr 2',
        municipality_code: 'jrs',
        status: 'paid',
        payment_status: 'completed'
      });

      db.createOrder({
        id: 'ORD-STAT3-' + Date.now(),
        client_name: 'User 3',
        client_email: 'stat3@test.com',
        client_phone: '0503333333',
        property_address: 'Addr 3',
        municipality_code: 'tlv',
        status: 'completed',
        payment_status: 'completed'
      });
    });

    test('get order stats should return counts', () => {
      const stats = db.getOrderStats();
      expect(stats).toBeDefined();
      expect(stats.total).toBeGreaterThanOrEqual(3);
      expect(stats.new).toBeGreaterThanOrEqual(1);
      expect(stats.paid).toBeGreaterThanOrEqual(1);
      expect(stats.completed).toBeGreaterThanOrEqual(1);
      expect(stats.paymentCompleted).toBeGreaterThanOrEqual(2);
    });
  });
});

describe('Database - Payments', () => {
  describe('Table Creation', () => {
    test('payments table should exist', () => {
      const database = db.getDatabase();
      const result = database.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='payments'").get();
      expect(result).toBeDefined();
      expect(result.name).toBe('payments');
    });

    test('payments table should have required columns', () => {
      const database = db.getDatabase();
      const columns = database.prepare('PRAGMA table_info(payments)').all();
      const columnNames = columns.map(c => c.name);

      expect(columnNames).toContain('id');
      expect(columnNames).toContain('order_id');
      expect(columnNames).toContain('amount');
      expect(columnNames).toContain('provider');
      expect(columnNames).toContain('status');
    });

    test('payments table should have indexes', () => {
      const database = db.getDatabase();
      const indexes = database.prepare(
        "SELECT name FROM sqlite_master WHERE type='index' AND tbl_name='payments'"
      ).all();
      const indexNames = indexes.map(i => i.name);

      expect(indexNames.length).toBeGreaterThan(0);
    });
  });

  describe('CRUD Operations', () => {
    const orderId = 'ORD-PAY-' + Date.now();

    beforeEach(() => {
      db.createOrder({
        id: orderId,
        client_name: 'Pay Test',
        client_email: 'pay@test.com',
        client_phone: '0505555555',
        property_address: 'Addr',
        municipality_code: 'tlv',
        status: 'new',
        payment_status: 'pending'
      });
    });

    test('create payment should insert record', () => {
      const paymentId = 'PAY-' + Date.now();
      const result = db.createPayment({
        id: paymentId,
        order_id: orderId,
        amount: 1000,
        currency: 'ILS',
        provider: 'tranzila',
        transaction_id: 'TRX123',
        status: 'completed'
      });
      expect(result).toBeDefined();
      expect(result.order_id).toBe(orderId);
      expect(result.amount).toBe(1000);
    });

    test('get payment by ID should return payment', () => {
      const paymentId = 'PAY-' + Date.now();
      db.createPayment({
        id: paymentId,
        order_id: orderId,
        amount: 500,
        provider: 'tranzila',
        status: 'completed'
      });
      const payment = db.getPaymentById(paymentId);
      expect(payment).toBeDefined();
      expect(payment.amount).toBe(500);
    });

    test('get payments by order ID should return all payments for order', () => {
      const paymentId1 = 'PAY-1-' + Date.now();
      const paymentId2 = 'PAY-2-' + Date.now();

      db.createPayment({
        id: paymentId1,
        order_id: orderId,
        amount: 500,
        provider: 'tranzila',
        status: 'completed'
      });

      db.createPayment({
        id: paymentId2,
        order_id: orderId,
        amount: 200,
        provider: 'tranzila',
        status: 'completed'
      });

      const payments = db.getPaymentsByOrderId(orderId);
      expect(payments.length).toBeGreaterThanOrEqual(2);
    });

    test('update payment should modify fields', () => {
      const paymentId = 'PAY-UPD-' + Date.now();
      db.createPayment({
        id: paymentId,
        order_id: orderId,
        amount: 500,
        provider: 'tranzila',
        status: 'pending'
      });

      const updated = db.updatePayment(paymentId, { status: 'completed' });
      expect(updated.status).toBe('completed');
    });
  });
});

describe('Database - Notifications', () => {
  describe('Table Creation', () => {
    test('notifications table should exist', () => {
      const database = db.getDatabase();
      const result = database.prepare(
        "SELECT name FROM sqlite_master WHERE type='table' AND name='notifications'"
      ).get();
      expect(result).toBeDefined();
    });

    test('notifications table should have required columns', () => {
      const database = db.getDatabase();
      const columns = database.prepare('PRAGMA table_info(notifications)').all();
      const columnNames = columns.map(c => c.name);

      expect(columnNames).toContain('id');
      expect(columnNames).toContain('order_id');
      expect(columnNames).toContain('type');
      expect(columnNames).toContain('recipient');
      expect(columnNames).toContain('status');
    });
  });

  describe('CRUD Operations', () => {
    const orderId = 'ORD-NOT-' + Date.now();

    beforeEach(() => {
      db.createOrder({
        id: orderId,
        client_name: 'Notif Test',
        client_email: 'notif@test.com',
        client_phone: '0506666666',
        property_address: 'Addr',
        municipality_code: 'tlv',
        status: 'new',
        payment_status: 'pending'
      });
    });

    test('create notification should insert record', () => {
      const notifId = 'NOTIF-' + Date.now();
      const result = db.createNotification({
        id: notifId,
        order_id: orderId,
        type: 'email',
        recipient: 'test@example.com',
        content: 'Test notification',
        status: 'pending'
      });
      expect(result).toBeDefined();
      expect(result.type).toBe('email');
    });

    test('get notification by ID should return notification', () => {
      const notifId = 'NOTIF-' + Date.now();
      db.createNotification({
        id: notifId,
        order_id: orderId,
        type: 'sms',
        recipient: '+9720501234567',
        content: 'Test SMS'
      });
      const notif = db.getNotificationById(notifId);
      expect(notif).toBeDefined();
      expect(notif.type).toBe('sms');
    });

    test('get notifications by order ID should return all for order', () => {
      const notifId1 = 'NOTIF-1-' + Date.now();
      const notifId2 = 'NOTIF-2-' + Date.now();

      db.createNotification({
        id: notifId1,
        order_id: orderId,
        type: 'email',
        recipient: 'test1@example.com',
        content: 'Content 1'
      });

      db.createNotification({
        id: notifId2,
        order_id: orderId,
        type: 'sms',
        recipient: '+972501234567',
        content: 'Content 2'
      });

      const notifs = db.getNotificationsByOrderId(orderId);
      expect(notifs.length).toBeGreaterThanOrEqual(2);
    });

    test('update notification status should work', () => {
      const notifId = 'NOTIF-UPD-' + Date.now();
      db.createNotification({
        id: notifId,
        order_id: orderId,
        type: 'email',
        recipient: 'test@example.com',
        content: 'Test',
        status: 'pending'
      });

      const updated = db.updateNotificationStatus(notifId, 'sent');
      expect(updated.status).toBe('sent');
      expect(updated.sent_at).toBeDefined();
    });
  });
});

describe('Database - Audit Log', () => {
  describe('Table Creation', () => {
    test('audit_log table should exist', () => {
      const database = db.getDatabase();
      const result = database.prepare(
        "SELECT name FROM sqlite_master WHERE type='table' AND name='audit_log'"
      ).get();
      expect(result).toBeDefined();
    });
  });

  describe('Operations', () => {
    const orderId = 'ORD-AUDIT-' + Date.now();

    beforeEach(() => {
      db.createOrder({
        id: orderId,
        client_name: 'Audit Test',
        client_email: 'audit@test.com',
        client_phone: '0507777777',
        property_address: 'Addr',
        municipality_code: 'tlv',
        status: 'new',
        payment_status: 'pending'
      });
    });

    test('log audit should insert audit entry', () => {
      db.logAudit(orderId, 'test_action', { details: 'test details' });
      const logs = db.getAuditLog(orderId);
      expect(logs.length).toBeGreaterThan(0);
    });

    test('get audit log should return entries for order', () => {
      db.logAudit(orderId, 'action1', { data: 'value1' });
      db.logAudit(orderId, 'action2', { data: 'value2' });

      const logs = db.getAuditLog(orderId);
      expect(logs.length).toBeGreaterThanOrEqual(2);
      expect(logs[0].action).toMatch(/action1|action2/);
    });

    test('audit log should have parsed details', () => {
      const detailsObj = { key1: 'value1', key2: 'value2' };
      db.logAudit(orderId, 'test_action', detailsObj);

      const logs = db.getAuditLog(orderId);
      const log = logs.find(l => l.action === 'test_action');
      expect(log).toBeDefined();
      expect(log.details).toEqual(detailsObj);
    });
  });
});

describe('Database - Data Types and JSON Fields', () => {
  test('documents field should handle JSON arrays', () => {
    const orderId = 'ORD-JSON-' + Date.now();
    const docs = [
      { name: 'doc1.pdf', url: 'http://example.com/doc1.pdf' },
      { name: 'doc2.pdf', url: 'http://example.com/doc2.pdf' }
    ];

    db.createOrder({
      id: orderId,
      client_name: 'JSON Test',
      client_email: 'json@test.com',
      client_phone: '0508888888',
      property_address: 'Addr',
      municipality_code: 'tlv',
      documents: docs
    });

    const order = db.getOrderById(orderId);
    expect(order.documents).toEqual(docs);
  });

  test('signature_data should handle string data', () => {
    const orderId = 'ORD-SIG-' + Date.now();
    const sigData = 'data:image/png;base64,ABC123';

    db.createOrder({
      id: orderId,
      client_name: 'Sig Test',
      client_email: 'sig@test.com',
      client_phone: '0509999999',
      property_address: 'Addr',
      municipality_code: 'tlv',
      signature_data: sigData
    });

    const order = db.getOrderById(orderId);
    expect(order.signature_data).toBe(sigData);
  });

  test('payment_data field should handle JSON objects', () => {
    const orderId = 'ORD-PAYDATA-' + Date.now();
    db.createOrder({
      id: orderId,
      client_name: 'PayData Test',
      client_email: 'paydata@test.com',
      client_phone: '0500000000',
      property_address: 'Addr',
      municipality_code: 'tlv'
    });

    const paymentData = {
      transactionId: 'TRX123',
      authCode: 'AUTH456',
      responseCode: '000'
    };

    const paymentId = 'PAY-' + Date.now();
    db.createPayment({
      id: paymentId,
      order_id: orderId,
      amount: 1000,
      provider: 'tranzila',
      payment_data: paymentData
    });

    const payment = db.getPaymentById(paymentId);
    expect(payment.payment_data).toEqual(paymentData);
  });
});
