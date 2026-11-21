# אישורטאבו - SQLite Database Layer

## Overview

The application has been upgraded from flat JSON file storage (`data/orders.json`) to a robust SQLite database using `better-sqlite3`. This provides improved performance, concurrency support, data integrity, and audit capabilities.

## Database Architecture

### Tables

#### 1. orders (הזמנות)
Main table storing municipal approval order data.

**Key Fields:**
- `id` - Unique order identifier (PRIMARY KEY)
- `client_name` - Name of primary contact
- `client_email` - Email address (indexed)
- `client_phone` - Phone number (indexed)
- `property_address` - Property location
- `parcel_number` - Property parcel/lot number
- `block_number` - Property block number
- `municipality_code` - Municipality identifier (indexed)
- `status` - Order status: new, paid, processing, submitted, completed, failed, rejected, cancelled (indexed)
- `payment_status` - Payment status: pending, completed, failed, refunded (indexed)
- `submission_method` - How order was submitted: email, mast, portal, physical
- `confirmation_number` - Municipal confirmation/reference number
- `documents` - JSON array of attached documents
- `transaction_id` - Payment gateway transaction ID
- `notes` - Internal notes
- `seller_name` / `seller_id` - Seller information
- `buyer_name` / `buyer_id` - Buyer information
- `transaction_type` - Type of transaction (sale, gift, etc.)
- `signature_data` - Digital signature data (if applicable)
- `terms_accepted` - Boolean indicating terms acceptance
- `created_at` - Timestamp (indexed)
- `updated_at` - Timestamp
- `deleted_at` - Soft delete timestamp (NULL = active)

**Indexes:**
- status, payment_status, client_email, client_phone
- municipality_code, created_at, payment_status

#### 2. payments (תשלומים)
Stores payment transaction records linked to orders.

**Key Fields:**
- `id` - Unique payment ID (PRIMARY KEY)
- `order_id` - Foreign key to orders table (indexed)
- `amount` - Payment amount in smallest currency unit (agorot)
- `currency` - Currency code (ILS, etc.)
- `provider` - Payment gateway: tranzila, cardcom (indexed)
- `transaction_id` - Gateway transaction ID
- `status` - Payment status: pending, completed, failed, refunded (indexed)
- `payment_data` - JSON object with gateway response data
- `created_at` - Timestamp (indexed)
- `updated_at` - Timestamp

**Relationships:**
- Foreign key to orders(id) with CASCADE delete

#### 3. notifications (התראות)
Tracks email, SMS, and WhatsApp notifications sent to clients.

**Key Fields:**
- `id` - Unique notification ID (PRIMARY KEY)
- `order_id` - Foreign key to orders table (indexed)
- `type` - Notification type: email, sms, whatsapp (indexed)
- `recipient` - Email/phone destination
- `subject` - Notification subject (for email)
- `content` - Notification body text
- `status` - Status: pending, sent, failed (indexed)
- `sent_at` - Timestamp when notification was delivered
- `created_at` - Timestamp

**Relationships:**
- Foreign key to orders(id) with CASCADE delete

#### 4. audit_log (רישום ביקורת)
Complete audit trail for compliance and debugging.

**Key Fields:**
- `id` - Unique audit log ID (PRIMARY KEY)
- `order_id` - Foreign key to orders table (indexed, nullable)
- `action` - Action type: order_created, status_changed, payment_completed, etc. (indexed)
- `details` - JSON object with action-specific details
- `created_at` - Timestamp (indexed)

**Relationships:**
- Foreign key to orders(id) with SET NULL on delete

## Installation & Setup

### 1. Install Dependency

```bash
npm install better-sqlite3
```

### 2. Environment Configuration

Add to `.env` file (optional, defaults provided):

```env
DB_PATH=./data/ashurtabo.db
```

### 3. Initialize Database

The database is automatically initialized when the server starts. The `database.js` module:
- Creates all tables if they don't exist
- Sets up indexes
- Configures WAL mode and performance settings

### 4. Migrate Existing Data

If you have existing data in `orders.json`:

```bash
node migrate-data.js
```

This script will:
- Read all orders from `orders.json`
- Transform them to the database schema
- Insert them into SQLite
- Create an audit entry for each migrated order
- Backup the original JSON file
- Display migration statistics

To run with verbose output:
```bash
VERBOSE=true node migrate-data.js
```

## API Integration

All API endpoints have been updated to use the database layer instead of JSON files.

### Key Changes

**Before (JSON):**
```javascript
const orders = loadOrders();
const order = orders.find(o => o.id === orderId);
orders[index].status = 'paid';
saveOrders(orders);
```

**After (SQLite):**
```javascript
const order = db.getOrderById(orderId);
db.updateOrderStatus(orderId, 'paid');
```

### Affected Endpoints

#### Orders
- `POST /api/orders` - Creates order with audit log
- `GET /api/orders/:id` - Retrieves order
- `GET /api/orders?phone=XXX` - Searches by phone
- `GET /api/orders` (admin) - Paginated list with filters
- `PUT /api/orders/:id/status` - Updates status with audit log

#### Payments
- `POST /api/payment/create-page` - Validates order from DB
- `POST /api/payment/process` - Records payment in database
- `POST /api/payment/webhook/tranzila` - Updates order via DB
- `POST /api/payment/webhook` - Updates order via DB

#### Admin
- `GET /api/admin/stats` - Returns database statistics
- `GET /api/admin/orders` - Filtered order list from DB
- `POST /api/admin/process/:orderId` - Validates and updates via DB

## Database API Reference

### Initialization

```javascript
const db = require('./database');

// On app startup
db.migrate();  // Creates tables and indexes

// On app shutdown
db.closeDatabase();
```

### Orders CRUD

