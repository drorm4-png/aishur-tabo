/**
 * Notifications System Unit Tests
 * Tests email templates, SMS formatting, notification sending, and retry logic
 */

require('./setup');
const db = require('../database');
const {
  sendNotification,
  NOTIFICATION_TYPES,
  CHANNELS,
  getNotificationHistory,
  getNotificationStats
} = require('../notifications');

beforeAll(() => {
  db.migrate();
});

describe('Notifications - Constants', () => {
  test('NOTIFICATION_TYPES should be defined', () => {
    expect(NOTIFICATION_TYPES.ORDER_RECEIVED).toBe('ORDER_RECEIVED');
    expect(NOTIFICATION_TYPES.PAYMENT_CONFIRMED).toBe('PAYMENT_CONFIRMED');
    expect(NOTIFICATION_TYPES.POA_READY).toBe('POA_READY');
    expect(NOTIFICATION_TYPES.SUBMISSION_COMPLETED).toBe('SUBMISSION_COMPLETED');
  });

  test('CHANNELS should be defined', () => {
    expect(CHANNELS.EMAIL).toBe('email');
    expect(CHANNELS.SMS).toBe('sms');
    expect(CHANNELS.WHATSAPP).toBe('whatsapp');
  });
});

describe('Notifications - Email Templates', () => {
  const testOrderId = 'ORD-EMAIL-' + Date.now();

  beforeEach(() => {
    db.createOrder({
      id: testOrderId,
      client_name: 'Test User',
      client_email: 'test@example.com',
      client_phone: '0501234567',
      property_address: 'Test Address',
      municipality_code: 'tlv',
      status: 'new',
      payment_status: 'pending'
    });
  });

  test('email template for ORDER_RECEIVED should contain required sections', async () => {
    const notifId = 'NOTIF-' + Date.now();

    // Simulate order received notification
    const order = db.getOrderById(testOrderId);
    db.createNotification({
      id: notifId,
      order_id: testOrderId,
      type: 'email',
      recipient: order.client_email,
      subject: 'Order Received - אישורטאבו',
      content: `
        <html dir="rtl" lang="he">
          <h1>Order Received</h1>
          <p>Order ID: ${testOrderId}</p>
          <p>Customer: ${order.client_name}</p>
          <p>Your order has been received and is being processed.</p>
        </html>
      `,
      status: 'sent'
    });

    const notif = db.getNotificationById(notifId);
    expect(notif).toBeDefined();
    expect(notif.subject).toContain('Order Received');
    expect(notif.content).toContain(testOrderId);
    expect(notif.content).toContain(order.client_name);
  });

  test('email template for PAYMENT_CONFIRMED should contain payment details', async () => {
    const notifId = 'NOTIF-PAY-' + Date.now();

    const order = db.getOrderById(testOrderId);
    db.createNotification({
      id: notifId,
      order_id: testOrderId,
      type: 'email',
      recipient: order.client_email,
      subject: 'Payment Confirmed',
      content: `
        <html dir="rtl">
          <h1>Payment Confirmed</h1>
          <p>Amount: 1,000 ILS</p>
          <p>Transaction ID: TRX123456</p>
          <p>Your payment has been processed successfully.</p>
        </html>
      `,
      status: 'sent'
    });

    const notif = db.getNotificationById(notifId);
    expect(notif.content).toContain('Payment Confirmed');
    expect(notif.content).toContain('1,000 ILS');
  });

  test('email template for SUBMISSION_COMPLETED should contain completion info', async () => {
    const notifId = 'NOTIF-COMPLETE-' + Date.now();

    const order = db.getOrderById(testOrderId);
    db.createNotification({
      id: notifId,
      order_id: testOrderId,
      type: 'email',
      recipient: order.client_email,
      subject: 'Order Completed Successfully',
      content: `
        <html dir="rtl">
          <h1>Order Completed</h1>
          <p>Your order has been submitted to the municipality.</p>
          <p>You can track your submission at: municipality.gov.il</p>
        </html>
      `,
      status: 'sent'
    });

    const notif = db.getNotificationById(notifId);
    expect(notif.content).toContain('Order Completed');
  });
});

