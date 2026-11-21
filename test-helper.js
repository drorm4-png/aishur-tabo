/**
 * Test Helper Utilities for אישורטאבו Automation Engine
 *
 * Provides mock data, validators, and testing utilities
 */

const fs = require('fs').promises;
const path = require('path');

/**
 * Mock Order Generator
 */
class MockOrderGenerator {
  static createOrder(overrides = {}) {
    return {
      id: overrides.id || `ORDER-TEST-${Date.now()}`,
      propertyAddress: overrides.propertyAddress || 'רחוב בדיקה 123, תל אביב',
      parcelNumber: overrides.parcelNumber || '12345/6789',
      ownerName: overrides.ownerName || 'דוד כהן',
      ownerID: overrides.ownerID || '123456789',
      senderName: overrides.senderName || 'עו"ד יוסף לוי',
      senderEmail: overrides.senderEmail || 'test@example.com',
      senderPhone: overrides.senderPhone || '+972-3-1234567',
      documents: overrides.documents || {
        poa: '/tmp/mock-poa.pdf',
        saleContract: '/tmp/mock-contract.pdf',
        idCopies: '/tmp/mock-id.pdf',
        arnonaForm: '/tmp/mock-arnona.pdf'
      },
      ...overrides
    };
  }

  static createBatch(count = 5, baseOverrides = {}) {
    return Array.from({ length: count }, (_, i) => {
      return this.createOrder({
        id: `BATCH-${Date.now()}-${i}`,
        propertyAddress: `רחוב בדיקה ${100 + i}, עיר ${i}`,
        parcelNumber: `${i + 1}/${i + 1}`,
        ...baseOverrides
      });
    });
  }
}

/**
 * Mock Municipality Generator
 */
class MockMunicipalityGenerator {
  static createMunicipality(overrides = {}) {
    return {
      name: overrides.name || 'עיריית בדיקה',
      city: overrides.city || 'תל אביב',
      email: overrides.email || 'test@municipality.co.il',
      phone: overrides.phone || '+972-3-0000000',
      address: overrides.address || 'רחוב ראשי 1, תל אביב',
      submissionType: overrides.submissionType || 'email',
      mastId: overrides.mastId || null,
      physicalSubmissionAddress: overrides.physicalSubmissionAddress || null,
      contactPerson: overrides.contactPerson || 'מר בדיקה',
      ...overrides
    };
  }

  static createTelAviv() {
    return this.createMunicipality({
      name: 'עיריית תל אביב - יפו',
      city: 'תל אביב',
      email: 'approval@tel-aviv.gov.il',
      submissionType: 'portal'
    });
  }

  static createAshdod() {
    return this.createMunicipality({
      name: 'עיריית אשדוד',
      city: 'אשדוד',
      email: 'approval@ashdod.muni.il',
      submissionType: 'portal'
    });
  }

  static createJerusalem() {
    return this.createMunicipality({
      name: 'עיריית ירושלים',
      city: 'ירושלים',
      email: 'approval@jerusalem.muni.il',
      submissionType: 'portal'
    });
  }

  static createMASTMunicipality() {
    return this.createMunicipality({
      name: 'עיריית רמת השרון',
      city: 'רמת השרון',
      email: 'approval@ramat-hasharon.org.il',
      submissionType: 'mast',
      mastId: 'ramat-hasharon-municipality'
    });
  }
}

/**
 * Mock Document Creator
 */
class MockDocumentCreator {
  static async createMockPdf(filepath, content = 'Mock PDF Content') {
    try {
      await fs.mkdir(path.dirname(filepath), { recursive: true });
      await fs.writeFile(filepath, content);
      return filepath;
    } catch (error) {
      console.error(`Failed to create mock PDF: ${error.message}`);
      throw error;
    }
  }

  static async createAllDocuments(baseDir = '/tmp') {
    const docs = {
      poa: path.join(baseDir, 'mock-poa.pdf'),
      saleContract: path.join(baseDir, 'mock-contract.pdf'),
      idCopies: path.join(baseDir, 'mock-id.pdf'),
      arnonaForm: path.join(baseDir, 'mock-arnona.pdf')
    };

    for (const [key, filepath] of Object.entries(docs)) {
      await this.createMockPdf(filepath, `Mock ${key} document`);
    }

    return docs;
  }

  static async cleanup(baseDir = '/tmp') {
    const files = ['mock-poa.pdf', 'mock-contract.pdf', 'mock-id.pdf', 'mock-arnona.pdf'];
    for (const file of files) {
      const filepath = path.join(baseDir, file);
      try {
        await fs.unlink(filepath);
      } catch (error) {
        // Ignore cleanup errors
      }
    }
  }
}

/**
 * Status Tracker for testing
 */
class StatusTracker {
  constructor() {
    this.events = [];
    this.statusMap = {};
  }

  callback(orderId, status, details) {
    const event = {
      timestamp: new Date().toISOString(),
      orderId,
      status,
      details
    };
    this.events.push(event);
    this.statusMap[orderId] = status;
  }

