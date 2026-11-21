# אישורטאבו - Integration Checklist

## New Modules Created

### 1. notifications.js (703 lines)
- [x] Multi-channel notification system
- [x] Email templates in Hebrew
- [x] SMS via Twilio
- [x] WhatsApp support
- [x] Retry logic with configurable attempts
- [x] Notification history tracking
- [x] Admin alert notifications
- [x] Template variable interpolation

**Key Exports:**
- `sendNotification(orderId, type, data)`
- `getNotificationHistory(orderId)`
- `getNotificationStats()`
- `NOTIFICATION_TYPES` (7 types)
- `CHANNELS` (3 channels)

**Test:** Send ORDER_RECEIVED notification to test client

---

### 2. whatsapp-handler.js (516 lines)
- [x] Twilio WhatsApp webhook receiver
- [x] File attachment handling (PDF, images)
- [x] Automatic file download and storage
- [x] Order matching by phone number
- [x] File organization in uploads/poa-signed/
- [x] Order status updates
- [x] Confirmation messages
- [x] Signature validation (optional)

**Key Routes:**
- `POST /whatsapp/webhook` - Receive messages
- `POST /whatsapp/send` - Send text message
- `POST /whatsapp/send-poa` - Send POA PDF
- `POST /whatsapp/receive-poa` - Manual upload
- `GET /whatsapp/status/:orderId` - Check status

**Test:** Send test message to WhatsApp number, verify file download

---

### 3. payment-receipt.js (275 lines)
- [x] PDF receipt generation
- [x] HTML receipt generation
- [x] VAT calculation (17%)
- [x] Service fee inclusion
- [x] Hebrew formatting
- [x] Professional layout
- [x] Print-friendly design

**Key Exports:**
- `generatePaymentReceiptPDF(paymentData)`
- `generatePaymentReceiptHTML(paymentData)`

**Test:** Generate receipt after payment, verify formatting

---

### 4. pipeline.js (632 lines)
- [x] Order lifecycle orchestration
- [x] 7-step processing pipeline
- [x] Automatic state transitions
- [x] Retry logic for failed steps
- [x] Notification integration at each stage
- [x] Step history tracking
- [x] External event handling
- [x] Error recovery

**Key Exports:**
- `startPipeline(orderId)`
- `retryStep(orderId, step)`
- `getPipelineStatus(orderId)`
- `markPOAAsReceived(orderId)`
- `markSubmissionAsCompleted(orderId)`

**Test:** Start pipeline with test order, verify transitions

---

## Integration Steps

### Step 1: Install Dependencies
```bash
npm install nodemailer twilio pdfkit multer
```

### Step 2: Update server.js

#### Import modules
```javascript
const { sendNotification } = require('./notifications');
const { router: whatsappRouter } = require('./whatsapp-handler');
const { startPipeline, markPOAAsReceived } = require('./pipeline');
const { generatePaymentReceiptPDF } = require('./payment-receipt');
```

#### Mount WhatsApp routes
```javascript
app.use('/whatsapp', whatsappRouter);
```

#### Update payment webhook to start pipeline
```javascript
// In /api/payment/webhook/tranzila endpoint
if (orderId && (status === 'completed' || status === 'success')) {
  // ... existing code to update order ...
  
  // Start processing pipeline
  startPipeline(orderId).catch(err => {
    console.error('Pipeline start error:', err);
  });
}
```

#### Add POA received endpoint
```javascript
app.post('/api/poa/received', (req, res) => {
  try {
    const { orderId } = req.body;
    const success = markPOAAsReceived(orderId);
    res.json({ success, message: 'POA marked as received' });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});
```

