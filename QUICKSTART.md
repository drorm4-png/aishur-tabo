# אישורטאבו - Quick Start Guide

Get the Playwright automation engine running in 5 minutes.

## 1. Installation

```bash
npm install
```

This installs:
- `playwright` - Browser automation
- `nodemailer` - Email handling
- `dotenv` - Environment configuration

## 2. Configuration

Copy `.env.example` to `.env`:

```bash
cp .env.example .env
```

Fill in your SMTP credentials:

```env
SMTP_HOST=smtp.gmail.com
SMTP_PORT=587
SMTP_USER=your-email@gmail.com
SMTP_PASS=your-app-specific-password
SENDER_EMAIL=your-email@gmail.com
BASE_URL=https://your-api-server.com
```

**For Gmail users:**
1. Enable 2-Factor Authentication
2. Generate an app-specific password
3. Use that password in SMTP_PASS (not your regular Gmail password)

## 3. Run Your First Submission

### Option A: Email Submission (Simplest)

```javascript
const { processOrder } = require('./automation');

const order = {
  id: 'ORDER-001',
  propertyAddress: 'רחוב דיזנגוף 50, תל אביב',
  parcelNumber: '12345/6789',
  ownerName: 'דוד כהן',
  senderName: 'עו"ד יוסף לוי',
  senderEmail: 'your-email@gmail.com',
  senderPhone: '+972-3-1234567',
  documents: {
    poa: '/path/to/poa.pdf',
    saleContract: '/path/to/contract.pdf',
    idCopies: '/path/to/id.pdf',
    arnonaForm: '/path/to/arnona.pdf'
  }
};

const municipality = {
  name: 'עיריית תל אביב - יפו',
  city: 'תל אביב',
  email: 'approval@tel-aviv.gov.il',
  submissionType: 'email'
};

const result = await processOrder(order, municipality);
console.log('Confirmation:', result.confirmationNumber);
```

### Option B: Using the High-Level API

```javascript
const { AshurTaboEngine } = require('./index');

const engine = new AshurTaboEngine();

const result = await engine.submitOrder(
  'ORDER-001',
  'רחוב דיזנגוף 50, תל אביב',
  '12345/6789',
  {
    poa: '/path/to/poa.pdf',
    saleContract: '/path/to/contract.pdf',
    idCopies: '/path/to/id.pdf',
    arnonaForm: '/path/to/arnona.pdf'
  },
  'Tel Aviv'
);

console.log('Success:', result.success);
console.log('Confirmation:', result.confirmationNumber);
```

## 4. Monitor Status Changes

Add a callback to track submission progress:

```javascript
function onStatusChange(orderId, status, details) {
  console.log(`[${orderId}] ${status}`);
  console.log('Details:', details);
}

const result = await processOrder(order, municipality, onStatusChange);
```

You'll see status events like:
- `email_submission_started`
- `email_sent`
- `processing_completed`

## 5. Submission Types

The engine supports 4 submission methods. Choose based on municipality:

| City | Method | Speed | Reliability |
|------|--------|-------|-------------|
| Tel Aviv | portal | 30s | High |
| Ashdod | portal | 40s | High |
| Jerusalem | portal | 40s | Medium |
| Ramat Hasharon | MAST | 25s | High |
| Others | email | 10s | Medium |
| All | physical-prep | <1s | 100% |

Set via `municipality.submissionType`:
- `'email'` - Send professional Hebrew email
- `'mast'` - Submit via mast.co.il portal
- `'portal'` - City-specific web portal
- `'physical'` - Prepare documents for physical mailing

## 6. Document Requirements

All submissions must include:

1. **POA** (Power of Attorney) - כוח עורך דין
   - Path: `order.documents.poa`
   - Must be valid and current

2. **Sale Contract** - חוזה מכר
   - Path: `order.documents.saleContract`
   - Must include property details

3. **ID Copies** - העתקי תעודות זהות
   - Path: `order.documents.idCopies`
   - Authenticated copies required

