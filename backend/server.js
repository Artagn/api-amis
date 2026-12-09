import express from 'express';
import cors from 'cors';
import crypto from 'crypto';
import { getDb, updateDb, getOrCreateEnvSecret, DbCorruptedError } from './db.js';
import {
  getAccountObjects,
  getInventory,
  syncOrderToMisa,
  getPaymentTerms,
  getWarehouses,
  testConnection
} from './misaClient.js';
import {
  validateOrderInput,
  validateConfigInput,
  validateCallbackPayload,
  validateConfirmMisaInput,
  validateCancelInput
} from './validation.js';
import { computeLineAmounts, computeOrderTotals } from './orderMath.js';
import { registerPaymentRoutes } from './payments.js';
import { buildSalesReport, buildSalesReportWorkbook, parseReportRange } from './reports.js';
import { computePaidByOrder, paymentSummary } from './reconcile.js';

const app = express();
const PORT = process.env.PORT || 5000;

// --- SECURITY CONFIGURATION ---

// API key required for every /api route except the signed MISA webhook.
// Generated into .env on first start if missing; the frontend asks for it once.
const CRM_API_KEY = getOrCreateEnvSecret('CRM_API_KEY', 24);

// Browser origins allowed to call this API (comma separated).
const CORS_ORIGINS = (process.env.CORS_ORIGINS || 'http://localhost:5173,http://127.0.0.1:5173')
  .split(',')
  .map(s => s.trim())
  .filter(Boolean);

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function sendError(res, error) {
  if (error instanceof DbCorruptedError) {
    return res.status(503).json({ success: false, error: error.message });
  }
  const status = error.status || 500;
  return res.status(status).json({ success: false, error: error.message, code: error.code });
}

