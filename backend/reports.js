// Sales reports computed from CRM orders (and matched bank payments).
// Revenue = order amount after line discounts (what MISA receives as total_amount).
// Cancelled orders are excluded from every figure except the cancelled counters.
import * as XLSX from 'xlsx';
import { computeLineAmounts } from './orderMath.js';
import { computePaidByOrder } from './reconcile.js';

const DAY_MS = 24 * 60 * 60 * 1000;
// Ranges up to this many days are shown per day, longer ones per month.
const DAILY_MAX_DAYS = 62;

const round = (n) => Math.round(n * 100) / 100;
// Real calendar dates only: V8 accepts "2026-02-30" (rolls over), so round-trip it.
const isDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) &&
  !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s);
const toDate = (s) => new Date(`${s}T00:00:00Z`);
const ymd = (d) => d.toISOString().slice(0, 10);
const orderDate = (o) => String(o.order_date || '').slice(0, 10);

/** Validate ?from=&to= (YYYY-MM-DD, both optional). */
export function parseReportRange(query) {
  const errors = [];
  const from = query.from ? String(query.from) : null;
  const to = query.to ? String(query.to) : null;
  if (from && !isDate(from)) errors.push('from must be YYYY-MM-DD.');
  if (to && !isDate(to)) errors.push('to must be YYYY-MM-DD.');
  if (from && to && isDate(from) && isDate(to) && from > to) errors.push('from must not be after to.');
  return { errors, from, to };
}

function periodKey(date, granularity) {
  return granularity === 'day' ? date : date.slice(0, 7);
}

/** Every period between from and to, so the timeline has no gaps. */
function listPeriods(from, to, granularity) {
  const periods = [];
  if (!from || !to) return periods;
  if (granularity === 'day') {
    for (let t = toDate(from).getTime(); t <= toDate(to).getTime(); t += DAY_MS) periods.push(ymd(new Date(t)));
  } else {
    let [y, m] = from.slice(0, 7).split('-').map(Number);
    const [ey, em] = to.slice(0, 7).split('-').map(Number);
    while (y < ey || (y === ey && m <= em)) {
      periods.push(`${y}-${String(m).padStart(2, '0')}`);
      m++;
      if (m > 12) { m = 1; y++; }
    }
  }
  return periods;
}

function periodLabel(key, granularity) {
  if (granularity === 'day') {
    const [y, m, d] = key.split('-');
    return `${d}/${m}/${y}`;
  }
  const [y, m] = key.split('-');
  return `${m}/${y}`;
}

function bump(map, key, init) {
  if (!map.has(key)) map.set(key, init());
  return map.get(key);
}

/**
 * Build the sales report for orders dated within [from, to] (inclusive; either
 * bound may be omitted, then the data's own first/last order date is used).
 */
export function buildSalesReport(db, { from = null, to = null } = {}) {
  const inRange = db.orders.filter(o => {
    const d = orderDate(o);
    return isDate(d) && (!from || d >= from) && (!to || d <= to);
  });
  const active = inRange.filter(o => o.order_status !== 3);
  const cancelled = inRange.filter(o => o.order_status === 3);

  const dates = inRange.map(orderDate).sort();
  const rangeFrom = from || dates[0] || null;
  const rangeTo = to || dates[dates.length - 1] || null;
  const spanDays = rangeFrom && rangeTo ? Math.round((toDate(rangeTo) - toDate(rangeFrom)) / DAY_MS) + 1 : 0;
  const granularity = spanDays > 0 && spanDays <= DAILY_MAX_DAYS ? 'day' : 'month';

  const paidByOrder = computePaidByOrder(db.bank_transactions || []);
  const timeline = new Map(listPeriods(rangeFrom, rangeTo, granularity).map(p => [p, { order_count: 0, revenue: 0, paid: 0 }]));
  const customers = new Map();
  const products = new Map();
  const employees = new Map();

  let revenue = 0;
  let gross = 0;
  let discount = 0;
  let paid = 0;
  let synced = 0;

  const orderRows = active.map(o => {
    let orderGross = 0;
    let orderDiscount = 0;
    const productsInOrder = new Set();
    for (const item of o.items || []) {
      const line = computeLineAmounts(item);
      orderGross += line.lineTotal;
      orderDiscount += line.discountAmount;
      const key = item.item_id || item.item_code || item.item_name;
      const p = bump(products, key, () => ({
        item_id: item.item_id || null,
        item_code: item.item_code || '',
        item_name: item.item_name || item.item_code || '(không tên)',
        unit_name: item.unit_name || '',
        quantity: 0,
        revenue: 0,
        order_count: 0
      }));
      p.quantity += Number(item.quantity) || 0;
      p.revenue += line.amount;
      if (!productsInOrder.has(key)) {
        p.order_count++;
        productsInOrder.add(key);
      }
    }
    const total = Number(o.total_amount) || 0;
    // Overpayments are not revenue: count at most the order total as collected.
    const orderPaid = Math.min(paidByOrder.get(o.id) || 0, total);
    revenue += total;
    gross += orderGross;
    discount += orderDiscount;
    paid += orderPaid;
    if (o.sync_status === 'synced') synced++;

    const t = timeline.get(periodKey(orderDate(o), granularity)) ||
      bump(timeline, periodKey(orderDate(o), granularity), () => ({ order_count: 0, revenue: 0, paid: 0 }));
    t.order_count++;
    t.revenue += total;
    t.paid += orderPaid;

    const c = bump(customers, o.customer_id || o.customer_name, () => ({
      customer_id: o.customer_id || null,
      customer_code: o.customer_code || '',
      customer_name: o.customer_name || '(không tên)',
      order_count: 0,
      revenue: 0,
      paid: 0
    }));
    c.order_count++;
    c.revenue += total;
    c.paid += orderPaid;

    const e = bump(employees, o.employee_id || '__none__', () => ({
      employee_id: o.employee_id || null,
      employee_code: o.employee_code || '',
      employee_name: o.employee_name || 'Chưa gán nhân viên',
      order_count: 0,
      revenue: 0
    }));
    e.order_count++;
    e.revenue += total;

    return {
      order_code: o.order_code,
      order_date: orderDate(o),
      customer_code: o.customer_code || '',
      customer_name: o.customer_name || '',
      employee_name: o.employee_name || '',
      gross: round(orderGross),
      discount: round(orderDiscount),
      revenue: round(total),
      paid: round(orderPaid),
      receivable: round(Math.max(0, total - orderPaid)),
      sync_status: o.sync_status
    };
  });

  const byRevenue = (a, b) => b.revenue - a.revenue;
  const finish = (rows, extra = () => ({})) => rows.map(r => ({ ...r, revenue: round(r.revenue), ...extra(r) })).sort(byRevenue);

  return {
    range: { from: rangeFrom, to: rangeTo },
    granularity,
    summary: {
      order_count: active.length,
      revenue: round(revenue),
      gross: round(gross),
      discount: round(discount),
      paid: round(paid),
      receivable: round(Math.max(0, revenue - paid)),
      avg_order_value: active.length ? round(revenue / active.length) : 0,
      customer_count: customers.size,
      synced_count: synced,
      cancelled_count: cancelled.length,
      cancelled_value: round(cancelled.reduce((s, o) => s + (Number(o.total_amount) || 0), 0))
    },
    timeline: [...timeline.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([period, v]) => ({ period, label: periodLabel(period, granularity), order_count: v.order_count, revenue: round(v.revenue), paid: round(v.paid) })),
    customers: finish([...customers.values()], r => ({ paid: round(r.paid), receivable: round(Math.max(0, r.revenue - r.paid)) })),
    products: finish([...products.values()], r => ({ quantity: round(r.quantity) })),
    employees: finish([...employees.values()]),
    orders: orderRows.sort((a, b) => a.order_date.localeCompare(b.order_date) || a.order_code.localeCompare(b.order_code))
  };
}