4. **Arnona Form** - טופס ארנונה
   - Path: `order.documents.arnonaForm`
   - Current form only

```javascript
documents: {
  poa: '/files/attorney-poa.pdf',
  saleContract: '/files/contract-2024.pdf',
  idCopies: '/files/ids-verified.pdf',
  arnonaForm: '/files/arnona-2024.pdf'
}
```

## 7. Error Handling

The engine automatically:
- Retries failed submissions (3 times with exponential backoff)
- Captures screenshots on failure to `./uploads/screenshots/`
- Logs detailed error messages

```javascript
const result = await processOrder(order, municipality);

if (!result.success) {
  console.error('Submission failed:', result.error);
  // Check screenshots/ folder for debugging info
}
```

## 8. Run Examples

Test with built-in examples:

```bash
node example-usage.js
```

This provides complete examples for:
- Email submissions
- MAST platform
- Portal submissions
- Physical submission prep
- Batch processing

## 9. Testing & Validation

Use the test helper utilities:

```javascript
const { MockOrderGenerator, StatusTracker } = require('./test-helper');

// Create test order
const order = MockOrderGenerator.createOrder();

// Track status changes
const tracker = new StatusTracker();

const result = await processOrder(order, municipality,
  (id, status, details) => tracker.callback(id, status, details)
);

// View status sequence
console.log(tracker.getStatusSequence(order.id));
```

## 10. Common Issues & Solutions

### "SMTP configuration not found"
- Check .env file has SMTP_HOST, SMTP_USER, SMTP_PASS
- For Gmail, use app-specific password (not regular password)

### "Email send failed"
- Verify .env SMTP credentials
- Check Gmail allows "Less secure apps" (or use app password)
- Verify document files exist at specified paths

### "Browser timeout on portal submission"
- Check municipality portal is online
- Increase PLAYWRIGHT_TIMEOUT in .env
- Check network connectivity

### "No confirmation number returned"
- Expected for some portals - check email instead
- Check confirmation-number selector in portal code
- See screenshots/ for page state at failure

## 11. Municipalities

Configured municipalities:

```javascript
// Tel Aviv - Portal submission
{ city: 'תל אביב', submissionType: 'portal', ... }

// Ashdod - Portal submission
{ city: 'אשדוד', submissionType: 'portal', ... }

// Jerusalem - Portal submission
{ city: 'ירושלים', submissionType: 'portal', ... }

// Ramat Hasharon - MAST platform
{ city: 'רמת השרון', submissionType: 'mast', mastId: '...' }
```

Add more in `config.example.js`.

## 12. Next Steps

1. **Set up database** (optional) - Track submissions over time
2. **Add webhook handlers** - Receive OTP codes via SMS
3. **Create web dashboard** - Monitor submissions in real-time
4. **Extend city support** - Add more municipalities
5. **API server** - Expose as REST API

## API Endpoints You Might Need

- `GET /api/otp/latest` - Retrieve OTP for MAST submissions
  - Header: `X-Order-ID: ORDER-001`
  - Response: `{ code: "123456" }`

## Documentation

- **Full Documentation**: See `README.md`
- **API Reference**: See `README.md` - API Reference section
- **Examples**: See `example-usage.js`
- **Config**: See `config.example.js`

## Support

For help:
1. Check the logs: `npm run logs`
2. Review `README.md` for detailed docs
3. Check `example-usage.js` for working examples
4. Look at screenshots in `uploads/screenshots/` for portal issues

## Success!

Once you see:
```
Confirmation: EMAIL-abc123def456
Success: true
```

Your submission was successful!

Check your email inbox for confirmation, or log into the municipal portal to verify.

---

**That's it! You're ready to automate Israeli municipal approvals.**

For production use:
- Set up proper error monitoring
- Add database for tracking
- Create admin dashboard
- Set up backup notification methods

Happy automating! 🚀
