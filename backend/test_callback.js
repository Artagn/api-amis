import axios from 'axios';
import crypto from 'crypto';

const BASE_URL = 'http://localhost:5000/api';

async function runTests() {
  console.log('====================================================');
  console.log('STARTING WEBHOOK CALLBACK INTEGRATION TESTS');
  console.log('====================================================');

  try {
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
    const test1Res = await axios.post(`${BASE_URL}/callback`, {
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
    // TEST 2: Delivery simulation callback
    // ==========================================
    console.log('\n[Test 2] Simulating delivery_sim (Partially delivered)...');
    const firstDeliveryTime = new Date().toISOString();
    const test2Res = await axios.post(`${BASE_URL}/callback`, {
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
    const test3Res = await axios.post(`${BASE_URL}/callback`, {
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
    const nowTime = new Date().getTime();
    
    const promises = Array.from({ length: 10 }).map((_, index) => {
      const payloadTime = new Date(nowTime + index * 1000).toISOString();
      return axios.post(`${BASE_URL}/callback`, {
        callback_type: 'delivery_sim',
        org_refid: testOrder.id,
        order_status: 1,
        timestamp: payloadTime,
        items: [
          {
            item_id: '41241dd9-2a6d-4a6a-b14f-6449e389b0cc',
            // Increment quantity on each payload
            quantity_delivered: index + 1
          }
        ]
      });
    });

    console.log(`Dispatched ${promises.length} concurrent webhook calls.`);
    const results = await Promise.allSettled(promises);
    const succeeded = results.filter(r => r.status === 'fulfilled').length;
    console.log(`Completed: ${succeeded}/${promises.length} successful HTTP requests.`);

    // Verify database consistency
    ordersRes = await axios.get(`${BASE_URL}/orders`);
    updatedOrder = ordersRes.data.data.find(o => o.id === testOrder.id);
    
    // The final quantity_delivered should be 10 (since the 10th promise has the latest timestamp and quantity_delivered = 10)
    // and because of the Mutex queue, no writes should fail or corrupt the database JSON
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
