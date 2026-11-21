# אישורטאבו - Architecture Overview

## System Design

This document describes the architecture of the אישורטאבו (Ashur Tabo) automation engine.

## Module Structure

```
automation.js
├── Core Functions
│   ├── processOrder()         [Main orchestrator]
│   ├── retryWithBackoff()     [Retry logic]
│   └── captureScreenshot()    [Error documentation]
│
├── Email Submission
│   └── submitViaEmail()       [nodemailer integration]
│
├── MAST Platform Handler
│   └── submitViaMast()        [Playwright + OTP handling]
│
├── City Portal Handlers
│   ├── submitViaPortal()      [Router]
│   ├── submitToTelAviv()      [Tel Aviv specific]
│   ├── submitToAshdod()       [Ashdod specific]
│   └── submitToJerusalem()    [Jerusalem specific]
│
├── Physical Submission
│   ├── preparePhysicalSubmission()
│   ├── generateCoverLetter()
│   └── generateChecklist()
│
└── Utilities
    ├── logger                 [Structured logging]
    └── uploadFileToPortal()   [File upload wrapper]

index.js
├── AshurTaboEngine Class      [High-level API]
│   ├── submitOrder()
│   ├── submitOrderWithValidation()
│   ├── validateOrder()
│   ├── getMunicipalities()
│   └── autoDetectMunicipality()
└── Module exports

test-helper.js
├── MockOrderGenerator         [Test data]
├── MockMunicipalityGenerator
├── MockDocumentCreator
├── StatusTracker             [Event tracking]
├── TestValidator             [Data validation]
├── TestDataProvider
└── PerformanceTester
```

## Data Flow Diagram

```
Order Request
    │
    ├─→ [Validation]
    │
    ├─→ [processOrder()]
    │     │
    │     ├─→ Determine Submission Type
    │     │
    │     ├─→ [Email Path]
    │     │   └─→ submitViaEmail()
    │     │       └─→ nodemailer.sendMail()
    │     │
    │     ├─→ [MAST Path]
    │     │   └─→ submitViaMast()
    │     │       ├─→ browser.launch()
    │     │       ├─→ Navigate to mast.co.il
    │     │       ├─→ Fill form
    │     │       ├─→ Upload documents
    │     │       ├─→ [If OTP needed]
    │     │       │   └─→ GET /api/otp/latest
    │     │       └─→ Submit & capture confirmation
    │     │
    │     ├─→ [Portal Path]
    │     │   └─→ submitViaPortal()
    │     │       ├─→ submitToTelAviv()
    │     │       ├─→ submitToAshdod()
    │     │       └─→ submitToJerusalem()
    │     │           ├─→ browser.launch()
    │     │           ├─→ Navigate to city portal
    │     │           ├─→ Authenticate (if needed)
    │     │           ├─→ Fill forms
    │     │           ├─→ Upload documents
    │     │           └─→ Submit
    │     │
    │     └─→ [Physical Path]
    │         └─→ preparePhysicalSubmission()
    │             ├─→ Create directory
    │             ├─→ Generate cover letter
    │             ├─→ Copy documents
    │             └─→ Generate checklist
    │
    └─→ [Return Result]
        {
          success: boolean,
          confirmationNumber: string,
          method: 'email'|'mast'|'portal'|'physical',
          details: Object,
          error?: string
        }
```

## Status Event Flow

```
Processing Started
    ↓
[Submission Type Selection]
    ↓
    ├─→ email_submission_started
    │   ├─→ email_sent
    │   └─→ (success) or email_failed (error)
    │
    ├─→ mast_submission_started
    │   ├─→ navigating_mast
    │   ├─→ filling_mast_form
    │   ├─→ uploading_mast_docs
    │   ├─→ (optional) waiting_for_otp
    │   ├─→ (optional) otp_received
    │   ├─→ submitting_mast_form
    │   └─→ mast_submitted or mast_failed
    │
    ├─→ portal_submission_started
    │   ├─→ [city]_portal_started
    │   ├─→ [city]_filling_details
    │   ├─→ [city]_uploading
    │   ├─→ [city]_submitting
    │   └─→ [city]_submitted or [city]_failed
    │
    └─→ preparing_physical_package
        └─→ physical_package_ready or physical_preparation_failed
            ↓
Processing Completed or Failed
```

## Request/Response Models

### Order Model

```javascript
{
  id: string,                    // Unique order identifier
  propertyAddress: string,       // Hebrew address
  parcelNumber: string,          // תא/חלקה number
  ownerName: string,            // Owner name (Hebrew)
  ownerID?: string,             // Israeli ID number
  municipalityCode?: string,    // Municipality code
  area?: string,                // Property area
  senderName: string,           // Sender name (Hebrew)
  senderEmail: string,          // Contact email
  senderPhone: string,          // Contact phone
  documents: {
    poa: string,               // File path to POA
    saleContract: string,      // File path to contract
    idCopies: string,          // File path to ID copies
    arnonaForm: string         // File path to arnona form
  }
}
```

### Municipality Model

```javascript
{
  name: string,                // עיריית ... (Hebrew name)
  city: string,                // City name (Hebrew/English)
  email: string,               // Contact email
  phone: string,               // Contact phone
  address: string,             // Office address (Hebrew)
  submissionType: string,      // 'email'|'mast'|'portal'|'physical'
  mastId?: string,            // For MAST platform
  mastUrl?: string,           // MAST form URL
  physicalSubmissionAddress?: string,  // Mailing address
  contactPerson?: string,     // Contact person name
  allowedMethods?: string[]   // Supported submission methods
}
```

### Result Model

```javascript
{
  success: boolean,
  confirmationNumber?: string,
  method: 'email'|'mast'|'portal'|'physical',
  details: {
    [submissionType specific fields]
  },
  error?: string,
  timestamp: string            // ISO timestamp
}
```

