import axios from 'axios';
import crypto from 'crypto';
import { computeLineAmounts, computeOrderTotals } from './orderMath.js';
import { 
  getDb, 
  updateDb, 
  cachedToken, 
  cachedTokenExpiredTicks, 
  updateTokenCache, 
  invalidateTokenCache 
} from './db.js';

let activeRefreshPromise = null;

// Convert JS Date to .NET Ticks (10,000 ticks per millisecond)
export function getDotNetTicks(date = new Date()) {
  const epochTicks = 621355968000000000; // Ticks from 0001-01-01 to 1970-01-01
  const ticksPerMs = 10000;
  return epochTicks + date.getTime() * ticksPerMs;
}

function getBaseUrl(env) {
  return env === 'prod' ? 'https://actapp.misa.vn' : 'https://testactapp.misa.vn';
}

/** Call MISA connect and return the token data, without storing anything. */
async function requestToken(config) {
  if (!config.access_code || !config.org_company_code) {
    throw new Error('MISA connection credentials are not configured.');
  }

  const url = `${getBaseUrl(config.env)}/api/oauth/actopen/connect`;
  const payload = {
    app_id: config.app_id || '',
    access_code: config.access_code,
    org_company_code: config.org_company_code
  };

  console.log(`[MISA Client] Connecting to MISA API... Environment: ${config.env}`);
  
  const response = await axios.post(url, payload, { timeout: 10000 });
  
  if (!response.data || !response.data.Success) {
    const errorMsg = response.data?.ErrorMessage || 'Unknown authentication error';
    throw new Error(`MISA Authentication failed: ${errorMsg}`);
  }

  return JSON.parse(response.data.Data);
}

// Perform MISA Connect, saving to DB and returning token details
export async function performConnect(config) {
  const tokenData = await requestToken(config);

  await updateDb(async (db) => {
    db.auth.access_token = tokenData.access_token;
    db.auth.expired_time = tokenData.expired_time;
    db.auth.expired_time_ticks = tokenData.expired_time_ticks;
  });

  console.log('[MISA Client] Token successfully retrieved and cached in DB.');
  
  return {
    token: tokenData.access_token,
    expiredTicks: tokenData.expired_time_ticks
  };
}

// Get cached access token, or trigger a single-flight refresh if expired
export function getAccessToken() {
  const currentTicks = getDotNetTicks(new Date(Date.now() + 5 * 60 * 1000)); // 5 mins buffer

  // Fast path: Synchronous check in-memory cache
  if (cachedToken && cachedTokenExpiredTicks > currentTicks) {
    return Promise.resolve(cachedToken);
  }

  // If already refreshing, return the running promise immediately (prevent race condition)
  if (activeRefreshPromise) {
    console.log('[MISA Client] Awaiting active single-flight token refresh...');
    return activeRefreshPromise;
  }

  // Create new single-flight refresh promise
  activeRefreshPromise = (async () => {
    try {
      const db = await getDb();
      // Re-check database token in case another process loaded it
      if (db.auth.access_token && db.auth.expired_time_ticks > currentTicks) {
        updateTokenCache(db.auth.access_token, db.auth.expired_time_ticks);
        return db.auth.access_token;
      }

      // Perform fresh connection
      const result = await performConnect(db.config);
      
      // Update memory cache directly from connect output
      updateTokenCache(result.token, result.expiredTicks);
      
      return result.token;
    } finally {
      activeRefreshPromise = null;
    }
  })();

  return activeRefreshPromise;
}

// MISA may reject a token before its expired_time (revoked, re-issued elsewhere...).
function isAuthErrorResponse(data) {
  if (!data || data.Success) return false;
  const text = `${data.ErrorCode || ''} ${data.ErrorMessage || ''}`;
  return /token|unauthori[sz]ed|access.?denied/i.test(text);
}

// Drop a token MISA refused, unless another request already replaced it.
async function discardRejectedToken(rejectedToken) {
  if (!cachedToken || cachedToken === rejectedToken) {
    invalidateTokenCache();
  }
  await updateDb(async (db) => {
    if (db.auth.access_token === rejectedToken) {
      db.auth.access_token = '';
      db.auth.expired_time = '';
      db.auth.expired_time_ticks = 0;
    }
  });
}

/**
 * POST to a MISA business API with the current access token. If MISA rejects the
 * token (HTTP 401 or an auth error in the body), the token is discarded and the
 * call is retried once with a freshly connected token.
 */
export async function misaPost(url, payload, timeout) {
  for (let attempt = 1; ; attempt++) {
    const token = await getAccessToken();
    let response;
    try {
      response = await axios.post(url, payload, {
        headers: { 'X-MISA-AccessToken': token },
        timeout
      });
    } catch (error) {
      if (attempt === 1 && error.response?.status === 401) {
        console.warn('[MISA Client] Access token rejected (HTTP 401). Refreshing token and retrying once...');
        await discardRejectedToken(token);
        continue;
      }
      throw error;
    }
    if (attempt === 1 && isAuthErrorResponse(response.data)) {
      console.warn('[MISA Client] Access token rejected by MISA. Refreshing token and retrying once...');
      await discardRejectedToken(token);
      continue;
    }
    return response;
  }
}


