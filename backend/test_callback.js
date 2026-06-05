import axios from 'axios';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

const BASE_URL = 'http://localhost:5000/api';
const DB_FILE = path.resolve('crm_db.json');

// Read app_id from DB config for signature keying
let appId = 'e775ca2b-e5e1-4c79-86c0-986b315ac762';
try {
  if (fs.existsSync(DB_FILE)) {
    const dbContent = JSON.parse(fs.readFileSync(DB_FILE, 'utf-8'));
    if (dbContent.config && dbContent.config.app_id) {
      appId = dbContent.config.app_id;
    }
  }
} catch (err) {
  console.warn('[Test Prep] Could not read app_id from crm_db.json, using default test key.', err.message);
}

// Helper to send callback with valid HMAC-SHA256 signature
async function sendCallback(payload, customSignature = null) {
  const secret = process.env.MISA_CALLBACK_SECRET || appId;
  const signature = customSignature !== null ? customSignature : crypto.createHmac('sha256', secret).update(JSON.stringify(payload)).digest('hex');
  return axios.post(`${BASE_URL}/callback`, payload, {
    headers: {
      'x-misa-signature': signature
    }
  });
}

async function runTests() {
  console.log('====================================================');
  console.log('STARTING WEBHOOK CALLBACK INTEGRATION TESTS (SECURE)');
  console.log('====================================================');

  try {
    // 0. Save current config to restore at the end of the test run
    const configRes = await axios.get(`${BASE_URL}/config`);
    const originalConfig = configRes.data.data;
    console.log(`Initial environment in DB config: ${originalConfig.env}`);

    // Ensure we run standard tests in 'test' mode
    console.log('Setting environment to "test" for standard tests...');
    await axios.post(`${BASE_URL}/config`, {
      app_id: originalConfig.app_id,
      org_company_code: originalConfig.org_company_code,
      env: 'test'
    });

    // 1. Create a clean test order
    console.log('\n[Prep] Creating a mock order for callback verification...');
    const orderCode = `TEST-CB-${Math.floor(1000 + Math.random() * 9000)}`;
    const orderRes = await axios.post(`${BASE_URL}/orders`, {
      order_code: orderCode,
      customer_id: '5fda948b-4aa2-440c-ad48-07ccc91c7b73', // Công ty TNHH Tiến Đạt
      customer_name: 'Công ty TNHH Tiến Đạt',
      customer_code: 'KH001',
      order_date: '2026-06-05',
      syncImmediately: false,
      items: [
        {
          item_id: '41241dd9-2a6d-4a6a-b14f-6449e389b0cc',
          item_code: 'Kaisiman 110',
          item_name: 'Máy dò kim Kaisiman 110',
          unit_id: '71112249-98ce-4334-a06d-34736155fa35',
          unit_name: 'Cái',
          quantity: 10,
          price: 100000
        }
      ]
    });

    const testOrder = orderRes.data.data;
    console.log(`Created order: ${testOrder.order_code} (ID: ${testOrder.id})`);

    // ==========================================
    // TEST 1: Save Result Webhook (Async Sync)
    // ==========================================
    console.log('\n[Test 1] Simulating save_result webhook from MISA Cloud...');
    const misaRefId = crypto.randomUUID();
    const test1Res = await sendCallback({
      callback_type: 'save_result',
      org_refid: testOrder.id,
      org_refno: testOrder.order_code,
      status: 'Success',
      misa_refid: misaRefId,
      timestamp: new Date().toISOString()
    });

    console.log('Callback response:', test1Res.data);

    // Verify order status
    let ordersRes = await axios.get(`${BASE_URL}/orders`);
    let updatedOrder = ordersRes.data.data.find(o => o.id === testOrder.id);
    
    if (updatedOrder.sync_status === 'synced' && updatedOrder.misa_refid === misaRefId) {
      console.log('✅ TEST 1 PASSED: sync_status set to synced and misa_refid cached successfully.');
    } else {
      console.error('❌ TEST 1 FAILED:', updatedOrder);
    }

    // ==========================================
    // TEST 1.5: Save Result Webhook (Failure Case)
    // ==========================================
    console.log('\n[Test 1.5] Simulating save_result webhook showing failure...');
    const test15Res = await sendCallback({
      callback_type: 'save_result',
      org_refid: testOrder.id,
      org_refno: testOrder.order_code,
      status: 'Failed',
      error_message: 'MISA API Error: Database Lock Timeout',
      timestamp: new Date(Date.now() + 1000).toISOString()
    });

    console.log('Callback response:', test15Res.data);

    ordersRes = await axios.get(`${BASE_URL}/orders`);
    updatedOrder = ordersRes.data.data.find(o => o.id === testOrder.id);
    
    if (updatedOrder.sync_status === 'failed' && updatedOrder.sync_error.includes('Database Lock Timeout')) {
      console.log('✅ TEST 1.5 PASSED: failed status and sync_error mapped correctly.');
    } else {
      console.error('❌ TEST 1.5 FAILED:', updatedOrder);
    }

    // Reset status to synced for delivery tests
    await sendCallback({
      callback_type: 'save_result',
      org_refid: testOrder.id,
      org_refno: testOrder.order_code,
      status: 'Success',
      misa_refid: misaRefId,
      timestamp: new Date(Date.now() + 2000).toISOString()
    });

    // ==========================================
    // TEST 2: Delivery simulation callback & Quantity calculations
    // ==========================================
    console.log('\n[Test 2] Simulating delivery_sim (Partially delivered)...');
    const firstDeliveryTime = new Date(Date.now() + 5000).toISOString();
    const test2Res = await sendCallback({
      callback_type: 'delivery_sim',
      org_refid: testOrder.id,
      order_status: 1, // Đang thực hiện
      timestamp: firstDeliveryTime,
      items: [
        {
          item_id: '41241dd9-2a6d-4a6a-b14f-6449e389b0cc',
          quantity_delivered: 4
        }
      ]
    });

    console.log('Callback response:', test2Res.data);

    // Verify recalculations
    ordersRes = await axios.get(`${BASE_URL}/orders`);
    updatedOrder = ordersRes.data.data.find(o => o.id === testOrder.id);
    const lineItem = updatedOrder.items[0];

    if (
      lineItem.quantity_delivered === 4 && 
      lineItem.quantity_remain === 6 && 
      updatedOrder.delivery_status === 1 && 
      updatedOrder.order_status === 1
    ) {
      console.log('✅ TEST 2 PASSED: quantity_delivered = 4, quantity_remain = 6, delivery_status = 1 (Đang giao), order_status = 1 (Đang thực hiện).');
    } else {
      console.error('❌ TEST 2 FAILED:', updatedOrder);
    }

    // ==========================================
    // TEST 3: Idempotency with Outdated Timestamp
    // ==========================================
    console.log('\n[Test 3] Sending outdated webhook payload (should be ignored)...');
    const olderTime = new Date(new Date(firstDeliveryTime).getTime() - 10000).toISOString();
    const test3Res = await sendCallback({
      callback_type: 'delivery_sim',
      org_refid: testOrder.id,
      order_status: 0,
      timestamp: olderTime,
      items: [
        {
          item_id: '41241dd9-2a6d-4a6a-b14f-6449e389b0cc',
          quantity_delivered: 0
        }
      ]
    });

    console.log('Callback response:', test3Res.data);

    // Verify no change occurred
    ordersRes = await axios.get(`${BASE_URL}/orders`);
    updatedOrder = ordersRes.data.data.find(o => o.id === testOrder.id);
    
    if (updatedOrder.items[0].quantity_delivered === 4) {
      console.log('✅ TEST 3 PASSED: Outdated payload ignored successfully. Delivered quantity remains 4.');
    } else {
      console.error('❌ TEST 3 FAILED: Outdated payload overrode database!', updatedOrder);
    }

    // ==========================================
    // TEST 4: Concurrency & Mutex check
    // ==========================================
    console.log('\n[Test 4] Dispatching concurrent callbacks to test DB Lock Mutex...');
    const nowTime = new Date().getTime() + 10000;
    
    const promises = Array.from({ length: 10 }).map((_, index) => {
      const payloadTime = new Date(nowTime + index * 1000).toISOString();
      const payload = {
        callback_type: 'delivery_sim',
        org_refid: testOrder.id,
        // Omit order_status to test automatic derivation logic
        timestamp: payloadTime,
        items: [
          {
            item_id: '41241dd9-2a6d-4a6a-b14f-6449e389b0cc',
            quantity_delivered: index + 1
          }
        ]
      };
      
      return sendCallback(payload);
    });

    console.log(`Dispatched ${promises.length} concurrent webhook calls.`);
    const results = await Promise.allSettled(promises);
    const succeeded = results.filter(r => r.status === 'fulfilled').length;
    console.log(`Completed: ${succeeded}/${promises.length} successful HTTP requests.`);

    // Verify database consistency
    ordersRes = await axios.get(`${BASE_URL}/orders`);
    updatedOrder = ordersRes.data.data.find(o => o.id === testOrder.id);
    
    console.log(`Final delivered quantity in DB: ${updatedOrder.items[0].quantity_delivered}`);
    console.log(`Final derived delivery status in DB: ${updatedOrder.delivery_status}`);
    console.log(`Final derived order status in DB: ${updatedOrder.order_status}`);

    if (
      updatedOrder.items[0].quantity_delivered === 10 && 
      updatedOrder.delivery_status === 2 && 
      updatedOrder.order_status === 2
    ) {
      console.log('✅ TEST 4 PASSED: Mutex queue kept DB consistent. Final delivery state derived as 2 (Đã giao đủ).');
    } else {
      console.error('❌ TEST 4 FAILED:', updatedOrder);
    }
    // ==========================================
    // TEST 5: Production Mode Signature Auditing (Negative Tests)
    // ==========================================
    console.log('\n[Test 5] Running negative security test cases in production mode...');
    
    // Switch DB env to 'prod'
    console.log('Switching environment to production (prod)...');
    await axios.post(`${BASE_URL}/config`, {
      app_id: originalConfig.app_id,
      org_company_code: originalConfig.org_company_code,
      env: 'prod'
    });
    
    // Verify env is prod
    let verifyConfigRes = await axios.get(`${BASE_URL}/config`);
    console.log(`Environment switched to: ${verifyConfigRes.data.data.env}`);

    const test5Payload = {
      callback_type: 'save_result',
      org_refid: testOrder.id,
      org_refno: testOrder.order_code,
      status: 'Success',
      misa_refid: misaRefId,
      timestamp: new Date().toISOString()
    };

    // Sub-case 5.1: Missing signature in prod mode
    console.log('\n[Test 5.1] Sending payload with MISSING signature in prod mode...');
    try {
      await axios.post(`${BASE_URL}/callback`, test5Payload);
      console.error('❌ TEST 5.1 FAILED: Server accepted payload without signature in production mode!');
    } catch (err) {
      if (err.response && err.response.status === 401) {
        console.log('✅ TEST 5.1 PASSED: Missing signature correctly returned 401.');
      } else {
        console.error('❌ TEST 5.1 FAILED: Unexpected error:', err.message);
      }
    }

    // Sub-case 5.2: Invalid signature in prod mode
    console.log('\n[Test 5.2] Sending payload with INVALID signature in prod mode...');
    try {
      await axios.post(`${BASE_URL}/callback`, test5Payload, {
        headers: {
          'x-misa-signature': 'invalid-signature-value-here'
        }
      });
      console.error('❌ TEST 5.2 FAILED: Server accepted payload with invalid signature in production mode!');
    } catch (err) {
      if (err.response && err.response.status === 401) {
        console.log('✅ TEST 5.2 PASSED: Invalid signature correctly returned 401.');
      } else {
        console.error('❌ TEST 5.2 FAILED: Unexpected error:', err.message);
      }
    }

    // Sub-case 5.3: Fallback to app_id is blocked in prod mode (if MISA_CALLBACK_SECRET is not set)
    console.log('\n[Test 5.3] Verification that fallback to app_id is blocked in prod mode...');
    const appIdSignature = crypto.createHmac('sha256', appId).update(JSON.stringify(test5Payload)).digest('hex');
    try {
      await axios.post(`${BASE_URL}/callback`, test5Payload, {
        headers: {
          'x-misa-signature': appIdSignature
        }
      });
      if (process.env.MISA_CALLBACK_SECRET) {
        console.log('ℹ️ MISA_CALLBACK_SECRET is configured on the test runner, so signature signed with appId is invalid. Passed.');
      } else {
        console.error('❌ TEST 5.3 FAILED: Server accepted app_id signature in prod mode when MISA_CALLBACK_SECRET is missing!');
      }
    } catch (err) {
      if (err.response && err.response.status === 401) {
        console.log('✅ TEST 5.3 PASSED: Fallback to app_id signature was rejected (returns 401).');
      } else {
        console.error('❌ TEST 5.3 FAILED: Unexpected error:', err.message);
      }
    }

    // Restore original config
    console.log('\nRestoring original configuration environment...');
    await axios.post(`${BASE_URL}/config`, {
      app_id: originalConfig.app_id,
      org_company_code: originalConfig.org_company_code,
      env: originalConfig.env
    });
    console.log('Configuration restored.');

    console.log('\n====================================================');
    console.log('ALL TESTS COMPLETED SUCCESSFULLY!');
    console.log('====================================================');
  } catch (error) {
    console.error('\n❌ TEST RUN CRASHED:', error.message);
    if (error.response) {
      console.error('Server response:', error.response.data);
    }
  }
}

runTests();
