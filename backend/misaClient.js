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

// Perform MISA Connect, saving to DB and returning token details
export async function performConnect(config) {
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

  const tokenData = JSON.parse(response.data.Data);
  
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


// Fetch all customers (automatic pagination loop with infinite guard)
export async function getCustomers() {
  const db = await getDb();
  const url = `${getBaseUrl(db.config.env)}/apir/sync/actopen/get_dictionary`;
  
  let customers = [];
  let skip = 0;
  const take = 100;
  let hasMore = true;
  let pageCount = 0;
  const MAX_PAGES = 100; // Guard for infinite loop (max 10,000 customers)

  console.log('[MISA Client] Fetching customers...');

  while (hasMore) {
    pageCount++;
    if (pageCount > MAX_PAGES) {
      console.warn(`[MISA Client] Infinite loop guard triggered! Stopped at ${MAX_PAGES} pages.`);
      break;
    }

    const payload = {
      data_type: 1, // 1: Đối tượng (account_object)
      branch_id: null,
      skip,
      take,
      app_id: db.config.app_id || '',
      last_sync_time: null
    };

    const response = await misaPost(url, payload, 15000);

    if (!response.data || !response.data.Success) {
      throw new Error(`Failed to fetch customers: ${response.data?.ErrorMessage || 'Unknown error'}`);
    }

    const dataList = JSON.parse(response.data.Data) || [];
    
    // Filter only customers
    const pageCustomers = dataList.filter(item => item.is_customer === true);
    customers.push(...pageCustomers);

    console.log(`[MISA Client] Customers page ${pageCount} (skip: ${skip}, fetched: ${dataList.length}, customers: ${pageCustomers.length})`);

    if (dataList.length < take) {
      hasMore = false;
    } else {
      skip += take;
    }
  }

  console.log(`[MISA Client] Total customers fetched: ${customers.length}`);
  return customers;
}

// Fetch all employees (data_type: 1 filtered by is_employee === true)
export async function getEmployees() {
  const db = await getDb();
  const url = `${getBaseUrl(db.config.env)}/apir/sync/actopen/get_dictionary`;
  
  let employees = [];
  let skip = 0;
  const take = 100;
  let hasMore = true;
  let pageCount = 0;
  const MAX_PAGES = 100; // Guard

  console.log('[MISA Client] Fetching employees...');

  while (hasMore) {
    pageCount++;
    if (pageCount > MAX_PAGES) {
      console.warn(`[MISA Client] Infinite loop guard triggered! Stopped at ${MAX_PAGES} pages.`);
      break;
    }

    const payload = {
      data_type: 1, // 1: Đối tượng (account_object)
      branch_id: null,
      skip,
      take,
      app_id: db.config.app_id || '',
      last_sync_time: null
    };

    const response = await misaPost(url, payload, 15000);

    if (!response.data || !response.data.Success) {
      throw new Error(`Failed to fetch employees: ${response.data?.ErrorMessage || 'Unknown error'}`);
    }

    const dataList = JSON.parse(response.data.Data) || [];
    
    // Filter only employees
    const pageEmployees = dataList.filter(item => item.is_employee === true);
    employees.push(...pageEmployees);

    console.log(`[MISA Client] Employees page ${pageCount} (skip: ${skip}, fetched: ${dataList.length}, employees: ${pageEmployees.length})`);

    if (dataList.length < take) {
      hasMore = false;
    } else {
      skip += take;
    }
  }

  console.log(`[MISA Client] Total employees fetched: ${employees.length}`);
  return employees;
}

// Fetch all payment terms (data_type: 11)
export async function getPaymentTerms() {
  const db = await getDb();
  const url = `${getBaseUrl(db.config.env)}/apir/sync/actopen/get_dictionary`;
  
  let paymentTerms = [];
  let skip = 0;
  const take = 100;
  let hasMore = true;
  let pageCount = 0;
  const MAX_PAGES = 100;

  console.log('[MISA Client] Fetching payment terms...');

  while (hasMore) {
    pageCount++;
    if (pageCount > MAX_PAGES) {
      break;
    }

    const payload = {
      data_type: 11, // 11: Điều khoản thanh toán
      branch_id: null,
      skip,
      take,
      app_id: db.config.app_id || '',
      last_sync_time: null
    };

    const response = await misaPost(url, payload, 15000);

    if (!response.data || !response.data.Success) {
      throw new Error(`Failed to fetch payment terms: ${response.data?.ErrorMessage || 'Unknown error'}`);
    }

    const dataList = JSON.parse(response.data.Data) || [];
    paymentTerms.push(...dataList);

    if (dataList.length < take) {
      hasMore = false;
    } else {
      skip += take;
    }
  }

  console.log(`[MISA Client] Total payment terms fetched: ${paymentTerms.length}`);
  return paymentTerms;
}

// Fetch all warehouses (data_type: 3)
export async function getWarehouses() {
  const db = await getDb();
  const url = `${getBaseUrl(db.config.env)}/apir/sync/actopen/get_dictionary`;
  
  let warehouses = [];
  let skip = 0;
  const take = 100;
  let hasMore = true;
  let pageCount = 0;
  const MAX_PAGES = 100;

  console.log('[MISA Client] Fetching warehouses...');

  while (hasMore) {
    pageCount++;
    if (pageCount > MAX_PAGES) {
      break;
    }

    const payload = {
      data_type: 3, // 3: Kho
      branch_id: null,
      skip,
      take,
      app_id: db.config.app_id || '',
      last_sync_time: null
    };

    const response = await misaPost(url, payload, 15000);

    if (!response.data || !response.data.Success) {
      throw new Error(`Failed to fetch warehouses: ${response.data?.ErrorMessage || 'Unknown error'}`);
    }

    const dataList = JSON.parse(response.data.Data) || [];
    warehouses.push(...dataList);

    if (dataList.length < take) {
      hasMore = false;
    } else {
      skip += take;
    }
  }

  console.log(`[MISA Client] Total warehouses fetched: ${warehouses.length}`);
  return warehouses;
}


// Fetch all inventory items combined with stock levels (with page loop guards)
export async function getInventory() {
  const db = await getDb();
  const baseUrl = getBaseUrl(db.config.env);
  
  // 1. Fetch inventory items
  let items = [];
  let skip = 0;
  const take = 100;
  let hasMore = true;
  let pageCount = 0;
  const MAX_PAGES = 100; // Guard for infinite loop

  console.log('[MISA Client] Fetching inventory items...');

  const itemUrl = `${baseUrl}/apir/sync/actopen/get_dictionary`;
  while (hasMore) {
    pageCount++;
    if (pageCount > MAX_PAGES) {
      console.warn(`[MISA Client] Infinite loop guard triggered on inventory! Stopped at ${MAX_PAGES} pages.`);
      break;
    }

    const payload = {
      data_type: 2, // 2: Vật tư (inventory_item)
      branch_id: null,
      skip,
      take,
      app_id: db.config.app_id || '',
      last_sync_time: null
    };

    const response = await misaPost(itemUrl, payload, 15000);

    if (!response.data || !response.data.Success) {
      throw new Error(`Failed to fetch inventory items: ${response.data?.ErrorMessage || 'Unknown error'}`);
    }

    const dataList = JSON.parse(response.data.Data) || [];
    items.push(...dataList);

    if (dataList.length < take) {
      hasMore = false;
    } else {
      skip += take;
    }
  }

  // 2. Fetch stock balances
  let balances = [];
  skip = 0;
  hasMore = true;
  pageCount = 0;
  console.log('[MISA Client] Fetching stock balances...');

  const balanceUrl = `${baseUrl}/apir/sync/actopen/get_list_inventory_balance`;
  while (hasMore) {
    pageCount++;
    if (pageCount > MAX_PAGES) {
      console.warn(`[MISA Client] Infinite loop guard triggered on stock balances! Stopped at ${MAX_PAGES} pages.`);
      break;
    }

    const payload = {
      app_id: db.config.app_id || '',
      org_company_code: db.config.org_company_code,
      stock_id: null,
      branch_id: null,
      skip,
      take,
      last_sync_time: null
    };

    const response = await misaPost(balanceUrl, payload, 15000);

    if (!response.data || !response.data.Success) {
      throw new Error(`Failed to fetch stock balances: ${response.data?.ErrorMessage || 'Unknown error'}`);
    }

    const dataList = JSON.parse(response.data.Data) || [];
    balances.push(...dataList);

    if (dataList.length < take) {
      hasMore = false;
    } else {
      skip += take;
    }
  }

  // 3. Merge stock balances into inventory items
  const balanceMap = {};
  balances.forEach(bal => {
    if (!balanceMap[bal.inventory_item_id]) {
      balanceMap[bal.inventory_item_id] = 0;
    }
    balanceMap[bal.inventory_item_id] += bal.quantity_balance || 0;
  });

  const mergedInventory = items.map(item => {
    return {
      inventory_item_id: item.inventory_item_id,
      inventory_item_code: item.inventory_item_code,
      inventory_item_name: item.inventory_item_name,
      unit_id: item.unit_id,
      unit_name: item.unit_name || 'Cái',
      unit_price: item.unit_price || 0,
      quantity_balance: balanceMap[item.inventory_item_id] || 0
    };
  });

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