function safeEqualStrings(a, b) {
  // Hash first so lengths always match and timingSafeEqual never throws.
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

app.use(cors({
  origin(origin, callback) {
    // Requests without an Origin header (server-to-server webhooks, curl) are not
    // subject to CORS; they are still protected by the API key / HMAC checks.
    if (!origin || CORS_ORIGINS.includes(origin)) return callback(null, true);
    return callback(null, false);
  },
  allowedHeaders: ['Content-Type', 'X-API-Key'],
  // Let the browser read the file name of downloads (Excel report export)
  exposedHeaders: ['Content-Disposition']
}));
app.use(express.json({
  limit: '1mb',
  // Keep the exact bytes received: webhook signatures must be checked against them,
  // not against a re-serialized object (key order / whitespace may differ).
  verify: (req, res, buf) => { req.rawBody = buf; }
}));

app.use('/api', (req, res, next) => {
  if (req.method === 'OPTIONS') return next();
  // The MISA webhook authenticates with its HMAC signature instead.
  if (req.method === 'POST' && req.path === '/callback') return next();

  const provided = req.get('x-api-key');
  if (!provided || !safeEqualStrings(provided, CRM_API_KEY)) {
    return res.status(401).json({ success: false, error: 'Unauthorized: missing or invalid API key.', code: 'API_KEY_REQUIRED' });
  }
  return next();
});

// In-memory cache for MISA data to make CRM snappy
let cachedCustomers = [];
let cachedInventory = [];
let cachedEmployees = [];
let cachedPaymentTerms = [];
let cachedWarehouses = [];
let lastSyncTime = null;

// Helper to pre-fetch cache on startup
async function refreshMisaCache() {
  try {
    const db = await getDb();
    if (!db.config.access_code || !db.config.org_company_code) {
      console.log('[Background Sync] Connection not configured. Skipping cache refresh.');
      return;
    }
    console.log('[Background Sync] Refreshing customers, inventory, employees, payment terms, and warehouses caches...');
    const [accountObjects, inventory, paymentTerms, warehouses] = await Promise.all([
      getAccountObjects(),
      getInventory(),
      getPaymentTerms(),
      getWarehouses()
    ]);
    cachedCustomers = accountObjects.customers;
    cachedEmployees = accountObjects.employees;
    cachedInventory = inventory;
    cachedPaymentTerms = paymentTerms;
    cachedWarehouses = warehouses;
    lastSyncTime = new Date().toISOString();
    console.log('[Background Sync] Cache refresh completed successfully.');
  } catch (error) {
    console.error('[Background Sync] Error refreshing cache:', error.message);
  }
}

// Customers and employees come from one MISA list: refresh both caches together
async function reloadAccountObjects() {
  const { customers, employees } = await getAccountObjects();
  cachedCustomers = customers;
  cachedEmployees = employees;
  lastSyncTime = new Date().toISOString();
}

// REST Endpoints

// 1. Connection Configurations
// Placeholder sent to the UI instead of the stored access code
const ACCESS_CODE_MASK = '************************';

app.get('/api/config', async (req, res) => {
  try {
    const db = await getDb();
    // Return config but mask access_code for safety in transmission
    const config = { ...db.config };
    if (config.access_code) {
      config.access_code = ACCESS_CODE_MASK;
      config.has_access_code = true;
    } else {
      config.has_access_code = false;
    }
    res.json({ success: true, data: config });
  } catch (error) {
    sendError(res, error);
  }
});

app.post('/api/config', async (req, res) => {
  try {
    const { errors, value } = validateConfigInput(req.body);
    if (errors.length > 0) {
      return res.status(400).json({ success: false, error: errors.join(' ') });
    }
    const { app_id, access_code, org_company_code, env } = value;

    await updateDb(async (db) => {
      db.config.app_id = app_id;
      db.config.org_company_code = org_company_code;
      db.config.env = env;
      
      // Only update if new code is provided (not the masked placeholder)
      if (access_code && access_code !== ACCESS_CODE_MASK) {
        db.config.access_code = access_code;
      }
    });

    console.log('[Server] Configuration updated.');
    
    // Trigger immediate background cache load to test credentials
    refreshMisaCache().catch(() => {});

    res.json({ success: true, message: 'Configuration saved successfully.' });
  } catch (error) {
    sendError(res, error);
  }
});

/** HTTP status / MISA message for a failed connection test, in plain words. */
function describeConnectionError(error) {
  const status = error.response?.status;
  if (status) return `MISA trả về HTTP ${status}. Kiểm tra lại app_id, mã kết nối, mã công ty và môi trường (Test/Production).`;
  if (error.code === 'ECONNABORTED') return 'Hết thời gian chờ MISA phản hồi. Kiểm tra kết nối mạng.';
  return error.message;
}

// Test Connection Endpoint.
// With a body ({ app_id, access_code, org_company_code, env }) the values typed in
// the form are tested WITHOUT being saved; access_code may be the masked
// placeholder, meaning "keep the saved one". Without a body the saved config is tested.
app.post('/api/config/test', async (req, res) => {
  try {
    console.log('[Server] Testing connection parameters...');
    const db = await getDb();
    let config = db.config;
    const fromForm = req.body && typeof req.body === 'object' && Object.keys(req.body).length > 0;
    if (fromForm) {
      const { errors, value } = validateConfigInput(req.body);
      if (errors.length > 0) {
        return res.status(400).json({ success: false, error: errors.join(' ') });
      }
      const typedCode = value.access_code && value.access_code !== ACCESS_CODE_MASK ? value.access_code : null;
      config = { ...value, access_code: typedCode || db.config.access_code };
    }
    if (!config.access_code || !config.org_company_code) {
      return res.json({ success: false, error: 'Chưa nhập đủ mã kết nối và mã công ty.' });
    }
    await testConnection(config);
    res.json({
      success: true,
      message: fromForm
        ? 'Kết nối thành công với thông tin đang nhập (chưa lưu). Bấm Lưu để áp dụng.'
        : 'Kết nối thành công với cấu hình đã lưu.',
      tested: fromForm ? 'form' : 'saved'
    });
  } catch (error) {
    if (error.status === 503 || error.name === 'DbCorruptedError') return sendError(res, error);
    console.warn('[Server] Connection test failed:', error.message);
    return res.json({ success: false, error: describeConnectionError(error) });
  }
});

// 2. Customers
app.get('/api/customers', async (req, res) => {
  try {
    const forceReload = req.query.reload === 'true';
    if (forceReload || cachedCustomers.length === 0) {
      await reloadAccountObjects();
    }
    res.json({ success: true, data: cachedCustomers, lastSyncTime });
  } catch (error) {
    sendError(res, error);
  }
});

// 3. Inventory
app.get('/api/inventory', async (req, res) => {
  try {
    const forceReload = req.query.reload === 'true';
    if (forceReload || cachedInventory.length === 0) {
      cachedInventory = await getInventory();
      lastSyncTime = new Date().toISOString();
    }
    res.json({ success: true, data: cachedInventory, lastSyncTime });
  } catch (error) {
    sendError(res, error);
  }
});

// Employees
app.get('/api/employees', async (req, res) => {
  try {
    const forceReload = req.query.reload === 'true';
    if (forceReload || cachedEmployees.length === 0) {
      await reloadAccountObjects();
    }
    res.json({ success: true, data: cachedEmployees, lastSyncTime });
  } catch (error) {
    sendError(res, error);
  }
});

// Payment Terms
app.get('/api/payment-terms', async (req, res) => {
  try {
    const forceReload = req.query.reload === 'true';
    if (forceReload || cachedPaymentTerms.length === 0) {
      cachedPaymentTerms = await getPaymentTerms();
      lastSyncTime = new Date().toISOString();
    }
    res.json({ success: true, data: cachedPaymentTerms, lastSyncTime });
  } catch (error) {
    sendError(res, error);
  }
});

// Warehouses
app.get('/api/warehouses', async (req, res) => {
  try {
    const forceReload = req.query.reload === 'true';
    if (forceReload || cachedWarehouses.length === 0) {
      cachedWarehouses = await getWarehouses();
      lastSyncTime = new Date().toISOString();
    }
    res.json({ success: true, data: cachedWarehouses, lastSyncTime });
  } catch (error) {
    sendError(res, error);
  }
});

// 4. CRM Orders
// Orders currently being sent to MISA by this process (prevents double clicks /
// concurrent requests from creating duplicate vouchers).
const syncInFlight = new Set();

// --- Order helpers -----------------------------------------------------------

// An order still waiting for MISA's confirmation after this many hours is flagged
// as stale (MISA has no API to query a voucher, so the webhook is the only signal).
const SUBMITTED_STALE_HOURS = Number(process.env.SUBMITTED_STALE_HOURS) > 0
  ? Number(process.env.SUBMITTED_STALE_HOURS)
  : 24;
const MAX_HISTORY_ENTRIES = 100;

/** Append an audit entry to the order's history (oldest entries are trimmed). */
function addHistory(order, action, detail = '') {
  if (!Array.isArray(order.history)) order.history = [];
  order.history.push({ at: new Date().toISOString(), action, detail });
  if (order.history.length > MAX_HISTORY_ENTRIES) {
    order.history.splice(0, order.history.length - MAX_HISTORY_ENTRIES);
  }
}

const isCancelled = (order) => order.order_status === 3;

/** Orders can be edited or cancelled only before they were sent to MISA. */
function isEditable(order) {
  return !isCancelled(order) && (order.sync_status === 'pending' || order.sync_status === 'failed');
}

/** Derived, read-only fields added to API responses (never stored). */
function withComputedFields(order, now = Date.now()) {
  const waiting = order.sync_status === 'submitted' ||
    (order.sync_status === 'submitting' && !syncInFlight.has(order.id));
  const since = order.submitted_at || order.last_submit_at;
  const waitingHours = waiting && since ? (now - new Date(since).getTime()) / 3600000 : 0;
  return {
    ...order,
    history: order.history || [],
    is_stale: waiting && waitingHours >= SUBMITTED_STALE_HOURS,
    waiting_hours: waiting ? Math.floor(waitingHours) : null,
    can_edit: isEditable(order) && !syncInFlight.has(order.id)
  };
}

/** Normalized order fields from validated input (shared by create and edit). */
function buildOrderFields(value) {
  const { items } = value;
  return {
    order_code: value.order_code,
    customer_id: value.customer_id,
    customer_name: value.customer_name,
    customer_code: value.customer_code,
    order_date: value.order_date || new Date().toISOString().split('T')[0],
    total_amount: computeOrderTotals(items).totalAmount,
    delivery_date: value.delivery_date || null,
    employee_id: value.employee_id || null,
    employee_code: value.employee_code || null,
    employee_name: value.employee_name || null,
    payment_term_id: value.payment_term_id || null,
    payment_term_code: value.payment_term_code || null,
    payment_term_name: value.payment_term_name || null,
    due_day: value.due_day ? Number(value.due_day) : 0,
    journal_memo: value.journal_memo || '',
    receiver: value.receiver || '',
    items: items.map(item => {
      const line = computeLineAmounts(item);
      return {
        item_id: item.item_id,
        item_code: item.item_code,
        item_name: item.item_name,
        unit_id: item.unit_id,
        unit_name: item.unit_name,
        quantity: Number(item.quantity),
        price: Number(item.price),
        // Store the effective discount so CRM and MISA totals always match
        discount_rate: line.discountRate,
        discount_amount: line.discountAmount,
        stock_id: item.stock_id || null,
        stock_code: item.stock_code || null,
        stock_name: item.stock_name || null,
        quantity_delivered: 0,
        quantity_remain: Number(item.quantity),
        status: 0
      };
    })
  };
}

const conflict = (message, code) => Object.assign(new HttpError(409, message), { code });


/**
 * Send an order to MISA with duplicate protection.
 * State machine: pending|failed -> submitting -> submitted (MISA accepted, waiting
 * for the save_result callback) -> synced|failed (set by the callback).
 * A 'submitted' order, or a 'submitting' one left over from a crash, is only re-sent
 * with force=true because MISA may already have created the voucher.
 */
async function submitOrderToMisa(orderId, { force = false } = {}) {
  let snapshot = null;
  await updateDb(async (db) => {
    const order = db.orders.find(o => o.id === orderId);
    if (!order) {
      throw new HttpError(404, 'Order not found.');
    }
    if (syncInFlight.has(orderId)) {
      throw conflict('Đơn hàng đang được gửi sang MISA, vui lòng đợi.', 'SYNC_IN_PROGRESS');
    }
    if (isCancelled(order)) {
      throw conflict('Đơn hàng đã bị huỷ, không thể gửi sang MISA.', 'ORDER_CANCELLED');
    }
    if (order.sync_status === 'synced') {
      throw Object.assign(new HttpError(409, 'Đơn hàng đã được MISA xác nhận, không gửi lại để tránh tạo chứng từ trùng.'), { code: 'ALREADY_SYNCED' });
    }
    if ((order.sync_status === 'submitted' || order.sync_status === 'submitting') && !force) {
      throw Object.assign(
        new HttpError(409, 'Đơn hàng đã được gửi và đang chờ MISA xác nhận. Gửi lại có thể tạo chứng từ trùng trên MISA.'),
        { code: 'ALREADY_SUBMITTED' }
      );
    }
    syncInFlight.add(orderId);
    order.sync_status = 'submitting';
    order.sync_error = '';
    order.submit_attempts = (order.submit_attempts || 0) + 1;
    order.last_submit_at = new Date().toISOString();
    addHistory(order, force ? 'submit_forced' : 'submit', `Lần gửi thứ ${order.submit_attempts}`);
    snapshot = JSON.parse(JSON.stringify(order));
  });

  try {
    const result = await syncOrderToMisa(snapshot);
    let finalOrder = null;
    await updateDb(async (db) => {
      const order = db.orders.find(o => o.id === orderId);
      if (!order) return;
      // A save_result callback may already have arrived; never overwrite it.
      if (order.sync_status === 'submitting') {
        order.sync_status = 'submitted';
        order.submitted_at = new Date().toISOString();
        addHistory(order, 'submitted', 'MISA đã tiếp nhận lệnh save, chờ xác nhận.');
      }
      if (result.misa_refid && !order.misa_refid) {
        order.misa_refid = result.misa_refid;
      }
      finalOrder = order;
    });
    return finalOrder;
  } catch (syncError) {
    let finalOrder = null;
    await updateDb(async (db) => {
      const order = db.orders.find(o => o.id === orderId);
      if (!order) return;
      if (order.sync_status === 'submitting') {
        order.sync_status = 'failed';
        order.sync_error = syncError.message;
        addHistory(order, 'submit_failed', syncError.message);
      }
      finalOrder = order;
    });
    const err = new HttpError(502, syncError.message);
    err.order = finalOrder;
    throw err;
  } finally {
    syncInFlight.delete(orderId);
  }
}

app.get('/api/orders', async (req, res) => {
  try {
    const db = await getDb();
    // Return orders sorted by date descending with backward compatibility mapping
    const now = Date.now();
    const paidByOrder = computePaidByOrder(db.bank_transactions);
    const sortedOrders = db.orders.map(order => ({
      ...withComputedFields(order, now),
      ...paymentSummary(order, paidByOrder),
      order_status: order.order_status !== undefined ? order.order_status : 0,
      delivery_status: order.delivery_status !== undefined ? order.delivery_status : 0,
      items: (order.items || []).map(item => ({
        ...item,
        quantity_delivered: item.quantity_delivered !== undefined ? item.quantity_delivered : 0,
        quantity_remain: item.quantity_remain !== undefined ? item.quantity_remain : item.quantity
      }))
    })).sort((a, b) => new Date(b.order_date) - new Date(a.order_date));
    res.json({ success: true, data: sortedOrders, meta: { stale_after_hours: SUBMITTED_STALE_HOURS } });
  } catch (error) {
    sendError(res, error);
  }
});

app.post('/api/orders', async (req, res) => {
  try {
    const { errors, value } = validateOrderInput(req.body);
    if (errors.length > 0) {
      return res.status(400).json({ success: false, error: errors.join(' ') });
    }
    const { order_code, syncImmediately } = value;
    const orderId = crypto.randomUUID();
    const newOrder = {
      id: orderId,
      ...buildOrderFields(value),
      sync_status: 'pending',
      sync_error: '',
      synced_at: null,
      misa_refid: null,
      order_status: 0,
      delivery_status: 0,
      last_callback_at: null,
      created_at: new Date().toISOString(),
      history: []
    };
    addHistory(newOrder, 'created');

    // Save order locally (uniqueness checked inside the DB lock to avoid races)
    await updateDb(async (db) => {
      if (db.orders.some(o => o.order_code === order_code)) {
        throw conflict(`Mã đơn "${order_code}" đã tồn tại.`, 'DUPLICATE_ORDER_CODE');
      }
      db.orders.push(newOrder);
    });

    console.log(`[Server] Created order ${order_code} locally.`);

    // Optional immediate sync
    let responseOrder = newOrder;
    if (syncImmediately) {
      try {
        responseOrder = await submitOrderToMisa(orderId);
      } catch (syncError) {
        console.error(`[Server] Immediate sync failed for ${order_code}:`, syncError.message);
        responseOrder = syncError.order || { ...newOrder, sync_status: 'failed', sync_error: syncError.message };
      }
    }

    res.json({ success: true, data: withComputedFields(responseOrder) });
  } catch (error) {
    sendError(res, error);
  }
});

// Edit an order that has not been sent to MISA yet (pending / failed)
app.put('/api/orders/:id', async (req, res) => {
  const { id } = req.params;
  try {
    const { errors, value } = validateOrderInput(req.body);
    if (errors.length > 0) {
      return res.status(400).json({ success: false, error: errors.join(' ') });
    }

    let updated = null;
    await updateDb(async (db) => {
      const order = db.orders.find(o => o.id === id);
      if (!order) throw new HttpError(404, 'Order not found.');
      if (syncInFlight.has(id)) throw conflict('Đơn hàng đang được gửi sang MISA, vui lòng đợi.', 'SYNC_IN_PROGRESS');
      if (!isEditable(order)) {
        throw conflict('Chỉ sửa được đơn chưa gửi sang MISA (Chờ đồng bộ hoặc Lỗi đồng bộ) và chưa bị huỷ.', 'ORDER_LOCKED');
      }
      if (db.orders.some(o => o.id !== id && o.order_code === value.order_code)) {
        throw conflict(`Mã đơn "${value.order_code}" đã tồn tại.`, 'DUPLICATE_ORDER_CODE');
      }
      Object.assign(order, buildOrderFields(value), {
        sync_status: 'pending',
        sync_error: '',
        delivery_status: 0,
        updated_at: new Date().toISOString()
      });
      addHistory(order, 'edited');
      updated = order;
    });

    console.log(`[Server] Order ${updated.order_code} edited.`);
    let responseOrder = updated;
    if (value.syncImmediately) {
      try {
        responseOrder = await submitOrderToMisa(id);
      } catch (syncError) {
        responseOrder = syncError.order || { ...updated, sync_status: 'failed', sync_error: syncError.message };
      }
    }
    res.json({ success: true, data: withComputedFields(responseOrder) });
  } catch (error) {
    sendError(res, error);
  }
});

// Cancel an order that has not been sent to MISA yet (kept for audit, not deleted)
app.post('/api/orders/:id/cancel', async (req, res) => {
  const { id } = req.params;
  try {
    const { errors, value } = validateCancelInput(req.body);
    if (errors.length > 0) {
      return res.status(400).json({ success: false, error: errors.join(' ') });
    }
    let cancelled = null;
    await updateDb(async (db) => {
      const order = db.orders.find(o => o.id === id);
      if (!order) throw new HttpError(404, 'Order not found.');
      if (syncInFlight.has(id)) throw conflict('Đơn hàng đang được gửi sang MISA, vui lòng đợi.', 'SYNC_IN_PROGRESS');
      if (isCancelled(order)) throw conflict('Đơn hàng đã bị huỷ trước đó.', 'ORDER_CANCELLED');
      if (!isEditable(order)) {
        throw conflict('Đơn đã gửi sang MISA: cần huỷ chứng từ trên AMIS, CRM không thể tự huỷ.', 'ORDER_LOCKED');
      }
      order.order_status = 3;
      order.cancelled_at = new Date().toISOString();
      order.cancel_reason = value.reason;
      addHistory(order, 'cancelled', value.reason);
      cancelled = order;
    });
    console.log(`[Server] Order ${cancelled.order_code} cancelled.`);
    res.json({ success: true, data: withComputedFields(cancelled) });
  } catch (error) {
    sendError(res, error);
  }
});

// Manually confirm that MISA has the voucher (when the webhook never arrived).
// MISA offers no API to look a voucher up, so a person checks in AMIS and confirms.
app.post('/api/orders/:id/confirm-misa', async (req, res) => {
  const { id } = req.params;
  try {
    const { errors, value } = validateConfirmMisaInput(req.body);
    if (errors.length > 0) {
      return res.status(400).json({ success: false, error: errors.join(' ') });
    }
    let confirmed = null;
    await updateDb(async (db) => {
      const order = db.orders.find(o => o.id === id);
      if (!order) throw new HttpError(404, 'Order not found.');
      if (syncInFlight.has(id)) throw conflict('Đơn hàng đang được gửi sang MISA, vui lòng đợi.', 'SYNC_IN_PROGRESS');
      if (isCancelled(order)) throw conflict('Đơn hàng đã bị huỷ.', 'ORDER_CANCELLED');
      if (order.sync_status === 'synced') throw conflict('Đơn hàng đã được xác nhận trước đó.', 'ALREADY_SYNCED');
      if (order.sync_status === 'pending') {
        throw conflict('Đơn chưa từng được gửi sang MISA, không thể xác nhận.', 'NOT_SUBMITTED');
      }
      order.sync_status = 'synced';
      order.sync_error = '';
      order.synced_at = new Date().toISOString();
      order.confirmed_manually = true;
      if (value.misa_refid) order.misa_refid = value.misa_refid;
      addHistory(order, 'manual_confirm',
        [value.misa_refid && `Mã chứng từ MISA: ${value.misa_refid}`, value.note].filter(Boolean).join(' — '));
      confirmed = order;
    });
    console.log(`[Server] Order ${confirmed.order_code} manually confirmed as present in MISA.`);
    res.json({ success: true, data: withComputedFields(confirmed) });
  } catch (error) {
    sendError(res, error);
  }
});

// Trigger manual sync (body: { force: true } to re-send an order already submitted)
app.post('/api/orders/:id/sync', async (req, res) => {
  const { id } = req.params;
  const force = req.body?.force === true;
  try {
    console.log(`[Server] Manual sync requested for order ${id}${force ? ' (force)' : ''}`);
    const order = await submitOrderToMisa(id, { force });
    const message = order.sync_status === 'synced'
      ? 'MISA đã xác nhận đơn hàng.'
      : 'Đã gửi đơn hàng sang MISA, đang chờ MISA xác nhận (callback).';
    res.json({ success: true, message, data: withComputedFields(order) });
  } catch (error) {
    if (error.status !== 409 && error.status !== 404) {
      console.error('[Server] Manual sync failed:', error.message);
    }
    sendError(res, error);
  }
});

// 5. Callbacks

/**
 * Apply a validated callback payload to an order (mutates `order`).
 * Returns false when the payload is older than the last applied callback.
 */
function applyCallbackToOrder(order, cb) {
  // Idempotency / ordering: ignore payloads not newer than the last applied one
  if (order.last_callback_at) {
    const lastTime = new Date(order.last_callback_at).getTime();
    if (cb.payloadTime <= lastTime) {
      console.log(`[Callback] Ignored outdated payload for order ${order.order_code} (payload time: ${new Date(cb.payloadTime).toISOString()} <= last callback time: ${new Date(lastTime).toISOString()})`);
      return false;
    }
  }

  order.last_callback_at = new Date(cb.payloadTime).toISOString();

  if (cb.callback_type === 'delivery_sim') {
    // Delivery/status update
    if (cb.order_status !== undefined && order.order_status !== 3) {
      order.order_status = cb.order_status;
    }

    if (cb.items) {
      cb.items.forEach(simItem => {
        const lineItem = order.items.find(i =>
          (simItem.item_id && i.item_id === simItem.item_id) ||
          (simItem.item_code && i.item_code === simItem.item_code)
        );
        if (lineItem) {
          if (simItem.quantity_delivered !== undefined) {
            lineItem.quantity_delivered = simItem.quantity_delivered;
            lineItem.quantity_remain = Math.max(0, lineItem.quantity - lineItem.quantity_delivered);
          }
          if (simItem.status !== undefined) {
            lineItem.status = simItem.status;
          }
        }
      });
    }

    // Automatic derive delivery_status (excluding invalid quantity items with quantity <= 0)
    const validItems = order.items.filter(i => i.quantity > 0);
    const totalItems = validItems.length;

    if (totalItems === 0) {
      order.delivery_status = 0;
    } else {
      const fullyDeliveredItems = validItems.filter(i => (i.quantity_delivered || 0) >= i.quantity).length;
      const nonDeliveredItems = validItems.filter(i => (i.quantity_delivered || 0) === 0).length;

      if (fullyDeliveredItems === totalItems) {
        order.delivery_status = 2; // Đã giao đủ
        if (cb.order_status === undefined && order.order_status !== 3) {
          order.order_status = 2; // Hoàn thành
        }
      } else if (nonDeliveredItems === totalItems) {
        order.delivery_status = 0; // Chưa giao
        if (cb.order_status === undefined && order.order_status === 2) {
          order.order_status = 1; // Đang thực hiện
        }
      } else {
        order.delivery_status = 1; // Đang giao
        if (cb.order_status === undefined && order.order_status !== 3) {
          order.order_status = 1; // Đang thực hiện
        }
      }
    }

    addHistory(order, 'callback_delivery', `Trạng thái giao hàng: ${order.delivery_status}, trạng thái đơn: ${order.order_status}`);
    console.log(`[Callback] Processed delivery_sim for order ${order.order_code}. Derived delivery_status: ${order.delivery_status}, order_status: ${order.order_status}`);
    return true;
  }

  // save_result, or untyped MISA webhook that looks like a save result
  const isSuccess = cb.status === 'Success' || cb.status === true ||
    (cb.callback_type === null && !!cb.misa_refid);
  if (isSuccess) {
    order.sync_status = 'synced';
    order.sync_error = '';
    order.synced_at = new Date().toISOString();
    if (cb.misa_refid) {
      order.misa_refid = cb.misa_refid;
    }
  } else {
    order.sync_status = 'failed';
    order.sync_error = cb.error_message || 'MISA Save failed (asynchronous error).';
  }
  addHistory(order, isSuccess ? 'callback_confirmed' : 'callback_failed',
    isSuccess ? (cb.misa_refid ? `Mã chứng từ MISA: ${cb.misa_refid}` : '') : order.sync_error);
  console.log(`[Callback] Processed ${cb.callback_type || 'default'} callback for order ${order.order_code}. sync_status: ${order.sync_status}`);
  return true;
}

async function processCallback(cb) {
  let found = false;
  let applied = false;
  await updateDb(async (db) => {
    // Primary: org_refid, fallback: org_refno/order_code
    const order = db.orders.find(o =>
      (cb.org_refid && (o.id === cb.org_refid || o.order_code === cb.org_refid)) ||
      (cb.org_refno && o.order_code === cb.org_refno)
    );
    if (!order) return;
    found = true;
    applied = applyCallbackToOrder(order, cb);
  });
  return { found, applied };
}

// 5a. Real MISA webhook: ALWAYS requires a valid HMAC-SHA256 signature made with
// MISA_CALLBACK_SECRET, regardless of the `env` stored in the database (that value
// can be changed through the API, so it must never weaken authentication).
app.post('/api/callback', async (req, res) => {
  try {
    const secret = process.env.MISA_CALLBACK_SECRET || '';
    if (!secret) {
      console.error(`[Callback Audit] Rejected: MISA_CALLBACK_SECRET is not configured. IP: ${req.ip}`);
      return res.status(503).json({ success: false, error: 'Callback endpoint disabled: MISA_CALLBACK_SECRET is not configured on the server.' });
    }

    const signature = req.get('x-misa-signature');
    if (!signature) {
      console.warn(`[Callback Audit] Rejected: missing signature. IP: ${req.ip}`);
      return res.status(401).json({ success: false, error: 'Unauthorized: Signature missing' });
    }

    const calculatedBuf = crypto.createHmac('sha256', secret).update(req.rawBody || Buffer.alloc(0)).digest();
    const signatureBuf = /^[0-9a-fA-F]{64}$/.test(signature) ? Buffer.from(signature, 'hex') : null;
    if (!signatureBuf || !crypto.timingSafeEqual(calculatedBuf, signatureBuf)) {
      console.warn(`[Callback Audit] Rejected: invalid signature. IP: ${req.ip}`);
      return res.status(401).json({ success: false, error: 'Unauthorized: Invalid signature' });
    }

    const { errors, value } = validateCallbackPayload(req.body);
    if (errors.length > 0) {
      return res.status(400).json({ success: false, error: errors.join(' ') });
    }

    const { found, applied } = await processCallback(value);
    if (!found) {
      console.warn(`[Callback] Order not found for org_refid: ${value.org_refid}, org_refno: ${value.org_refno}`);
    }
    res.json({ success: true, message: 'Callback processed successfully.', found, applied });
  } catch (error) {
    console.error('[Callback] Error processing callback:', error.message);
    sendError(res, error);
  }
});

// 5b. Simulation Panel: same processing, authenticated by the CRM API key
// (the global /api middleware) instead of a MISA signature.
app.post('/api/orders/:id/simulate-callback', async (req, res) => {
  try {
    const body = { ...(req.body || {}), org_refid: req.params.id };
    delete body.org_refno;
    const { errors, value } = validateCallbackPayload(body);
    if (errors.length > 0) {
      return res.status(400).json({ success: false, error: errors.join(' ') });
    }

    const { found, applied } = await processCallback(value);
    if (!found) {
      return res.status(404).json({ success: false, error: 'Order not found.' });
    }
    console.log(`[Simulation] Callback simulated for order ${req.params.id}.`);
    res.json({ success: true, message: 'Simulated callback processed.', applied });
  } catch (error) {
    sendError(res, error);
  }
});

// Start Server
// 6. Payments: bank accounts, VietQR, statement import, reconciliation
registerPaymentRoutes(app, { getDb, updateDb, HttpError, sendError, conflict, addHistory });

// 7. Sales reports (?from=YYYY-MM-DD&to=YYYY-MM-DD, both optional)
async function loadSalesReport(req) {
  const { errors, from, to } = parseReportRange(req.query);
  if (errors.length) throw new HttpError(400, errors.join(' '));
  return buildSalesReport(await getDb(), { from, to });
}

app.get('/api/reports/sales', async (req, res) => {
  try {
    res.json({ success: true, data: await loadSalesReport(req) });
  } catch (error) {
    sendError(res, error);
  }
});

app.get('/api/reports/sales/export', async (req, res) => {
  try {
    const report = await loadSalesReport(req);
    const part = (s) => (s ? s.replace(/-/g, '') : 'all');
    const fileName = `bao-cao-ban-hang_${part(report.range.from)}-${part(report.range.to)}.xlsx`;
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    res.send(buildSalesReportWorkbook(report));
  } catch (error) {
    sendError(res, error);
  }
});

// JSON errors for body-parser failures (malformed JSON, upload too large...)
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  const status = err.status || err.statusCode || 500;
  const message = err.type === 'entity.too.large'
    ? 'Dữ liệu gửi lên quá lớn (file sổ phụ tối đa 10 MB).'
    : err.type === 'entity.parse.failed' ? 'Body JSON không hợp lệ.' : (status < 500 ? err.message : 'Lỗi máy chủ.');
  if (status >= 500) console.error('[Server] Unhandled error:', err);
  res.status(status).json({ success: false, error: message });
});

