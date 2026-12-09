import { useEffect, useMemo, useState } from 'react';
import { X, Search, Link2 } from 'lucide-react';

import { apiFetch } from '../api';
import Modal from './Modal';
import { formatCurrency, formatDate, PAYMENT_STATUS, readJson } from '../format';

const round2 = (n) => Math.round(n * 100) / 100;

/**
 * Manually match one bank statement line with one or more orders.
 * The allocated amounts must add up to the transaction amount.
 */
function MatchModal({ transaction, onClose, onDone }) {
  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [showPaid, setShowPaid] = useState(false);
  const [allocations, setAllocations] = useState({}); // order_id -> amount string
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    apiFetch('/reconciliation/orders')
      .then(readJson)
      .then((res) => {
        if (!active) return;
        if (res.success) setOrders(res.data.filter((o) => !o.cancelled));
        else setError(res.error);
      })
      .catch(() => active && setError('Lỗi kết nối với backend.'))
      .finally(() => active && setLoading(false));
    return () => { active = false; };
  }, []);

  const suggestedIds = useMemo(() => new Set((transaction.suggestions || []).map((s) => s.order_id)), [transaction]);
  const allocated = round2(Object.values(allocations).reduce((s, v) => s + (Number(v) || 0), 0));
  const difference = round2(transaction.amount - allocated);

  const visibleOrders = orders
    .filter((o) => showPaid || o.payment_status === 'unpaid' || o.payment_status === 'partial' || suggestedIds.has(o.id) || allocations[o.id] !== undefined)
    .filter((o) => {
      const q = query.trim().toLowerCase();
      if (!q) return true;
      return [o.order_code, o.customer_name, o.customer_code, String(o.total_amount)].some((v) => String(v || '').toLowerCase().includes(q));
    })
    .sort((a, b) => Number(suggestedIds.has(b.id)) - Number(suggestedIds.has(a.id)));

  const toggle = (order) => {
    setAllocations((current) => {
      const next = { ...current };
      if (next[order.id] !== undefined) {
        delete next[order.id];
        return next;
      }
      const left = round2(transaction.amount - Object.values(next).reduce((s, v) => s + (Number(v) || 0), 0));
      const proposed = order.remaining_amount > 0 ? Math.min(order.remaining_amount, left) : left;
      next[order.id] = String(Math.max(0, proposed));
      return next;
    });
  };

  const handleSave = async () => {
    const list = Object.entries(allocations).map(([order_id, amount]) => ({ order_id, amount: Number(amount) }));
    if (list.length === 0) {
      setError('Chọn ít nhất một đơn hàng.');
      return;
    }
    if (list.some((a) => !(a.amount > 0))) {
      setError('Số tiền phân bổ cho mỗi đơn phải lớn hơn 0.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const res = await apiFetch(`/bank-transactions/${transaction.id}/match`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ allocations: list, note: note.trim() || undefined })
      }).then(readJson);
      if (res.success) onDone();
      else setError(res.error);
    } catch {
      setError('Lỗi kết nối với backend.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal onClose={onClose} wide>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '16px' }}>
          <div>
            <h3 style={{ fontSize: '18px' }}>Ghép giao dịch với đơn hàng</h3>
            <div style={{ fontSize: '14px', marginTop: '6px' }}>
              <strong style={{ color: '#10b981' }}>{formatCurrency(transaction.amount)}</strong>
              <span className="text-muted"> · {formatDate(transaction.txn_date)} · {transaction.bank_account_label}</span>
            </div>
            <div style={{ fontSize: '13px', color: '#cbd5e1', marginTop: '4px' }}>{transaction.description || '(không có nội dung)'}</div>
          </div>
          <button className="btn btn-secondary btn-icon" onClick={onClose} title="Đóng" style={{ padding: '6px' }}>
            <X size={16} />
          </button>
        </div>

        <div style={{ display: 'flex', gap: '12px', alignItems: 'center', marginBottom: '12px' }}>
          <div style={{ flex: 1, position: 'relative' }}>
            <Search size={16} style={{ position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)', color: '#64748b' }} />
            <input className="form-control" style={{ paddingLeft: '36px', marginBottom: 0 }} placeholder="Tìm mã đơn, khách hàng, số tiền..." value={query} onChange={(e) => setQuery(e.target.value)} />
          </div>
          <label style={{ fontSize: '13px', color: '#94a3b8', display: 'flex', gap: '6px', alignItems: 'center', whiteSpace: 'nowrap' }}>
            <input type="checkbox" checked={showPaid} onChange={(e) => setShowPaid(e.target.checked)} /> Hiện cả đơn đã thanh toán
          </label>
        </div>

        {loading ? (
          <div style={{ display: 'flex', justifyContent: 'center', padding: '24px' }}><div className="loader"></div></div>
        ) : (
          <div className="table-wrapper" style={{ maxHeight: '340px', overflowY: 'auto', marginBottom: '16px' }}>
            <table className="custom-table" style={{ fontSize: '13px' }}>
              <thead>
                <tr><th></th><th>Mã đơn</th><th>Khách hàng</th><th style={{ textAlign: 'right' }}>Tổng tiền</th><th style={{ textAlign: 'right' }}>Còn phải thu</th><th>Thanh toán</th><th style={{ width: '150px' }}>Phân bổ</th></tr>
              </thead>
              <tbody>
                {visibleOrders.length === 0 && (
                  <tr><td colSpan="7" className="text-muted" style={{ textAlign: 'center' }}>Không có đơn hàng phù hợp.</td></tr>
                )}
                {visibleOrders.map((o) => {
                  const selected = allocations[o.id] !== undefined;
                  return (
                    <tr key={o.id} style={{ background: selected ? 'rgba(99, 102, 241, 0.08)' : undefined }}>
                      <td><input type="checkbox" checked={selected} onChange={() => toggle(o)} /></td>
                      <td style={{ fontWeight: 600 }}>
                        {o.order_code}
                        {suggestedIds.has(o.id) && <span className="badge badge-success" style={{ marginLeft: '6px' }}>Gợi ý</span>}
                      </td>
                      <td>{o.customer_name}</td>
                      <td style={{ textAlign: 'right' }}>{formatCurrency(o.total_amount)}</td>
                      <td style={{ textAlign: 'right' }}>{formatCurrency(o.remaining_amount)}</td>
                      <td><span className={`badge ${PAYMENT_STATUS[o.payment_status]?.badge}`}>{PAYMENT_STATUS[o.payment_status]?.label}</span></td>
                      <td>
                        {selected && (
                          <input
                            type="number"
                            min="0"
                            className="form-control"
                            style={{ marginBottom: 0, padding: '6px 8px' }}
                            value={allocations[o.id]}
                            onChange={(e) => setAllocations((a) => ({ ...a, [o.id]: e.target.value }))}
                          />
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        <div className="form-group">
          <label className="form-label">Ghi chú (không bắt buộc)</label>
          <input className="form-control" value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} placeholder="Ví dụ: khách chuyển thiếu nội dung, xác nhận qua điện thoại" />
        </div>

        {error && <p style={{ color: '#f87171', fontSize: '14px', marginBottom: '12px' }}>{error}</p>}

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
          <span style={{ fontSize: '14px' }}>
            Đã phân bổ <strong>{formatCurrency(allocated)}</strong> / {formatCurrency(transaction.amount)}
            {difference !== 0 && (
              <span style={{ color: '#f59e0b', marginLeft: '8px' }}>
                ({difference > 0 ? 'còn thiếu' : 'vượt'} {formatCurrency(Math.abs(difference))})
              </span>
            )}
          </span>
          <div style={{ display: 'flex', gap: '8px' }}>
            <button className="btn btn-secondary btn-sm" onClick={onClose}>Huỷ</button>
            <button className="btn btn-primary btn-sm" disabled={saving || Math.abs(difference) > 1 || allocated <= 0} onClick={handleSave}>
              <Link2 size={14} /> Ghép
            </button>
          </div>
        </div>
    </Modal>
  );
}

export default MatchModal;
