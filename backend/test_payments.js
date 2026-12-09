// Tests for payment collection & reconciliation: VietQR, bank accounts, statement
// import (Excel/CSV), automatic and manual matching. No network: MISA is not used.
// Usage: node test_payments.js
// Runs in an isolated temp directory (see test_isolate.js); must stay the first import.
import './test_isolate.js';
import crypto from 'crypto';
import * as XLSX from 'xlsx';
import { buildVietQrPayload, crc16, sanitizeTransferContent } from './vietqr.js';
import { parseAmount, parseDate, detectMapping } from './statementImport.js';
import { findCandidateOrders } from './reconcile.js';
import { buildStatementTemplate, TEMPLATE_HEADERS } from './statementTemplate.js';
import { readSheetRows } from './statementImport.js';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

process.env.PORT = '0';
process.env.CRM_API_KEY = 'test-api-key';
process.env.MISA_CALLBACK_SECRET = 'test-callback-secret';
process.env.ENCRYPTION_KEY = crypto.randomBytes(32).toString('hex');

let failures = 0;
function check(name, condition, detail) {
  if (condition) console.log(`✅ ${name}`);
  else { failures++; console.error(`❌ ${name}`, detail ?? ''); }
}

// ---------------- unit checks ----------------
console.log('\n[1] VietQR payload');
check('1.1 CRC-16/CCITT-FALSE check value', crc16('123456789') === '29B1');
const payload = buildVietQrPayload({ bin: '970436', accountNumber: '0011001234567', amount: 2700000, content: 'DH-260625-4664' });
check('1.2 payload fields (NAPAS GUID, BIN, account, VND, amount, VN, content)',
  payload.startsWith('000201010212') && payload.includes('0010A000000727') && payload.includes('0006970436') &&
  payload.includes('01130011001234567') && payload.includes('0208QRIBFTTA') && payload.includes('5303704') &&
  payload.includes('54072700000') && payload.includes('5802VN') && payload.includes('0814DH-260625-4664'), payload);
check('1.3 payload ends with a valid CRC', crc16(payload.slice(0, -4)) === payload.slice(-4));
check('1.4 static QR (no amount) uses point of initiation 11',
  buildVietQrPayload({ bin: '970436', accountNumber: '123', content: '' }).startsWith('000201010211'));
check('1.5 transfer content drops diacritics and symbols', sanitizeTransferContent('Thanh toán #ĐH_01') === 'Thanh toan DH 01');
let threw = false;
try { buildVietQrPayload({ bin: '97043', accountNumber: '1' }); } catch { threw = true; }
check('1.6 invalid BIN rejected', threw);
threw = false;
try { buildVietQrPayload({ bin: '970436', accountNumber: '1', content: 'X'.repeat(26) }); } catch { threw = true; }
check('1.7 content over 25 chars rejected', threw);

console.log('\n[2] Statement parsing helpers');
check('2.1 amounts in VN/US formats', parseAmount('1.500.000') === 1500000 && parseAmount('1,500,000.00') === 1500000 &&
  parseAmount('1.500.000,50') === 1500000.5 && parseAmount('(300)') === -300 && parseAmount('+2.000 VND') === 2000 && parseAmount('') === null);
check('2.2 dates dd/mm/yyyy, yyyy-mm-dd, Excel serial, invalid',
  parseDate('05/12/2026 10:31') === '2026-12-05' && parseDate('2026-12-05') === '2026-12-05' &&
  parseDate(46361) === '2026-12-05' && parseDate('31/02/2026') === null);
const det = detectMapping([['Transaction Date', 'Ref No.', 'Debit', 'Credit', 'Balance', 'Description']]);
check('2.3 English headers detected ("Ref No." is not debit)', det.header_row === 0 && det.mapping.reference === 1 &&
  det.mapping.debit === 2 && det.mapping.credit === 3 && det.mapping.description === 5, det);
