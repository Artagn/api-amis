// Tests for sales reports: figures, grouping, date ranges, Excel export.
// Usage: node test_reports.js
// Runs in an isolated temp directory (see test_isolate.js); must stay the first import.
import './test_isolate.js';
import crypto from 'crypto';
import * as XLSX from 'xlsx';
import { buildSalesReport, buildSalesReportWorkbook, parseReportRange } from './reports.js';

process.env.PORT = '0';
process.env.CRM_API_KEY = 'test-api-key';
process.env.MISA_CALLBACK_SECRET = 'test-callback-secret';
process.env.ENCRYPTION_KEY = crypto.randomBytes(32).toString('hex');

let failures = 0;
function check(name, condition, detail) {
  if (condition) console.log(`✅ ${name}`);
  else { failures++; console.error(`❌ ${name}`, detail ?? ''); }
}

const order = (id, date, customer, employee, items, extra = {}) => {
  const total = items.reduce((s, i) => s + i.quantity * i.price - (i.discount_amount || 0), 0);
  return {
    id, order_code: `DH-${id}`, order_date: `${date}T09:00:00.000Z`, order_status: 0, sync_status: 'synced',
    customer_id: customer, customer_code: customer.toUpperCase(), customer_name: `Khách ${customer}`,
    employee_id: employee, employee_code: employee ? employee.toUpperCase() : '', employee_name: employee ? `NV ${employee}` : '',
    items, total_amount: total, ...extra
  };
};
const A = { item_id: 'a', item_code: 'SP-A', item_name: 'Sản phẩm A', unit_name: 'Cái' };
const B = { item_id: 'b', item_code: 'SP-B', item_name: 'Sản phẩm B', unit_name: 'Hộp' };

const db = {
  orders: [
    order('1', '2026-11-03', 'k1', 'e1', [{ ...A, quantity: 2, price: 100000 }]),                               // 200k
    order('2', '2026-11-03', 'k2', 'e1', [{ ...A, quantity: 1, price: 100000 }, { ...B, quantity: 3, price: 50000, discount_amount: 15000 }]), // 235k
    order('3', '2026-11-20', 'k1', null, [{ ...B, quantity: 10, price: 50000 }], { sync_status: 'pending' }),  // 500k
    order('4', '2026-12-02', 'k1', 'e2', [{ ...A, quantity: 5, price: 100000 }]),                               // 500k
    order('5', '2026-12-05', 'k2', 'e2', [{ ...A, quantity: 9, price: 100000 }], { order_status: 3 }),           // cancelled 900k
    order('6', '2027-02-01', 'k3', 'e1', [{ ...B, quantity: 1, price: 50000 }])                                 // 50k
  ],
  bank_transactions: [
    { status: 'matched', allocations: [{ order_id: '1', amount: 200000 }, { order_id: '2', amount: 100000 }] },
    { status: 'matched', allocations: [{ order_id: '4', amount: 600000 }] }, // overpaid by 100k
    { status: 'unmatched', allocations: [] },
    { status: 'ignored', allocations: [{ order_id: '3', amount: 500000 }] }
  ]
};

console.log('\n[1] Range parsing');
check('1.1 valid and empty ranges', parseReportRange({ from: '2026-11-01', to: '2026-11-30' }).errors.length === 0 &&
  parseReportRange({}).errors.length === 0);
check('1.2 bad format, impossible date and reversed range rejected',
  parseReportRange({ from: '01/11/2026' }).errors.length === 1 && parseReportRange({ to: '2026-02-30' }).errors.length === 1 &&
  parseReportRange({ from: '2026-12-01', to: '2026-11-01' }).errors.length === 1);

console.log('\n[2] November report (daily)');
const nov = buildSalesReport(db, { from: '2026-11-01', to: '2026-11-30' });
const s = nov.summary;
check('2.1 totals: 3 orders, gross/discount/revenue', s.order_count === 3 && s.gross === 950000 && s.discount === 15000 && s.revenue === 935000, s);
check('2.2 paid counts only matched allocations; receivable = revenue - paid', s.paid === 300000 && s.receivable === 635000, s);
check('2.3 average order value, customers, synced', s.avg_order_value === 311666.67 && s.customer_count === 2 && s.synced_count === 2, s);
check('2.4 day granularity, one row per day with no gaps', nov.granularity === 'day' && nov.timeline.length === 30 &&
  nov.timeline[2].period === '2026-11-03' && nov.timeline[2].order_count === 2 && nov.timeline[2].revenue === 435000 &&
  nov.timeline[2].label === '03/11/2026' && nov.timeline[0].order_count === 0, nov.timeline.slice(0, 3));
check('2.5 customers sorted by revenue with receivable', nov.customers[0].customer_name === 'Khách k1' &&
  nov.customers[0].revenue === 700000 && nov.customers[0].paid === 200000 && nov.customers[0].receivable === 500000, nov.customers);