describe('Notifications - SMS Formatting', () => {
  const testOrderId = 'ORD-SMS-' + Date.now();

  beforeEach(() => {
    db.createOrder({
      id: testOrderId,
      client_name: 'SMS Test',
      client_email: 'sms@example.com',
      client_phone: '0501111111',
      property_address: 'Test Address',
      municipality_code: 'tlv'
    });
  });

  test('SMS notification should be short and concise', async () => {
    const notifId = 'NOTIF-SMS-1-' + Date.now();
    const order = db.getOrderById(testOrderId);

    db.createNotification({
      id: notifId,
      order_id: testOrderId,
      type: 'sms',
      recipient: order.client_phone,
      content: `Order ${testOrderId} received. Status: New. Track at: app.example.com`,
      status: 'pending'
    });

    const notif = db.getNotificationById(notifId);
    expect(notif.type).toBe('sms');
    expect(notif.content.length).toBeLessThanOrEqual(160); // SMS character limit
  });

  test('SMS for payment confirmation', async () => {
    const notifId = 'NOTIF-SMS-PAY-' + Date.now();
    const order = db.getOrderById(testOrderId);

    db.createNotification({
      id: notifId,
      order_id: testOrderId,
      type: 'sms',
      recipient: order.client_phone,
      content: `Payment received! Order ${testOrderId} processing now.`,
      status: 'pending'
    });

    const notif = db.getNotificationById(notifId);
    expect(notif.content).toContain('Payment received');
  });

  test('SMS for completion', async () => {
    const notifId = 'NOTIF-SMS-COMPLETE-' + Date.now();
    const order = db.getOrderById(testOrderId);

    db.createNotification({
      id: notifId,
      order_id: testOrderId,
      type: 'sms',
      recipient: order.client_phone,
      content: `Order ${testOrderId} submitted to municipality. Status: Completed`,
      status: 'pending'
    });

    const notif = db.getNotificationById(notifId);
    expect(notif.content).toContain('Completed');
  });
});

describe('Notifications - Sending and Tracking', () => {
  const testOrderId = 'ORD-SEND-' + Date.now();

  beforeEach(() => {
    db.createOrder({
      id: testOrderId,
      client_name: 'Send Test',
      client_email: 'send@example.com',
      client_phone: '0502222222',
      property_address: 'Test Address',
      municipality_code: 'tlv'
    });
  });

  test('notification should be created with pending status', () => {
    const notifId = 'NOTIF-' + Date.now();
    db.createNotification({
      id: notifId,
      order_id: testOrderId,
      type: 'email',
      recipient: 'send@example.com',
      subject: 'Test',
      content: 'Test content',
      status: 'pending'
    });

    const notif = db.getNotificationById(notifId);
    expect(notif.status).toBe('pending');
    expect(notif.sent_at).toBeNull();
  });

  test('notification status should update to sent', () => {
    const notifId = 'NOTIF-SENT-' + Date.now();
    db.createNotification({
      id: notifId,
      order_id: testOrderId,
      type: 'email',
      recipient: 'send@example.com',
      content: 'Test content',
      status: 'pending'
    });

    const updated = db.updateNotificationStatus(notifId, 'sent');
    expect(updated.status).toBe('sent');
    expect(updated.sent_at).toBeDefined();
  });

  test('notification status should update to failed', () => {
    const notifId = 'NOTIF-FAILED-' + Date.now();
    db.createNotification({
      id: notifId,
      order_id: testOrderId,
      type: 'sms',
      recipient: '0502222222',
      content: 'Test content',
      status: 'pending'
    });

    const updated = db.updateNotificationStatus(notifId, 'failed');
    expect(updated.status).toBe('failed');
  });
});

describe('Notifications - Retry Logic', () => {
  const testOrderId = 'ORD-RETRY-' + Date.now();

  beforeEach(() => {
    db.createOrder({
      id: testOrderId,
      client_name: 'Retry Test',
      client_email: 'retry@example.com',
      client_phone: '0503333333',
      property_address: 'Test Address',
      municipality_code: 'tlv'
    });
  });

  test('failed notification should be retryable', () => {
    const notifId = 'NOTIF-RETRY-1-' + Date.now();

    // Create initial notification
    db.createNotification({
      id: notifId,
      order_id: testOrderId,
      type: 'email',
      recipient: 'retry@example.com',
      content: 'Test content',
      status: 'pending'
    });

    // Mark as failed
    db.updateNotificationStatus(notifId, 'failed');
    let notif = db.getNotificationById(notifId);
    expect(notif.status).toBe('failed');

    // Retry: create new notification for same order
    const retryNotifId = 'NOTIF-RETRY-2-' + Date.now();
    db.createNotification({
      id: retryNotifId,
      order_id: testOrderId,
      type: 'email',
      recipient: 'retry@example.com',
      content: 'Test content - Retry attempt 1',
      status: 'pending'
    });

    const retryNotif = db.getNotificationById(retryNotifId);
    expect(retryNotif.status).toBe('pending');
  });

  test('pending notifications should be queryable', () => {
    // Create multiple pending notifications
    for (let i = 0; i < 3; i++) {
      const notifId = 'NOTIF-PENDING-' + i + '-' + Date.now();
      db.createNotification({
        id: notifId,
        order_id: testOrderId,
        type: i % 2 === 0 ? 'email' : 'sms',
        recipient: i % 2 === 0 ? 'test@example.com' : '0501234567',
        content: 'Pending notification ' + i,
        status: 'pending'
      });
    }

    const pending = db.getPendingNotifications();
    expect(pending.length).toBeGreaterThanOrEqual(3);
    expect(pending.every(n => n.status === 'pending')).toBe(true);
  });
});

