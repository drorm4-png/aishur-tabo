/**
 * אישורטאבו - Usage Examples
 *
 * Demonstrates how to use the automation engine for different submission types
 */

const {
  processOrder,
  submitViaEmail,
  submitViaMast,
  submitViaPortal,
  preparePhysicalSubmission
} = require('./automation');

// Status callback function
function onStatusChange(orderId, status, details) {
  console.log(`[${orderId}] Status: ${status}`);
  if (details) {
    console.log('  Details:', JSON.stringify(details, null, 2));
  }
}

/**
 * Example 1: Email Submission to Tel Aviv
 */
async function example1_EmailSubmission() {
  console.log('\n=== Example 1: Email Submission ===\n');

  const order = {
    id: 'ORDER-2024-001',
    propertyAddress: 'רחוב דיזנגוף 50, תל אביב',
    parcelNumber: '12345/6789',
    ownerName: 'דוד כהן',
    ownerID: '123456789',
    senderName: 'עו"ד יוסף לוי',
    senderEmail: 'attorney@lawfirm.co.il',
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

  try {
    const result = await processOrder(order, municipality, onStatusChange);
    console.log('\nSubmission Result:', JSON.stringify(result, null, 2));
    return result;
  } catch (error) {
    console.error('Submission failed:', error.message);
    throw error;
  }
}

/**
 * Example 2: MAST Platform Submission
 */
async function example2_MASTSubmission() {
  console.log('\n=== Example 2: MAST Platform Submission ===\n');

  const order = {
    id: 'ORDER-2024-002',
    propertyAddress: 'רחוב השומר 15, רמת השרון',
    parcelNumber: '54321/9876',
    ownerName: 'ריקה אברהם',
    ownerID: '987654321',
    senderName: 'עו"ד רוני מזרחי',
    senderEmail: 'attorney@lawfirm.co.il',
    senderPhone: '+972-9-9876543',
    documents: {
      poa: '/path/to/poa.pdf',
      saleContract: '/path/to/contract.pdf',
      idCopies: '/path/to/id.pdf',
      arnonaForm: '/path/to/arnona.pdf'
    }
  };

  const municipality = {
    name: 'עיריית רמת השרון',
    city: 'רמת השרון',
    mastId: 'ramat-hasharon-municipality',
    submissionType: 'mast'
  };

  try {
    const result = await processOrder(order, municipality, onStatusChange);
    console.log('\nSubmission Result:', JSON.stringify(result, null, 2));
    return result;
  } catch (error) {
    console.error('Submission failed:', error.message);
    throw error;
  }
}

/**
 * Example 3: Portal Submission (Ashdod)
 */
async function example3_PortalSubmission() {
  console.log('\n=== Example 3: Portal Submission (Ashdod) ===\n');

  const order = {
    id: 'ORDER-2024-003',
    propertyAddress: 'רחוב בן גוריון 25, אשדוד',
    parcelNumber: '11111/2222',
    ownerName: 'משה שלום',
    ownerID: '555666777',
    senderName: 'עו"ד שרה גבע',
    senderEmail: 'attorney@lawfirm.co.il',
    senderPhone: '+972-8-2468135',
    documents: {
      poa: '/path/to/poa.pdf',
      saleContract: '/path/to/contract.pdf',
      idCopies: '/path/to/id.pdf',
      arnonaForm: '/path/to/arnona.pdf'
    }
  };

  const municipality = {
    name: 'עיריית אשדוד',
    city: 'אשדוד',
    email: 'approval@ashdod.muni.il',
    submissionType: 'portal'
  };

  try {
    const result = await processOrder(order, municipality, onStatusChange);
    console.log('\nSubmission Result:', JSON.stringify(result, null, 2));
    return result;
  } catch (error) {
    console.error('Submission failed:', error.message);
    throw error;
  }
}

/**
 * Example 4: Physical Submission Preparation (Jerusalem)
 */
async function example4_PhysicalSubmissionPrep() {
  console.log('\n=== Example 4: Physical Submission Preparation ===\n');

  const order = {
    id: 'ORDER-2024-004',
    propertyAddress: 'רחוב הנביאים 100, ירושלים',
    parcelNumber: '33333/4444',
    ownerName: 'יוסף רחמן',
    ownerID: '888999000',
    senderName: 'עו"ד אברהם כץ',
    senderEmail: 'attorney@lawfirm.co.il',
    senderPhone: '+972-2-5550000',
    documents: {
      poa: '/path/to/poa.pdf',
      saleContract: '/path/to/contract.pdf',
      idCopies: '/path/to/id.pdf',
      arnonaForm: '/path/to/arnona.pdf'
    }
  };

  const municipality = {
    name: 'עיריית ירושלים',
    city: 'ירושלים',
    address: 'רחוב הר השומרון 1, ירושלים',
    email: 'approval@jerusalem.muni.il',
    phone: '02-6296666',
    physicalSubmissionAddress: 'עיריית ירושלים, אגף היתרים, ירושלים',
    contactPerson: 'גברת לוי',
    submissionType: 'physical'
  };

  try {
    const result = await processOrder(order, municipality, onStatusChange);
    console.log('\nPackage Preparation Result:', JSON.stringify(result, null, 2));
    console.log(`\nPackage created at: ${result.details.packageDir}`);
    console.log('Files to mail:');
    result.details.documents.forEach(doc => {
      console.log(`  - ${doc}`);
    });
    return result;
  } catch (error) {
    console.error('Preparation failed:', error.message);
    throw error;
  }
}

/**
 * Example 5: Batch Processing Multiple Orders
 */
async function example5_BatchProcessing() {
  console.log('\n=== Example 5: Batch Processing ===\n');

  const orders = [
    {
      id: 'BATCH-001-001',
      propertyAddress: 'רחוב התרבות 1, תל אביב',
      parcelNumber: '1/1',
      ownerName: 'שלום ישראל',
      ownerID: '111111111',
      senderName: 'עו"ד דוד ברק',
      senderEmail: 'attorney@lawfirm.co.il',
      senderPhone: '+972-3-0000001',
      documents: {
        poa: '/path/to/poa1.pdf',
        saleContract: '/path/to/contract1.pdf',
        idCopies: '/path/to/id1.pdf',
        arnonaForm: '/path/to/arnona1.pdf'
      }
    },
    {
      id: 'BATCH-001-002',
      propertyAddress: 'רחוב המשפחה 2, אשדוד',
      parcelNumber: '2/2',
      ownerName: 'חנה לוי',
      ownerID: '222222222',
      senderName: 'עו"ד דוד ברק',
      senderEmail: 'attorney@lawfirm.co.il',
      senderPhone: '+972-3-0000001',
      documents: {
        poa: '/path/to/poa2.pdf',
        saleContract: '/path/to/contract2.pdf',
        idCopies: '/path/to/id2.pdf',
        arnonaForm: '/path/to/arnona2.pdf'
      }
    }
  ];

  const municipalityMap = {
    'BATCH-001-001': {
      name: 'עיריית תל אביב - יפו',
      city: 'תל אביב',
      email: 'approval@tel-aviv.gov.il',
      submissionType: 'email'
    },
    'BATCH-001-002': {
      name: 'עיריית אשדוד',
      city: 'אשדוד',
      email: 'approval@ashdod.muni.il',
      submissionType: 'email'
    }
  };

  const results = [];
  for (const order of orders) {
    try {
      console.log(`\nProcessing ${order.id}...`);
      const result = await processOrder(order, municipalityMap[order.id], onStatusChange);
      results.push({
        orderId: order.id,
        status: 'success',
        result
      });
    } catch (error) {
      results.push({
        orderId: order.id,
        status: 'failed',
        error: error.message
      });
    }
  }

  console.log('\n=== Batch Processing Summary ===\n');
  results.forEach(r => {
    console.log(`${r.orderId}: ${r.status}`);
    if (r.status === 'success') {
      console.log(`  Confirmation: ${r.result.confirmationNumber}`);
    } else {
      console.log(`  Error: ${r.error}`);
    }
  });

  return results;
}

/**
 * Main execution
 */
async function main() {
  console.log('אישורטאבו - Automation Engine Examples');
  console.log('=====================================\n');

  try {
    // Uncomment the example you want to run:

    // await example1_EmailSubmission();
    // await example2_MASTSubmission();
    // await example3_PortalSubmission();
    // await example4_PhysicalSubmissionPrep();
    // await example5_BatchProcessing();

    console.log('\nNote: Uncomment one of the examples in main() to run it.');
  } catch (error) {
    console.error('Error:', error);
  }
}

// Export examples for use in tests
module.exports = {
  example1_EmailSubmission,
  example2_MASTSubmission,
  example3_PortalSubmission,
  example4_PhysicalSubmissionPrep,
  example5_BatchProcessing
};

// Run if executed directly
if (require.main === module) {
  main().catch(console.error);
}
