import { Fragment, useState, useEffect } from 'react';
import { RefreshCw, Search, Send, AlertTriangle, CheckCircle, Eye, EyeOff, Pencil, XCircle, Clock, BadgeCheck, QrCode } from 'lucide-react';

import { apiFetch } from '../api';
import { PAYMENT_STATUS } from '../format';
import PaymentQrModal from '../components/PaymentQrModal';

const ORDER_STATUS_LABELS = {
  0: 'Chưa thực hiện',
  1: 'Đang thực hiện',
  2: 'Hoàn thành',
  3: 'Đã hủy'
};

const HISTORY_LABELS = {
  created: 'Tạo đơn',
  edited: 'Sửa đơn',
  cancelled: 'Huỷ đơn',
  submit: 'Gửi sang MISA',
  submit_forced: 'Gửi lại sang MISA (bắt buộc)',
  submitted: 'MISA đã tiếp nhận',
  submit_failed: 'Gửi MISA thất bại',
  callback_confirmed: 'MISA xác nhận (callback)',
  callback_failed: 'MISA báo lỗi (callback)',
  callback_delivery: 'Cập nhật giao hàng (callback)',
  manual_confirm: 'Xác nhận thủ công đã có trên MISA',
  payment_matched: 'Ghép thanh toán',
  payment_unmatched: 'Huỷ ghép thanh toán'
};

const isWaitingForMisa = (order) => order.sync_status === 'submitted' || order.sync_status === 'submitting';

const DELIVERY_STATUS_LABELS = {
  0: 'Chưa giao',
  1: 'Đang giao',
  2: 'Đã giao đủ'
};

