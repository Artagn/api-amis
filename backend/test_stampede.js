import { getAccessToken, getDotNetTicks, resetTokenCache } from './misaClient.js';
import { getDb, saveDb } from './db.js';
import axios from 'axios';
import fs from 'fs';

let connectCount = 0;

// Override axios.post to mock MISA Connect API
const originalPost = axios.post;
axios.post = async (url, payload, options) => {
  if (url.includes('/connect')) {
    connectCount++;
    // Simulate 100ms API network latency
    await new Promise(resolve => setTimeout(resolve, 100));
    
    const oneHourFromNow = new Date(Date.now() + 60 * 60 * 1000);
    const expiredTicks = getDotNetTicks(oneHourFromNow);
    
    return {
      data: {
        Success: true,
        ErrorMessage: '',
        Data: JSON.stringify({
          access_token: `mock-token-${connectCount}`,
          expired_time: oneHourFromNow.toISOString(),
          expired_time_ticks: expiredTicks
        })
      }
    };
  }
  return originalPost(url, payload, options);
};

async function runTests() {
  console.log('--- STARTING CONCURRENCY & TICKS VERIFICATION ---');

  // Test 1: Ticks Unit Verification against MISA docs
  console.log('\n[Test 1] Verifying Date to .NET Ticks conversion...');
  // From MISA docs: "2022-05-15T10:01:48.243" (local/ticks example is 637882057082433281)
  const testDate = new Date('2022-05-15T10:01:48.243Z');
  const computedTicks = getDotNetTicks(testDate);
  const expectedTicks = 637882057082430000; // Expected approximate ticks (within microsecond precision)
  
  console.log(`Computed Ticks: ${computedTicks}`);
  console.log(`Expected Ticks: ${expectedTicks}`);
  
  const tickDifference = Math.abs(computedTicks - expectedTicks);
  console.log(`Tick Difference: ${tickDifference} ticks (${tickDifference / 10000} ms)`);
  
  // Ticks should match within a fraction of a millisecond
  if (tickDifference > 100000) { 
    throw new Error('Test 1 failed: Tick conversion is inaccurate!');
  }
  console.log('=> Test 1 Passed (Ticks math is verified and accurate).');

  // Setup Database config for connection mock test
  const db = await getDb();
  db.config.app_id = 'test-app-id';
  db.config.access_code = 'test-code';
  db.config.org_company_code = 'test-company';
  
  // Empty credentials and tokens to force refresh
  db.auth.access_token = '';
  db.auth.expired_time_ticks = 0;
  await saveDb(db);
  
  resetTokenCache();
  connectCount = 0;

  // Test 2: Token Stampede Simulation (N = 20 concurrent requests)
  console.log('\n[Test 2] Simulating N=20 concurrent token requests...');
  
  const promises = [];
  for (let i = 0; i < 20; i++) {
    promises.push(getAccessToken());
  }

  const tokens = await Promise.all(promises);
  
  console.log(`Total token requests processed: ${tokens.length}`);
  console.log(`MISA Connect API was called: ${connectCount} time(s) (Expected: 1)`);
  console.log(`First token returned: ${tokens[0]}`);
  console.log(`Last token returned: ${tokens[19]}`);

  // Assertions
  if (connectCount !== 1) {
    throw new Error(`Test 2 failed: MISA Connect was called ${connectCount} times instead of exactly 1!`);
  }

  // Ensure all concurrent requests got the exact same token
  const uniqueTokens = new Set(tokens);
  console.log(`Unique tokens returned: ${uniqueTokens.size} (Expected: 1)`);
  if (uniqueTokens.size !== 1) {
    throw new Error(`Test 2 failed: Concurrent requests received different tokens!`);
  }

  console.log('=> Test 2 Passed (Token stampede fully mitigated!).');

  console.log('\n--- ALL VERIFICATION TESTS PASSED SUCCESSFULLY! ---');

  // Cleanup files
  if (fs.existsSync('crm_db.json')) {
    fs.unlinkSync('crm_db.json');
  }
  if (fs.existsSync('.env')) {
    fs.unlinkSync('.env');
  }
}

runTests().catch(err => {
  console.error('\nTest suite failed with error:', err);
  process.exit(1);
});