check('2.6 products: quantity, revenue after discount, distinct order count',
  nov.products[0].item_code === 'SP-B' && nov.products[0].quantity === 13 && nov.products[0].revenue === 635000 &&
  nov.products[0].order_count === 2 && nov.products[1].quantity === 3 && nov.products[1].revenue === 300000, nov.products);
check('2.7 orders without employee grouped as "Chưa gán nhân viên"',
  nov.employees.some(e => e.employee_id === null && e.employee_name === 'Chưa gán nhân viên' && e.revenue === 500000), nov.employees);

console.log('\n[3] Cancelled, overpaid, monthly');
const dec = buildSalesReport(db, { from: '2026-12-01', to: '2026-12-31' });
check('3.1 cancelled excluded from revenue, counted separately', dec.summary.order_count === 1 && dec.summary.revenue === 500000 &&
  dec.summary.cancelled_count === 1 && dec.summary.cancelled_value === 900000 && dec.products.length === 1, dec.summary);
check('3.2 overpayment counts at most the order total', dec.summary.paid === 500000 && dec.summary.receivable === 0, dec.summary);
const all = buildSalesReport(db);
check('3.3 no range: data bounds, month granularity, empty months kept',
  all.range.from === '2026-11-03' && all.range.to === '2027-02-01' && all.granularity === 'month' &&
  all.timeline.map(t => t.period).join() === '2026-11,2026-12,2027-01,2027-02' && all.timeline[2].order_count === 0 &&
  all.timeline[3].label === '02/2027', all.timeline);
const empty = buildSalesReport({ orders: [] });
check('3.4 empty database', empty.summary.order_count === 0 && empty.summary.avg_order_value === 0 && empty.timeline.length === 0, empty);

console.log('\n[4] Excel workbook');
const wb = XLSX.read(buildSalesReportWorkbook(nov), { type: 'buffer' });
check('4.1 one sheet per section', wb.SheetNames.join() === 'TongQuan,TheoThoiGian,KhachHang,SanPham,NhanVien,ChiTietDon', wb.SheetNames);
const rows = (name) => XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1 });
check('4.2 summary and detail values are numbers', rows('TongQuan').find(r => r[0] === 'Doanh số')?.[1] === 935000 &&
  rows('ChiTietDon').length === 4 && rows('ChiTietDon')[1][0] === '03/11/2026', rows('ChiTietDon'));

// ---------------- API ----------------
const { startedServer } = await import('./server.js');
const server = await startedServer;
const BASE = `http://127.0.0.1:${server.address().port}/api`;
const headers = { 'Content-Type': 'application/json', 'X-API-Key': 'test-api-key' };

try {
  console.log('\n[5] API');
  const created = await fetch(`${BASE}/orders`, {
    method: 'POST', headers,
    body: JSON.stringify({ order_code: 'DH-API-1', customer_id: 'c1', customer_name: 'Khách 1', items: [{ item_id: 'i1', quantity: 2, price: 150000 }] })
  });
  check('5.0 order created', created.status === 200, await created.text());
  const today = new Date().toISOString().slice(0, 10);

  let res = await fetch(`${BASE}/reports/sales?from=${today}&to=${today}`, { headers });
  let body = await res.json();
  check('5.1 report endpoint returns the new order', res.status === 200 && body.data.summary.order_count === 1 && body.data.summary.revenue === 300000, body);

  res = await fetch(`${BASE}/reports/sales?from=2026-12-31&to=2026-01-01`, { headers });
  check('5.2 reversed range -> 400', res.status === 400, await res.text());

  res = await fetch(`${BASE}/reports/sales`);
  await res.text();
  check('5.3 API key required', res.status === 401, res.status);

  res = await fetch(`${BASE}/reports/sales/export?from=${today}&to=${today}`, { headers: { ...headers, Origin: 'http://localhost:5173' } });
  const buf = Buffer.from(await res.arrayBuffer());
  check('5.4 export is an xlsx attachment', res.status === 200 &&
    res.headers.get('content-type').includes('spreadsheetml') &&
    res.headers.get('content-disposition').includes(`bao-cao-ban-hang_${today.replace(/-/g, '')}`) &&
    /content-disposition/i.test(res.headers.get('access-control-expose-headers') || '') &&
    XLSX.read(buf, { type: 'buffer' }).SheetNames.length === 6, res.headers.get('content-disposition'));
} catch (err) {
  failures++;
  console.error('❌ Unexpected error:', err);
} finally {
  // Wait for keep-alive sockets to close: exiting mid-close aborts libuv on Windows.
  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
}

console.log(failures === 0 ? '\nAll report tests passed.' : `\n${failures} test(s) FAILED.`);
// Let fetch's keep-alive sockets finish closing: process.exit() while undici is still
// closing a socket aborts Node on Windows (libuv assertion in async.c, exit code 127).
await new Promise(resolve => setTimeout(resolve, 200));
process.exit(failures === 0 ? 0 : 1);
