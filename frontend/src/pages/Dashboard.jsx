import { useState, useEffect } from 'react';
import { ShoppingBag, CheckCircle, AlertCircle, RefreshCw, PackageOpen, Clock } from 'lucide-react';

import { apiFetch } from '../api';

function Dashboard({ setCurrentPage, onOpenOrders }) {
  const openOrders = (filter) => (onOpenOrders ? onOpenOrders(filter) : setCurrentPage('orders'));
  const [orders, setOrders] = useState([]);
  const [inventory, setInventory] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');


  // Refresh button: show the spinner, then reload
  const refreshDashboardData = () => {
    setLoading(true);
    setError('');
    fetchDashboardData();
  };

  const fetchDashboardData = async () => {
    try {
      // Fetch orders
      const ordersRes = await apiFetch(`/orders`);
      const ordersData = await ordersRes.json();
      
      // Fetch inventory (using cached version at backend)
      const inventoryRes = await apiFetch(`/inventory`);
      const inventoryData = await inventoryRes.json();
      
      if (ordersData.success) setOrders(ordersData.data);
      if (inventoryData.success) setInventory(inventoryData.data);
    } catch (err) {
      console.error(err);
      setError('Không thể kết nối với server backend. Vui lòng kiểm tra cổng 5000.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchDashboardData();
  }, []);


  // Compute stats (cancelled orders are excluded)
  const activeOrders = orders.filter(o => o.order_status !== 3);
  const totalOrders = activeOrders.length;
  const syncedOrders = activeOrders.filter(o => o.sync_status === 'synced').length;
  // "Chờ đồng bộ" also counts orders sent to MISA that are still waiting for its callback
  const pendingOrders = activeOrders.filter(o => ['pending', 'submitting', 'submitted'].includes(o.sync_status)).length;
  const failedOrders = activeOrders.filter(o => o.sync_status === 'failed').length;
  const staleOrders = activeOrders.filter(o => o.is_stale);
  
  const totalRevenue = activeOrders.reduce((sum, o) => sum + o.total_amount, 0);

  // Filter low stock items (quantity_balance <= 10)
  const lowStockItems = inventory
    .filter(item => item.quantity_balance <= 10)
    .sort((a, b) => a.quantity_balance - b.quantity_balance)
    .slice(0, 5);

  const formatCurrency = (val) => {
    return new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' }).format(val);
  };

  if (loading) {
    return (
      <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '60vh' }}>
        <div className="loader"></div>
      </div>
    );
  }

  return (
    <div className="dashboard-container">
      {/* Title block */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '32px' }}>
        <div>
          <h1 style={{ fontSize: '32px', marginBottom: '4px' }}>Tổng quan CRM</h1>
          <p style={{ color: '#94a3b8' }}>Theo dõi đơn hàng và tồn kho đồng bộ từ MISA AMIS Kế toán.</p>
        </div>
        <button className="btn btn-secondary" onClick={refreshDashboardData} style={{ display: 'flex', gap: '8px' }}>
          <RefreshCw size={16} />
          Làm mới
        </button>
      </div>

      {error && (
        <div className="glass-panel" style={{ padding: '16px', background: 'rgba(239, 68, 68, 0.1)', borderColor: 'rgba(239, 68, 68, 0.2)', color: '#f87171', marginBottom: '24px' }}>
          {error}
        </div>
      )}

      {staleOrders.length > 0 && (
        <div
          className="glass-panel"
          role="button"
          onClick={() => openOrders('stale')}
          style={{ padding: '16px', background: 'rgba(245, 158, 11, 0.1)', borderColor: 'rgba(245, 158, 11, 0.3)', color: '#fbbf24', marginBottom: '24px', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '12px' }}
        >
          <Clock size={20} />
          <span>
            <strong>{staleOrders.length} đơn</strong> đã gửi sang MISA nhưng chờ xác nhận quá lâu
            ({staleOrders.map(o => o.order_code).slice(0, 3).join(', ')}{staleOrders.length > 3 ? ', …' : ''}).
            Kiểm tra chứng từ trên AMIS rồi xác nhận hoặc gửi lại. Bấm để xem.
          </span>
        </div>
      )}

      {/* Stats Cards */}
      <div className="grid-cols-4">
        {/* Total Revenue */}
        <div className="glass-panel card-stat">
          <div className="stat-icon-wrapper" style={{ color: '#818cf8' }}>
            <ShoppingBag size={22} />
          </div>
          <div>
            <span className="stat-title">Doanh số đơn hàng</span>
            <div className="stat-value" style={{ fontSize: '24px', marginTop: '4px' }}>{formatCurrency(totalRevenue)}</div>
          </div>
        </div>

        {/* Synced */}
        <div className="glass-panel card-stat">
          <div className="stat-icon-wrapper" style={{ color: '#10b981' }}>
            <CheckCircle size={22} />
          </div>
          <div>
            <span className="stat-title">Đã đồng bộ AMIS</span>
            <div className="stat-value" style={{ marginTop: '4px' }}>{syncedOrders} <span style={{ fontSize: '14px', color: '#64748b' }}>/ {totalOrders}</span></div>
          </div>
        </div>

        {/* Pending */}
        <div className="glass-panel card-stat">
          <div className="stat-icon-wrapper" style={{ color: '#f59e0b' }}>
            <RefreshCw size={22} />
          </div>
          <div>
            <span className="stat-title">Chờ đồng bộ</span>
            <div className="stat-value" style={{ marginTop: '4px' }}>{pendingOrders}</div>
          </div>
        </div>

        {/* Failed */}
        <div className="glass-panel card-stat">
          <div className="stat-icon-wrapper" style={{ color: '#ef4444' }}>
            <AlertCircle size={22} />
          </div>
          <div>
            <span className="stat-title">Đồng bộ thất bại</span>
            <div className="stat-value" style={{ marginTop: '4px' }}>{failedOrders}</div>
          </div>
        </div>
      </div>

      <div className="grid-cols-2">
        {/* Recent Orders */}
        <div className="glass-panel" style={{ padding: '24px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '20px' }}>
            <h3 style={{ fontSize: '18px' }}>Đơn hàng gần đây</h3>
            <button 
              className="btn btn-secondary btn-sm" 
              onClick={() => openOrders('all')}
              style={{ padding: '4px 8px', fontSize: '12px' }}
            >
              Xem tất cả
            </button>
          </div>

          {orders.length === 0 ? (
            <div style={{ textAlign: 'center', padding: '40px 0', color: '#64748b' }}>
              <PackageOpen size={48} style={{ marginBottom: '12px', opacity: 0.5 }} />
              <p>Chưa có đơn hàng nào được tạo.</p>
              <button 
                className="btn btn-primary btn-sm" 
                onClick={() => setCurrentPage('create-order')}
                style={{ marginTop: '16px' }}
              >
                Tạo đơn hàng ngay
              </button>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              {orders.slice(0, 5).map(order => (
                <div 
                  key={order.id} 
                  className="glass-panel-interactive" 
                  style={{ 
                    display: 'flex', 
                    justifyContent: 'space-between', 
                    alignItems: 'center', 
                    padding: '16px', 
                    borderRadius: '12px',
                    border: '1px solid rgba(255,255,255,0.05)',
                    background: 'rgba(255,255,255,0.02)'
                  }}
                >
                  <div>
                    <h4 style={{ fontSize: '15px', fontWeight: 600 }}>{order.order_code}</h4>
                    <span style={{ fontSize: '13px', color: '#94a3b8' }}>{order.customer_name}</span>
                  </div>
                  <div style={{ textAlign: 'right' }}>
                    <div style={{ fontSize: '14px', fontWeight: 600, color: '#f1f5f9' }}>
                      {formatCurrency(order.total_amount)}
                    </div>
                    <span 
                      className={`badge ${
                        order.sync_status === 'synced' ? 'badge-success' : 
                        order.sync_status === 'failed' ? 'badge-danger' : 'badge-warning'
                      }`}
                      style={{ fontSize: '10px', padding: '2px 8px', marginTop: '4px' }}
                    >
                      {order.sync_status === 'synced' ? 'MISA Sync' : 
                       order.sync_status === 'failed' ? 'Lỗi' :
                       (order.sync_status === 'submitted' || order.sync_status === 'submitting') ? 'Chờ xác nhận' : 'Chờ sync'}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Low Stock Alerts */}
        <div className="glass-panel" style={{ padding: '24px' }}>
          <h3 style={{ fontSize: '18px', marginBottom: '20px' }}>Cảnh báo tồn kho thấp (AMIS)</h3>
          
          {inventory.length === 0 ? (
            <div style={{ textAlign: 'center', padding: '40px 0', color: '#64748b' }}>
              <PackageOpen size={48} style={{ marginBottom: '12px', opacity: 0.5 }} />
              <p>Không có dữ liệu tồn kho. Vui lòng cấu hình kết nối.</p>
            </div>
          ) : lowStockItems.length === 0 ? (
            <div style={{ textAlign: 'center', padding: '40px 0', color: '#10b981' }}>
              <CheckCircle size={48} style={{ marginBottom: '12px', opacity: 0.7 }} />
              <p>Tồn kho dồi dào! Không có sản phẩm nào sắp hết hàng.</p>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
              {lowStockItems.map(item => (
                <div 
                  key={item.inventory_item_id} 
                  style={{ 
                    display: 'flex', 
                    alignItems: 'center', 
                    justifyContent: 'space-between',
                    paddingBottom: '12px',
                    borderBottom: '1px solid rgba(255,255,255,0.03)'
                  }}
                >
                  <div style={{ flex: 1, paddingRight: '16px' }}>
                    <h4 style={{ fontSize: '14px', fontWeight: 500, marginBottom: '2px' }}>{item.inventory_item_name}</h4>
                    <span style={{ fontSize: '12px', color: '#64748b' }}>Mã: {item.inventory_item_code} | ĐVT: {item.unit_name}</span>
                  </div>
                  <div style={{ textAlign: 'right' }}>
                    <span 
                      style={{ 
                        fontSize: '14px', 
                        fontWeight: 600, 
                        color: item.quantity_balance <= 0 ? '#ef4444' : '#f59e0b' 
                      }}
                    >
                      Tồn: {item.quantity_balance}
                    </span>
                    <p style={{ fontSize: '11px', color: '#64748b', marginTop: '2px' }}>{formatCurrency(item.unit_price)}</p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export default Dashboard;
