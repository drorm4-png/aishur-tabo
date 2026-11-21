# אישורטאבו - Modules Implementation Guide

## Overview

Four new modules have been created to enhance the IshuruTabu system:

1. **notifications.js** - Multi-channel notification system
2. **whatsapp-handler.js** - WhatsApp integration for POA signing
3. **payment-receipt.js** - Payment receipt generation
4. **pipeline.js** - Order processing orchestration

---

## 1. notifications.js

### Purpose
Sends notifications to clients at each stage of their order through email, SMS, and WhatsApp.

### Key Features
- **Multi-channel delivery**: Email, SMS, WhatsApp
- **Beautiful HTML email templates** in Hebrew with אישורטאבו branding
- **Automatic retry logic** (configurable max retries)
- **Notification history** tracking
- **Admin alerts** for failures

### Exported Functions

#### `sendNotification(orderId, type, data)`
Main function to send notifications.

**Parameters:**
- `orderId` (string): Order ID
- `type` (string): Notification type (see NOTIFICATION_TYPES)
- `data` (object): Template variables including clientName, email, phone, municipality, etc.

**Returns:**
```javascript
{
  success: boolean,
  notificationId: string,
  channels: Array<string>,
  results: Object,
  error?: string
}
```

**Example:**
```javascript
const { sendNotification } = require('./notifications');

await sendNotification('ORD-123456', 'ORDER_RECEIVED', {
  clientName: 'דוד כהן',
  email: 'david@example.com',
  phone: '+972505551234',
  municipality: 'תל אביב',
  orderId: 'ORD-123456',
  trackingUrl: 'https://ishurutabu.co.il/order/ORD-123456'
});
```

#### `getNotificationHistory(orderId)`
Retrieve all notifications sent for an order.

**Parameters:**
- `orderId` (string): Order ID

**Returns:**
```javascript
Array<{
  id: string,
  orderId: string,
  type: string,
  timestamp: ISO8601,
  channels: Array<string>,
  results: Object
}>
```

#### `getNotificationStats()`
Get overall notification statistics.

**Returns:**
```javascript
{
  total: number,
  successful: number,
  failed: number,
  queue_size: number
}
```

### Notification Types

| Type | Channels | When Triggered |
|------|----------|---|
| `ORDER_RECEIVED` | Email + SMS | Order created |
| `PAYMENT_CONFIRMED` | Email + SMS | Payment processed |
| `POA_READY` | Email + WhatsApp | POA generated and ready to sign |
| `POA_RECEIVED` | Email | Signed POA received from client |
| `SUBMISSION_STARTED` | SMS | Automation begins submission |
| `SUBMISSION_COMPLETED` | Email + SMS | Municipality approves |
| `SUBMISSION_FAILED` | Email + SMS (+ admin) | Process fails |

### Environment Variables

```env
# Email configuration
SMTP_HOST=smtp.gmail.com
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=your-email@gmail.com
SMTP_PASS=your-app-password

# Twilio configuration
TWILIO_ACCOUNT_SID=your-sid
TWILIO_AUTH_TOKEN=your-token
TWILIO_PHONE_NUMBER=+1234567890
TWILIO_WHATSAPP_NUMBER=+1234567890

# Notification settings
ADMIN_EMAIL=admin@ishurutabu.co.il
ENABLE_NOTIFICATIONS=true
NOTIFICATION_MAX_RETRIES=3
NOTIFICATION_RETRY_DELAY=5000
```

---

## 2. whatsapp-handler.js

### Purpose
Manages WhatsApp communication for POA signing flow and document exchange.

### Key Features
- **Webhook endpoint** for receiving WhatsApp messages
- **Automatic file download** from WhatsApp (PDF/images)
- **File organization** in `uploads/poa-signed/` directory
- **Order status updates** when POA received
- **Confirmation messages** to clients
- **Twilio signature validation**

### Exported Functions and Routes

#### Router Setup
```javascript
const { router } = require('./whatsapp-handler');
app.use('/whatsapp', router);
```

#### Routes

**POST /webhook**
Receives incoming WhatsApp messages from Twilio webhook.
- Validates Twilio signature
- Downloads attachments
- Matches phone to order
- Updates order status
- Sends confirmation

**POST /send**
Send a text message to client.
```javascript
POST /whatsapp/send
{
  "orderId": "ORD-123456",
  "phoneNumber": "+972505551234",
  "message": "שלום, זה הודעת בדיקה"
}
```

**POST /send-poa**
Send POA PDF to client for signing.
```javascript
POST /whatsapp/send-poa
{
  "orderId": "ORD-123456",
  "phoneNumber": "+972505551234",
  "poaUrl": "https://ishurutabu.co.il/api/uploads/POA-ORD-123456.pdf"
}
```

**POST /receive-poa**
Upload signed POA from web form (manual upload).
```javascript
POST /whatsapp/receive-poa
FormData: {
  "orderId": "ORD-123456",
  "phoneNumber": "+972505551234",
  "file": <binary PDF/image>
}
```

