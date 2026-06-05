import express from 'express';
import cors from 'cors';
import crypto from 'crypto';
import { getDb, updateDb } from './db.js';
import { 
  getCustomers, 
  getInventory, 
  syncOrderToMisa, 
  getEmployees, 
  getPaymentTerms, 
  getWarehouses 
} from './misaClient.js';

const app = express();
const PORT = process.env.PORT || 5000;

app.use(cors());
app.use(express.json());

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
    cachedCustomers = await getCustomers();
    cachedInventory = await getInventory();
    cachedEmployees = await getEmployees();
    cachedPaymentTerms = await getPaymentTerms();
    cachedWarehouses = await getWarehouses();
    lastSyncTime = new Date().toISOString();
    console.log('[Background Sync] Cache refresh completed successfully.');
  } catch (error) {
    console.error('[Background Sync] Error refreshing cache:', error.message);
  }
}

// REST Endpoints

// 1. Connection Configurations
app.get('/api/config', async (req, res) => {
  try {
    const db = await getDb();
    // Return config but mask access_code for safety in transmission
    const config = { ...db.config };
    if (config.access_code) {
      config.access_code = '************************';
      config.has_access_code = true;
    } else {
      config.has_access_code = false;
    }
    res.json({ success: true, data: config });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

app.post('/api/config', async (req, res) => {
  try {
    const { app_id, access_code, org_company_code, env } = req.body;
    
    await updateDb(async (db) => {
      db.config.app_id = app_id || '';
      db.config.org_company_code = org_company_code;
      db.config.env = env || 'test';
      
      // Only update if new code is provided (not the masked placeholder)
      if (access_code && access_code !== '************************') {
        db.config.access_code = access_code;
      }
    });

    console.log('[Server] Configuration updated.');
    
    // Trigger immediate background cache load to test credentials
    refreshMisaCache().catch(() => {});

    res.json({ success: true, message: 'Configuration saved successfully.' });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// Test Connection Endpoint
app.post('/api/config/test', async (req, res) => {
  try {
    console.log('[Server] Testing connection parameters...');
    // Simply fetch customers to verify credentials & endpoints
    const customers = await getCustomers();
    res.json({ 
      success: true, 
      message: 'Connection test passed! Authenticated and retrieved customers.',
      customerCount: customers.length 
    });
  } catch (error) {
    res.json({ 
      success: false, 
      error: error.message 
    });
  }
});

// 2. Customers
app.get('/api/customers', async (req, res) => {
  try {
    const forceReload = req.query.reload === 'true';
    if (forceReload || cachedCustomers.length === 0) {
      cachedCustomers = await getCustomers();
      lastSyncTime = new Date().toISOString();
    }
    res.json({ success: true, data: cachedCustomers, lastSyncTime });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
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
    res.status(500).json({ success: false, error: error.message });
  }
});

// Employees
app.get('/api/employees', async (req, res) => {
  try {
    const forceReload = req.query.reload === 'true';
    if (forceReload || cachedEmployees.length === 0) {
      cachedEmployees = await getEmployees();
      lastSyncTime = new Date().toISOString();
    }
    res.json({ success: true, data: cachedEmployees, lastSyncTime });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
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
    res.status(500).json({ success: false, error: error.message });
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
    res.status(500).json({ success: false, error: error.message });
  }
});

// 4. CRM Orders
app.get('/api/orders', async (req, res) => {
  try {
    const db = await getDb();
    // Return orders sorted by date descending with backward compatibility mapping
    const sortedOrders = db.orders.map(order => ({
      ...order,
      order_status: order.order_status !== undefined ? order.order_status : 0,
      delivery_status: order.delivery_status !== undefined ? order.delivery_status : 0,
      items: (order.items || []).map(item => ({
        ...item,
        quantity_delivered: item.quantity_delivered !== undefined ? item.quantity_delivered : 0,
        quantity_remain: item.quantity_remain !== undefined ? item.quantity_remain : item.quantity
      }))
    })).sort((a, b) => new Date(b.order_date) - new Date(a.order_date));
    res.json({ success: true, data: sortedOrders });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

app.post('/api/orders', async (req, res) => {
  try {
    const { 
      order_code, 
      customer_id, 
      customer_name, 
      customer_code, 
      order_date, 
      items, 
      syncImmediately,
      
      // New fields from request body
      delivery_date,
      employee_id,
      employee_code,
      employee_name,
      payment_term_id,
      payment_term_code,
      payment_term_name,
      due_day,
      journal_memo,
      receiver
    } = req.body;
    
    if (!order_code || !customer_id || !items || items.length === 0) {
      return res.status(400).json({ success: false, error: 'Missing required order fields.' });
    }

    const orderId = crypto.randomUUID();
    const newOrder = {
      id: orderId,
      order_code,
      customer_id,
      customer_name,
      customer_code,
      order_date: order_date || new Date().toISOString().split('T')[0],
      total_amount: items.reduce((sum, item) => sum + (item.quantity * item.price) - (item.discount_amount || 0), 0),
      
      // New fields
      delivery_date: delivery_date || null,
      employee_id: employee_id || null,
      employee_code: employee_code || null,
      employee_name: employee_name || null,
      payment_term_id: payment_term_id || null,
      payment_term_code: payment_term_code || null,
      payment_term_name: payment_term_name || null,
      due_day: due_day ? Number(due_day) : 0,
      journal_memo: journal_memo || '',
      receiver: receiver || '',
      
      items: items.map(item => ({
        item_id: item.item_id,
        item_code: item.item_code,
        item_name: item.item_name,
        unit_id: item.unit_id,
        unit_name: item.unit_name,
        quantity: Number(item.quantity),
        price: Number(item.price),
        discount_rate: item.discount_rate || 0,
        discount_amount: item.discount_amount || 0,
        
        // New line fields
        stock_id: item.stock_id || null,
        stock_code: item.stock_code || null,
        stock_name: item.stock_name || null,
        quantity_delivered: 0,
        quantity_remain: Number(item.quantity),
        status: 0
      })),
      
      sync_status: 'pending',
      sync_error: '',
      synced_at: null,
      misa_refid: null,
      
      // Delivery status defaults
      order_status: 0,
      delivery_status: 0,
      last_callback_at: null
    };

    // Save order locally
    await updateDb(async (db) => {
      db.orders.push(newOrder);
    });

    console.log(`[Server] Created order ${order_code} locally.`);

    // Optional immediate sync
    if (syncImmediately) {
      try {
        const result = await syncOrderToMisa(newOrder);
        await updateDb(async (db) => {
          const savedOrder = db.orders.find(o => o.id === orderId);
          if (savedOrder) {
            savedOrder.sync_status = 'synced';
            savedOrder.synced_at = new Date().toISOString();
            savedOrder.misa_refid = result.misa_refid;
          }
        });
        newOrder.sync_status = 'synced';
        newOrder.misa_refid = result.misa_refid;
      } catch (syncError) {
        console.error(`[Server] Immediate sync failed for ${order_code}:`, syncError.message);
        await updateDb(async (db) => {
          const savedOrder = db.orders.find(o => o.id === orderId);
          if (savedOrder) {
            savedOrder.sync_status = 'failed';
            savedOrder.sync_error = syncError.message;
          }
        });
        newOrder.sync_status = 'failed';
        newOrder.sync_error = syncError.message;
      }
    }

    res.json({ success: true, data: newOrder });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// Trigger manual sync
app.post('/api/orders/:id/sync', async (req, res) => {
  const { id } = req.params;
  try {
    const db = await getDb();
    const order = db.orders.find(o => o.id === id);
    
    if (!order) {
      return res.status(404).json({ success: false, error: 'Order not found.' });
    }

    console.log(`[Server] Manual sync requested for order ${order.order_code}`);

    try {
      const result = await syncOrderToMisa(order);
      await updateDb(async (dbState) => {
        const savedOrder = dbState.orders.find(o => o.id === id);
        if (savedOrder) {
          savedOrder.sync_status = 'synced';
          savedOrder.sync_error = '';
          savedOrder.synced_at = new Date().toISOString();
          savedOrder.misa_refid = result.misa_refid;
        }
      });
      res.json({ success: true, message: `Synced successfully! MISA RefID: ${result.misa_refid}` });
    } catch (syncError) {
      console.error(`[Server] Manual sync failed:`, syncError.message);
      await updateDb(async (dbState) => {
        const savedOrder = dbState.orders.find(o => o.id === id);
        if (savedOrder) {
          savedOrder.sync_status = 'failed';
          savedOrder.sync_error = syncError.message;
        }
      });
      res.json({ success: false, error: syncError.message });
    }
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// 5. Callback Webhook Endpoint
app.post('/api/callback', async (req, res) => {
  try {
    console.log('[Callback Webhook] Received payload:', JSON.stringify(req.body, null, 2));

    const db = await getDb();
    const isProd = db.config.env === 'prod';
    const signature = req.headers['x-misa-signature'];

    // Resolve signature key source
    let secret = process.env.MISA_CALLBACK_SECRET || '';
    if (isProd && !secret) {
      const auditMsg = `[Callback Webhook Audit] Missing MISA_CALLBACK_SECRET on production! Rejecting callback. Timestamp: ${new Date().toISOString()}, IP: ${req.ip}`;
      console.error(auditMsg);
      return res.status(401).json({ success: false, error: 'Unauthorized: Callback secret not configured in production' });
    }

    if (!secret) {
      secret = db.config.app_id || '';
    }

    // Strict signature checking for production security auditing
    if (signature) {
      const calculated = crypto.createHmac('sha256', secret).update(JSON.stringify(req.body)).digest('hex');
      const calculatedBuf = Buffer.from(calculated, 'hex');
      const signatureBuf = Buffer.from(signature, 'hex');
      
      const isMatch = (calculatedBuf.length === signatureBuf.length) && crypto.timingSafeEqual(calculatedBuf, signatureBuf);

      if (!isMatch) {
        const auditMsg = `[Callback Webhook Audit] Signature mismatch! Timestamp: ${new Date().toISOString()}, IP: ${req.ip}, Calculated: ${calculated}, Header: ${signature}`;
        console.warn(auditMsg);
        if (isProd) {
          return res.status(401).json({ success: false, error: 'Unauthorized: Invalid signature' });
        }
      } else {
        console.log('[Callback Webhook Audit] Signature successfully verified.');
      }
    } else if (isProd) {
      const auditMsg = `[Callback Webhook Audit] Missing signature on production! Timestamp: ${new Date().toISOString()}, IP: ${req.ip}`;
      console.error(auditMsg);
      return res.status(401).json({ success: false, error: 'Unauthorized: Signature missing' });
    }

    const { 
      callback_type, 
      org_refid, 
      org_refno, 
      misa_refid, 
      status, 
      error_message, 
      timestamp, 
      items, 
      order_status, 
      delivery_status 
    } = req.body;

    if (!org_refid && !org_refno) {
      return res.status(400).json({ success: false, error: 'Missing org_refid or org_refno for order identification.' });
    }

    const payloadTime = timestamp ? new Date(timestamp).getTime() : Date.now();

    await updateDb(async (db) => {
      // Find the order (primary: org_refid, fallback: org_refno/order_code)
      const order = db.orders.find(o => o.id === org_refid || o.order_code === org_refno || o.order_code === org_refid);
      
      if (!order) {
        console.warn(`[Callback Webhook] Order not found for org_refid: ${org_refid}, org_refno: ${org_refno}`);
        return;
      }

      // Check timestamp to prevent old updates from overwriting newer ones (Idempotency check)
      if (order.last_callback_at) {
        const lastTime = new Date(order.last_callback_at).getTime();
        if (payloadTime <= lastTime) {
          console.log(`[Callback Webhook] Ignored outdated payload (payload time: ${new Date(payloadTime).toISOString()} <= last callback time: ${new Date(lastTime).toISOString()})`);
          return;
        }
      }

      order.last_callback_at = new Date(payloadTime).toISOString();

      if (callback_type === 'save_result') {
        // MISA Webhook response for Save async request
        const isSuccess = status === 'Success' || status === true;
        if (isSuccess) {
          order.sync_status = 'synced';
          order.sync_error = '';
          order.synced_at = new Date().toISOString();
          if (misa_refid) {
            order.misa_refid = misa_refid;
          }
        } else {
          order.sync_status = 'failed';
          order.sync_error = error_message || 'MISA Save failed (asynchronous error).';
        }
        console.log(`[Callback Webhook] Processed save_result for order ${order.order_code}. sync_status: ${order.sync_status}`);
      } else if (callback_type === 'delivery_sim') {
        // Simulation webhook for Delivery/Status updates
        if (order_status !== undefined && order.order_status !== 3) {
          order.order_status = Number(order_status);
        }
        
        // Update item line quantities and statuses
        if (items && Array.isArray(items)) {
          items.forEach(simItem => {
            const lineItem = order.items.find(i => i.item_id === simItem.item_id || i.item_code === simItem.item_code);
            if (lineItem) {
              if (simItem.quantity_delivered !== undefined) {
                lineItem.quantity_delivered = Number(simItem.quantity_delivered);
                lineItem.quantity_remain = Math.max(0, lineItem.quantity - lineItem.quantity_delivered);
              }
              if (simItem.status !== undefined) {
                lineItem.status = Number(simItem.status);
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
            if (order_status === undefined && order.order_status !== 3) {
              order.order_status = 2; // Hoàn thành
            }
          } else if (nonDeliveredItems === totalItems) {
            order.delivery_status = 0; // Chưa giao
            if (order_status === undefined && order.order_status === 2) {
              order.order_status = 1; // Đang thực hiện
            }
          } else {
            order.delivery_status = 1; // Đang giao
            if (order_status === undefined && order.order_status !== 3) {
              order.order_status = 1; // Đang thực hiện
            }
          }
        }

        console.log(`[Callback Webhook] Processed delivery_sim for order ${order.order_code}. Derived delivery_status: ${order.delivery_status}, order_status: ${order.order_status}`);
      } else {
        // Fallback for default MISA webhook if type is not provided but looks like a save result
        const isSuccess = status === 'Success' || status === true || !!misa_refid;
        if (isSuccess) {
          order.sync_status = 'synced';
          order.sync_error = '';
          order.synced_at = new Date().toISOString();
          if (misa_refid) {
            order.misa_refid = misa_refid;
          }
        } else {
          order.sync_status = 'failed';
          order.sync_error = error_message || 'MISA Callback failed.';
        }
        console.log(`[Callback Webhook] Processed default callback for order ${order.order_code}. sync_status: ${order.sync_status}`);
      }
    });

    res.json({ success: true, message: 'Callback processed successfully.' });
  } catch (error) {
    console.error('[Callback Webhook] Error processing callback:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// Start Server
app.listen(PORT, () => {
  console.log(`========================================`);
  console.log(`MISA AMIS Mini CRM Backend running`);
  console.log(`URL: http://localhost:${PORT}`);
  console.log(`========================================`);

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
