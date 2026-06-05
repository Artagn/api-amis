import React, { useState, useEffect } from 'react';
import { RefreshCw, Search, Send, AlertTriangle, CheckCircle, HelpCircle } from 'lucide-react';

const BACKEND_URL = 'http://localhost:5000/api';

function Orders() {
  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [syncingId, setSyncingId] = useState(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [filterStatus, setFilterStatus] = useState('all');
  const [error, setError] = useState('');

  useEffect(() => {
    fetchOrders();
  }, []);

  const fetchOrders = async () => {
    setLoading(true);
    setError('');
    try {
      const response = await fetch(`${BACKEND_URL}/orders`);
      const resData = await response.json();
      if (resData.success) {
        setOrders(resData.data);
      } else {
        setError(resData.error || 'Không thể lấy danh sách đơn hàng.');
      }
    } catch (err) {
      console.error(err);
      setError('Lỗi kết nối với backend server.');
    } finally {
      setLoading(false);
    }
  };

  const handleSync = async (orderId) => {
    setSyncingId(orderId);
    try {
      const response = await fetch(`${BACKEND_URL}/orders/${orderId}/sync`, {
        method: 'POST'
      });
      const resData = await response.json();
      
      if (resData.success) {
        alert(resData.message || 'Đồng bộ thành công sang MISA!');
        fetchOrders(); // reload
      } else {
        alert(`Đồng bộ thất bại:\n${resData.error}`);
        fetchOrders(); // reload to get new error state
      }
    } catch (err) {
      console.error(err);
      alert('Lỗi kết nối mạng khi đồng bộ.');
    } finally {
      setSyncingId(null);
    }
  };

  const formatCurrency = (val) => {
    return new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' }).format(val);
  };

  // Filter orders
  const filteredOrders = orders.filter(order => {
    const matchesSearch = 
      order.order_code.toLowerCase().includes(searchQuery.toLowerCase()) ||
      order.customer_name.toLowerCase().includes(searchQuery.toLowerCase());
      
    const matchesStatus = 
      filterStatus === 'all' || 
      order.sync_status === filterStatus;

    return matchesSearch && matchesStatus;
  });

  return (
    <div className="orders-container">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '32px' }}>
        <div>
          <h1 style={{ fontSize: '32px', marginBottom: '4px' }}>Đơn Hàng CRM</h1>
          <p style={{ color: '#94a3b8' }}>Quản lý đơn hàng nội bộ và theo dõi trạng thái tích hợp sang MISA AMIS.</p>
        </div>
        <button className="btn btn-secondary" onClick={fetchOrders} style={{ display: 'flex', gap: '8px' }}>
          <RefreshCw size={16} />
          Làm mới
        </button>
      </div>

      {error && (
        <div className="glass-panel" style={{ padding: '16px', background: 'rgba(239, 68, 68, 0.1)', borderColor: 'rgba(239, 68, 68, 0.2)', color: '#f87171', marginBottom: '24px' }}>
          {error}
        </div>
      )}

      {/* Filter and Search Bar */}
      <div 
        className="glass-panel animate-fade-in" 
        style={{ 
          padding: '16px 24px', 
          marginBottom: '24px', 
          display: 'flex', 
          gap: '24px', 
          alignItems: 'center',
          background: 'rgba(255,255,255,0.02)'
        }}
      >
        {/* Search */}
        <div style={{ flex: 1, position: 'relative' }}>
          <Search size={18} style={{ position: 'absolute', left: '16px', top: '50%', transform: 'translateY(-50%)', color: '#64748b' }} />
          <input 
            type="text" 
            className="form-control" 
            placeholder="Tìm theo mã đơn hàng hoặc tên khách hàng..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            style={{ paddingLeft: '48px', marginBottom: 0 }}
          />
        </div>

        {/* Status dropdown filter */}
        <div style={{ width: '200px', display: 'flex', alignItems: 'center', gap: '12px' }}>
          <span style={{ fontSize: '13px', color: '#64748b', whiteSpace: 'nowrap' }}>Trạng thái:</span>
          <select 
            className="form-control form-select" 
            value={filterStatus}
            onChange={(e) => setFilterStatus(e.target.value)}
            style={{ marginBottom: 0 }}
          >
            <option value="all">Tất cả</option>
            <option value="synced">Đã đồng bộ</option>
            <option value="pending">Chờ đồng bộ</option>
            <option value="failed">Lỗi đồng bộ</option>
          </select>
        </div>
      </div>

      {/* Orders List Table */}
      <div className="glass-panel animate-fade-in" style={{ padding: '24px' }}>
        {loading ? (
          <div style={{ display: 'flex', justifyContent: 'center', padding: '60px 0' }}>
            <div className="loader"></div>
          </div>
        ) : filteredOrders.length === 0 ? (
          <div style={{ textAlign: 'center', padding: '60px 0', color: '#64748b' }}>
            <p>Không tìm thấy đơn đặt hàng nào.</p>
          </div>
        ) : (
          <div className="table-wrapper">
            <table className="custom-table">
              <thead>
                <tr>
                  <th>Mã đơn</th>
                  <th>Khách hàng</th>
                  <th>Ngày đặt</th>
                  <th>Tổng tiền (VND)</th>
                  <th>Trạng thái</th>
                  <th>Mã MISA RefID</th>
                  <th style={{ textAlign: 'right' }}>Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {filteredOrders.map(order => (
                  <tr key={order.id}>
                    <td style={{ fontWeight: 600 }}>{order.order_code}</td>
                    <td>
                      <div>{order.customer_name}</div>
                      <span style={{ fontSize: '11px', color: '#64748b' }}>Mã: {order.customer_code}</span>
                    </td>
                    <td>{order.order_date}</td>
                    <td style={{ fontWeight: 600, color: '#f1f5f9' }}>{formatCurrency(order.total_amount)}</td>
                    <td>
                      <span 
                        className={`badge ${
                          order.sync_status === 'synced' ? 'badge-success' : 
                          order.sync_status === 'failed' ? 'badge-danger' : 'badge-warning'
                        }`}
                        title={order.sync_status === 'failed' ? order.sync_error : ''}
                        style={{ cursor: order.sync_status === 'failed' ? 'help' : 'default' }}
                      >
                        {order.sync_status === 'synced' ? (
                          <>
                            <CheckCircle size={12} /> Đã đồng bộ
                          </>
                        ) : order.sync_status === 'failed' ? (
                          <>
                            <AlertTriangle size={12} /> Thất bại
                          </>
                        ) : (
                          <>
                            <RefreshCw size={12} className="animate-spin" style={{ animation: 'spin 4s linear infinite' }} /> Chờ sync
                          </>
                        )}
                      </span>
                      {order.sync_status === 'failed' && (
                        <div style={{ fontSize: '11px', color: '#f87171', marginTop: '6px', maxWidth: '240px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={order.sync_error}>
                          Lỗi: {order.sync_error}
                        </div>
                      )}
                    </td>
                    <td style={{ fontFamily: 'monospace', fontSize: '12px', color: '#94a3b8' }}>
                      {order.misa_refid ? order.misa_refid.slice(0, 8) + '...' : '-'}
                    </td>
                    <td style={{ textAlign: 'right' }}>
                      {order.sync_status !== 'synced' && (
                        <button 
                          className="btn btn-secondary btn-sm"
                          disabled={syncingId === order.id}
                          onClick={() => handleSync(order.id)}
                          style={{ display: 'inline-flex', gap: '6px', borderColor: 'rgba(99,102,241,0.2)', color: '#818cf8' }}
                        >
                          {syncingId === order.id ? (
                            <div className="loader" style={{ width: '12px', height: '12px', borderWidth: '2px' }}></div>
                          ) : (
                            <Send size={12} />
                          )}
                          Đồng bộ
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

export default Orders;