**GET /status/:orderId**
Check WhatsApp status for an order.
```javascript
GET /whatsapp/status/ORD-123456
Response: {
  "orderId": "ORD-123456",
  "phone": "+972505551234",
  "poaReceivedAt": "2024-04-10T12:30:00Z",
  "poaReceivedVia": "whatsapp",
  "status": "poa_received"
}
```

### Twilio Configuration

In Twilio console:
1. Set webhook URL: `https://yourdomain.com/whatsapp/webhook`
2. Method: POST
3. Enable WhatsApp for your account

### File Organization

```
uploads/
  poa-signed/
    signed-poa-whatsapp-ORD-123456-1712764800000.pdf
    signed-poa-ORD-123456-1712764900000.jpg
```

---

## 3. payment-receipt.js

### Purpose
Generates professional PDF and HTML payment receipts with VAT details.

### Key Features
- **PDF generation** with pdfkit
- **HTML responsive design** for web viewing/printing
- **VAT calculation** (17% Israeli VAT)
- **Multi-language** (Hebrew and English)
- **Receipt tracking** for accounting

### Exported Functions

#### `generatePaymentReceiptPDF(paymentData)`
Generate receipt as PDF buffer.

**Parameters:**
```javascript
{
  orderId: string,
  customerName: string,
  customerEmail: string,
  customerPhone: string,
  amount: number,
  subtotal: number,
  serviceFee: number,
  vat: number,
  gateway: 'tranzila' | 'cardcom',
  transactionId: string,
  authCode?: string
}
```

**Returns:** Promise<Buffer>

**Example:**
```javascript
const { generatePaymentReceiptPDF } = require('./payment-receipt');

const buffer = await generatePaymentReceiptPDF({
  orderId: 'ORD-123456',
  customerName: 'דוד כהן',
  customerEmail: 'david@example.com',
  customerPhone: '+972505551234',
  amount: 3465,
  subtotal: 2500,
  serviceFee: 350,
  vat: 615,
  gateway: 'tranzila',
  transactionId: 'TXN-1234567890'
});

// Save to file
fs.writeFileSync('receipt.pdf', buffer);
```

#### `generatePaymentReceiptHTML(paymentData)`
Generate receipt as HTML string.

**Parameters:** Same as PDF function

**Returns:** Promise<string>

**Example:**
```javascript
const { generatePaymentReceiptHTML } = require('./payment-receipt');

const html = await generatePaymentReceiptHTML({...});
// Serve or send via email
```

---

## 4. pipeline.js

### Purpose
Orchestrates the complete order lifecycle with automatic state management and error handling.

### Order Lifecycle

```
NEW_ORDER
    ↓
VALIDATE_PAYMENT (wait for payment)
    ↓
GENERATE_POA
    ↓
WAIT_POA_SIGNATURE (wait for client to sign)
    ↓
SUBMIT_TO_MUNICIPALITY
    ↓
MONITOR_SUBMISSION (wait for municipality response)
    ↓
PROCESS_COMPLETION
    ↓
COMPLETED
```

### Key Features
- **Automatic state transitions**
- **Retry logic** for failed steps
- **Notification integration** at each stage
- **Step history** tracking
- **Error handling** with admin alerts
- **External event handling** (POA signature, municipality approval)

### Exported Functions

#### `startPipeline(orderId)`
Start the processing pipeline for a new order.

**Parameters:**
- `orderId` (string): Order ID

**Returns:**
```javascript
{
  orderId: string,
  currentStep: string,
  status: string,
  stepHistory: Array,
  lastError?: string
}
```

**Example:**
```javascript
const { startPipeline } = require('./pipeline');

const result = await startPipeline('ORD-123456');
console.log(result.status); // 'poa_signing' (waiting for client)
```

#### `retryStep(orderId, step)`
Retry a failed step.

**Parameters:**
- `orderId` (string): Order ID
- `step` (string): Step name to retry

**Returns:**
```javascript
{
  success: boolean,
  nextStep?: string,
  error?: string
}
```

**Retryable Steps:**
- `VALIDATE_PAYMENT`
- `GENERATE_POA`
- `SUBMIT_TO_MUNICIPALITY`

#### `getPipelineStatus(orderId)`
Get current pipeline status for an order.

**Parameters:**
- `orderId` (string): Order ID

**Returns:**
```javascript
{
  orderId: string,
  currentStep: string,
  status: string,
  order: {...},
  stepHistory: Array,
  lastError?: string,
  retryCount: number,
  startedAt: ISO8601,
  duration: milliseconds
}
```

#### `markPOAAsReceived(orderId)`
Mark POA as received by client (call from whatsapp-handler or web form).

**Parameters:**
- `orderId` (string): Order ID

**Returns:** boolean

**Example:**
```javascript
const { markPOAAsReceived } = require('./pipeline');

// Called when POA is received via WhatsApp or web form
markPOAAsReceived('ORD-123456');
// Pipeline advances to SUBMIT_TO_MUNICIPALITY step
```

