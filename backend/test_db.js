import { getDb, saveDb, updateDb, encrypt, decrypt, DbCorruptedError } from './db.js';
import fs from 'fs';
import path from 'path';

async function runTests() {
  console.log('--- STARTING DATABASE & CRYPTO TESTS ---');
  
  // Test 1: Crypto encrypt/decrypt
  const secretText = 'misa_access_code_12345';
  const ciphertext = encrypt(secretText);
  console.log(`\n[Test 1] Original: ${secretText}`);
  console.log(`[Test 1] Ciphertext: ${ciphertext}`);
  const decrypted = decrypt(ciphertext);
  console.log(`[Test 1] Decrypted: ${decrypted}`);
  if (decrypted !== secretText) {
    throw new Error('Test 1 failed: Decryption result does not match original!');
  }
  console.log('=> Test 1 Passed.');

  // Test 2: Read and Write database
  const db = await getDb();
  db.config.app_id = 'test-app-id';
  db.config.access_code = 'secret-access-code';
  db.auth.access_token = 'secret-token';
  
  await saveDb(db);
  console.log('\n[Test 2] Saved DB with credentials.');
  
  // Read back and check
  const loadedDb = await getDb();
  console.log(`[Test 2] Loaded access_code: ${loadedDb.config.access_code}`);
  console.log(`[Test 2] Loaded access_token: ${loadedDb.auth.access_token}`);
  if (loadedDb.config.access_code !== 'secret-access-code' || loadedDb.auth.access_token !== 'secret-token') {
    throw new Error('Test 2 failed: Decrypted database entries do not match!');
  }
  console.log('=> Test 2 Passed.');

  // Test 3: Verify it is stored encrypted in raw json file
  const rawData = fs.readFileSync(path.resolve('crm_db.json'), 'utf-8');
  console.log(`\n[Test 3] Raw crm_db.json content:\n${rawData}`);
  if (rawData.includes('secret-access-code') || rawData.includes('secret-token')) {
    throw new Error('Test 3 failed: Credentials are leaked in plaintext in the JSON file!');
  }
  console.log('=> Test 3 Passed (Stored securely).');

  // Test 4: Decryption failure fallback (simulation)
  console.log('\n[Test 4] Simulating corrupted/changed encryption key...');
  const corruptedCiphertext = 'bad_iv:bad_tag:bad_cipher';
  const fallbackResult = decrypt(corruptedCiphertext);
  console.log(`[Test 4] Decrypting corrupted string returned: ${fallbackResult} (Expected: null)`);
  if (fallbackResult !== null) {
    throw new Error('Test 4 failed: Corrupted decrypt did not return null!');
  }
  console.log('=> Test 4 Passed (Recovered gracefully).');

  // Test 5: Concurrent Writes (Mutex check using updateDb)
  console.log('\n[Test 5] Simulating concurrent writes via updateDb transactions...');
  
  // Make sure database is initialized and empty of orders
  const initDb = await getDb();
  initDb.orders = [];
  await saveDb(initDb);

  const promises = [];
  for (let i = 1; i <= 5; i++) {
    promises.push((async () => {
      // Use atomic update
      await updateDb(async (dbState) => {
        dbState.orders.push({
          id: `order-${i}`,
          customer_name: `Customer ${i}`,
          total_amount: i * 1000
        });
      });
      console.log(`[Test 5] Thread ${i} completed atomic update.`);
    })());
  }
  
  await Promise.all(promises);
  
  const finalDb = await getDb();
  console.log(`[Test 5] Final DB order count: ${finalDb.orders.length}`);
  if (finalDb.orders.length !== 5) {
    throw new Error(`Test 5 failed: Concurrent writes caused data loss! Count is ${finalDb.orders.length}, expected 5.`);
  }
  console.log('=> Test 5 Passed (No data loss under concurrency).');
  
  // Test 6: Corrupted DB file must never be silently replaced by an empty DB
  console.log('\n[Test 6] Simulating a truncated/corrupted crm_db.json...');
  const goodContent = fs.readFileSync('crm_db.json', 'utf-8');
  const brokenContent = goodContent.slice(0, goodContent.length - 10);
  fs.writeFileSync('crm_db.json', brokenContent, 'utf-8');

  let readError = null;
  try { await getDb(); } catch (err) { readError = err; }
  let writeError = null;
  try {
    await updateDb(async (dbState) => { dbState.orders.push({ id: 'should-not-be-saved' }); });
  } catch (err) { writeError = err; }

  if (!(readError instanceof DbCorruptedError) || !(writeError instanceof DbCorruptedError)) {
    throw new Error('Test 6 failed: corrupted DB did not raise DbCorruptedError on read and write!');
  }
  if (fs.readFileSync('crm_db.json', 'utf-8') !== brokenContent) {
    throw new Error('Test 6 failed: corrupted DB file was overwritten!');
  }
  const backups = fs.readdirSync('.').filter(f => f.startsWith('crm_db.json.corrupt-'));
  if (backups.length === 0 || fs.readFileSync(backups[0], 'utf-8') !== brokenContent) {
    throw new Error('Test 6 failed: no backup copy of the corrupted file was created!');
  }
  backups.forEach(f => fs.unlinkSync(f));
  console.log('=> Test 6 Passed (Corrupted DB blocked, original kept, backup created).');
  
  console.log('\n--- ALL DATABASE TESTS PASSED SUCCESSFULLY! ---');
  
  // Cleanup test database file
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