/**
 * Check credentials without saving them: connect, then read one account object
 * with that token. Nothing is written to the DB or the token cache, so a wrong
 * value typed in the settings form never replaces a working configuration.
 */
export async function testConnection(config) {
  const tokenData = await requestToken(config);
  const response = await axios.post(
    `${getBaseUrl(config.env)}/apir/sync/actopen/get_dictionary`,
    { data_type: 1, branch_id: null, skip: 0, take: 1, app_id: config.app_id || '', last_sync_time: null },
    { headers: { 'X-MISA-AccessToken': tokenData.access_token }, timeout: 15000 }
  );
  if (!response.data || !response.data.Success) {
    throw new Error(`Đăng nhập được nhưng không đọc được danh mục: ${response.data?.ErrorMessage || 'Unknown error'}`);
  }
  return { ok: true };
}

const PAGE_SIZE = 100;
const MAX_PAGES = 100; // guard against endless paging (max 10,000 records per list)

const DATA_TYPE = {
  ACCOUNT_OBJECT: 1, // Đối tượng: khách hàng, nhà cung cấp, nhân viên
  INVENTORY_ITEM: 2, // Vật tư hàng hóa
  STOCK: 3,          // Kho
  PAYMENT_TERM: 11   // Điều khoản thanh toán
};

/**
 * Fetch every page of a MISA list endpoint.
 * @param {string} url        full endpoint URL
 * @param {(skip:number, take:number) => object} buildPayload  request body for one page
 * @param {string} label      used in logs and error messages
 */
async function fetchAllPages(url, buildPayload, label) {
  const records = [];
  for (let page = 1, skip = 0; ; page++, skip += PAGE_SIZE) {
    if (page > MAX_PAGES) {
      console.warn(`[MISA Client] Paging guard triggered for ${label}: stopped at ${MAX_PAGES} pages.`);
      break;
    }

    const response = await misaPost(url, buildPayload(skip, PAGE_SIZE), 15000);
    if (!response.data || !response.data.Success) {
      throw new Error(`Failed to fetch ${label}: ${response.data?.ErrorMessage || 'Unknown error'}`);
    }

    const pageRecords = JSON.parse(response.data.Data) || [];
    records.push(...pageRecords);
    if (pageRecords.length < PAGE_SIZE) break;
  }
  console.log(`[MISA Client] Fetched ${records.length} ${label}.`);
  return records;
}

// One get_dictionary list (data_type: see DATA_TYPE)
async function fetchDictionary(dataType, label) {
  const db = await getDb();
  const url = `${getBaseUrl(db.config.env)}/apir/sync/actopen/get_dictionary`;
  return fetchAllPages(url, (skip, take) => ({
    data_type: dataType,
    branch_id: null,
    skip,
    take,
    app_id: db.config.app_id || '',
    last_sync_time: null
  }), label);
}

/**
 * Customers and employees come from the same account-object list; fetch it once
 * and split it, instead of downloading the whole list twice.
 */
export async function getAccountObjects() {
  const objects = await fetchDictionary(DATA_TYPE.ACCOUNT_OBJECT, 'account objects');
  return {
    customers: objects.filter(item => item.is_customer === true),
    employees: objects.filter(item => item.is_employee === true)
  };
}

export async function getCustomers() {
  return (await getAccountObjects()).customers;
}

export async function getEmployees() {
  return (await getAccountObjects()).employees;
}

export async function getPaymentTerms() {
  return fetchDictionary(DATA_TYPE.PAYMENT_TERM, 'payment terms');
}

export async function getWarehouses() {
  return fetchDictionary(DATA_TYPE.STOCK, 'warehouses');
}

async function getStockBalances() {
  const db = await getDb();
  const url = `${getBaseUrl(db.config.env)}/apir/sync/actopen/get_list_inventory_balance`;
  return fetchAllPages(url, (skip, take) => ({
    app_id: db.config.app_id || '',
    org_company_code: db.config.org_company_code,
    stock_id: null,
    branch_id: null,
    skip,
    take,
    last_sync_time: null
  }), 'stock balances');
}

