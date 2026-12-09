import { useState, useEffect } from 'react';
import { Plus, Trash, FileText, Send, AlertTriangle, ArrowLeft } from 'lucide-react';

import { apiFetch } from '../api';

// Default order code: DH-yyMMdd-xxxx
function generateOrderCode() {
  const dateStr = new Date().toISOString().slice(2, 10).replace(/-/g, '');
  const rand = Math.floor(1000 + Math.random() * 9000);
  return `DH-${dateStr}-${rand}`;
}

const getJson = async (path) => (await apiFetch(path)).json();

const EMPTY_LINE = { item_id: '', stock_id: '', quantity: 1, price: 0, discount_type: 'none', discount_value: 0 };

/** Convert a saved order line back into form state (keeps a percent discount when it was one). */
function toFormLine(item) {
  const lineTotal = (Number(item.quantity) || 0) * (Number(item.price) || 0);
  const rate = Number(item.discount_rate) || 0;
  const amount = Number(item.discount_amount) || 0;
  let discount_type = 'none';
  let discount_value = 0;
  if (rate > 0 && Number.isInteger(rate * 100) && Math.abs(lineTotal * rate / 100 - amount) < 0.5) {
    discount_type = 'percent';
    discount_value = rate;
  } else if (amount > 0) {
    discount_type = 'amount';
    discount_value = amount;
  }
  return {
    item_id: item.item_id || '',
    stock_id: item.stock_id || '',
    quantity: Number(item.quantity) || 1,
    price: Number(item.price) || 0,
    discount_type,
    discount_value
  };
}

/**
 * Stock available for a line: the balance of its chosen warehouse when MISA
 * returned a per-warehouse breakdown, otherwise the total across warehouses.
 */
function availableStock(itemInfo, stockId) {
  if (itemInfo.quantity_balance === undefined) return undefined;
  const byStock = itemInfo.balances_by_stock || {};
  if (stockId && Object.keys(byStock).length > 0) return byStock[stockId] || 0;
  return itemInfo.quantity_balance;
}

// Customers & inventory bypass the backend cache to get real-time stock levels.
// Customers are loaded first: that reload also refreshes the employees cache.
async function fetchMasterData() {
  const [custData, invData] = await Promise.all([
    getJson('/customers?reload=true'),
    getJson('/inventory?reload=true')
  ]);
  const [empData, ptData, whData] = await Promise.all([
    getJson('/employees'),
    getJson('/payment-terms'),
    getJson('/warehouses')
  ]);
  return { custData, invData, empData, ptData, whData };
}