```javascript
// Create
const order = db.createOrder({
  id: 'ORD-123',
  client_name: 'יוחנן כהן',
  client_email: 'john@example.com',
  // ... other fields
});

// Read
const order = db.getOrderById('ORD-123');
const orders = db.getOrdersByEmail('john@example.com');
const orders = db.getOrdersByPhone('0501234567');
const orders = db.getOrdersByStatus('paid');
const orders = db.getOrdersByMunicipality('תל אביב');
const orders = db.getRecentOrders(50);
const { data, pagination } = db.getAllOrders(1, 20);

// Update
db.updateOrder('ORD-123', { status: 'processing' });
db.updateOrderStatus('ORD-123', 'paid', 'Payment received');

// Delete (soft delete)
db.deleteOrder('ORD-123');

// Statistics
const stats = db.getOrderStats();
// Returns: { total, new, paid, processing, completed, failed, ... }
```

### Payments

```javascript
// Create payment record
const payment = db.createPayment({
  id: 'PAY-123',
  order_id: 'ORD-123',
  amount: 350000,  // in agorot
  currency: 'ILS',
  provider: 'tranzila',
  transaction_id: 'TXN-456',
  status: 'completed',
  payment_data: { ... }
});

// Retrieve
const payment = db.getPaymentById('PAY-123');
const payments = db.getPaymentsByOrderId('ORD-123');

// Update
db.updatePayment('PAY-123', { status: 'refunded' });
```

### Notifications

```javascript
// Create notification
const notif = db.createNotification({
  id: 'NOTIF-123',
  order_id: 'ORD-123',
  type: 'email',
  recipient: 'john@example.com',
  subject: 'Order Confirmation',
  content: 'Your order has been received...',
  status: 'pending'
});

// Retrieve
const notif = db.getNotificationById('NOTIF-123');
const notifs = db.getNotificationsByOrderId('ORD-123');
const pending = db.getPendingNotifications();

// Update
db.updateNotificationStatus('NOTIF-123', 'sent');
```

### Audit Log

```javascript
// Log an action
db.logAudit('ORD-123', 'status_changed', {
  oldStatus: 'new',
  newStatus: 'paid'
});

// Retrieve audit log
const logs = db.getAuditLog('ORD-123', 100);
// Returns chronologically ordered array
```

## Performance Characteristics

### WAL Mode
- Write-Ahead Logging (WAL) enabled for better concurrent read performance
- Multiple readers can access DB while writes are in progress
- Automatic checkpoint after commits

### Indexes
Created on frequently queried fields:
- `orders.status` - Used by status filters
- `orders.payment_status` - Used by payment status filters
- `orders.client_email` - Used by email lookup
- `orders.client_phone` - Used by phone search
- `orders.municipality_code` - Used by municipality filter
- `orders.created_at` - Used by recent orders queries

### Query Performance

Typical query response times (on modern hardware):
- Single order lookup: < 1ms
- Email/phone search: < 5ms
- Status filter (1000 orders): < 10ms
- Pagination (50 per page): < 10ms

## Data Migration Reference

When migrating from JSON to SQLite, field mappings:

```javascript
JSON Field          ->  Database Field
id                  ->  id
municipality        ->  municipality_code
sellerName          ->  seller_name
sellerId            ->  seller_id
buyerName           ->  buyer_name
buyerId             ->  buyer_id
phone               ->  client_phone
email               ->  client_email
propertyAddress     ->  property_address
block               ->  block_number
parcel              ->  parcel_number
files               ->  documents (JSON)
status              ->  status
paymentStatus       ->  payment_status
transactionType     ->  transaction_type
transactionId       ->  transaction_id
signatureData       ->  signature_data
termsAccepted       ->  terms_accepted
signedAt            ->  signed_at
createdAt           ->  created_at
updatedAt           ->  updated_at
```

## Backup & Recovery

### Backup Database

```bash
# Copy the SQLite file
cp data/ashurtabo.db data/ashurtabo.db.backup.$(date +%Y%m%d)

# With WAL mode, also include WAL files
cp data/ashurtabo.db* backup/
```

### Recovery from Backup

```bash
# Stop the application
# Copy backup back
cp backup/ashurtabo.db data/ashurtabo.db
# Restart application
```

## Troubleshooting

### "Database locked" error
- Usually temporary with WAL mode
- If persistent, check for long-running queries
- Increase transaction timeout in production

### Performance degradation
- Run pragma commands:
```javascript
const db = require('./database').getDatabase();
db.pragma('optimize');
db.pragma('analysis_limit = 10000');
```

### Query the database directly
```bash
sqlite3 data/ashurtabo.db
> SELECT COUNT(*) FROM orders;
> SELECT status, COUNT(*) FROM orders GROUP BY status;
> SELECT * FROM orders WHERE id = 'ORD-123';
```

## Best Practices

1. **Always use database API** - Never bypass the module for direct access
2. **Log important changes** - Use `db.logAudit()` for compliance
3. **Soft delete only** - Use `deleteOrder()` for reversibility
4. **Normalize data** - Orders use snake_case, JSON fields parsed automatically
5. **Transaction integrity** - All operations maintain referential integrity
6. **Backup regularly** - SQLite file is a single file, easy to backup

## Future Enhancements

Potential improvements:
- Async/await support with worker threads
- Connection pooling for high-concurrency scenarios
- Automated backup scheduling
- Read replicas for reporting
- Migration to PostgreSQL if scaling beyond 10K+ concurrent users

## Related Files

- `/server.js` - Updated API endpoints
- `/migrate-data.js` - Migration script from JSON
- `database.js` - This database module
- `/data/ashurtabo.db` - SQLite database file (created on first run)
- `.env` - Optional DB_PATH configuration