const ordersFixture = [
  { id: 'a', order_code: 'DH-1001', order_status: 0 },
  { id: 'b', order_code: 'DH-10011', order_status: 0 },
  { id: 'c', order_code: 'DH-2002', order_status: 3 }
];
check('2.4 code found without dashes, longest code wins',
  findCandidateOrders('CT DEN:99 DH10011 thanh toan', ordersFixture).map(o => o.id).join() === 'b');
check('2.5 cancelled orders are never candidates', findCandidateOrders('DH2002', ordersFixture).length === 0);

// ---------------- API checks ----------------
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
async function upload(p, buffer) {
  const res = await fetch(BASE + p, {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream', 'X-API-Key': 'test-api-key' },
    body: buffer
  });
  return { status: res.status, body: await res.json() };
}
async function createOrder(code, price) {
  const r = await api('POST', '/orders', { order_code: code, customer_id: 'c1', customer_name: 'Khách 1', items: [{ item_id: 'i1', quantity: 1, price }] });
  if (r.status !== 200) throw new Error(JSON.stringify(r.body));
  return r.body.data;
}
function xlsxBuffer(rows) {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), 'SoPhu');
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
}
const getTxns = async (q = '') => (await api('GET', `/bank-transactions${q}`)).body;
const getRecon = async (id) => (await api('GET', '/reconciliation/orders')).body.data.find(o => o.id === id);

