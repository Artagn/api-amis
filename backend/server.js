import express from 'express';
import cors from 'cors';
import crypto from 'crypto';
import { getDb, updateDb } from './db.js';
import { getCustomers, getInventory, syncOrderToMisa } from './misaClient.js';

const app = express();
const PORT = process.env.PORT || 5000;

app.use(cors());
app.use(express.json());

// In-memory cache for MISA data to make CRM snappy
let cachedCustomers = [];
let cachedInventory = [];
let lastSyncTime = null;

// Helper to pre-fetch cache on startup
async function refreshMisaCache() {
  try {
    const db = await getDb();
    if (!db.config.access_code || !db.config.org_company_code) {
      console.log('[Background Sync] Connection not configured. Skipping cache refresh.');
      return;
    }
    console.log('[Background Sync] Refreshing customers and inventory caches...');
    cachedCustomers = await getCustomers();
    cachedInventory = await getInventory();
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

// 4. CRM Orders
app.get('/api/orders', async (req, res) => {
  try {
    const db = await getDb();
    // Return orders sorted by date descending
    const sortedOrders = [...db.orders].sort((a, b) => new Date(b.order_date) - new Date(a.order_date));
    res.json({ success: true, data: sortedOrders });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

app.post('/api/orders', async (req, res) => {
  try {
    const { order_code, customer_id, customer_name, customer_code, order_date, items, syncImmediately } = req.body;
    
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
      items: items.map(item => ({
        item_id: item.item_id,
        item_code: item.item_code,
        item_name: item.item_name,
        unit_id: item.unit_id,
        unit_name: item.unit_name,
        quantity: item.quantity,
        price: item.price,
        discount_rate: item.discount_rate || 0,
        discount_amount: item.discount_amount || 0
      })),
      sync_status: 'pending',
      sync_error: '',
      synced_at: null,
      misa_refid: null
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