  getEvents(orderId = null) {
    if (orderId) {
      return this.events.filter(e => e.orderId === orderId);
    }
    return this.events;
  }

  getLastStatus(orderId) {
    return this.statusMap[orderId] || null;
  }

  getStatusSequence(orderId) {
    return this.getEvents(orderId).map(e => e.status);
  }

  clear() {
    this.events = [];
    this.statusMap = {};
  }

  print(orderId = null) {
    const events = this.getEvents(orderId);
    events.forEach(event => {
      console.log(`[${event.timestamp}] ${event.orderId}: ${event.status}`);
      if (Object.keys(event.details || {}).length > 0) {
        console.log('  ', JSON.stringify(event.details));
      }
    });
  }
}

/**
 * Test Validators
 */
class TestValidator {
  static validateResult(result) {
    const errors = [];

    if (typeof result.success !== 'boolean') {
      errors.push('Result must have success boolean');
    }

    if (result.success) {
      if (!result.confirmationNumber || typeof result.confirmationNumber !== 'string') {
        errors.push('Successful result must have confirmationNumber string');
      }
      if (!result.method) {
        errors.push('Successful result must have method');
      }
    } else {
      if (!result.error) {
        errors.push('Failed result must have error');
      }
    }

    if (!result.timestamp) {
      errors.push('Result must have timestamp');
    }

    return {
      valid: errors.length === 0,
      errors
    };
  }

  static validateEmail(email) {
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    return emailRegex.test(email);
  }

  static validateHebrewText(text) {
    const hebrewRegex = /[\u0590-\u05FF]/;
    return hebrewRegex.test(text);
  }

  static validateOrder(order) {
    const errors = [];

    if (!order.id) errors.push('Order must have id');
    if (!order.propertyAddress) errors.push('Order must have propertyAddress');
    if (!order.parcelNumber) errors.push('Order must have parcelNumber');
    if (!order.documents) errors.push('Order must have documents');

    return {
      valid: errors.length === 0,
      errors
    };
  }
}

/**
 * Test Data Provider
 */
class TestDataProvider {
  static getHebrewTestData() {
    return {
      addresses: [
        'רחוב דיזנגוף 50, תל אביב',
        'שדרות אלטלנה 1, אשדוד',
        'רחוב הנביאים 100, ירושלים'
      ],
      names: [
        'דוד כהן',
        'ריקה אברהם',
        'משה שלום'
      ],
      parcelNumbers: [
        '1/1',
        '12345/6789',
        '99999/8888'
      ]
    };
  }

  static getRandomHebrewAddress() {
    const data = this.getHebrewTestData();
    return data.addresses[Math.floor(Math.random() * data.addresses.length)];
  }

  static getRandomHebrewName() {
    const data = this.getHebrewTestData();
    return data.names[Math.floor(Math.random() * data.names.length)];
  }

  static getRandomParcelNumber() {
    return `${Math.floor(Math.random() * 99999)}/${Math.floor(Math.random() * 9999)}`;
  }
}

/**
 * Performance Tester
 */
class PerformanceTester {
  constructor(name) {
    this.name = name;
    this.startTime = null;
    this.endTime = null;
    this.measurements = [];
  }

  start() {
    this.startTime = Date.now();
  }

  stop() {
    this.endTime = Date.now();
    const duration = this.endTime - this.startTime;
    this.measurements.push(duration);
    return duration;
  }

  async measure(fn) {
    this.start();
    try {
      const result = await fn();
      this.stop();
      return result;
    } catch (error) {
      this.stop();
      throw error;
    }
  }

  getStats() {
    if (this.measurements.length === 0) {
      return null;
    }

    const sorted = [...this.measurements].sort((a, b) => a - b);
    const sum = sorted.reduce((a, b) => a + b, 0);
    const avg = sum / sorted.length;
    const min = sorted[0];
    const max = sorted[sorted.length - 1];
    const median = sorted[Math.floor(sorted.length / 2)];

    return {
      count: sorted.length,
      min,
      max,
      avg: Math.round(avg),
      median,
      total: sum
    };
  }

  print() {
    const stats = this.getStats();
    if (!stats) {
      console.log(`${this.name}: No measurements`);
      return;
    }

    console.log(`\n${this.name} Performance:`);
    console.log(`  Measurements: ${stats.count}`);
    console.log(`  Min: ${stats.min}ms`);
    console.log(`  Max: ${stats.max}ms`);
    console.log(`  Avg: ${stats.avg}ms`);
    console.log(`  Median: ${stats.median}ms`);
    console.log(`  Total: ${stats.total}ms`);
  }
}

// Export all utilities
module.exports = {
  MockOrderGenerator,
  MockMunicipalityGenerator,
  MockDocumentCreator,
  StatusTracker,
  TestValidator,
  TestDataProvider,
  PerformanceTester
};
