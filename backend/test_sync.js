// Self-contained tests for the MISA sync flow, with MISA mocked (no network).
// Runs the real server in an isolated temporary directory, so it never touches
// the real crm_db.json or .env. Usage: node test_sync.js
// Runs in an isolated temp directory (see test_isolate.js); must stay the first import.
import './test_isolate.js';
import crypto from 'crypto';
import axios from 'axios';

process.env.PORT = '0';
process.env.CRM_API_KEY = 'test-api-key';
process.env.MISA_CALLBACK_SECRET = 'test-callback-secret';
process.env.ENCRYPTION_KEY = crypto.randomBytes(32).toString('hex');

// ---------------- MISA mock ----------------
const calls = { connect: 0, save: 0 };
let saveBehavior = async () => ({ data: { Success: true, Data: JSON.stringify({ voucher: [{ refid: 'misa-ref-1' }] }) } });
let lastSavePayload = null;

let lastConnectPayload = null;
axios.post = async (url, payload, options = {}) => {
  if (url.includes('/connect')) {
    calls.connect++;
    lastConnectPayload = payload;
    if (payload.access_code === 'bad-code') {
      const err = new Error('Request failed with status code 451');
      err.response = { status: 451, data: {} };
      throw err;
    }
    const expired = new Date(Date.now() + 60 * 60 * 1000);
    return {
      data: {
        Success: true,
        Data: JSON.stringify({
          access_token: `TOKEN-${calls.connect}`,
          expired_time: expired.toISOString(),
          expired_time_ticks: 621355968000000000 + expired.getTime() * 10000
        })
      }
    };
  }
  if (url.includes('/save')) {
    calls.save++;
    lastSavePayload = payload;
    return saveBehavior(options.headers['X-MISA-AccessToken']);
  }
  return { data: { Success: true, Data: '[]' } }; // dictionaries / balances
};

// ---------------- helpers ----------------
let failures = 0;
function check(name, condition, detail) {
  if (condition) console.log(`✅ ${name}`);
  else { failures++; console.error(`❌ ${name}`, detail ?? ''); }
}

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
async function createOrder(items = [{ item_id: 'i1', quantity: 1, price: 100 }]) {
  const r = await api('POST', '/orders', { order_code: `T-${Date.now()}-${++seq}`, customer_id: 'c1', items });
  if (r.status !== 200) throw new Error(`createOrder failed: ${JSON.stringify(r.body)}`);
  return r.body.data;
}
const getOrder = async (id) => (await api('GET', '/orders')).body.data.find(o => o.id === id);