function CreateOrder({ setCurrentPage, editingOrder = null, onDone }) {
  const isEditing = !!editingOrder;
  const goBack = () => (onDone ? onDone() : setCurrentPage(isEditing ? 'orders' : 'dashboard'));
  // Master lists loaded from MISA
  const [customers, setCustomers] = useState([]);
  const [inventory, setInventory] = useState([]);
  const [employees, setEmployees] = useState([]);
  const [paymentTerms, setPaymentTerms] = useState([]);
  const [warehouses, setWarehouses] = useState([]);
  
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  
  // Order state
  // Edit mode starts from the saved order; create mode from defaults
  const [orderCode, setOrderCode] = useState(() => editingOrder?.order_code || generateOrderCode());
  const [orderDate, setOrderDate] = useState(() => editingOrder?.order_date || new Date().toISOString().split('T')[0]);
  const [deliveryDate, setDeliveryDate] = useState(editingOrder?.delivery_date || '');
  
  const [selectedCustomerId, setSelectedCustomerId] = useState(editingOrder?.customer_id || '');
  const [receiver, setReceiver] = useState(editingOrder?.receiver || '');
  const [journalMemo, setJournalMemo] = useState(editingOrder?.journal_memo || '');
  const [selectedEmployeeId, setSelectedEmployeeId] = useState(editingOrder?.employee_id || '');
  const [selectedPaymentTermId, setSelectedPaymentTermId] = useState(editingOrder?.payment_term_id || '');
  const [dueDay, setDueDay] = useState(editingOrder?.due_day || 0);

  const [orderItems, setOrderItems] = useState(() =>
    editingOrder?.items?.length ? editingOrder.items.map(toFormLine) : [{ ...EMPTY_LINE }]
  );
  const [syncImmediately, setSyncImmediately] = useState(!isEditing);

  // When payment term changes, set the default due days
  const handlePaymentTermChange = (paymentTermId) => {
    setSelectedPaymentTermId(paymentTermId);
    const selectedTerm = paymentTerms.find(p => p.payment_term_id === paymentTermId);
    if (selectedTerm && selectedTerm.due_day !== undefined) {
      setDueDay(selectedTerm.due_day);
    }
  };

  // Load fresh master lists on mount (`loading` starts as true, `error` empty)
  useEffect(() => {
    let active = true;
    fetchMasterData()
      .then(({ custData, invData, empData, ptData, whData }) => {
        if (!active) return;
        if (custData.success) setCustomers(custData.data);
        if (invData.success) setInventory(invData.data);
        if (empData.success) setEmployees(empData.data);
        if (ptData.success) setPaymentTerms(ptData.data);
        if (whData.success) setWarehouses(whData.data);
        if (!custData.success || !invData.success) {
          setError('Không thể lấy đầy đủ danh mục từ MISA. Vui lòng cấu hình kết nối trong Cài đặt.');
        }
      })
      .catch((err) => {
        console.error(err);
        if (active) setError('Lỗi kết nối với backend server.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, []);

  const handleAddItem = () => {
    setOrderItems([...orderItems, { ...EMPTY_LINE }]);
  };

  const handleRemoveItem = (index) => {
    const newItems = [...orderItems];
    newItems.splice(index, 1);
    setOrderItems(newItems);
  };

  const handleItemChange = (index, field, value) => {
    const newItems = [...orderItems];
    newItems[index] = { ...newItems[index], [field]: value };
    
    // Auto-populate price if item selection changed
    if (field === 'item_id') {
      const selectedItem = inventory.find(item => item.inventory_item_id === value);
      if (selectedItem) {
        newItems[index].price = selectedItem.unit_price || 0;
      }
    }
    
    setOrderItems(newItems);
  };

  // Helper calculations
  const getItemDetails = (itemId) => {
    return inventory.find(item => item.inventory_item_id === itemId) || {};
  };

  // Quantity ordered per item+warehouse across all lines (the same item may appear twice)
  const requestedByKey = orderItems.reduce((acc, line) => {
    if (!line.item_id) return acc;
    const key = `${line.item_id}|${line.stock_id || ''}`;
    acc[key] = (acc[key] || 0) + (Number(line.quantity) || 0);
    return acc;
  }, {});

  const getStockStatus = (line) => {
    const info = getItemDetails(line.item_id);
    const available = availableStock(info, line.stock_id);
    const requested = requestedByKey[`${line.item_id}|${line.stock_id || ''}`] || 0;
    return { available, requested, exceeds: available !== undefined && requested > available };
  };

  const calculateLineTotal = (item) => {
    const subtotal = item.quantity * item.price;
    let discount = 0;
    
    if (item.discount_type === 'percent') {
      discount = subtotal * (item.discount_value / 100);
    } else if (item.discount_type === 'amount') {
      discount = Number(item.discount_value) || 0;
    }
    
    return subtotal - discount;
  };

  const calculateTotal = () => {
    return orderItems.reduce((sum, item) => sum + calculateLineTotal(item), 0);
  };

  const calculateTotalDiscount = () => {
    return orderItems.reduce((sum, item) => {
      const subtotal = item.quantity * item.price;
      if (item.discount_type === 'percent') {
        return sum + (subtotal * (item.discount_value / 100));
      } else if (item.discount_type === 'amount') {
        return sum + (Number(item.discount_value) || 0);
      }
      return sum;
    }, 0);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!selectedCustomerId) {
      alert('Vui lòng chọn khách hàng!');
      return;
    }
    
    // Validate items
    const invalidItem = orderItems.find(item => !item.item_id || item.quantity <= 0);
    if (invalidItem) {
      alert('Vui lòng chọn đầy đủ sản phẩm và số lượng hợp lệ!');
      return;
    }

    // Warn (not block) when a line exceeds the stock of its warehouse
    const shortages = [];
    const seen = new Set();
    orderItems.forEach(line => {
      const key = `${line.item_id}|${line.stock_id || ''}`;
      if (seen.has(key)) return;
      seen.add(key);
      const { available, requested, exceeds } = getStockStatus(line);
      if (exceeds) {
        const info = getItemDetails(line.item_id);
        const wh = warehouses.find(w => w.stock_id === line.stock_id);
        shortages.push(`- ${info.inventory_item_code}${wh ? ` (kho ${wh.stock_code})` : ''}: đặt ${requested}, tồn ${available}`);
      }
    });
    if (shortages.length > 0 && !window.confirm(
      `Một số dòng vượt tồn kho trên AMIS:\n${shortages.join('\n')}\n\nVẫn lưu đơn hàng?`
    )) {
      return;
    }

    setSubmitting(true);
    setError('');

    const customer = customers.find(c => c.account_object_id === selectedCustomerId);
    const employee = employees.find(e => e.account_object_id === selectedEmployeeId) || {};
    const paymentTerm = paymentTerms.find(p => p.payment_term_id === selectedPaymentTermId) || {};
    
    // Map items for database & API payload
    const itemsPayload = orderItems.map(item => {
      const info = getItemDetails(item.item_id);
      const wh = warehouses.find(w => w.stock_id === item.stock_id) || {};
      const subtotal = item.quantity * item.price;
      let discountAmount = 0;
      let discountRate = 0;

      if (item.discount_type === 'percent') {
        discountRate = Number(item.discount_value);
        discountAmount = subtotal * (discountRate / 100);
      } else if (item.discount_type === 'amount') {
        discountAmount = Number(item.discount_value);
        discountRate = subtotal > 0 ? (discountAmount / subtotal) * 100 : 0;
      }

      return {
        item_id: item.item_id,
        item_code: info.inventory_item_code,
        item_name: info.inventory_item_name,
        unit_id: info.unit_id,
        unit_name: info.unit_name,
        quantity: Number(item.quantity),
        price: Number(item.price),
        discount_rate: discountRate,
        discount_amount: discountAmount,
        
        // Stock mapping
        stock_id: item.stock_id || null,
        stock_code: wh.stock_code || null,
        stock_name: wh.stock_name || null
      };
    });

    const payload = {
      order_code: orderCode,
      customer_id: selectedCustomerId,
      customer_name: customer.account_object_name,
      customer_code: customer.account_object_code,
      order_date: orderDate,
      items: itemsPayload,
      syncImmediately,
      
      // New header fields
      delivery_date: deliveryDate || null,
      employee_id: selectedEmployeeId || null,
      employee_code: employee.account_object_code || null,
      employee_name: employee.account_object_name || null,
      payment_term_id: selectedPaymentTermId || null,
      payment_term_code: paymentTerm.payment_term_code || null,
      payment_term_name: paymentTerm.payment_term_name || null,
      due_day: Number(dueDay) || 0,
      journal_memo: journalMemo || '',
      receiver: receiver || ''
    };

    try {
      const response = await apiFetch(isEditing ? `/orders/${editingOrder.id}` : '/orders', {
        method: isEditing ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const resData = await response.json();
      
      if (resData.success) {
        if (syncImmediately && resData.data.sync_status === 'failed') {
          alert(`Đã lưu đơn hàng cục bộ nhưng đồng bộ MISA thất bại:\n${resData.data.sync_error}`);
        } else if (syncImmediately) {
          alert('Đơn hàng đã được lưu và gửi sang MISA. Trạng thái sẽ chuyển sang "Đã sync" khi MISA xác nhận (callback).');
        } else {
          alert(isEditing ? 'Đã lưu thay đổi đơn hàng.' : 'Đơn hàng đã được lưu cục bộ thành công.');
        }
        if (onDone) onDone();
        else setCurrentPage('orders');
      } else {
        setError(resData.error || 'Lỗi khi tạo đơn hàng.');
      }
    } catch (err) {
      console.error(err);
      setError('Lỗi kết nối khi gửi đơn hàng.');
    } finally {
      setSubmitting(false);
    }
  };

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

  const selectedCustomerInfo = customers.find(c => c.account_object_id === selectedCustomerId);

  return (
    <div className="create-order-container">
      {/* Header navigations */}
      <div style={{ display: 'flex', alignItems: 'center', gap: '16px', marginBottom: '32px' }}>
        <button className="btn btn-secondary btn-icon" onClick={goBack}>
          <ArrowLeft size={18} />
        </button>
        <div>
          <h1 style={{ fontSize: '28px' }}>{isEditing ? `Sửa Đơn ${editingOrder.order_code}` : 'Lập Đơn Đặt Hàng'}</h1>
          <p style={{ color: '#94a3b8', fontSize: '14px' }}>
            {isEditing
              ? 'Chỉ sửa được đơn chưa gửi sang MISA. Lưu xong đơn sẽ về trạng thái "Chờ đồng bộ".'
              : 'Tạo đơn đặt hàng mới kết nối trực tiếp khách hàng, nhân viên & kho của AMIS.'}
          </p>
        </div>
      </div>

      {error && (
        <div className="glass-panel" style={{ padding: '16px', background: 'rgba(239, 68, 68, 0.1)', borderColor: 'rgba(239, 68, 68, 0.2)', color: '#f87171', marginBottom: '24px' }}>
          {error}
        </div>
      )}

      <form onSubmit={handleSubmit}>
        <div className="grid-cols-2" style={{ marginBottom: '24px' }}>
          {/* Column 1: Order Metadata & Employee */}
          <div className="glass-panel" style={{ padding: '24px', display: 'flex', flexDirection: 'column', gap: '16px' }}>
            <h3 style={{ fontSize: '16px', borderBottom: '1px solid rgba(255,255,255,0.05)', paddingBottom: '10px' }}>Thông tin đơn hàng</h3>
            
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '16px' }}>
              <div className="form-group" style={{ marginBottom: 0 }}>
                <label className="form-label">Số đơn đặt hàng</label>
                <input 
                  type="text" 
                  className="form-control" 
                  value={orderCode} 
                  onChange={(e) => setOrderCode(e.target.value)} 
                  required 
                />
              </div>

              <div className="form-group" style={{ marginBottom: 0 }}>
                <label className="form-label">Ngày đơn hàng</label>
                <input 
                  type="date" 
                  className="form-control" 
                  value={orderDate} 
                  onChange={(e) => setOrderDate(e.target.value)} 
                  required 
                />
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '16px' }}>
              <div className="form-group" style={{ marginBottom: 0 }}>
                <label className="form-label">Hạn giao hàng</label>
                <input 
                  type="date" 
                  className="form-control" 
                  value={deliveryDate} 
                  onChange={(e) => setDeliveryDate(e.target.value)} 
                />
              </div>

              <div className="form-group" style={{ marginBottom: 0 }}>
                <label className="form-label">Nhân viên bán hàng</label>
                <select 
                  className="form-control form-select" 
                  value={selectedEmployeeId} 
                  onChange={(e) => setSelectedEmployeeId(e.target.value)}
                >
                  <option value="">-- Chọn nhân viên --</option>
                  {employees.map(e => (
                    <option key={e.account_object_id} value={e.account_object_id}>
                      {e.account_object_name} ({e.account_object_code})
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="form-group" style={{ marginBottom: 0 }}>
              <label className="form-label">Người nhận hàng</label>
              <input 
                type="text" 
                className="form-control" 
                placeholder="Tên người nhận hàng"
                value={receiver} 
                onChange={(e) => setReceiver(e.target.value)} 
              />
            </div>

            <div className="form-group" style={{ marginBottom: 0 }}>
              <label className="form-label">Diễn giải</label>
              <input 
                type="text" 
                className="form-control" 
                placeholder="Nhập nội dung diễn giải..."
                value={journalMemo} 
                onChange={(e) => setJournalMemo(e.target.value)} 
              />
            </div>
          </div>

          {/* Column 2: Customer & Payment Terms */}
          <div className="glass-panel" style={{ padding: '24px', display: 'flex', flexDirection: 'column', gap: '16px' }}>
            <h3 style={{ fontSize: '16px', borderBottom: '1px solid rgba(255,255,255,0.05)', paddingBottom: '10px' }}>Khách hàng & Thanh toán</h3>
            
            <div className="form-group" style={{ marginBottom: 0 }}>
              <label className="form-label">Chọn khách hàng</label>
              <select 
                className="form-control form-select" 
                value={selectedCustomerId} 
                onChange={(e) => setSelectedCustomerId(e.target.value)}
                required
              >
                <option value="">-- Chọn khách hàng --</option>
                {customers.map(c => (
                  <option key={c.account_object_id} value={c.account_object_id}>
                    {c.account_object_code} - {c.account_object_name}
                  </option>
                ))}
              </select>
            </div>

            {selectedCustomerId && (
              <div 
                style={{ 
                  background: 'rgba(255,255,255,0.02)', 
                  border: '1px solid rgba(255,255,255,0.04)',
                  borderRadius: '12px',
                  padding: '12px 16px',
                  fontSize: '13px',
                  color: '#94a3b8',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '4px'
                }}
              >
                <div><strong>Tên khách hàng:</strong> {selectedCustomerInfo?.account_object_name}</div>
                <div><strong>MST:</strong> {selectedCustomerInfo?.company_tax_code || 'Chưa cung cấp'}</div>
                <div><strong>Địa chỉ:</strong> {selectedCustomerInfo?.address || 'Chưa cung cấp'}</div>
              </div>
            )}

            <div style={{ display: 'grid', gridTemplateColumns: '1.5fr 1fr', gap: '16px', marginTop: 'auto' }}>
              <div className="form-group" style={{ marginBottom: 0 }}>
                <label className="form-label">Điều khoản thanh toán</label>
                <select 
                  className="form-control form-select" 
                  value={selectedPaymentTermId} 
                  onChange={(e) => handlePaymentTermChange(e.target.value)}
                >
                  <option value="">-- Chọn điều khoản --</option>
                  {paymentTerms.map(p => (
                    <option key={p.payment_term_id} value={p.payment_term_id}>
                      {p.payment_term_name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="form-group" style={{ marginBottom: 0 }}>
                <label className="form-label">Số ngày được nợ</label>
                <input 
                  type="number" 
                  min="0"
                  className="form-control" 
                  value={dueDay} 
                  onChange={(e) => setDueDay(Number(e.target.value))} 
                />
              </div>
            </div>
          </div>
        </div>

        {/* Order Items Table */}
        <div className="glass-panel" style={{ padding: '24px', marginBottom: '24px' }}>
          <h3 style={{ fontSize: '16px', marginBottom: '16px' }}>Danh sách sản phẩm</h3>
          
          <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
            {orderItems.map((item, index) => {
              const itemInfo = getItemDetails(item.item_id);
              const stock = getStockStatus(item);
              const isLowStock = stock.exceeds;
              const selectedWh = warehouses.find(w => w.stock_id === item.stock_id);
              
              return (
                <div 
                  key={index} 
                  style={{ 
                    display: 'flex', 
                    gap: '16px', 
                    alignItems: 'flex-start',
                    background: 'rgba(255,255,255,0.01)',
                    padding: '16px',
                    borderRadius: '12px',
                    border: '1px solid rgba(255,255,255,0.03)',
                    flexWrap: 'wrap'
                  }}
                >
                  {/* Select Item */}
                  <div className="form-group" style={{ flex: '3 1 200px', marginBottom: 0 }}>
                    <label className="form-label">Sản phẩm</label>
                    <select 
                      className="form-control form-select"
                      value={item.item_id}
                      onChange={(e) => handleItemChange(index, 'item_id', e.target.value)}
                      required
                    >
                      <option value="">-- Chọn sản phẩm --</option>
                      {inventory.map(inv => (
                        <option key={inv.inventory_item_id} value={inv.inventory_item_id}>
                          {inv.inventory_item_code} - {inv.inventory_item_name}
                        </option>
                      ))}
                    </select>
                    {item.item_id && (
                      <span style={{ fontSize: '11px', color: '#64748b', marginTop: '4px', display: 'block' }}>
                        DVT: <strong>{itemInfo.unit_name}</strong> | Tồn {selectedWh ? `kho ${selectedWh.stock_code}` : 'tất cả kho'}: <strong style={{ color: (stock.available || 0) <= 0 ? '#ef4444' : '#10b981' }}>{stock.available || 0}</strong>
                        {selectedWh && stock.available !== itemInfo.quantity_balance && (
                          <> (tổng: {itemInfo.quantity_balance || 0})</>
                        )}
                      </span>
                    )}
                  </div>

                  {/* Select Warehouse (Kho) */}
                  <div className="form-group" style={{ flex: '2 1 140px', marginBottom: 0 }}>
                    <label className="form-label">Kho xuất hàng</label>
                    <select 
                      className="form-control form-select"
                      value={item.stock_id}
                      onChange={(e) => handleItemChange(index, 'stock_id', e.target.value)}
                      required
                    >
                      <option value="">-- Chọn kho --</option>
                      {warehouses.map(w => (
                        <option key={w.stock_id} value={w.stock_id}>
                          {w.stock_code} - {w.stock_name}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Quantity */}
                  <div className="form-group" style={{ flex: '1 1 80px', marginBottom: 0 }}>
                    <label className="form-label">Số lượng</label>
                    <input 
                      type="number" 
                      min="1" 
                      className="form-control"
                      value={item.quantity}
                      onChange={(e) => handleItemChange(index, 'quantity', Number(e.target.value))}
                      required
                    />
                    {isLowStock && (
                      <span style={{ display: 'flex', alignItems: 'center', gap: '4px', fontSize: '10px', color: '#f59e0b', marginTop: '4px' }}>
                        <AlertTriangle size={12} /> Vượt tồn kho ({stock.requested}/{stock.available})
                      </span>
                    )}
                  </div>

                  {/* Price */}
                  <div className="form-group" style={{ flex: '1.5 1 120px', marginBottom: 0 }}>
                    <label className="form-label">Đơn giá</label>
                    <input 
                      type="number" 
                      min="0"
                      className="form-control"
                      value={item.price}
                      onChange={(e) => handleItemChange(index, 'price', Number(e.target.value))}
                      required
                    />
                  </div>

                  {/* Discount Type */}
                  <div className="form-group" style={{ flex: '1.2 1 100px', marginBottom: 0 }}>
                    <label className="form-label">Chiết khấu</label>
                    <select 
                      className="form-control form-select"
                      value={item.discount_type}
                      onChange={(e) => handleItemChange(index, 'discount_type', e.target.value)}
                    >
                      <option value="none">Không</option>
                      <option value="percent">% tỷ lệ</option>
                      <option value="amount">Số tiền</option>
                    </select>
                  </div>

                  {/* Discount Value */}
                  {item.discount_type !== 'none' && (
                    <div className="form-group" style={{ flex: '1.5 1 100px', marginBottom: 0 }}>
                      <label className="form-label">
                        {item.discount_type === 'percent' ? 'Tỉ lệ (%)' : 'Số tiền (đ)'}
                      </label>
                      <input 
                        type="number" 
                        min="0"
                        className="form-control"
                        value={item.discount_value}
                        onChange={(e) => handleItemChange(index, 'discount_value', Number(e.target.value))}
                      />
                    </div>
                  )}

                  {/* Line total display */}
                  <div style={{ flex: '1.5 1 120px', textAlign: 'right', display: 'flex', flexDirection: 'column', gap: '8px', alignSelf: 'center' }}>
                    <span style={{ fontSize: '12px', color: '#64748b' }}>Thành tiền</span>
                    <span style={{ fontSize: '15px', fontWeight: 600 }}>
                      {formatCurrency(calculateLineTotal(item))}
                    </span>
                  </div>

                  {/* Action delete */}
                  {orderItems.length > 1 && (
                    <button 
                      type="button" 
                      className="btn btn-secondary btn-icon" 
                      onClick={() => handleRemoveItem(index)}
                      style={{ alignSelf: 'center', marginTop: '16px', color: '#ef4444', borderColor: 'rgba(239, 68, 68, 0.1)' }}
                    >
                      <Trash size={16} />
                    </button>
                  )}
                </div>
              );
            })}
          </div>

          <button 
            type="button" 
            className="btn btn-secondary btn-sm" 
            onClick={handleAddItem}
            style={{ marginTop: '16px', display: 'flex', gap: '6px' }}
          >
            <Plus size={16} /> Thêm dòng hàng
          </button>
        </div>

        {/* Sync panel & Submit */}
        <div 
          className="glass-panel" 
          style={{ 
            padding: '24px', 
            display: 'flex', 
            justifyContent: 'space-between', 
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: '24px'
          }}
        >
          {/* Immediate sync checkbox */}
          <label style={{ display: 'flex', alignItems: 'center', gap: '10px', cursor: 'pointer' }}>
            <input 
              type="checkbox" 
              style={{ width: '18px', height: '18px', cursor: 'pointer' }}
              checked={syncImmediately}
              onChange={(e) => setSyncImmediately(e.target.checked)}
            />
            <div>
              <span style={{ fontSize: '14px', fontWeight: 600 }}>Tự động đồng bộ ngay sang MISA AMIS</span>
              <p style={{ fontSize: '12px', color: '#64748b', marginTop: '2px' }}>Đơn hàng sẽ được gửi trực tiếp sang hệ thống Kế toán sau khi lưu.</p>
            </div>
          </label>

          {/* Sum details & submits */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '32px', flexWrap: 'wrap' }}>
            <div style={{ textAlign: 'right' }}>
              <div style={{ fontSize: '13px', color: '#64748b' }}>
                Tổng chưa CK: {formatCurrency(orderItems.reduce((sum, item) => sum + (item.quantity * item.price), 0))}
              </div>
              <div style={{ fontSize: '13px', color: '#ef4444', marginTop: '2px' }}>
                Tổng chiết khấu: -{formatCurrency(calculateTotalDiscount())}
              </div>
              <div style={{ fontSize: '18px', fontWeight: 700, color: '#10b981', marginTop: '4px' }}>
                Thành tiền: {formatCurrency(calculateTotal())}
              </div>
            </div>

            <button 
              type="submit" 
              className="btn btn-primary" 
              disabled={submitting} 
              style={{ minWidth: '160px', height: '48px' }}
            >
              {submitting ? (
                <div className="loader" style={{ width: '18px', height: '18px' }}></div>
              ) : syncImmediately ? (
                <>
                  <Send size={18} />
                  Lưu & Đồng bộ
                </>
              ) : (
                <>
                  <FileText size={18} />
                  {isEditing ? 'Lưu thay đổi' : 'Lưu đơn hàng'}
                </>
              )}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}

export default CreateOrder;
