# SQLite Migration Guide

## Quick Start

### Step 1: Install Dependency
```bash
npm install
# better-sqlite3 is now in package.json dependencies
```

### Step 2: Run Migration (if you have existing orders.json)
```bash
node migrate-data.js
```

Expected output:
```
[MIGRATE] 2026-04-10T... - Initializing database...
[DATABASE] Connected to SQLite database: /path/to/data/ashurtabo.db
[DATABASE] All tables created successfully
[MIGRATE] 2026-04-10T... - Loading orders from JSON file...
[MIGRATE] 2026-04-10T... - Loaded 1 orders from orders.json
[MIGRATE] 2026-04-10T... - Migrating 1 orders...
[MIGRATE] 2026-04-10T... - Migration complete:
[MIGRATE]   ✓ Successfully migrated: 1 orders
[MIGRATE] Database statistics after migration:
[MIGRATE]   Total orders: 1
[MIGRATE] ✓ Original orders.json backed up to: /path/to/data/orders.json.backup.2026-04-10
[MIGRATE] ✓ Migration successful!
```

### Step 3: Start Server
```bash
npm start
# Database will initialize automatically
```

## What Changed

### New Files Created
1. **database.js** (19KB)
   - Complete SQLite database module
   - All CRUD operations for orders, payments, notifications, audit logs
   - Automatic table creation and indexing
   - Use: `const db = require('./database')`

2. **migrate-data.js** (5KB)
   - One-time migration script from JSON to SQLite
   - Transforms data to new schema
   - Creates audit entries
   - Backs up original JSON

3. **DATABASE.md**
   - Comprehensive documentation
   - API reference for all database functions
   - Performance characteristics
   - Troubleshooting guide

### Modified Files
1. **server.js**
   - Replaced JSON file operations with database calls
   - Added database initialization on startup
   - Updated all endpoints to use `db.*` methods
   - Added audit logging for important operations

2. **package.json**
   - Added `better-sqlite3: ^11.8.0` dependency

## Key Differences: JSON vs SQLite

### JSON (Old)
```javascript
const orders = loadOrders();  // Read entire file
const order = orders.find(o => o.id === id);  // Linear search
orders[idx].status = 'paid';
saveOrders(orders);  // Write entire file
```

### SQLite (New)
```javascript
const order = db.getOrderById(id);  // Direct lookup with index
db.updateOrderStatus(id, 'paid');  // Atomic update
// Automatically logged in audit_log
```

## API Changes

### Before
- `loadOrders()` / `saveOrders()` functions removed
- JSON file-based operations

### After
- Import database: `const db = require('./database')`
- Use functions:
  - `db.getOrderById(id)`
  - `db.getOrdersByEmail(email)`
  - `db.getOrdersByStatus(status)`
  - `db.updateOrder(id, updates)`
  - `db.createPayment(data)`
  - `db.logAudit(orderId, action, details)`
  - etc. (see DATABASE.md for full API)

## Field Name Changes

JSON uses camelCase, Database uses snake_case:

| JSON Field | Database Field | Note |
|---|---|---|
| id | id | Unchanged |
| municipality | municipality_code | Renamed |
| sellerName | seller_name | snake_case |
| phone | client_phone | Renamed for clarity |
| email | client_email | Renamed for clarity |
| status | status | Unchanged |
| paymentStatus | payment_status | snake_case |
| createdAt | created_at | snake_case |
| updatedAt | updated_at | snake_case |

Database layer handles conversion automatically in API responses.

## Testing the Migration

```bash
# 1. Verify database was created
ls -lh data/ashurtabo.db

# 2. Check database contents
sqlite3 data/ashurtabo.db
sqlite> SELECT COUNT(*) FROM orders;
sqlite> SELECT status, COUNT(*) FROM orders GROUP BY status;
sqlite> .tables

# 3. Test API endpoints
curl http://localhost:3000/api/admin/stats?adminPassword=YOUR_PASSWORD
```

## Rollback (if needed)

If you need to revert to JSON:
1. Keep your backed-up JSON file (created by migrate-data.js)
2. Restore from backup: `cp data/orders.json.backup.YYYY-MM-DD data/orders.json`
3. Check out previous server.js version
4. Restart server

However, since the migration is complete and database works, this shouldn't be necessary.

## Environment Variables

Optional configuration in `.env`:

```env
# Database path (defaults to ./data/ashurtabo.db)
DB_PATH=/custom/path/to/ashurtabo.db
```

## Performance Improvements

### Queries
- Single order lookup: O(1) instead of O(n)
- Phone/email search: O(log n) with indexes
- Status filtering: O(log n) instead of O(n)

### Concurrency
- Multiple readers can access database simultaneously
- WAL mode prevents read locks during writes
- Suitable for small-medium deployments (< 100 concurrent users)

## Features Added with SQLite

### 1. Audit Logging
Every significant operation is logged:
```javascript
db.logAudit(orderId, 'status_changed', {
  oldStatus: 'new',
  newStatus: 'paid'
});

// Retrieve audit history
const logs = db.getAuditLog(orderId);
```

### 2. Payment Tracking
Separate payments table with full transaction history:
```javascript
db.createPayment({
  id: 'PAY-123',
  order_id: orderId,
  amount: 350000,
  provider: 'tranzila',
  status: 'completed'
});
```

### 3. Notification Queue
Track all notifications sent:
```javascript
db.createNotification({
  order_id: orderId,
  type: 'email',
  recipient: 'client@example.com',
  status: 'pending'
});
```

### 4. Data Integrity
- Foreign key constraints prevent orphaned records
- Soft deletes preserve history
- Timestamps on all records

## Next Steps

1. **Install and migrate**: `npm install && node migrate-data.js`
2. **Test**: `npm test` (if you have test suite)
3. **Deploy**: Start server normally - database initializes automatically
4. **Monitor**: Check audit logs for any issues

## Support

For issues or questions:
1. Check DATABASE.md for API reference
2. Review database.js source code (well-commented)
3. Check server.js for endpoint integration examples
4. Query SQLite directly: `sqlite3 data/ashurtabo.db`

## Summary of Benefits

| Feature | JSON | SQLite |
|---------|------|--------|
| Concurrent reads | No | Yes (WAL) |
| Query performance | O(n) | O(1-log n) |
| Data integrity | Manual | Enforced |
| Audit logging | No | Yes |
| Transactions | No | Yes |
| Soft deletes | No | Yes |
| Complex queries | Limited | Full SQL |
| Scalability | Up to 1K orders | 100K+ orders |
| Backup | Filename copy | Single file copy |

---

**Database Implementation Complete** as of 2026-04-10

All JSON operations replaced with robust SQLite layer.