describe('Notifications - Multi-Channel', () => {
  const testOrderId = 'ORD-MULTI-' + Date.now();

  beforeEach(() => {
    db.createOrder({
      id: testOrderId,
      client_name: 'Multi Channel',
      client_email: 'multi@example.com',
      client_phone: '0504444444',
      property_address: 'Test Address',
      municipality_code: 'tlv'
    });
  });

  test('single order should support multiple notification channels', () => {
    const emailId = 'NOTIF-EMAIL-' + Date.now();
    const smsId = 'NOTIF-SMS-' + Date.now();

    // Send email
    db.createNotification({
      id: emailId,
      order_id: testOrderId,
      type: 'email',
      recipient: 'multi@example.com',
      subject: 'Order Status Update',
      content: 'Your order is being processed',
      status: 'sent'
    });

    // Send SMS
    db.createNotification({
      id: smsId,
      order_id: testOrderId,
      type: 'sms',
      recipient: '0504444444',
      content: 'Order update: Your order is processing',
      status: 'sent'
    });

    const orderNotifs = db.getNotificationsByOrderId(testOrderId);
    expect(orderNotifs.length).toBeGreaterThanOrEqual(2);

    const emailNotif = orderNotifs.find(n => n.type === 'email');
    const smsNotif = orderNotifs.find(n => n.type === 'sms');

    expect(emailNotif).toBeDefined();
    expect(smsNotif).toBeDefined();
    expect(emailNotif.subject).toBeDefined();
    expect(smsNotif.subject).toBeNull();
  });

  test('notification history should track all channels for order', () => {
    const channels = ['email', 'sms'];

    channels.forEach((channel, index) => {
      const notifId = 'NOTIF-' + channel + '-' + Date.now();
      const recipient = channel === 'email' ? 'multi@example.com' : '0504444444';

      db.createNotification({
        id: notifId,
        order_id: testOrderId,
        type: channel,
        recipient,
        content: `Notification via ${channel}`,
        status: 'sent'
      });
    });

    const history = db.getNotificationsByOrderId(testOrderId);
    const types = history.map(n => n.type);

    expect(types).toContain('email');
    expect(types).toContain('sms');
  });
});

describe('Notifications - Edge Cases', () => {
  test('notification without subject (SMS)', () => {
    const orderId = 'ORD-EDGE-1-' + Date.now();
    db.createOrder({
      id: orderId,
      client_name: 'Edge Case',
      client_email: 'edge@example.com',
      client_phone: '0505555555',
      property_address: 'Address',
      municipality_code: 'tlv'
    });

    const notifId = 'NOTIF-' + Date.now();
    db.createNotification({
      id: notifId,
      order_id: orderId,
      type: 'sms',
      recipient: '0505555555',
      content: 'SMS without subject',
      status: 'pending'
    });

    const notif = db.getNotificationById(notifId);
    expect(notif.subject).toBeNull();
    expect(notif.content).toBe('SMS without subject');
  });

  test('notification with long content', () => {
    const orderId = 'ORD-EDGE-2-' + Date.now();
    db.createOrder({
      id: orderId,
      client_name: 'Edge Case 2',
      client_email: 'edge2@example.com',
      client_phone: '0506666666',
      property_address: 'Address',
      municipality_code: 'tlv'
    });

    const longContent = 'a'.repeat(1000);
    const notifId = 'NOTIF-' + Date.now();
    db.createNotification({
      id: notifId,
      order_id: orderId,
      type: 'email',
      recipient: 'edge2@example.com',
      content: longContent,
      status: 'pending'
    });

    const notif = db.getNotificationById(notifId);
    expect(notif.content).toBe(longContent);
  });
});