#### Add receipt download endpoint
```javascript
app.get('/api/payment/receipt/:orderId', async (req, res) => {
  try {
    const { orderId } = req.params;
    const orders = loadOrders();
    const order = orders.find(o => o.id === orderId);
    
    if (!order) {
      return res.status(404).json({ success: false, error: 'Order not found' });
    }
    
    const { generatePaymentReceiptPDF } = require('./payment-receipt');
    const buffer = await generatePaymentReceiptPDF({
      orderId,
      customerName: order.sellerName,
      customerEmail: order.email,
      customerPhone: order.phone,
      amount: order.totalAmount || 0,
      subtotal: order.municipalFee || 0,
      serviceFee: 350,
      vat: Math.round((order.municipalFee + 350) * 0.17),
      gateway: order.paymentGateway || 'tranzila',
      transactionId: order.transactionId
    });
    
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="receipt-${orderId}.pdf"`);
    res.send(buffer);
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});
```

### Step 3: Configure Environment Variables

Create or update `.env`:

```env
# Email Configuration (Gmail example)
SMTP_HOST=smtp.gmail.com
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=your-email@gmail.com
SMTP_PASS=your-app-specific-password

# Twilio Configuration
TWILIO_ACCOUNT_SID=ACxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
TWILIO_AUTH_TOKEN=your_auth_token_here
TWILIO_PHONE_NUMBER=+1234567890
TWILIO_WHATSAPP_NUMBER=+1234567890
VALIDATE_TWILIO_SIGNATURE=true

# Payment Configuration
TRANZILA_SUPPLIER=your_supplier_id
TRANZILA_TOKEN=your_token
SERVICE_FEE=350

# System Configuration
ADMIN_EMAIL=admin@ishurutabu.co.il
BASE_URL=https://ishurutabu.co.il
ENABLE_NOTIFICATIONS=true
NOTIFICATION_MAX_RETRIES=3
NOTIFICATION_RETRY_DELAY=5000
```

### Step 4: Create Required Directories

```bash
mkdir -p data
mkdir -p uploads/poa-signed
```

### Step 5: Update Order Schema

Ensure orders.json includes these fields:
```javascript
{
  // ... existing fields ...
  
  // For notifications
  email: "client@example.com",
  phone: "+972505551234",
  
  // For payment
  paymentStatus: "paid",
  transactionId: "TXN-123456",
  totalAmount: 3465,
  
  // For POA
  poaPath: "uploads/POA-ORD-123456.pdf",
  poaGeneratedAt: "2024-04-10T12:00:00Z",
  poaReceivedAt: "2024-04-10T13:00:00Z",
  
  // For pipeline
  status: "poa_signing",
  submittedAt: "2024-04-10T14:00:00Z",
  completedAt: "2024-04-10T16:00:00Z"
}
```

---

## Testing Checklist

### Pre-Launch Tests

- [ ] Test email sending
  - Check SMTP credentials
  - Send test email to SMTP_USER
  - Verify Hebrew characters display correctly
  
- [ ] Test SMS sending
  - Check Twilio account balance
  - Send test SMS
  - Verify Israeli phone number formatting

- [ ] Test WhatsApp integration
  - Configure webhook URL in Twilio
  - Send test message to WhatsApp number
  - Verify file attachment downloads
  - Check file storage in uploads/poa-signed/

- [ ] Test payment receipt generation
  - Create test payment data
  - Generate PDF receipt
  - Generate HTML receipt
  - Verify formatting and content

- [ ] Test pipeline flow
  - Create new order
  - Complete payment
  - Verify ORDER_RECEIVED notification sent
  - Verify PAYMENT_CONFIRMED notification sent
  - Verify POA_READY notification sent
  - Mark POA as received
  - Verify SUBMISSION_STARTED notification sent
  - Complete submission manually
  - Verify SUBMISSION_COMPLETED notification sent

### Production Checks

- [ ] Email rate limiting configured
- [ ] Twilio API keys secured (env vars only)
- [ ] Webhook URL uses HTTPS
- [ ] Error logging configured
- [ ] Backup notification channel (SMS) available if email fails
- [ ] Admin email configured for alerts
- [ ] Orders.json backup strategy in place
- [ ] File upload limits configured (25MB WhatsApp)
- [ ] Phone number validation consistent across modules

---

## Notification Flow Examples

### Successful Order Path

```
1. Order Created
   └─> sendNotification('ORDER_RECEIVED')
   
