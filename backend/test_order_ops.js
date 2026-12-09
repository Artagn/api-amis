// Tests for order operations: edit / cancel, manual MISA confirmation, stale
// detection, order history and per-warehouse stock. MISA is mocked (no network).
// Usage: node test_order_ops.js
// Runs in an isolated temp directory (see test_isolate.js); must stay the first import.
import './test_isolate.js';
import crypto from 'crypto';
import axios from 'axios';

process.env.PORT = '0';
process.env.CRM_API_KEY = 'test-api-key';
process.env.MISA_CALLBACK_SECRET = 'test-callback-secret';
process.env.ENCRYPTION_KEY = crypto.randomBytes(32).toString('hex');
// ~1.1 s, so the stale flag can be observed quickly
process.env.SUBMITTED_STALE_HOURS = '0.0003';

// ---------------- MISA mock ----------------
let saveOk = true;
axios.post = async (url, payload) => {
  if (url.includes('/connect')) {
    const expired = new Date(Date.now() + 60 * 60 * 1000);
    return { data: { Success: true, Data: JSON.stringify({ access_token: 'TOKEN', expired_time: expired.toISOString(), expired_time_ticks: 621355968000000000 + expired.getTime() * 10000 }) } };
  }
  if (url.includes('/save')) {
    return saveOk
      ? { data: { Success: true, Data: JSON.stringify({ voucher: [{ refid: 'misa-ref-1' }] }) } }
      : { data: { Success: false, ErrorMessage: 'Kho không tồn tại' } };
  }
  if (url.includes('get_list_inventory_balance')) {
    return { data: { Success: true, Data: JSON.stringify([
      { inventory_item_id: 'i1', stock_id: 'K1', quantity_balance: 5 },
      { inventory_item_id: 'i1', stock_id: 'K2', quantity_balance: 7 },
      { inventory_item_id: 'i1', stock_id: 'K2', quantity_balance: 1 }
    ]) } };
  }
  if (url.includes('get_dictionary') && payload.data_type === 2) {
    return { data: { Success: true, Data: JSON.stringify([
      { inventory_item_id: 'i1', inventory_item_code: 'SP1', inventory_item_name: 'Item 1', unit_price: 100 },
      { inventory_item_id: 'i2', inventory_item_code: 'SP2', inventory_item_name: 'Item 2', unit_price: 50 }
    ]) } };
  }
  return { data: { Success: true, Data: '[]' } };
};

// ---------------- helpers ----------------
let failures = 0;
function check(name, condition, detail) {
  if (condition) console.log(`✅ ${name}`);
  else { failures++; console.error(`❌ ${name}`, detail ?? ''); }
}
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

const { startedServer } = await import('./server.js');
const server = await startedServer;
const BASE = `http://127.0.0.1:${server.address().port}/api`;

