import { getAccessToken, getDotNetTicks, performConnect } from './misaClient.js';
import { 
  getDb, 
  saveDb, 
  encrypt,
  cachedToken, 
  cachedTokenExpiredTicks, 
  updateTokenCache, 
  invalidateTokenCache 
} from './db.js';
import axios from 'axios';
import fs from 'fs';
import path from 'path';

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
  const testDate = new Date('2022-05-15T10:01:48.243Z');
  const computedTicks = getDotNetTicks(testDate);
  const expectedTicks = 637882057082430000;
  
  console.log(`Computed Ticks: ${computedTicks}`);
  console.log(`Expected Ticks: ${expectedTicks}`);
  
  const tickDifference = Math.abs(computedTicks - expectedTicks);
  console.log(`Tick Difference: ${tickDifference} ticks (${tickDifference / 10000} ms)`);
  
  if (tickDifference > 100000) { 
    throw new Error('Test 1 failed: Tick conversion is inaccurate!');
  }
  console.log('=> Test 1 Passed.');

  // Setup Database config for mock
  const db = await getDb();
  db.config.app_id = 'test-app-id';
  db.config.access_code = 'test-code';
  db.config.org_company_code = 'test-company';
  
  // Empty credentials and tokens to force refresh
  db.auth.access_token = '';
  db.auth.expired_time_ticks = 0;
  await saveDb(db);
  
  invalidateTokenCache();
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

  if (connectCount !== 1) {
    throw new Error(`Test 2 failed: MISA Connect was called ${connectCount} times instead of exactly 1!`);
  }

  const uniqueTokens = new Set(tokens);
  console.log(`Unique tokens returned: ${uniqueTokens.size} (Expected: 1)`);
  if (uniqueTokens.size !== 1) {
    throw new Error(`Test 2 failed: Concurrent requests received different tokens!`);
  }
  console.log('=> Test 2 Passed.');

  // Test 3: Verify cache invalidation during decryption failure fallback
  console.log('\n[Test 3] Simulating Decryption Fallback cache invalidation...');
  
  // 1. Pre-populate cache directly
  const customTicks = getDotNetTicks(new Date(Date.now() + 10 * 60 * 1000)); // 10 mins expiry
  updateTokenCache('active-token-A', customTicks);
  console.log(`[Test 3] Loaded token in cache: ${cachedToken}`);

  // 2. Call getAccessToken - should return cached token immediately without API call
  connectCount = 0;
  const tokenFromCache = await getAccessToken();
  console.log(`[Test 3] Token from fast-path cache: ${tokenFromCache}`);
  if (tokenFromCache !== 'active-token-A' || connectCount !== 0) {
    throw new Error('Test 3 failed: Fast-path did not return the memory cached token!');
  }
  console.log('[Test 3] Fast-path memory check verified.');

  // 3. Write corrupted data directly to file (bypassing saveDb encryption wrapper)
  console.log('[Test 3] Writing corrupted token data to DB file to trigger decrypt fallback...');
  const corruptDb = await getDb();
  
  // Encrypt access_code manually so it remains valid in the file
  corruptDb.config.access_code = encrypt('test-code');
  // Wreak havoc on access_token only
  corruptDb.auth.access_token = 'bad_iv:bad_tag:bad_cipher';
  
  fs.writeFileSync(path.resolve('crm_db.json'), JSON.stringify(corruptDb, null, 2), 'utf-8');

  // 4. Read DB back. This triggers the fallback in rawRead(), which clears DB token and invalidates RAM cache
  console.log('[Test 3] Reading DB to trigger fallback...');
  const clearedDb = await getDb();
  console.log(`[Test 3] Cleared DB Token: "${clearedDb.auth.access_token}" (Expected: "")`);
  if (clearedDb.auth.access_token !== '') {
    throw new Error('Test 3 failed: Decryption fallback did not clear DB fields!');
  }

  // 5. Verify RAM cache is also nullified
  console.log(`[Test 3] Cache variables state: token=${cachedToken}, ticks=${cachedTokenExpiredTicks}`);
  if (cachedToken !== null || cachedTokenExpiredTicks !== 0) {
    throw new Error('Test 3 failed: Cache variables were not cleared!');
  }

  // 6. Call getAccessToken again - since cache is nullified, it must run refresh and trigger Connect
  const tokenAfterWipe = await getAccessToken();
  console.log(`[Test 3] Token fetched after cache wipe: ${tokenAfterWipe}`);
  console.log(`[Test 3] MISA Connect API was called: ${connectCount} time(s) (Expected: 1)`);
  
  if (tokenAfterWipe === 'active-token-A' || connectCount !== 1) {
    throw new Error('Test 3 failed: Cache wipe was bypassed or API was not called!');
  }
  console.log('=> Test 3 Passed (Cache invalidation works correctly).');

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