/** The report as an .xlsx Buffer (one sheet per section). */
export function buildSalesReportWorkbook(report) {
  const fmtDate = (s) => (s ? s.split('-').reverse().join('/') : '');
  const s = report.summary;
  const sheets = [
    ['TongQuan', [
      ['BÁO CÁO BÁN HÀNG'],
      ['Từ ngày', fmtDate(report.range.from)],
      ['Đến ngày', fmtDate(report.range.to)],
      [],
      ['Số đơn hàng', s.order_count],
      ['Doanh số trước chiết khấu', s.gross],
      ['Chiết khấu', s.discount],
      ['Doanh số', s.revenue],
      ['Đã thu (đối chiếu sổ phụ)', s.paid],
      ['Còn phải thu', s.receivable],
      ['Giá trị đơn trung bình', s.avg_order_value],
      ['Số khách hàng', s.customer_count],
      ['Đơn đã đồng bộ MISA', s.synced_count],
      ['Đơn đã huỷ (không tính)', s.cancelled_count],
      ['Giá trị đơn đã huỷ', s.cancelled_value]
    ]],
    ['TheoThoiGian', [
      [report.granularity === 'day' ? 'Ngày' : 'Tháng', 'Số đơn', 'Doanh số', 'Đã thu'],
      ...report.timeline.map(t => [t.label, t.order_count, t.revenue, t.paid])
    ]],
    ['KhachHang', [
      ['Mã KH', 'Khách hàng', 'Số đơn', 'Doanh số', 'Đã thu', 'Còn phải thu'],
      ...report.customers.map(c => [c.customer_code, c.customer_name, c.order_count, c.revenue, c.paid, c.receivable])
    ]],
    ['SanPham', [
      ['Mã hàng', 'Tên hàng', 'ĐVT', 'Số lượng', 'Số đơn', 'Doanh số'],
      ...report.products.map(p => [p.item_code, p.item_name, p.unit_name, p.quantity, p.order_count, p.revenue])
    ]],
    ['NhanVien', [
      ['Mã NV', 'Nhân viên', 'Số đơn', 'Doanh số'],
      ...report.employees.map(e => [e.employee_code, e.employee_name, e.order_count, e.revenue])
    ]],
    ['ChiTietDon', [
      ['Ngày', 'Mã đơn', 'Mã KH', 'Khách hàng', 'Nhân viên', 'Trước CK', 'Chiết khấu', 'Doanh số', 'Đã thu', 'Còn phải thu', 'Đồng bộ MISA'],
      ...report.orders.map(o => [fmtDate(o.order_date), o.order_code, o.customer_code, o.customer_name, o.employee_name,
        o.gross, o.discount, o.revenue, o.paid, o.receivable, o.sync_status])
    ]]
  ];

  const workbook = XLSX.utils.book_new();
  for (const [name, rows] of sheets) {
    const ws = XLSX.utils.aoa_to_sheet(rows);
    // Thousands separators on every numeric cell except plain counts in column B of TongQuan
    for (const addr of Object.keys(ws)) {
      if (addr.startsWith('!')) continue;
      const cell = ws[addr];
      if (cell.t === 'n' && Math.abs(cell.v) >= 1000) cell.z = '#,##0';
    }
    const widths = rows.reduce((w, row) => row.map((v, i) => Math.max(w[i] || 8, Math.min(50, String(v ?? '').length + 2))), []);
    ws['!cols'] = widths.map(wch => ({ wch }));
    XLSX.utils.book_append_sheet(workbook, ws, name);
  }
  return XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' });
}