try {
  console.log('\n[3] Bank accounts and order QR');
  let r = await api('GET', '/orders/x/payment-qr');
  check('3.1 QR for unknown order -> 404', r.status === 404, r.body);
  const o1 = await createOrder('DH-260101-0001', 2700000);
  r = await api('GET', `/orders/${o1.id}/payment-qr`);
  check('3.2 QR without bank account -> 409 NO_BANK_ACCOUNT', r.status === 409 && r.body.code === 'NO_BANK_ACCOUNT', r.body);
  r = await api('POST', '/bank-accounts', { bank_bin: '9704', bank_name: 'X', account_number: '1-2', account_name: 'A' });
  check('3.3 invalid bank account -> 400', r.status === 400, r.body);
  r = await api('POST', '/bank-accounts', { bank_bin: '970436', bank_name: 'Vietcombank', bank_code: 'VCB', account_number: '0011001234567', account_name: 'Cong ty ABC' });
  const acc1 = r.body.data;
  check('3.4 first account created as default, name upper-cased', r.status === 200 && acc1.is_default === true && acc1.account_name === 'CONG TY ABC', r.body);
  r = await api('POST', '/bank-accounts', { bank_bin: '970436', bank_name: 'Vietcombank', account_number: '0011001234567', account_name: 'X' });
  check('3.5 duplicate account -> 409', r.status === 409 && r.body.code === 'DUPLICATE_BANK_ACCOUNT', r.body);
  r = await api('POST', '/bank-accounts', { bank_bin: '970407', bank_name: 'Techcombank', account_number: '19033333333', account_name: 'CONG TY ABC' });
  const acc2 = r.body.data;
  check('3.6 second account not default', acc2.is_default === false, acc2);

  r = await api('GET', `/orders/${o1.id}/payment-qr`);
  check('3.7 QR uses default account, remaining amount and order code',
    r.status === 200 && r.body.data.bank_account_id === acc1.id && r.body.data.amount === 2700000 &&
    r.body.data.content === 'DH-260101-0001' && r.body.data.qr_data_url.startsWith('data:image/png;base64,') &&
    r.body.data.payload.includes('0006970436'), r.body);
  r = await api('GET', `/orders/${o1.id}/payment-qr?bank_account_id=${acc2.id}&amount=1000000`);
  check('3.8 QR for another account and custom amount', r.body.data?.payload.includes('0006970407') && r.body.data.amount === 1000000, r.body);

  console.log('\n[4] Statement import');
  const o2 = await createOrder('DH-260101-0002', 1000000);
  const o3 = await createOrder('DH-260101-0003', 500000);
  const o4 = await createOrder('DH-260101-0004', 300000);
  const rows = [
    ['NGÂN HÀNG TMCP NGOẠI THƯƠNG VIỆT NAM'],
    ['SAO KÊ TÀI KHOẢN 0011001234567'],
    [],
    ['STT', 'Ngày giao dịch', 'Số tham chiếu', 'Số tiền ghi nợ', 'Số tiền ghi có', 'Số dư', 'Nội dung chi tiết'],
    [1, '05/12/2026', 'FT001', '', '2.700.000', '', 'CT DEN:0123 DH2601010001 THANH TOAN'],          // auto: o1 paid
    [2, '05/12/2026', 'FT002', '', '1.000.000', '', 'MBVCB.123.thanh toan don DH-260101-0002'],      // auto: o2 paid
    [3, '06/12/2026', 'FT003', '200.000', '', '', 'Phi dich vu'],                                    // debit -> skipped
    [4, '06/12/2026', 'FT004', '', '800.000', '', 'TT DH2601010003 DH2601010004'],                   // multi: 500k+300k
    [5, '07/12/2026', 'FT005', '', '150.000', '', 'Lai tien gui thang 11'],                         // unmatched
    [6, '07/12/2026', 'FT006', '', '450.000', '', 'Chuyen tien hang'],                              // unmatched
    ['', 'Tổng cộng', '', '200.000', '5.100.000', '', '']
  ];
  const file = xlsxBuffer(rows);
  r = await upload(`/bank-accounts/${acc1.id}/statements/preview`, file);
  check('4.1 preview detects header row and columns', r.status === 200 && r.body.data.detected.header_row === 3 &&
    r.body.data.mapping.mapping.credit === 4 && r.body.data.mapping.mapping.description === 6 &&
    r.body.data.sample.length === 5 && r.body.data.stats.debit === 1, r.body.data);
  r = await upload(`/bank-accounts/${acc1.id}/statements/preview`, Buffer.from([1, 2, 3, 4, 5]));
  check('4.2 unreadable file -> 200 with parse_error or 422', r.status === 422 || (r.status === 200 && r.body.data.parse_error), r.body);

  r = await upload(`/bank-accounts/${acc1.id}/statements/import?file_name=sophu.xlsx`, file);
  const batch = r.body.data;
  check('4.3 import: 5 credits, 1 debit skipped, 3 auto-matched (one pays two orders)',
    r.status === 200 && batch.imported === 5 && batch.skipped_debit === 1 && batch.auto_matched === 3 && batch.file_name === 'sophu.xlsx', batch);
  r = await upload(`/bank-accounts/${acc1.id}/statements/import`, file);
  check('4.4 re-import same file -> all duplicates', r.body.data.imported === 0 && r.body.data.duplicates === 5, r.body.data);

  const csv = 'Ngay,So tien,Dien giai,Ma GD\n08/12/2026,"450,000",DH-260101-0004 bo sung,TX9\n08/12/2026,-100000,Rut tien,TX10\n';
  r = await upload(`/bank-accounts/${acc2.id}/statements/import?file_name=tcb.csv`, Buffer.from(csv, 'utf8'));
  check('4.5 CSV with a single signed amount column', r.status === 200 && r.body.data.imported === 1 && r.body.data.skipped_debit === 1, r.body);

  console.log('\n[5] Reconciliation');
  let rec1 = await getRecon(o1.id);
  check('5.1 order 1 paid by auto match', rec1.payment_status === 'paid' && rec1.paid_amount === 2700000 && rec1.payments[0].match_type === 'auto', rec1);
  const rec3 = await getRecon(o3.id);
  const rec4 = await getRecon(o4.id);
  check('5.2 one transfer split across two orders by their remaining balances',
    rec3.payment_status === 'paid' && rec3.paid_amount === 500000 && rec4.paid_amount === 750000 && rec4.payment_status === 'overpaid', { rec3, rec4 });
  let txns = await getTxns(`?bank_account_id=${acc1.id}`);
  check('5.3 counts per status', txns.meta.counts.matched === 3 && txns.meta.counts.unmatched === 2, txns.meta);
  const orders = (await api('GET', '/orders')).body.data;
  check('5.4 GET /orders carries payment_status', orders.find(o => o.id === o1.id).payment_status === 'paid' &&
    orders.find(o => o.id === o2.id).payment_status === 'paid', orders.map(o => [o.order_code, o.payment_status]));
  r = await api('GET', `/orders/${o1.id}/payment-qr`);
  check('5.5 QR for fully paid order -> 409 ALREADY_PAID', r.status === 409 && r.body.code === 'ALREADY_PAID', r.body);

  const interest = txns.data.find(t => t.reference === 'FT005');
  const goods = txns.data.find(t => t.reference === 'FT006');
  r = await api('POST', `/bank-transactions/${interest.id}/ignore`, {});
  check('5.6 ignore without reason -> 400', r.status === 400, r.body);
  r = await api('POST', `/bank-transactions/${interest.id}/ignore`, { reason: 'Lãi tiền gửi' });
  check('5.7 ignore line', r.status === 200 && r.body.data.status === 'ignored' && r.body.data.ignore_reason === 'Lãi tiền gửi', r.body);
  r = await api('POST', `/bank-transactions/${interest.id}/match`, { allocations: [{ order_id: o2.id, amount: 150000 }] });
  check('5.8 match an ignored line -> 409', r.status === 409 && r.body.code === 'NOT_UNMATCHED', r.body);
  r = await api('POST', `/bank-transactions/${interest.id}/unignore`);
  check('5.9 restore ignored line', r.body.data?.status === 'unmatched', r.body);

  const o5 = await createOrder('DH-260101-0005', 900000);
  r = await api('POST', `/bank-transactions/${goods.id}/match`, { allocations: [{ order_id: o5.id, amount: 400000 }] });
  check('5.10 allocations must equal the transaction amount', r.status === 400, r.body);
  r = await api('POST', `/bank-transactions/${goods.id}/match`, { allocations: [{ order_id: o5.id, amount: 450000 }], note: 'Khách báo qua Zalo' });
  check('5.11 manual match', r.status === 200 && r.body.data.status === 'matched' && r.body.data.match_type === 'manual' &&
    r.body.data.allocations[0].order_code === 'DH-260101-0005', r.body);
  let rec5 = await getRecon(o5.id);
  check('5.12 partial payment', rec5.payment_status === 'partial' && rec5.remaining_amount === 450000, rec5);
  r = await api('GET', `/orders/${o5.id}/payment-qr`);
  check('5.13 QR for the remaining balance', r.body.data?.amount === 450000, r.body);
  const history = (await api('GET', '/orders')).body.data.find(o => o.id === o5.id).history.map(h => h.action);
  check('5.14 order history records the payment', history.includes('payment_matched'), history);

  r = await api('POST', `/bank-transactions/${goods.id}/unmatch`);
  check('5.15 unmatch', r.body.data?.status === 'unmatched' && r.body.data.allocations.length === 0, r.body);
  rec5 = await getRecon(o5.id);
  check('5.16 order back to unpaid', rec5.payment_status === 'unpaid', rec5);

  const toCancel = await createOrder('DH-260101-0006', 450000);
  await api('POST', `/orders/${toCancel.id}/cancel`, { reason: 'test' });
  r = await api('POST', `/bank-transactions/${goods.id}/match`, { allocations: [{ order_id: toCancel.id, amount: 450000 }] });
  check('5.17 cannot match a cancelled order', r.status === 409 && r.body.code === 'ORDER_CANCELLED', r.body);

  // A new order whose code appears later: re-running auto-match picks it up.
  await api('POST', `/bank-transactions/${goods.id}/match`, { allocations: [{ order_id: o5.id, amount: 450000 }] });
  r = await upload(`/bank-accounts/${acc1.id}/statements/import`, xlsxBuffer([
    ['Ngày', 'Ghi có', 'Nội dung'], ['09/12/2026', 990000, 'DH2601010007 chuyen khoan']
  ]));
  check('5.18 line for an unknown order stays unmatched', r.body.data?.auto_matched === 0 && r.body.data.imported === 1, r.body);
  const o7 = await createOrder('DH-260101-0007', 990000);
  r = await api('POST', '/reconciliation/auto-match', {});
  check('5.19 re-run auto-match after creating the order', r.body.data?.matched === 1 && (await getRecon(o7.id)).payment_status === 'paid', r.body);

  console.log('\n[6] Import batches and account deletion');
  r = await api('DELETE', `/bank-accounts/${acc1.id}`);
  check('6.1 cannot delete an account that has statement lines', r.status === 409 && r.body.code === 'ACCOUNT_IN_USE', r.body);
  r = await api('DELETE', `/statement-batches/${batch.id}`);
  check('6.2 cannot delete a batch with matched lines', r.status === 409 && r.body.code === 'BATCH_HAS_MATCHES', r.body);
  const tcbLine = (await getTxns(`?bank_account_id=${acc2.id}`)).data[0];
  await api('POST', `/bank-transactions/${tcbLine.id}/unmatch`);
  const tcbBatch = (await api('GET', `/statement-batches?bank_account_id=${acc2.id}`)).body.data[0];
  r = await api('DELETE', `/statement-batches/${tcbBatch.id}`);
  check('6.3 delete an unmatched batch removes its lines', r.status === 200 && r.body.data.removed === 1, r.body);
  r = await api('DELETE', `/bank-accounts/${acc2.id}`);
  check('6.4 delete an unused account', r.status === 200, r.body);
  r = await api('POST', `/bank-accounts/${acc1.id}/statements/import`, { not: 'a file' });
  check('6.5 import without a file -> 400', r.status === 400, r.body);

  console.log('\n[7] Statement template');
  const template = buildStatementTemplate();
  const sheet = readSheetRows(template);
  check('7.1 data sheet first, header row only (no example rows to import by mistake)',
    sheet.sheetName === 'SoPhu' && sheet.rows[0].join('|') === TEMPLATE_HEADERS.join('|') &&
    sheet.rows.slice(1).every(row => row.every(v => v === '')), sheet.rows.slice(0, 3));
  const det = detectMapping(sheet.rows);
  check('7.2 template columns detected', det.header_row === 0 && det.mapping.date === 0 && det.mapping.reference === 1 &&
    det.mapping.credit === 2 && det.mapping.debit === 3 && det.mapping.description === 4, det);
  const committed = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'frontend', 'public', 'mau-so-phu-ngan-hang.xlsx'));
  check('7.3 committed template matches the generator (run scripts/make-statement-template.mjs)',
    JSON.stringify(readSheetRows(committed).rows.slice(0, 2)) === JSON.stringify(sheet.rows.slice(0, 2)) &&
    readSheetRows(committed).rows.length === sheet.rows.length);

  // Fill the template like a user would (dates typed as text) and import it.
  const filled = XLSX.read(template, { type: 'buffer' });
  const ws = filled.Sheets.SoPhu;
  const o8 = await createOrder('DH-260101-0008', 600000);
  XLSX.utils.sheet_add_aoa(ws, [
    ['10/12/2026', 'TPL001', '600.000', '', 'MBVCB thanh toan DH2601010008'],
    ['10/12/2026', 'TPL002', '', 22000, 'Phi SMS'],
    ['11/12/2026', 'TPL003', 125000, '', 'Khach le chuyen khoan']
  ], { origin: 'A2' });
  r = await upload(`/bank-accounts/${acc1.id}/statements/import?file_name=mau.xlsx`, XLSX.write(filled, { type: 'buffer', bookType: 'xlsx' }));
  check('7.4 filled template imports: 2 credits, 1 debit skipped, order auto-matched',
    r.status === 200 && r.body.data.imported === 2 && r.body.data.skipped_debit === 1 && r.body.data.auto_matched === 1 &&
    (await getRecon(o8.id)).payment_status === 'paid', r.body);
} catch (err) {
  failures++;
  console.error('❌ Unexpected error:', err);
} finally {
  server.close();
}

console.log(failures === 0 ? '\nAll payment tests passed.' : `\n${failures} test(s) FAILED.`);
process.exit(failures === 0 ? 0 : 1);