const server = app.listen(PORT, () => {
  console.log(`========================================`);
  console.log(`MISA AMIS Mini CRM Backend running`);
  console.log(`URL: http://localhost:${PORT}`);
  console.log(`API key: CRM_API_KEY in backend/.env (enter it once in the web UI)`);
  console.log(`Allowed browser origins: ${CORS_ORIGINS.join(', ')}`);
  if (!process.env.MISA_CALLBACK_SECRET) {
    console.warn('MISA_CALLBACK_SECRET is not set: POST /api/callback will reject all webhooks.');
  }
  console.log(`========================================`);

  // Fail loudly at startup if the database file is unreadable (writes stay blocked).
  getDb().catch(err => {
    if (err instanceof DbCorruptedError) {
      console.error('!!! DATABASE CORRUPTED - API will answer 503 until the file is repaired. !!!');
    }
  });

  // Start background sync scheduler (every 30 minutes)
  // 30 minutes = 30 * 60 * 1000 ms
  const SYNC_INTERVAL = 30 * 60 * 1000;
  setInterval(() => {
    console.log('[Background Sync] Interval triggered.');
    refreshMisaCache().catch(() => {});
  }, SYNC_INTERVAL);

  // Run initial cache refresh on server startup
  refreshMisaCache().catch(() => {});
});

// Resolves with the http.Server once listening (used by self-contained tests).
export const startedServer = new Promise((resolve, reject) => {
  server.once('listening', () => resolve(server));
  server.once('error', reject);
});