#### `markSubmissionAsCompleted(orderId, municipalityResponse)`
Mark submission as completed (call when municipality approves).

**Parameters:**
- `orderId` (string): Order ID
- `municipalityResponse` (object, optional): Municipality response details

**Returns:** boolean

**Example:**
```javascript
const { markSubmissionAsCompleted } = require('./pipeline');

markSubmissionAsCompleted('ORD-123456', {
  approvalDate: '2024-04-10',
  certificateNumber: 'CERT-12345',
  municipalityName: 'תל אביב'
});
// Pipeline completes
```

### Pipeline Steps

| Step | Purpose | Conditions |
|------|---------|---|
| `NEW_ORDER` | Validate order data | Runs automatically |
| `VALIDATE_PAYMENT` | Check payment received | Waits for payment status |
| `GENERATE_POA` | Create POA PDF | Automatic |
| `WAIT_POA_SIGNATURE` | Wait for client signature | Waits for `markPOAAsReceived()` |
| `SUBMIT_TO_MUNICIPALITY` | Submit to municipality | Automatic after POA received |
| `MONITOR_SUBMISSION` | Track municipality response | Waits for `markSubmissionAsCompleted()` |
| `PROCESS_COMPLETION` | Finalize order | Automatic |

---

## Integration with server.js

### Example: Add pipeline webhook endpoint

```javascript
const { startPipeline, markPOAAsReceived } = require('./pipeline');

// Start pipeline when order is paid
app.post('/api/payment/webhook/tranzila', express.urlencoded({ extended: true }), (req, res) => {
  // ... existing webhook code ...
  
  if (orderId && status === 'success') {
    const orders = loadOrders();
    const orderIndex = orders.findIndex(o => o.id === orderId);
    if (orderIndex !== -1) {
      orders[orderIndex].paymentStatus = 'paid';
      saveOrders(orders);
      
      // Start pipeline
      startPipeline(orderId).catch(err => 
        console.error('Pipeline error:', err)
      );
    }
  }
  
  res.send('OK');
});

// Mark POA as received when uploaded
app.post('/api/poa/received', (req, res) => {
  const { orderId } = req.body;
  
  const success = markPOAAsReceived(orderId);
  
  res.json({ success });
});
```

### Example: Mount WhatsApp routes

```javascript
const { router: whatsappRouter } = require('./whatsapp-handler');

app.use('/whatsapp', whatsappRouter);
```

---

## Environment Configuration

### Required Dependencies

```json
{
  "nodemailer": "^6.9.0",
  "twilio": "^4.0.0",
  "pdfkit": "^0.13.0",
  "express": "^4.18.0",
  "multer": "^1.4.5"
}

```

### Environment Variables

```env
# Email
SMTP_HOST=smtp.gmail.com
SMTP_PORT=587
SMTP_USER=your-email@gmail.com
SMTP_PASS=your-password

# Twilio
TWILIO_ACCOUNT_SID=AC...
TWILIO_AUTH_TOKEN=...
TWILIO_PHONE_NUMBER=+1234567890
TWILIO_WHATSAPP_NUMBER=+1234567890

# Payment
TRANZILA_SUPPLIER=your-supplier
TRANZILA_TOKEN=your-token
SERVICE_FEE=350

# System
ADMIN_EMAIL=admin@ishurutabu.co.il
BASE_URL=https://ishurutabu.co.il
ENABLE_NOTIFICATIONS=true
```

---

## Testing

### Test Notifications
```bash
curl -X POST http://localhost:3000/api/notifications/test \
  -H "Content-Type: application/json" \
  -d '{
    "orderId": "TEST-001",
    "type": "ORDER_RECEIVED",
    "clientName": "Test User",
    "email": "test@example.com",
    "phone": "+972505551234",
    "municipality": "Test City"
  }'
```

### Test WhatsApp Webhook
```bash
curl -X POST http://localhost:3000/whatsapp/webhook \
  -d "From=whatsapp:%2B972505551234&To=whatsapp:%2B1234567890&Body=Test"
```

### Test Pipeline
```bash
curl -X POST http://localhost:3000/api/pipeline/start \
  -H "Content-Type: application/json" \
  -d '{"orderId": "ORD-123456"}'
```

---

## Monitoring & Logging

All modules log to console with prefixes:
- `[NOTIFICATION]` - Notifications module
- `[WhatsApp]` - WhatsApp handler
- `[PIPELINE]` - Pipeline orchestrator

Check logs in production:
```bash
# View real-time logs
tail -f /var/log/application.log | grep PIPELINE

# Count notifications
grep -c "\[NOTIFICATION\]" /var/log/application.log
```

---

## File Locations

- `/notifications.js` - Notification system (29KB)
- `/whatsapp-handler.js` - WhatsApp integration (15KB)
- `/payment-receipt.js` - Receipt generation (12KB)
- `/pipeline.js` - Order orchestration (20KB)
- `/uploads/poa-signed/` - Received signed POAs
- `/data/orders.json` - Order storage

---

## Support

For issues or questions, contact support@ishurutabu.co.il