2. Payment Received
   └─> sendNotification('PAYMENT_CONFIRMED')
   └─> startPipeline()
   
3. POA Generated
   └─> sendNotification('POA_READY')
   
4. Client Signs and Sends via WhatsApp
   └─> whatsapp-handler receives file
   └─> markPOAAsReceived()
   └─> sendNotification('POA_RECEIVED')
   
5. Submit to Municipality
   └─> sendNotification('SUBMISSION_STARTED')
   
6. Municipality Approves
   └─> markSubmissionAsCompleted()
   └─> sendNotification('SUBMISSION_COMPLETED')
```

### Error Handling Path

```
If any step fails:
   └─> sendNotification('SUBMISSION_FAILED')
   └─> Send email to ADMIN_EMAIL
   └─> Record error in pipeline state
   └─> Enable retryStep() for recovery
```

---

## API Endpoints Reference

### Notifications
- `POST /api/notifications/send` - Send notification (internal)
- `GET /api/notifications/history/:orderId` - Get notification history

### WhatsApp
- `POST /whatsapp/webhook` - Receive messages (Twilio)
- `POST /whatsapp/send` - Send message
- `POST /whatsapp/send-poa` - Send POA PDF
- `POST /whatsapp/receive-poa` - Upload signed POA
- `GET /whatsapp/status/:orderId` - Check status

### Pipeline
- `POST /api/pipeline/start/:orderId` - Start pipeline
- `POST /api/pipeline/retry/:orderId/:step` - Retry step
- `GET /api/pipeline/status/:orderId` - Get status
- `POST /api/poa/received` - Mark POA received

### Payment
- `GET /api/payment/receipt/:orderId` - Download receipt

---

## Troubleshooting

### Notifications not sending
- Check SMTP credentials in .env
- Verify email account allows app passwords
- Check internet connectivity
- Review console logs for [NOTIFICATION] prefix

### WhatsApp webhook not receiving
- Verify webhook URL in Twilio settings
- Check firewall allows webhooks
- Enable VALIDATE_TWILIO_SIGNATURE=false for testing
- Review console logs for [WhatsApp] prefix

### Pipeline not advancing
- Check order status in orders.json
- Verify payment status is "paid"
- Check for lastError in pipeline state
- Review console logs for [PIPELINE] prefix

### PDF receipt not generating
- Verify pdfkit is installed
- Check file permissions for uploads/
- Review error message in response

---

## Performance Notes

- Notifications use async/await with optional retry
- WhatsApp file downloads run in background
- Pipeline processing is non-blocking
- Receipt generation is synchronous (< 1 second)
- Email templates are cached in memory

---

## Security Considerations

- All sensitive credentials in environment variables only
- Twilio signatures validated (optional configurable)
- File uploads limited to 25MB
- Only whitelisted MIME types accepted
- Phone numbers normalized before use
- Order IDs required for all operations

---

## Next Steps for Other Teams

### Database Team
- Add `notifications` table for persistent history
- Add `pipeline_state` table for state tracking
- Add indexes on orderId, phone, email

### Frontend Team
- Add notification preferences UI
- Add order status tracking page
- Add receipt download button
- Add WhatsApp QR code display

### Automation Team
- Integrate municipality submission automation
- Add status polling from municipality systems
- Add approval detection logic

### Admin Dashboard
- Add notification statistics widget
- Add order pipeline visualization
- Add failure alert system
- Add retry controls

---

## Support Resources

- **MODULES_GUIDE.md** - Detailed function documentation
- **notifications.js** - Source code with inline comments
- **whatsapp-handler.js** - Source code with inline comments
- **pipeline.js** - Source code with inline comments
- **payment-receipt.js** - Source code with inline comments

**Contact:** support@ishurutabu.co.il