// Fetch all inventory items combined with stock levels
export async function getInventory() {
  const [items, balances] = await Promise.all([
    fetchDictionary(DATA_TYPE.INVENTORY_ITEM, 'inventory items'),
    getStockBalances()
  ]);

  // Merge stock balances into inventory items: total plus a per-warehouse breakdown,
  // so the order form can warn when a line exceeds the stock of its chosen warehouse.
  const totals = {};
  const byStock = {};
  balances.forEach(bal => {
    const itemId = bal.inventory_item_id;
    const qty = Number(bal.quantity_balance) || 0;
    totals[itemId] = (totals[itemId] || 0) + qty;
    if (bal.stock_id) {
      byStock[itemId] = byStock[itemId] || {};
      byStock[itemId][bal.stock_id] = (byStock[itemId][bal.stock_id] || 0) + qty;
    }
  });

  const mergedInventory = items.map(item => ({
    inventory_item_id: item.inventory_item_id,
    inventory_item_code: item.inventory_item_code,
    inventory_item_name: item.inventory_item_name,
    unit_id: item.unit_id,
    unit_name: item.unit_name || 'Cái',
    unit_price: item.unit_price || 0,
    quantity_balance: totals[item.inventory_item_id] || 0,
    balances_by_stock: byStock[item.inventory_item_id] || {}
  }));

  console.log(`[MISA Client] Combined inventory items: ${mergedInventory.length}`);
  return mergedInventory;
}

// Sync an order to MISA
export async function syncOrderToMisa(order) {
  const db = await getDb();
  const url = `${getBaseUrl(db.config.env)}/apir/sync/actopen/save`;

  console.log(`[MISA Client] Syncing order ${order.order_code}...`);

  // Map detail lines
  const detail = order.items.map((item, index) => {
    // Same formula as the CRM total (orderMath.js) so both sides agree
    const { discountRate, discountAmount, amount: finalAmount } = computeLineAmounts(item);

    return {
      ref_detail_id: crypto.randomUUID(),
      refid: order.id,
      inventory_item_id: item.item_id,
      inventory_item_code: item.item_code,
      inventory_item_name: item.item_name,
      unit_id: item.unit_id || '00000000-0000-0000-0000-000000000000',
      unit_name: item.unit_name || 'Cái',
      main_unit_id: item.unit_id || '00000000-0000-0000-0000-000000000000',
      main_unit_name: item.unit_name || 'Cái',
      sort_order: index + 1,
      is_promotion: false,
      quantity: item.quantity,
      main_quantity: item.quantity,
      unit_price: item.price,
      main_unit_price: item.price,
      amount: finalAmount,
      amount_oc: finalAmount,
      discount_rate: discountRate,
      discount_amount: discountAmount,
      discount_amount_oc: discountAmount,
      main_convert_rate: 1.0,
      exchange_rate_operator: '*',
      
      // Stock mapping
      stock_id: item.stock_id || null,
      stock_code: item.stock_code || null,
      stock_name: item.stock_name || null,
      quantity_delivered: item.quantity_delivered || 0,
      quantity_remain: item.quantity_remain !== undefined ? item.quantity_remain : item.quantity,
      status: item.status || 0
    };
  });

  const { totalSaleAmount, totalDiscountAmount, totalAmount } = computeOrderTotals(order.items);

  const voucher = {
    voucher_type: 20, // 20: Đơn đặt hàng (sa_order)
    is_get_new_id: true,
    org_refid: order.id,
    org_refno: order.order_code,
    org_reftype: 3520, // 3520: Đơn đặt hàng
    org_reftype_name: 'Đơn đặt hàng',
    refno_finance: order.order_code,
    refid: order.id,
    branch_id: '00000000-0000-0000-0000-000000000000',
    account_object_id: order.customer_id,
    account_object_code: order.customer_code || 'KH00',
    account_object_name: order.customer_name,
    refdate: order.order_date,
    posted_date: order.order_date,
    currency_id: 'VND',
    exchange_rate: 1.0,
    total_sale_amount: totalSaleAmount,
    total_sale_amount_oc: totalSaleAmount,
    total_discount_amount: totalDiscountAmount,
    total_discount_amount_oc: totalDiscountAmount,
    total_amount: totalAmount,
    total_amount_oc: totalAmount,
    
    // New Header Fields
    delivery_date: order.delivery_date || null,
    employee_id: order.employee_id || null,
    employee_code: order.employee_code || null,
    employee_name: order.employee_name || null,
    payment_term_id: order.payment_term_id || null,
    payment_term_code: order.payment_term_code || null,
    payment_term_name: order.payment_term_name || null,
    due_day: order.due_day ? Number(order.due_day) : 0,
    journal_memo: order.journal_memo || '',
    receiver: order.receiver || '',
    
    detail
  };

  const payload = {
    app_id: db.config.app_id || '',
    org_company_code: db.config.org_company_code,
    voucher: [voucher]
  };

  const response = await misaPost(url, payload, 20000);

  if (!response.data || !response.data.Success) {
    throw new Error(`Sync failed: ${response.data?.ErrorMessage || 'Unknown error'}`);
  }

  let misaRefId = null;
  try {
    const dataObj = JSON.parse(response.data.Data);
    if (dataObj && dataObj.voucher && dataObj.voucher[0]) {
      misaRefId = dataObj.voucher[0].refid;
    }
  } catch (err) {
    console.warn('[MISA Client] Failed to parse return dataObj for misa_refid:', err.message);
  }

  console.log(`[MISA Client] Order ${order.order_code} synced successfully to MISA.`);
  return {
    success: true,
    misa_refid: misaRefId
  };
}

