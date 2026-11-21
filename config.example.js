/**
 * Configuration Example for אישורטאבו Automation Engine
 *
 * Copy this file to config.js and fill in your actual values
 */

module.exports = {
  // SMTP Configuration for Email Submissions
  smtp: {
    host: process.env.SMTP_HOST || 'smtp.gmail.com',
    port: process.env.SMTP_PORT || 587,
    user: process.env.SMTP_USER || 'your-email@gmail.com',
    pass: process.env.SMTP_PASS || 'your-app-password',
    fromEmail: process.env.SENDER_EMAIL || 'your-email@gmail.com'
  },

  // Base URL for API calls (OTP retrieval, etc)
  baseUrl: process.env.BASE_URL || 'https://your-api.com',

  // Screenshots directory for error capture
  screenshotsDir: process.env.SCREENSHOTS_DIR || './uploads/screenshots',

  // Retry configuration
  retry: {
    maxRetries: 3,
    initialDelay: 1000, // milliseconds
    maxDelay: 30000
  },

  // Municipality configurations
  municipalities: {
    // Tel Aviv configuration
    'Tel Aviv': {
      name: 'עיריית תל אביב - יפו',
      city: 'תל אביב',
      email: 'approval@tel-aviv.gov.il',
      phone: '03-6392222',
      address: 'רחוב עבודה 1, תל אביב',
      submissionType: 'portal', // 'email', 'mast', 'portal', 'physical'
      mastId: null,
      physicalSubmissionAddress: null,
      contactPerson: 'מחלקת אישורים',
      allowedMethods: ['portal', 'email', 'physical']
    },

    // Ashdod configuration
    'Ashdod': {
      name: 'עיריית אשדוד',
      city: 'אשדוד',
      email: 'approval@ashdod.muni.il',
      phone: '08-8563456',
      address: 'רחוב מנחם בגין 1, אשדוד',
      submissionType: 'portal',
      mastId: null,
      physicalSubmissionAddress: 'תא אחסון 123, עיריית אשדוד, אשדוד',
      contactPerson: 'מר כהן',
      allowedMethods: ['portal', 'email', 'physical']
    },

    // Jerusalem configuration
    'Jerusalem': {
      name: 'עיריית ירושלים',
      city: 'ירושלים',
      email: 'approval@jerusalem.muni.il',
      phone: '02-6296666',
      address: 'רחוב הר השומרון 1, ירושלים',
      submissionType: 'portal',
      mastId: null,
      physicalSubmissionAddress: 'עיריית ירושלים, אגף היתרים, ירושלים',
      contactPerson: 'גברת לוי',
      allowedMethods: ['portal', 'email', 'physical']
    },

    // MAST Platform example
    'Ramat Hasharon': {
      name: 'עיריית רמת השרון',
      city: 'רמת השרון',
      email: 'approval@ramat-hasharon.org.il',
      phone: '09-7419999',
      address: 'רחוב השומר 1, רמת השרון',
      submissionType: 'mast',
      mastId: 'ramat-hasharon-municipality',
      mastUrl: 'https://mast.co.il/ramat-hasharon-municipality/forms',
      physicalSubmissionAddress: null,
      contactPerson: 'מר דוד',
      allowedMethods: ['mast', 'email', 'physical']
    }
  },

  // Playwright configuration
  playwright: {
    headless: true,
    timeout: 30000, // 30 seconds
    navigationTimeout: 60000, // 60 seconds
    launchArgs: [
      '--disable-blink-features=AutomationControlled',
      '--disable-dev-shm-usage'
    ]
  },

  // Logging configuration
  logging: {
    level: 'info', // 'debug', 'info', 'warn', 'error'
    filename: './logs/automation.log',
    maxSize: 5242880, // 5MB
    maxFiles: 5
  },

  // Status callbacks
  statusCallbacks: {
    // Called when status changes
    onStatusChange: (orderId, status, details) => {
      console.log(`[${orderId}] ${status}`, details);
    },

    // Called when submission completes
    onSubmissionComplete: (orderId, result) => {
      console.log(`[${orderId}] Submission complete:`, result);
    },

    // Called on error
    onError: (orderId, error) => {
      console.error(`[${orderId}] Error:`, error);
    }
  }
};
