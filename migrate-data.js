#!/usr/bin/env node

/**
 * אישורטאבו - Data Migration Script
 * One-time migration from JSON (orders.json) to SQLite database
 *
 * Usage: node migrate-data.js
 */

const fs = require('fs');
const path = require('path');
const db = require('./database');

// Enable verbose logging
const VERBOSE = process.env.VERBOSE === 'true';

/**
 * Log migration progress
 */
function log(message, data = '') {
  const timestamp = new Date().toISOString();
  console.log(`[MIGRATE] ${timestamp} - ${message}`, data || '');
}

/**
 * Load orders from JSON file
 */
function loadOrdersFromJSON() {
  const ordersFile = path.join(__dirname, 'data', 'orders.json');

  if (!fs.existsSync(ordersFile)) {
    log('No existing orders.json file found. Starting with empty database.');
    return [];
  }

  try {
    const data = fs.readFileSync(ordersFile, 'utf-8');
    const orders = JSON.parse(data);
    log(`Loaded ${orders.length} orders from orders.json`);
    return orders;
  } catch (err) {
    console.error('Error loading orders.json:', err.message);
    process.exit(1);
  }
}

/**
 * Transform order from JSON schema to database schema
 */
function transformOrder(jsonOrder) {
  return {
    id: jsonOrder.id,
    client_name: jsonOrder.sellerName || jsonOrder.buyerName || 'Unknown',
    client_email: jsonOrder.email,
    client_phone: jsonOrder.phone,
    client_id_number: jsonOrder.sellerId || jsonOrder.buyerId,
    property_address: jsonOrder.propertyAddress,
    parcel_number: jsonOrder.parcel,
    block_number: jsonOrder.block,
    municipality_code: jsonOrder.municipality,
    status: jsonOrder.status || 'new',
    payment_status: jsonOrder.paymentStatus || 'pending',
    submission_method: jsonOrder.submissionMethod || null,
    confirmation_number: jsonOrder.confirmationNumber || null,
    documents: jsonOrder.files && jsonOrder.files.length > 0 ? jsonOrder.files : null,
    transaction_id: jsonOrder.transactionId || null,
    notes: jsonOrder.notes || '',
    seller_name: jsonOrder.sellerName,
    seller_id: jsonOrder.sellerId,
    buyer_name: jsonOrder.buyerName,
    buyer_id: jsonOrder.buyerId,
    transaction_type: jsonOrder.transactionType,
    signature_data: jsonOrder.signatureData || null,
    terms_accepted: jsonOrder.termsAccepted ? 1 : 0,
    signed_at: jsonOrder.signedAt || null,
    created_at: jsonOrder.createdAt,
    updated_at: jsonOrder.updatedAt || jsonOrder.createdAt
  };
}

/**
 * Run migration
 */
async function runMigration() {
  try {
    log('Starting data migration from JSON to SQLite...');
    log(`Database file: ${process.env.DB_PATH || path.join(__dirname, 'data', 'ashurtabo.db')}`);

    // Initialize database
    log('Initializing database...');
    db.migrate();

    // Load existing orders
    log('Loading orders from JSON file...');
    const jsonOrders = loadOrdersFromJSON();

    if (jsonOrders.length === 0) {
      log('No orders to migrate. Database ready.');
      log('✓ Migration complete');
      return;
    }

    // Migrate orders
    log(`Migrating ${jsonOrders.length} orders...`);
    let successCount = 0;
    let errorCount = 0;

    for (let i = 0; i < jsonOrders.length; i++) {
      try {
        const jsonOrder = jsonOrders[i];
        const transformedOrder = transformOrder(jsonOrder);

        if (VERBOSE) {
          console.log(`  [${i + 1}/${jsonOrders.length}] Migrating order: ${jsonOrder.id}`);
        }

        db.createOrder(transformedOrder);
        successCount++;

        // Log the migration as an audit entry
        db.logAudit(jsonOrder.id, 'migrated_from_json', {
          originalData: jsonOrder,
          migratedAt: new Date().toISOString()
        });
      } catch (err) {
        console.error(`  Error migrating order ${jsonOrders[i].id}:`, err.message);
        errorCount++;
      }
    }

    log(`Migration complete:`);
    log(`  ✓ Successfully migrated: ${successCount} orders`);
    if (errorCount > 0) {
      log(`  ✗ Failed: ${errorCount} orders`);
    }

    // Get statistics
    const stats = db.getOrderStats();
    log('Database statistics after migration:');
    log(`  Total orders: ${stats.total}`);
    log(`  Status breakdown:`);
    log(`    - New: ${stats.new}`);
    log(`    - Paid: ${stats.paid}`);
    log(`    - Processing: ${stats.processing}`);
    log(`    - Completed: ${stats.completed}`);
    log(`    - Failed: ${stats.failed}`);
    log(`  Payment status:`);
    log(`    - Pending: ${stats.paymentPending}`);
    log(`    - Completed: ${stats.paymentCompleted}`);

    // Backup original JSON file
    const backupFile = path.join(__dirname, 'data', `orders.json.backup.${new Date().toISOString().split('T')[0]}`);
    fs.copyFileSync(path.join(__dirname, 'data', 'orders.json'), backupFile);
    log(`\n✓ Original orders.json backed up to: ${backupFile}`);

    log('✓ Migration successful!\n');
    process.exit(0);
  } catch (err) {
    console.error('Migration failed:', err);
    process.exit(1);
  }
}

// Run migration
runMigration();