function signedCallback(rawText) {
  const sig = crypto.createHmac('sha256', 'test-callback-secret').update(rawText).digest('hex');
  return fetch(`${BASE}/callback`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-misa-signature': sig }, body: rawText });
}

try {
  await api('POST', '/config', { app_id: 'app', access_code: 'code', org_company_code: 'org', env: 'test' });

  // 1. Duplicate protection & state machine
  console.log('\n[1] Sync state machine / duplicate protection');
  let order = await createOrder();
  let r = await api('POST', `/orders/${order.id}/sync`, {});
  check('1.1 first sync accepted -> submitted', r.status === 200 && r.body.data.sync_status === 'submitted', r.body);
  check('1.2 misa_refid from save response stored', r.body.data.misa_refid === 'misa-ref-1', r.body.data);
  r = await api('POST', `/orders/${order.id}/sync`, {});
  check('1.3 re-sync of submitted order -> 409 ALREADY_SUBMITTED', r.status === 409 && r.body.code === 'ALREADY_SUBMITTED', r.body);
  const savesBeforeForce = calls.save;
  r = await api('POST', `/orders/${order.id}/sync`, { force: true });
  check('1.4 force re-send allowed', r.status === 200 && calls.save === savesBeforeForce + 1, r.body);

  const cbRes = await signedCallback(JSON.stringify({ callback_type: 'save_result', org_refid: order.id, status: 'Success', misa_refid: 'misa-ref-1' }));
  check('1.5 save_result callback -> synced', cbRes.status === 200 && (await getOrder(order.id)).sync_status === 'synced');
  r = await api('POST', `/orders/${order.id}/sync`, { force: true });
  check('1.6 re-sync of synced order -> 409 even with force', r.status === 409 && r.body.code === 'ALREADY_SYNCED', r.body);

  // 2. Concurrent sync requests for the same order
  console.log('\n[2] Concurrent sync requests');
  order = await createOrder();
  saveBehavior = async () => {
    await new Promise(res => setTimeout(res, 150));
    return { data: { Success: true, Data: '{}' } };
  };
  const savesBefore = calls.save;
  const results = await Promise.all([1, 2, 3].map(() => api('POST', `/orders/${order.id}/sync`, {})));
  const okCount = results.filter(x => x.status === 200).length;
  const conflictCount = results.filter(x => x.status === 409).length;
  check('2.1 only one of 3 concurrent syncs reaches MISA', okCount === 1 && conflictCount === 2 && calls.save === savesBefore + 1,
    { okCount, conflictCount, saves: calls.save - savesBefore });

  // 3. MISA failure -> failed, then retry allowed without force
  console.log('\n[3] Failure and retry');
  order = await createOrder();
  saveBehavior = async () => ({ data: { Success: false, ErrorMessage: 'Kho không tồn tại' } });
  r = await api('POST', `/orders/${order.id}/sync`, {});
  check('3.1 MISA error -> 502 and status failed', r.status === 502 && (await getOrder(order.id)).sync_status === 'failed', r.body);
  saveBehavior = async () => ({ data: { Success: true, Data: '{}' } });
  r = await api('POST', `/orders/${order.id}/sync`, {});
  check('3.2 failed order can be re-sent without force', r.status === 200 && r.body.data.sync_status === 'submitted', r.body);

  // 4. Token rejected by MISA -> refresh and retry once
  console.log('\n[4] Token refresh on rejection');
  for (const [label, reject] of [
    ['HTTP 401', () => { const e = new Error('Request failed with status code 401'); e.response = { status: 401 }; throw e; }],
    ['auth error in body', () => ({ data: { Success: false, ErrorCode: 'InvalidTokenAccess', ErrorMessage: 'Token không hợp lệ' } })]
  ]) {
    order = await createOrder();
    const connectsBefore = calls.connect;
    let rejectedOnce = false;
    saveBehavior = async (token) => {
      if (!rejectedOnce) { rejectedOnce = true; return reject(token); }
      return { data: { Success: true, Data: '{}' } };
    };
    r = await api('POST', `/orders/${order.id}/sync`, {});
    check(`4.x ${label}: new token fetched and call retried`, r.status === 200 && calls.connect === connectsBefore + 1, { status: r.status, body: r.body, connects: calls.connect - connectsBefore });
  }
  order = await createOrder();
  saveBehavior = async () => { const e = new Error('Request failed with status code 401'); e.response = { status: 401 }; throw e; };
  const connectsBefore = calls.connect;
  r = await api('POST', `/orders/${order.id}/sync`, {});
  check('4.3 persistent 401 -> retried only once, then failed', r.status === 502 && calls.connect === connectsBefore + 1, { status: r.status, connects: calls.connect - connectsBefore });
  saveBehavior = async () => ({ data: { Success: true, Data: '{}' } });

  // 5. Discount: CRM total and MISA payload agree
  console.log('\n[5] Totals consistency');
  order = await createOrder([
    { item_id: 'a', quantity: 2, price: 100, discount_rate: 10 },          // rate only
    { item_id: 'b', quantity: 1, price: 50, discount_amount: 5 },          // amount only
    { item_id: 'c', quantity: 3, price: 10 }                               // none
  ]);
  check('5.1 CRM total uses discount_rate when amount missing', order.total_amount === 180 + 45 + 30, order.total_amount);
  check('5.2 effective discount stored on line', order.items[0].discount_amount === 20 && order.items[1].discount_rate === 10, order.items);
  await api('POST', `/orders/${order.id}/sync`, {});
  const voucher = lastSavePayload.voucher[0];
  check('5.3 MISA voucher total equals CRM total', voucher.total_amount === order.total_amount && voucher.total_discount_amount === 25, voucher);

  // 6. Webhook HMAC is checked against the raw body
  console.log('\n[6] Raw-body HMAC');
  order = await createOrder();
  const raw = `{ "status" : true,\n  "org_refid": "${order.id}",  "callback_type":"save_result" }`;
  let res = await signedCallback(raw);
  check('6.1 signature over exact raw bytes accepted (non-canonical JSON)', res.status === 200, await res.text());
  const reserialized = JSON.stringify(JSON.parse(raw));
  const sigOfReserialized = crypto.createHmac('sha256', 'test-callback-secret').update(reserialized).digest('hex');
  res = await fetch(`${BASE}/callback`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-misa-signature': sigOfReserialized }, body: raw });
  check('6.2 signature over a re-serialized body rejected', res.status === 401);

  // 7. Connection test uses the values typed in the form and never saves them
  console.log('\n[7] Connection test without saving');
  const configBefore = (await api('GET', '/config')).body.data;
  let t = await api('POST', '/config/test', { app_id: 'other-app', access_code: 'bad-code', org_company_code: 'other-org', env: 'prod' });
  check('7.1 wrong typed credentials -> failure with HTTP status explained', t.body.success === false && t.body.error.includes('451'), t.body);
  check('7.2 the typed values were sent to MISA', lastConnectPayload.app_id === 'other-app' && lastConnectPayload.org_company_code === 'other-org', lastConnectPayload);
  const configAfter = (await api('GET', '/config')).body.data;
  check('7.3 saved config unchanged after a failed test', JSON.stringify(configAfter) === JSON.stringify(configBefore), { configBefore, configAfter });
  t = await api('POST', '/config/test', { app_id: 'app2', access_code: '************************', org_company_code: 'org2', env: 'test' });
  check('7.4 masked access code -> saved code used, typed app/org tested', t.body.success === true && t.body.tested === 'form' &&
    lastConnectPayload.access_code === 'code' && lastConnectPayload.app_id === 'app2', { body: t.body, lastConnectPayload });
  check('7.5 successful test does not save either', (await api('GET', '/config')).body.data.app_id === configBefore.app_id);
  t = await api('POST', '/config/test', { app_id: 'x', org_company_code: 'org', env: 'staging' });
  check('7.6 invalid env -> 400', t.status === 400, t.body);
  t = await api('POST', '/config/test');
  check('7.7 no body -> saved config tested', t.body.success === true && t.body.tested === 'saved' && lastConnectPayload.app_id === 'app', t.body);
} catch (err) {
  failures++;
  console.error('❌ TEST RUN CRASHED:', err);
}

console.log(failures === 0 ? '\nALL SYNC TESTS PASSED' : `\n${failures} CHECK(S) FAILED`);
server.close();
process.exit(failures === 0 ? 0 : 1);