async function api(method, p, body) {
  const res = await fetch(BASE + p, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-API-Key': 'test-api-key' },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  return { status: res.status, body: await res.json() };
}

let seq = 0;
const orderBody = (overrides = {}) => ({
  order_code: `T-${Date.now()}-${++seq}`,
  customer_id: 'c1',
  customer_name: 'Customer 1',
  items: [{ item_id: 'i1', quantity: 2, price: 100 }],
  ...overrides
});
async function createOrder(overrides) {
  const r = await api('POST', '/orders', orderBody(overrides));
  if (r.status !== 200) throw new Error(`createOrder failed: ${JSON.stringify(r.body)}`);
  return r.body.data;
}
const getOrder = async (id) => (await api('GET', '/orders')).body.data.find(o => o.id === id);
const actions = (order) => order.history.map(h => h.action);

try {
  await api('POST', '/config', { app_id: 'app', access_code: 'code', org_company_code: 'org', env: 'test' });

  // 1. Edit
  console.log('\n[1] Edit orders');
  let order = await createOrder();
  check('1.1 new order is editable and has a "created" history entry',
    order.can_edit === true && actions(order).join() === 'created', order);
  let r = await api('PUT', `/orders/${order.id}`, orderBody({
    order_code: order.order_code,
    items: [{ item_id: 'i1', quantity: 3, price: 100, discount_rate: 10 }],
    journal_memo: 'sửa'
  }));
  check('1.2 edit pending order -> new items and total', r.status === 200 &&
    r.body.data.items[0].quantity === 3 && r.body.data.total_amount === 270 && r.body.data.journal_memo === 'sửa', r.body);
  check('1.3 edit recorded in history', actions(r.body.data).includes('edited'), r.body.data.history);

  const other = await createOrder();
  r = await api('PUT', `/orders/${order.id}`, orderBody({ order_code: other.order_code }));
  check('1.4 edit to an existing order code -> 409 DUPLICATE_ORDER_CODE', r.status === 409 && r.body.code === 'DUPLICATE_ORDER_CODE', r.body);
  r = await api('PUT', `/orders/${order.id}`, orderBody({ items: [] }));
  check('1.5 invalid edit -> 400', r.status === 400, r.body);
  r = await api('PUT', '/orders/does-not-exist', orderBody());
  check('1.6 edit unknown order -> 404', r.status === 404, r.body);

  r = await api('POST', `/orders/${order.id}/sync`, {});
  check('1.7 sync after edit -> submitted', r.body.data?.sync_status === 'submitted', r.body);
  check('1.8 submitted order is no longer editable', r.body.data.can_edit === false, r.body.data);
  r = await api('PUT', `/orders/${order.id}`, orderBody({ order_code: order.order_code }));
  check('1.9 edit submitted order -> 409 ORDER_LOCKED', r.status === 409 && r.body.code === 'ORDER_LOCKED', r.body);

  saveOk = false;
  const failedOrder = await createOrder();
  r = await api('POST', `/orders/${failedOrder.id}/sync`, {});
  saveOk = true;
  check('1.10 failed sync -> still editable', r.status === 502 && (await getOrder(failedOrder.id)).can_edit === true, r.body);
  r = await api('PUT', `/orders/${failedOrder.id}`, orderBody({ order_code: failedOrder.order_code }));
  check('1.11 editing a failed order resets it to pending', r.status === 200 && r.body.data.sync_status === 'pending' && r.body.data.sync_error === '', r.body);

  // 2. Cancel
  console.log('\n[2] Cancel orders');
  const toCancel = await createOrder();
  r = await api('POST', `/orders/${toCancel.id}/cancel`, {});
  check('2.1 cancel without reason -> 400', r.status === 400, r.body);
  r = await api('POST', `/orders/${toCancel.id}/cancel`, { reason: 'Khách đổi ý' });
  check('2.2 cancel pending order -> order_status 3 with reason', r.status === 200 &&
    r.body.data.order_status === 3 && r.body.data.cancel_reason === 'Khách đổi ý' && actions(r.body.data).includes('cancelled'), r.body);
  r = await api('POST', `/orders/${toCancel.id}/cancel`, { reason: 'again' });
  check('2.3 cancel twice -> 409 ORDER_CANCELLED', r.status === 409 && r.body.code === 'ORDER_CANCELLED', r.body);
  r = await api('POST', `/orders/${toCancel.id}/sync`, {});
  check('2.4 sync cancelled order -> 409 ORDER_CANCELLED', r.status === 409 && r.body.code === 'ORDER_CANCELLED', r.body);
  r = await api('PUT', `/orders/${toCancel.id}`, orderBody({ order_code: toCancel.order_code }));
  check('2.5 edit cancelled order -> 409 ORDER_LOCKED', r.status === 409 && r.body.code === 'ORDER_LOCKED', r.body);
  r = await api('POST', `/orders/${order.id}/cancel`, { reason: 'x' });
  check('2.6 cancel submitted order -> 409 ORDER_LOCKED', r.status === 409 && r.body.code === 'ORDER_LOCKED', r.body);

  // 3. Stale detection + manual confirmation
  console.log('\n[3] Stale submitted orders and manual confirmation');
  const waiting = await createOrder();
  r = await api('POST', `/orders/${waiting.id}/confirm-misa`, {});
  check('3.1 confirm a never-submitted order -> 409 NOT_SUBMITTED', r.status === 409 && r.body.code === 'NOT_SUBMITTED', r.body);
  await api('POST', `/orders/${waiting.id}/sync`, {});
  let w = await getOrder(waiting.id);
  check('3.2 freshly submitted order is not stale', w.sync_status === 'submitted' && w.is_stale === false, w);
  const list = await api('GET', '/orders');
  check('3.3 GET /orders reports the stale threshold', list.body.meta?.stale_after_hours === 0.0003, list.body.meta);
  await sleep(1300);
  w = await getOrder(waiting.id);
  check('3.4 submitted order becomes stale after the threshold', w.is_stale === true && w.waiting_hours === 0, w);
  r = await api('POST', `/orders/${waiting.id}/confirm-misa`, { misa_refid: 'DDH00123', note: 'Kế toán A kiểm tra' });
  check('3.5 manual confirm -> synced, refid stored, flagged manual', r.status === 200 &&
    r.body.data.sync_status === 'synced' && r.body.data.misa_refid === 'DDH00123' &&
    r.body.data.confirmed_manually === true && r.body.data.is_stale === false, r.body);
  const last = r.body.data.history.at(-1);
  check('3.6 manual confirm recorded with refid and note', last.action === 'manual_confirm' &&
    last.detail.includes('DDH00123') && last.detail.includes('Kế toán A'), last);
  r = await api('POST', `/orders/${waiting.id}/confirm-misa`, {});
  check('3.7 confirm twice -> 409 ALREADY_SYNCED', r.status === 409 && r.body.code === 'ALREADY_SYNCED', r.body);
  r = await api('POST', `/orders/${toCancel.id}/confirm-misa`, {});
  check('3.8 confirm cancelled order -> 409 ORDER_CANCELLED', r.status === 409 && r.body.code === 'ORDER_CANCELLED', r.body);
  r = await api('POST', `/orders/${waiting.id}/confirm-misa`, { misa_refid: 'x'.repeat(101) });
  check('3.9 overlong misa_refid -> 400', r.status === 400, r.body);

  const history = actions(await getOrder(waiting.id));
  check('3.10 history has the full lifecycle', ['created', 'submit', 'submitted', 'manual_confirm'].every(a => history.includes(a)), history);

  // 4. Per-warehouse stock
  console.log('\n[4] Inventory balances by warehouse');
  r = await api('GET', '/inventory?reload=true');
  const i1 = r.body.data?.find(i => i.inventory_item_id === 'i1');
  const i2 = r.body.data?.find(i => i.inventory_item_id === 'i2');
  check('4.1 total balance summed across warehouses', i1?.quantity_balance === 13, i1);
  check('4.2 balances_by_stock per warehouse (duplicates summed)', i1?.balances_by_stock?.K1 === 5 && i1?.balances_by_stock?.K2 === 8, i1);
  check('4.3 item without stock -> 0 and empty breakdown', i2?.quantity_balance === 0 && Object.keys(i2?.balances_by_stock || {}).length === 0, i2);
} catch (err) {
  failures++;
  console.error('❌ Unexpected error:', err);
} finally {
  server.close();
}

console.log(failures === 0 ? '\nAll order-ops tests passed.' : `\n${failures} test(s) FAILED.`);
process.exit(failures === 0 ? 0 : 1);
