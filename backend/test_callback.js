// Webhook/callback integration tests. Self-contained: starts the real server
// in-process, on a random port, inside an isolated temp directory (never touches
// the real crm_db.json / .env, and needs no running server). Usage: node test_callback.js
// Runs in an isolated temp directory (see test_isolate.js); must stay the first import.
import './test_isolate.js';
import axios from 'axios';
import crypto from 'crypto';

const API_KEY = 'test-api-key';
const CALLBACK_SECRET = 'test-callback-secret';
process.env.PORT = '0';
process.env.CRM_API_KEY = API_KEY;
process.env.MISA_CALLBACK_SECRET = CALLBACK_SECRET;

const { startedServer } = await import('./server.js');
const server = await startedServer;
const BASE_URL = `http://127.0.0.1:${server.address().port}/api`;

// All non-webhook calls are authenticated with the API key
axios.defaults.headers.common['X-API-Key'] = API_KEY;

let failures = 0;
function check(name, condition, detail) {
  if (condition) {
    console.log(`✅ ${name} PASSED`);
  } else {
    failures++;
    console.error(`❌ ${name} FAILED`, detail ?? '');
  }
}

async function expectStatus(name, promise, expected) {
  try {
    const res = await promise;
    check(name, res.status === expected, `got HTTP ${res.status}`);
  } catch (err) {
    const status = err.response?.status;
    check(name, status === expected, `got HTTP ${status ?? err.message}: ${JSON.stringify(err.response?.data)}`);
  }
}

// Helper to send callback with valid HMAC-SHA256 signature
async function sendCallback(payload, customSignature = null) {
  const secret = CALLBACK_SECRET;
  const signature = customSignature !== null ? customSignature : crypto.createHmac('sha256', secret).update(JSON.stringify(payload)).digest('hex');
  return axios.post(`${BASE_URL}/callback`, payload, {
    headers: {
      'X-API-Key': null, // the webhook must not depend on the CRM API key
      'x-misa-signature': signature
    }
  });
}