function Orders({ initialFilter = 'all', onEditOrder }) {
  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [syncingId, setSyncingId] = useState(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [filterStatus, setFilterStatus] = useState(initialFilter);
  const [staleAfterHours, setStaleAfterHours] = useState(24);
  const [actionId, setActionId] = useState(null);
  const [qrOrder, setQrOrder] = useState(null);
  const [error, setError] = useState('');
  const [expandedOrderId, setExpandedOrderId] = useState(null);

  // Simulation State
  const [simOrderId, setSimOrderId] = useState('');
  const [simCallbackType, setSimCallbackType] = useState('save_result');
  const [simSaveStatus, setSimSaveStatus] = useState('Success');
  const [simErrorMessage, setSimErrorMessage] = useState('');
  const [simMisaRefId, setSimMisaRefId] = useState('');
  const [simOrderStatus, setSimOrderStatus] = useState('1');
  const [simItemQuantities, setSimItemQuantities] = useState({}); // item_id -> quantity_delivered


  // When the simulation order is selected, pre-fill item list and MisaRefId
  const handleSimOrderChange = (orderId) => {
    setSimOrderId(orderId);
    const selectedOrder = orders.find(o => o.id === orderId);
    if (!selectedOrder) return;
    setSimMisaRefId(selectedOrder.misa_refid || 'misa-' + Math.random().toString(36).slice(2, 11));
    const initialQtys = {};
    selectedOrder.items.forEach(item => {
      initialQtys[item.item_id] = item.quantity_delivered || 0;
    });
    setSimItemQuantities(initialQtys);
    setSimOrderStatus(selectedOrder.order_status !== undefined ? String(selectedOrder.order_status) : '1');
  };

  // Reload with spinner (refresh button, after sync / simulation)
  const fetchOrders = () => {
    setLoading(true);
    setError('');
    return loadOrders();
  };

  const loadOrders = async () => {
    try {
      const response = await apiFetch(`/orders`);
      const resData = await response.json();
      if (resData.success) {
        setOrders(resData.data);
        if (resData.meta?.stale_after_hours) setStaleAfterHours(resData.meta.stale_after_hours);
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

  useEffect(() => {
    loadOrders();
  }, []);

  const handleSync = async (orderId, force = false) => {
    setSyncingId(orderId);
    try {
      const response = await apiFetch(`/orders/${orderId}/sync`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ force })
      });
      const resData = await response.json();
      
      if (!resData.success && resData.code === 'ALREADY_SUBMITTED' && !force) {
        setSyncingId(null);
        if (window.confirm(`${resData.error}

Chỉ gửi lại nếu bạn chắc chắn MISA chưa nhận được đơn. Vẫn gửi lại?`)) {
          return handleSync(orderId, true);
        }
        return;
      }

      if (resData.success) {
        alert(resData.message || 'Đồng bộ thành công sang MISA!');
        fetchOrders();
      } else {
        alert(`Đồng bộ thất bại:\n${resData.error}`);
        fetchOrders();
      }
    } catch (err) {
      console.error(err);
      alert('Lỗi kết nối mạng khi đồng bộ.');
    } finally {
      setSyncingId(null);
    }
  };

  // Shared POST helper for the order actions below
  const postOrderAction = async (orderId, action, body, successMessage) => {
    setActionId(orderId);
    try {
      const response = await apiFetch(`/orders/${orderId}/${action}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });
      const resData = await response.json();
      alert(resData.success ? successMessage : `Thao tác thất bại:\n${resData.error}`);
      fetchOrders();
    } catch (err) {
      console.error(err);
      alert('Lỗi kết nối mạng.');
    } finally {
      setActionId(null);
    }
  };

  const handleCancel = (order) => {
    const reason = window.prompt(`Huỷ đơn ${order.order_code}?\nNhập lý do huỷ (bắt buộc):`);
    if (reason === null) return;
    if (!reason.trim()) {
      alert('Cần nhập lý do huỷ đơn.');
      return;
    }
    postOrderAction(order.id, 'cancel', { reason: reason.trim() }, 'Đã huỷ đơn hàng.');
  };

  const handleConfirmMisa = (order) => {
    if (!window.confirm(
      `Chỉ dùng khi bạn ĐÃ KIỂM TRA trên AMIS và thấy chứng từ của đơn ${order.order_code}.\n\n` +
      'Đánh dấu đơn là "Đã sync"?'
    )) return;
    const misaRefId = window.prompt('Mã/Số chứng từ trên MISA (không bắt buộc):', order.misa_refid || '');
    if (misaRefId === null) return;
    const note = window.prompt('Ghi chú (không bắt buộc, ví dụ: người kiểm tra):', '');
    if (note === null) return;
    postOrderAction(order.id, 'confirm-misa',
      { misa_refid: misaRefId.trim() || undefined, note: note.trim() || undefined },
      'Đã xác nhận đơn hàng có trên MISA.');
  };

  const handleSendSimCallback = async (e) => {
    e.preventDefault();
    if (!simOrderId) {
      alert('Vui lòng chọn đơn hàng cần giả lập!');
      return;
    }

    const selectedOrder = orders.find(o => o.id === simOrderId);
    if (!selectedOrder) return;

    let payload = {
      callback_type: simCallbackType,
      org_refid: selectedOrder.id,
      org_refno: selectedOrder.order_code,
      timestamp: new Date().toISOString()
    };

    if (simCallbackType === 'save_result') {
      payload.status = simSaveStatus === 'Success';
      payload.misa_refid = simSaveStatus === 'Success' ? simMisaRefId : null;
      payload.error_message = simSaveStatus === 'Failed' ? simErrorMessage || 'Mock Save Error' : '';
    } else if (simCallbackType === 'delivery_sim') {
      payload.order_status = Number(simOrderStatus);
      payload.items = selectedOrder.items.map(item => ({
        item_id: item.item_id,
        item_code: item.item_code,
        quantity_delivered: Number(simItemQuantities[item.item_id] || 0),
        status: Number(simItemQuantities[item.item_id] || 0) >= item.quantity ? 2 : 1
      }));
    }

    try {
      const response = await apiFetch(`/orders/${selectedOrder.id}/simulate-callback`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const resData = await response.json();
      
      if (resData.success) {
        alert('Gửi Callback giả lập thành công! DB CRM đã cập nhật.');
        fetchOrders(); // reload
      } else {
        alert(`Gửi callback thất bại: ${resData.error}`);
      }
    } catch (err) {
      console.error(err);
      alert('Lỗi kết nối khi gửi callback.');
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
      
    const cancelled = order.order_status === 3;
    const matchesStatus =
      filterStatus === 'all' ||
      (filterStatus === 'cancelled' && cancelled) ||
      (filterStatus === 'stale' && order.is_stale) ||
      (!cancelled && (
        order.sync_status === filterStatus ||
        (filterStatus === 'submitted' && order.sync_status === 'submitting')
      ));

    return matchesSearch && matchesStatus;
  });

  return (
    <div className="orders-container">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '32px' }}>
        <div>
          <h1 style={{ fontSize: '32px', marginBottom: '4px' }}>Đơn Hàng CRM</h1>
          <p style={{ color: '#94a3b8' }}>Quản lý đơn hàng nâng cao, theo dõi chi tiết kho xuất và trạng thái giao hàng.</p>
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
        <div style={{ width: '260px', display: 'flex', alignItems: 'center', gap: '12px' }}>
          <span style={{ fontSize: '13px', color: '#64748b', whiteSpace: 'nowrap' }}>Đồng bộ:</span>
          <select 
            className="form-control form-select" 
            value={filterStatus}
            onChange={(e) => setFilterStatus(e.target.value)}
            style={{ marginBottom: 0 }}
          >
            <option value="all">Tất cả</option>
            <option value="synced">Đã đồng bộ</option>
            <option value="pending">Chờ đồng bộ</option>
            <option value="submitted">Chờ MISA xác nhận</option>
            <option value="stale">Chờ xác nhận quá {staleAfterHours} giờ</option>
            <option value="failed">Lỗi đồng bộ</option>
            <option value="cancelled">Đã huỷ</option>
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
                  <th>Tổng tiền</th>
                  <th>Đồng bộ MISA</th>
                  <th>Trạng thái (AMIS)</th>
                  <th>Giao hàng (AMIS)</th>
                  <th style={{ textAlign: 'right' }}>Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {filteredOrders.map(order => {
                  const isExpanded = expandedOrderId === order.id;
                  
                  return (
                    <Fragment key={order.id}>
                      <tr>
                        <td style={{ fontWeight: 600 }}>{order.order_code}</td>
                        <td>
                          <div>{order.customer_name}</div>
                          <span style={{ fontSize: '11px', color: '#64748b' }}>{order.customer_code}</span>
                        </td>
                        <td style={{ fontWeight: 600 }}>
                          {formatCurrency(order.total_amount)}
                          {order.order_status !== 3 && PAYMENT_STATUS[order.payment_status] && (
                            <div>
                              <span
                                className={`badge ${PAYMENT_STATUS[order.payment_status].badge}`}
                                style={{ marginTop: '4px', display: 'inline-flex' }}
                                title={order.paid_amount > 0 ? `Đã thu ${formatCurrency(order.paid_amount)}` : ''}
                              >
                                {PAYMENT_STATUS[order.payment_status].label}
                              </span>
                            </div>
                          )}
                        </td>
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
                                <CheckCircle size={12} /> Đã sync
                              </>
                            ) : order.sync_status === 'failed' ? (
                              <>
                                <AlertTriangle size={12} /> Lỗi sync
                              </>
                            ) : (order.sync_status === 'submitted' || order.sync_status === 'submitting') ? (
                              <>
                                <RefreshCw size={12} /> Chờ MISA xác nhận
                              </>
                            ) : (
                              <>
                                <RefreshCw size={12} className="animate-spin" style={{ animation: 'spin 4s linear infinite' }} /> Chờ sync
                              </>
                            )}
                          </span>
                          {order.is_stale && (
                            <span
                              className="badge badge-danger"
                              style={{ marginTop: '4px', display: 'inline-flex' }}
                              title={`Đã chờ MISA xác nhận ${order.waiting_hours} giờ. Kiểm tra chứng từ trên AMIS.`}
                            >
                              <Clock size={12} /> Quá hạn {order.waiting_hours}h
                            </span>
                          )}
                        </td>
                        <td>
                          <span style={{ fontSize: '13px' }}>
                            {ORDER_STATUS_LABELS[order.order_status !== undefined ? order.order_status : 0]}
                          </span>
                        </td>
                        <td>
                          <span 
                            className={`badge ${
                              order.delivery_status === 2 ? 'badge-success' : 
                              order.delivery_status === 1 ? 'badge-warning' : 'badge-secondary'
                            }`}
                            style={{ 
                              background: order.delivery_status === 0 ? 'rgba(255,255,255,0.05)' : undefined,
                              border: order.delivery_status === 0 ? '1px solid rgba(255,255,255,0.1)' : undefined,
                              color: order.delivery_status === 0 ? '#94a3b8' : undefined
                            }}
                          >
                            {DELIVERY_STATUS_LABELS[order.delivery_status !== undefined ? order.delivery_status : 0]}
                          </span>
                        </td>
                        <td style={{ textAlign: 'right', display: 'flex', gap: '8px', justifyContent: 'flex-end', alignItems: 'center' }}>
                          <button 
                            className="btn btn-secondary btn-icon"
                            onClick={() => setExpandedOrderId(isExpanded ? null : order.id)}
                            title={isExpanded ? 'Đóng chi tiết' : 'Xem chi tiết'}
                            style={{ padding: '8px' }}
                          >
                            {isExpanded ? <EyeOff size={16} /> : <Eye size={16} />}
                          </button>
                          
                          {order.order_status !== 3 && order.remaining_amount > 0 && (
                            <button
                              className="btn btn-secondary btn-icon"
                              onClick={() => setQrOrder(order)}
                              title="QR thanh toán"
                              style={{ padding: '8px' }}
                            >
                              <QrCode size={16} />
                            </button>
                          )}
                          {order.can_edit && onEditOrder && (
                            <button
                              className="btn btn-secondary btn-icon"
                              onClick={() => onEditOrder(order)}
                              title="Sửa đơn"
                              style={{ padding: '8px' }}
                            >
                              <Pencil size={16} />
                            </button>
                          )}
                          {order.can_edit && (
                            <button
                              className="btn btn-secondary btn-icon"
                              disabled={actionId === order.id}
                              onClick={() => handleCancel(order)}
                              title="Huỷ đơn"
                              style={{ padding: '8px', color: '#ef4444' }}
                            >
                              <XCircle size={16} />
                            </button>
                          )}
                          {order.order_status !== 3 && (isWaitingForMisa(order) || order.sync_status === 'failed') && (
                            <button
                              className="btn btn-secondary btn-icon"
                              disabled={actionId === order.id || syncingId === order.id}
                              onClick={() => handleConfirmMisa(order)}
                              title="Xác nhận đã có trên MISA (sau khi kiểm tra trên AMIS)"
                              style={{ padding: '8px', color: '#10b981' }}
                            >
                              <BadgeCheck size={16} />
                            </button>
                          )}
                          {order.sync_status !== 'synced' && order.order_status !== 3 && (
                            <button 
                              className="btn btn-primary btn-sm"
                              disabled={syncingId === order.id}
                              onClick={() => handleSync(order.id)}
                              style={{ height: '32px', padding: '0 12px' }}
                            >
                              {syncingId === order.id ? (
                                <div className="loader" style={{ width: '12px', height: '12px', borderWidth: '2px' }}></div>
                              ) : (
                                <Send size={12} />
                              )}
                              {(order.sync_status === 'submitted' || order.sync_status === 'submitting') ? 'Gửi lại' : 'Đồng bộ'}
                            </button>
                          )}
                        </td>
                      </tr>

                      {isExpanded && (
                        <tr>
                          <td colSpan="7" style={{ padding: '0 16px 16px 16px', background: 'rgba(255,255,255,0.005)' }}>
                            <div 
                              className="glass-panel" 
                              style={{ 
                                padding: '20px', 
                                background: 'rgba(15,23,42,0.4)',
                                border: '1px solid rgba(255,255,255,0.04)',
                                borderRadius: '12px'
                              }}
                            >
                              <div style={{ display: 'grid', gridTemplateColumns: '1.5fr 1fr', gap: '24px', marginBottom: '16px' }}>
                                <div>
                                  <h4 style={{ fontSize: '14px', color: '#818cf8', marginBottom: '8px' }}>Thông tin bổ sung</h4>
                                  <div style={{ fontSize: '13px', display: 'grid', gridTemplateColumns: '120px 1fr', gap: '8px', color: '#94a3b8' }}>
                                    <div>Người nhận hàng:</div>
                                    <div style={{ color: '#f1f5f9' }}>{order.receiver || 'Chưa thiết lập'}</div>
                                    <div>Diễn giải:</div>
                                    <div style={{ color: '#f1f5f9' }}>{order.journal_memo || 'Không có ghi chú'}</div>
                                    <div>Hạn giao hàng:</div>
                                    <div style={{ color: '#f1f5f9' }}>{order.delivery_date || 'Không'}</div>
                                  </div>
                                </div>
                                <div>
                                  <h4 style={{ fontSize: '14px', color: '#818cf8', marginBottom: '8px' }}>Thanh toán & Nhân sự</h4>
                                  <div style={{ fontSize: '13px', display: 'grid', gridTemplateColumns: '120px 1fr', gap: '8px', color: '#94a3b8' }}>
                                    <div>Nhân viên bán hàng:</div>
                                    <div style={{ color: '#f1f5f9' }}>{order.employee_name ? `${order.employee_name} (${order.employee_code})` : 'Chưa chọn'}</div>
                                    <div>Điều khoản TT:</div>
                                    <div style={{ color: '#f1f5f9' }}>{order.payment_term_name || 'Mặc định'}</div>
                                    <div>Số ngày được nợ:</div>
                                    <div style={{ color: '#f1f5f9' }}>{order.due_day || 0} ngày</div>
                                    <div>MISA RefID:</div>
                                    <div style={{ color: '#f1f5f9', fontFamily: 'monospace', fontSize: '11px' }}>{order.misa_refid || 'Chưa đồng bộ'}</div>
                                  </div>
                                </div>
                              </div>

                              <h4 style={{ fontSize: '14px', color: '#818cf8', marginBottom: '10px' }}>Chi tiết dòng hàng xuất kho</h4>
                              <table className="custom-table" style={{ fontSize: '13px' }}>
                                <thead>
                                  <tr>
                                    <th style={{ padding: '8px' }}>Mã sản phẩm</th>
                                    <th style={{ padding: '8px' }}>Tên sản phẩm</th>
                                    <th style={{ padding: '8px' }}>Kho xuất</th>
                                    <th style={{ padding: '8px' }}>Số lượng</th>
                                    <th style={{ padding: '8px' }}>Đã giao (AMIS)</th>
                                    <th style={{ padding: '8px' }}>Còn lại</th>
                                    <th style={{ padding: '8px', textAlign: 'right' }}>Đơn giá</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {order.items.map((item, idx) => (
                                    <tr key={idx}>
                                      <td style={{ padding: '8px' }}>{item.item_code}</td>
                                      <td style={{ padding: '8px' }}>{item.item_name}</td>
                                      <td style={{ padding: '8px' }}>{item.stock_code ? `${item.stock_code} (${item.stock_name})` : 'Mặc định'}</td>
                                      <td style={{ padding: '8px' }}>{item.quantity}</td>
                                      <td style={{ padding: '8px', color: (item.quantity_delivered || 0) >= item.quantity ? '#10b981' : (item.quantity_delivered > 0 ? '#f59e0b' : '#94a3b8'), fontWeight: 600 }}>
                                        {item.quantity_delivered || 0}
                                      </td>
                                      <td style={{ padding: '8px' }}>
                                        {item.quantity_remain !== undefined ? item.quantity_remain : item.quantity}
                                      </td>
                                      <td style={{ padding: '8px', textAlign: 'right' }}>{formatCurrency(item.price)}</td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>

                              {order.cancel_reason && (
                                <p style={{ fontSize: '13px', color: '#f87171', marginTop: '12px' }}>
                                  Lý do huỷ: {order.cancel_reason}
                                </p>
                              )}

                              {order.history.length > 0 && (
                                <>
                                  <h4 style={{ fontSize: '14px', color: '#818cf8', margin: '16px 0 8px' }}>Lịch sử đơn hàng</h4>
                                  <ul style={{ listStyle: 'none', padding: 0, margin: 0, fontSize: '12px', color: '#94a3b8', display: 'flex', flexDirection: 'column', gap: '4px' }}>
                                    {[...order.history].reverse().map((h, idx) => (
                                      <li key={idx}>
                                        <span style={{ color: '#64748b' }}>{new Date(h.at).toLocaleString('vi-VN')}</span>
                                        {' — '}
                                        <span style={{ color: '#f1f5f9' }}>{HISTORY_LABELS[h.action] || h.action}</span>
                                        {h.detail ? `: ${h.detail}` : ''}
                                      </li>
                                    ))}
                                  </ul>
                                </>
                              )}
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Simulation Webhook Panel */}
      {!loading && orders.length > 0 && (
        <div className="glass-panel animate-fade-in" style={{ padding: '24px', marginTop: '32px' }}>
          <h3 style={{ fontSize: '18px', marginBottom: '8px', color: '#818cf8' }}>Bảng Giả Lập MISA Webhook Callback (Test Local)</h3>
          <p style={{ fontSize: '13px', color: '#94a3b8', marginBottom: '20px' }}>
            Giúp kiểm thử luồng đồng bộ ngược (Push Callback) từ MISA về database local mà không cần ngrok/domain public.
          </p>

          <form onSubmit={handleSendSimCallback} style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '16px' }}>
              <div className="form-group" style={{ marginBottom: 0 }}>
                <label className="form-label">Chọn đơn đặt hàng</label>
                <select 
                  className="form-control form-select"
                  value={simOrderId}
                  onChange={(e) => handleSimOrderChange(e.target.value)}
                  required
                >
                  <option value="">-- Chọn đơn hàng giả lập --</option>
                  {orders.map(o => (
                    <option key={o.id} value={o.id}>
                      {o.order_code} ({o.customer_name}) - Trạng thái: {o.sync_status}
                    </option>
                  ))}
                </select>
              </div>

              <div className="form-group" style={{ marginBottom: 0 }}>
                <label className="form-label">Loại Callback giả lập</label>
                <select 
                  className="form-control form-select"
                  value={simCallbackType}
                  onChange={(e) => setSimCallbackType(e.target.value)}
                >
                  <option value="save_result">Kết quả xử lý lệnh Save (Sync Status)</option>
                  <option value="delivery_sim">Xuất kho / Giao hàng (Delivery Qty)</option>
                </select>
              </div>
            </div>

            {simOrderId && simCallbackType === 'save_result' && (
              <div className="glass-panel" style={{ padding: '16px', background: 'rgba(255,255,255,0.01)', border: '1px solid rgba(255,255,255,0.03)' }}>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.5fr', gap: '16px' }}>
                  <div className="form-group">
                    <label className="form-label">Trạng thái Save</label>
                    <select 
                      className="form-control form-select"
                      value={simSaveStatus}
                      onChange={(e) => setSimSaveStatus(e.target.value)}
                    >
                      <option value="Success">Success (Đồng bộ thành công)</option>
                      <option value="Failed">Failed (Đồng bộ lỗi)</option>
                    </select>
                  </div>

                  {simSaveStatus === 'Success' ? (
                    <div className="form-group">
                      <label className="form-label">Mã MISA RefID trả về</label>
                      <input 
                        type="text" 
                        className="form-control"
                        value={simMisaRefId}
                        onChange={(e) => setSimMisaRefId(e.target.value)}
                        required
                      />
                    </div>
                  ) : (
                    <div className="form-group">
                      <label className="form-label">Thông tin lỗi trả về</label>
                      <input 
                        type="text" 
                        className="form-control"
                        placeholder="Mô tả mã lỗi hoặc lỗi nghiệp vụ..."
                        value={simErrorMessage}
                        onChange={(e) => setSimErrorMessage(e.target.value)}
                        required
                      />
                    </div>
                  )}
                </div>
              </div>
            )}

            {simOrderId && simCallbackType === 'delivery_sim' && (
              <div className="glass-panel" style={{ padding: '16px', background: 'rgba(255,255,255,0.01)', border: '1px solid rgba(255,255,255,0.03)' }}>
                <div style={{ display: 'grid', gridTemplateColumns: '200px 1fr', gap: '24px', alignItems: 'start' }}>
                  <div className="form-group">
                    <label className="form-label">Trạng thái đơn hàng</label>
                    <select 
                      className="form-control form-select"
                      value={simOrderStatus}
                      onChange={(e) => setSimOrderStatus(e.target.value)}
                    >
                      <option value="0">Chưa thực hiện</option>
                      <option value="1">Đang thực hiện</option>
                      <option value="2">Hoàn thành</option>
                      <option value="3">Đã hủy</option>
                    </select>
                  </div>

                  <div style={{ flex: 1 }}>
                    <label className="form-label" style={{ marginBottom: '8px', display: 'block' }}>Cập nhật số lượng đã xuất kho (đã giao)</label>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                      {orders.find(o => o.id === simOrderId)?.items.map(item => (
                        <div key={item.item_id} style={{ display: 'flex', alignItems: 'center', gap: '16px', fontSize: '13px' }}>
                          <div style={{ flex: 1 }}>{item.item_name} (Đặt mua: <strong>{item.quantity}</strong>)</div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                            <span style={{ color: '#94a3b8' }}>Đã giao:</span>
                            <input 
                              type="number" 
                              min="0"
                              max={item.quantity}
                              className="form-control"
                              style={{ width: '80px', height: '32px', padding: '0 8px', marginBottom: 0 }}
                              value={simItemQuantities[item.item_id] !== undefined ? simItemQuantities[item.item_id] : 0}
                              onChange={(e) => {
                                const newQtys = { ...simItemQuantities };
                                newQtys[item.item_id] = Number(e.target.value);
                                setSimItemQuantities(newQtys);
                              }}
                            />
                            <button 
                              type="button" 
                              className="btn btn-secondary btn-sm"
                              style={{ padding: '4px 8px', height: '32px' }}
                              onClick={() => {
                                const newQtys = { ...simItemQuantities };
                                newQtys[item.item_id] = item.quantity;
                                setSimItemQuantities(newQtys);
                              }}
                            >
                              Giao đủ
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            )}

            <button 
              type="submit" 
              className="btn btn-primary"
              style={{ alignSelf: 'flex-start' }}
            >
              Gửi Callback Giả Lập
            </button>
          </form>
        </div>
      )}

      {qrOrder && <PaymentQrModal order={qrOrder} onClose={() => setQrOrder(null)} />}
    </div>
  );
}

export default Orders;