## Retry Logic

```
Attempt 1 (Delay: 0ms)
    ↓ [fail]
Attempt 2 (Delay: 1000ms)
    ↓ [fail]
Attempt 3 (Delay: 2000ms)
    ↓ [fail]
Error thrown
```

Formula: `delay = initialDelay * 2^(attemptNumber - 1)`
Default: initialDelay = 1000ms, maxRetries = 3

## Browser Automation Flow (Portal/MAST)

```
1. Launch Browser
   └─→ chromium.launch()

2. Create Context
   └─→ browser.createContext()

3. Create Page
   └─→ context.newPage()

4. Navigate
   └─→ page.goto(url)
   └─→ page.waitForLoadState()

5. Fill Forms
   └─→ page.fill(selector, value)

6. Upload Files
   └─→ page.$(selector).setInputFiles(path)

7. Handle Dynamic Content
   └─→ page.waitForSelector()
   └─→ page.waitForTimeout()

8. Submit
   └─→ page.click(button)
   └─→ page.waitForNavigation()

9. Extract Data
   └─→ page.textContent()
   └─→ page.locator().evaluate()

10. Screenshot (on error)
    └─→ page.screenshot()

11. Close
    └─→ context.close()
    └─→ browser.close()
```

## Error Handling Strategy

```
Try Block
    ├─→ Execute operation
    └─→ If error:
        ├─→ Log error details
        ├─→ Capture screenshot
        ├─→ Call onStatusChange with error
        ├─→ Check retry count
        │   ├─→ If retries remaining: retry
        │   └─→ If no retries: throw error
        └─→ Cleanup resources (close browser)

Catch Block
    ├─→ Log final error
    ├─→ Return error result
    └─→ Call onStatusChange with failure
```

## Logging Strategy

```
Structured Logging with 4 Levels:

[DEBUG] - Detailed diagnostic info (field fills, selector matches)
[INFO]  - Important state changes (submission started, sent)
[WARN]  - Recoverable issues (missing optional field, timeout recovered)
[ERROR] - Critical failures (submission failed, invalid response)

Format: [LEVEL] ISO_TIMESTAMP - Message { data }

Example:
[INFO] 2024-01-15T10:30:00Z - Email sent successfully {
  orderId: 'ORDER-001',
  messageId: 'abc123',
  attachmentCount: 4
}
```

## Security Considerations

```
Sensitive Data Handling:
├─→ SMTP credentials → .env (never committed)
├─→ API keys → .env
├─→ Screenshots → May contain PII (restrict access)
├─→ Documents → Only read, never modified
└─→ Email content → Contains addresses (log redaction optional)

Validation:
├─→ Order validation before processing
├─→ Document path verification
├─→ Email format validation
└─→ Hebrew text validation (where applicable)

Injection Prevention:
├─→ Form field filling (not concatenation)
├─→ Parameterized file operations
└─→ SMTP: Use nodemailer (not shell commands)
```

## Performance Characteristics

### Submission Times

| Method | Time | Bottleneck |
|--------|------|-----------|
| Email | 5-10s | SMTP delivery |
| MAST | 15-30s | Browser automation, OTP |
| Portal | 20-40s | Portal responsiveness |
| Physical | <1s | File I/O |

### Resource Usage

| Resource | Usage |
|----------|-------|
| Memory | ~200MB per browser instance |
| CPU | ~20-40% during automation |
| Disk | ~500KB per screenshot |
| Network | ~2-5MB per submission (documents) |

### Concurrency

Single instance:
- Sequential processing (one submission at a time)
- Shared SMTP transporter
- Single Playwright browser pool

For concurrent submissions:
- Instantiate multiple engine instances
- Use process/worker threads
- Scale SMTP connections

## Extensibility Points

### Add New City Portal

1. Create handler function:
```javascript
async function submitToNewCity(order, municipality, onStatusChange) {
  // Implementation
}
```

2. Register in router:
```javascript
const cityHandlers = {
  'New City': submitToNewCity
};
```

3. Configure municipality:
```javascript
municipalities['New City'] = {
  submissionType: 'portal',
  // ...
}
```

### Add New Submission Type

1. Create handler function with standard signature
2. Register in `processOrder()` switch
3. Implement status callbacks
4. Return standard result format

### Add Notification/Callback

1. Extend `onStatusChange` callback
2. Add webhook/API integration
3. Implement retry for failed notifications

## Database Integration Points

```
Potential additions:
├─→ Store submission history
├─→ Track confirmation numbers
├─→ Store status event logs
├─→ Order/result linking
└─→ Analytics/reporting
```

## Testing Approach

```
Unit Tests:
├─→ Validation functions
├─→ Helper utilities
└─→ Data transformations

Integration Tests:
├─→ Email submission flow
├─→ Form filling logic
└─→ File operations

End-to-End Tests:
├─→ Full submission cycle (with mocks)
├─→ Error/retry scenarios
└─→ Status event sequences

Test Utilities:
├─→ Mock data generators
├─→ Status trackers
├─→ Performance testers
└─→ Validators
```

## Deployment Considerations

```
Development:
├─→ Local SMTP testing (Mailtrap, MailHog)
├─→ Headless browser (Playwright)
└─→ File paths (local)

Production:
├─→ Production SMTP server
├─→ Headless browser with resource limits
├─→ Remote file storage (S3, GCS)
├─→ Error monitoring (Sentry, etc)
├─→ Logging aggregation (ELK, CloudWatch)
└─→ Rate limiting/throttling
```

---

This architecture provides:
- Clear separation of concerns
- Extensible design for new municipalities
- Comprehensive error handling
- Status tracking for monitoring
- Performance optimization potential
- Security best practices