async function runTests() {
  console.log('====================================================');
  console.log('STARTING WEBHOOK CALLBACK INTEGRATION TESTS (SECURE)');
  console.log('====================================================');

  try {
    // A saved config (without access_code, so no MISA call is made) lets test 5.4 run
    await axios.post(`${BASE_URL}/config`, { app_id: 'test-app', org_company_code: 'test-org', env: 'prod' });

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
      failures++; console.error('❌ TEST 1 FAILED:', updatedOrder);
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
      failures++; console.error('❌ TEST 1.5 FAILED:', updatedOrder);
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
      failures++; console.error('❌ TEST 2 FAILED:', updatedOrder);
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
      failures++; console.error('❌ TEST 3 FAILED: Outdated payload overrode database!', updatedOrder);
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
      failures++; console.error('❌ TEST 4 FAILED:', updatedOrder);
    }
    // ==========================================
    // TEST 5: Webhook signature is always required (independent of DB env)
    // ==========================================
    console.log('\n[Test 5] Webhook authentication...');
    const test5Payload = {
      callback_type: 'save_result',
      org_refid: testOrder.id,
      org_refno: testOrder.order_code,
      status: 'Success',
      misa_refid: 'FAKE-REFID',
      timestamp: new Date(Date.now() + 60000).toISOString()
    };
    const noKey = { headers: { 'X-API-Key': null } };

    await expectStatus('TEST 5.1 missing signature -> 401',
      axios.post(`${BASE_URL}/callback`, test5Payload, noKey), 401);
    await expectStatus('TEST 5.2 malformed signature -> 401',
      sendCallback(test5Payload, 'invalid-signature-value-here'), 401);
    await expectStatus('TEST 5.3 signature with wrong secret (e.g. app_id) -> 401',
      sendCallback(test5Payload, crypto.createHmac('sha256', 'some-app-id').update(JSON.stringify(test5Payload)).digest('hex')), 401);

    // Downgrading env through the config API must not re-open the webhook
    const cfg = (await axios.get(`${BASE_URL}/config`)).data.data;
    if (cfg.org_company_code) {
      await axios.post(`${BASE_URL}/config`, { app_id: cfg.app_id, org_company_code: cfg.org_company_code, env: 'test' });
      await expectStatus('TEST 5.4 env=test still rejects unsigned webhook -> 401',
        axios.post(`${BASE_URL}/callback`, test5Payload, noKey), 401);
      await axios.post(`${BASE_URL}/config`, { app_id: cfg.app_id, org_company_code: cfg.org_company_code, env: cfg.env });
    } else {
      console.log('ℹ️ TEST 5.4 skipped (no MISA config saved yet).');
    }

    ordersRes = await axios.get(`${BASE_URL}/orders`);
    updatedOrder = ordersRes.data.data.find(o => o.id === testOrder.id);
    check('TEST 5.5 rejected webhooks did not modify the order', updatedOrder.misa_refid !== 'FAKE-REFID', updatedOrder);

    // ==========================================
    // TEST 6: CRM API key
    // ==========================================
    console.log('\n[Test 6] API key enforcement...');
    await expectStatus('TEST 6.1 GET /orders without API key -> 401',
      axios.get(`${BASE_URL}/orders`, noKey), 401);
    await expectStatus('TEST 6.2 POST /config with wrong API key -> 401',
      axios.post(`${BASE_URL}/config`, { org_company_code: 'x', env: 'test' }, { headers: { 'X-API-Key': 'wrong' } }), 401);
    await expectStatus('TEST 6.3 simulate-callback without API key -> 401',
      axios.post(`${BASE_URL}/orders/${testOrder.id}/simulate-callback`, { callback_type: 'delivery_sim' }, noKey), 401);

    // ==========================================
    // TEST 7: Input validation
    // ==========================================
    console.log('\n[Test 7] Input validation...');
    const baseOrder = {
      customer_id: 'c-1',
      items: [{ item_id: 'i-1', quantity: 1, price: 100 }]
    };
    await expectStatus('TEST 7.1 negative quantity -> 400',
      axios.post(`${BASE_URL}/orders`, { ...baseOrder, order_code: `NEG-${Date.now()}`, items: [{ item_id: 'i-1', quantity: -5, price: 100 }] }), 400);
    await expectStatus('TEST 7.2 non-numeric price -> 400',
      axios.post(`${BASE_URL}/orders`, { ...baseOrder, order_code: `NAN-${Date.now()}`, items: [{ item_id: 'i-1', quantity: 1, price: 'abc' }] }), 400);
    await expectStatus('TEST 7.3 invalid order_date -> 400',
      axios.post(`${BASE_URL}/orders`, { ...baseOrder, order_code: `DATE-${Date.now()}`, order_date: '2026-13-45' }), 400);
    await expectStatus('TEST 7.4 duplicate order_code -> 409',
      axios.post(`${BASE_URL}/orders`, { ...baseOrder, order_code: testOrder.order_code }), 409);
    await expectStatus('TEST 7.5 config with invalid env -> 400',
      axios.post(`${BASE_URL}/config`, { org_company_code: 'x', env: 'staging' }), 400);
    await expectStatus('TEST 7.6 callback with invalid timestamp -> 400',
      sendCallback({ callback_type: 'delivery_sim', org_refid: testOrder.id, timestamp: 'garbage' }), 400);
    await expectStatus('TEST 7.7 callback with far-future timestamp -> 400',
      sendCallback({ callback_type: 'delivery_sim', org_refid: testOrder.id, timestamp: new Date(Date.now() + 365 * 86400000).toISOString() }), 400);
    await expectStatus('TEST 7.8 callback with negative quantity_delivered -> 400',
      sendCallback({ callback_type: 'delivery_sim', org_refid: testOrder.id, items: [{ item_id: '41241dd9-2a6d-4a6a-b14f-6449e389b0cc', quantity_delivered: -1 }] }), 400);

    // ==========================================
    // TEST 8: Authenticated simulation endpoint (used by the UI panel)
    // ==========================================
    console.log('\n[Test 8] Simulation endpoint...');
    const simOrder = (await axios.post(`${BASE_URL}/orders`, { ...baseOrder, order_code: `SIM-${Date.now()}`, items: [{ item_id: 'sim-item', quantity: 4, price: 10 }] })).data.data;
    await axios.post(`${BASE_URL}/orders/${simOrder.id}/simulate-callback`, {
      callback_type: 'delivery_sim',
      timestamp: new Date().toISOString(),
      items: [{ item_id: 'sim-item', quantity_delivered: 4 }]
    });
    ordersRes = await axios.get(`${BASE_URL}/orders`);
    updatedOrder = ordersRes.data.data.find(o => o.id === simOrder.id);
    check('TEST 8.1 simulated delivery applied', updatedOrder.delivery_status === 2 && updatedOrder.items[0].quantity_remain === 0, updatedOrder);
    await expectStatus('TEST 8.2 simulate on unknown order -> 404',
      axios.post(`${BASE_URL}/orders/does-not-exist/simulate-callback`, { callback_type: 'delivery_sim' }), 404);

    console.log('\n====================================================');
    console.log(failures === 0 ? 'ALL TESTS PASSED!' : `${failures} CHECK(S) FAILED`);
    console.log('====================================================');
  } catch (error) {
    failures++;
    console.error('\n❌ TEST RUN CRASHED:', error.message);
    if (error.response) {
      console.error('Server response:', error.response.data);
    }
  }
  server.close();
  process.exit(failures === 0 ? 0 : 1);
}

runTests();
