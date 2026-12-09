import { useEffect, useState } from 'react';
import { X, Download, Copy, Printer } from 'lucide-react';

import { apiFetch } from '../api';
import Modal from './Modal';
import { formatCurrency, readJson } from '../format';

/**
 * VietQR for one order: scanning it in a banking app pre-fills the receiving
 * account, the amount (remaining balance by default) and the order code as content.
 */
function PaymentQrModal({ order, onClose }) {
  const [accounts, setAccounts] = useState([]);
  const [accountId, setAccountId] = useState('');
  const [amountInput, setAmountInput] = useState('');
  const [request, setRequest] = useState({ accountId: '', amount: '' });
  const [qr, setQr] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  // Receiving accounts (once)
  useEffect(() => {
    let active = true;
    apiFetch('/bank-accounts')
      .then(readJson)
      .then((res) => {
        if (!active) return;
        if (res.success) setAccounts(res.data);
      })
      .catch(() => {});
    return () => { active = false; };
  }, []);

  // QR for the current account / amount
  useEffect(() => {
    let active = true;
    const params = new URLSearchParams();
    if (request.accountId) params.set('bank_account_id', request.accountId);
    if (request.amount) params.set('amount', request.amount);
    apiFetch(`/orders/${order.id}/payment-qr?${params}`)
      .then(readJson)
      .then((res) => {
        if (!active) return;
        if (res.success) {
          setQr(res.data);
          setError('');
          setAccountId(res.data.bank_account_id);
          setAmountInput((current) => current || String(res.data.amount));
        } else {
          setQr(null);
          setError(res.error || 'Không tạo được mã QR.');
        }
      })
      .catch(() => active && setError('Lỗi kết nối với backend.'))
      .finally(() => active && setLoading(false));
    return () => { active = false; };
  }, [order.id, request]);

  const applyAmount = () => {
    const value = Number(amountInput);
    if (!Number.isFinite(value) || value <= 0) {
      alert('Số tiền phải lớn hơn 0.');
      return;
    }
    setRequest({ accountId, amount: String(Math.round(value)) });
  };

  const handleAccountChange = (id) => {
    setAccountId(id);
    setRequest((r) => ({ ...r, accountId: id }));
  };

  const copy = async (text) => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      window.prompt('Sao chép nội dung:', text);
    }
  };

  const printQr = () => {
    if (!qr) return;
    const win = window.open('', '_blank', 'width=480,height=640');
    if (!win) return;
    const doc = win.document;
    doc.title = `QR ${qr.order_code}`;
    const wrap = doc.createElement('div');
    wrap.style.cssText = 'font-family:sans-serif;text-align:center;padding:16px';
    const img = doc.createElement('img');
    img.src = qr.qr_data_url;
    img.style.width = '300px';
    wrap.appendChild(img);
    [
      `${qr.bank_name} - ${qr.account_number}`,
      qr.account_name,
      `Số tiền: ${formatCurrency(qr.amount)}`,
      `Nội dung: ${qr.content}`
    ].forEach((line) => {
      const p = doc.createElement('p');
      p.textContent = line;
      p.style.margin = '6px 0';
      wrap.appendChild(p);
    });
    doc.body.appendChild(wrap);
    img.onload = () => win.print();
  };

  return (
    <Modal onClose={onClose}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
          <h3 style={{ fontSize: '18px' }}>QR thanh toán đơn {order.order_code}</h3>
          <button className="btn btn-secondary btn-icon" onClick={onClose} title="Đóng" style={{ padding: '6px' }}>
            <X size={16} />
          </button>
        </div>

        {loading ? (
          <div style={{ display: 'flex', justifyContent: 'center', padding: '40px 0' }}><div className="loader"></div></div>
        ) : (
          <>
            {accounts.length > 0 && (
              <div style={{ display: 'grid', gridTemplateColumns: '1.4fr 1fr', gap: '12px', marginBottom: '16px' }}>
                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label className="form-label">Tài khoản nhận tiền</label>
                  <select className="form-control form-select" value={accountId} onChange={(e) => handleAccountChange(e.target.value)}>
                    {accounts.map((a) => (
                      <option key={a.id} value={a.id}>{a.bank_name} - {a.account_number}</option>
                    ))}
                  </select>
                </div>
                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label className="form-label">Số tiền (VND)</label>
                  <div style={{ display: 'flex', gap: '6px' }}>
                    <input
                      type="number"
                      min="1"
                      className="form-control"
                      value={amountInput}
                      onChange={(e) => setAmountInput(e.target.value)}
                      onKeyDown={(e) => e.key === 'Enter' && applyAmount()}
                    />
                    <button className="btn btn-secondary btn-sm" onClick={applyAmount}>Áp dụng</button>
                  </div>
                </div>
              </div>
            )}

            {error && (
              <div style={{ padding: '12px', borderRadius: '8px', background: 'rgba(239, 68, 68, 0.1)', color: '#f87171', marginBottom: '16px', fontSize: '14px' }}>
                {error}
              </div>
            )}

            {qr && (
              <div style={{ display: 'flex', gap: '20px', alignItems: 'center', flexWrap: 'wrap' }}>
                <img src={qr.qr_data_url} alt={`VietQR ${qr.order_code}`} style={{ width: '220px', height: '220px', borderRadius: '12px', background: '#fff' }} />
                <div style={{ flex: 1, minWidth: '200px', fontSize: '14px', display: 'grid', gap: '8px' }}>
                  <div><span className="text-muted">Ngân hàng</span><div>{qr.bank_name}</div></div>
                  <div><span className="text-muted">Số tài khoản</span><div style={{ fontFamily: 'monospace' }}>{qr.account_number}</div></div>
                  <div><span className="text-muted">Chủ tài khoản</span><div>{qr.account_name}</div></div>
                  <div><span className="text-muted">Số tiền</span><div style={{ fontWeight: 700, color: '#10b981' }}>{formatCurrency(qr.amount)}</div></div>
                  <div>
                    <span className="text-muted">Nội dung chuyển khoản</span>
                    <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
                      <strong style={{ fontFamily: 'monospace' }}>{qr.content}</strong>
                      <button className="btn btn-secondary btn-icon" style={{ padding: '4px' }} title="Sao chép" onClick={() => copy(qr.content)}>
                        <Copy size={12} />
                      </button>
                    </div>
                  </div>
                  {qr.paid_amount > 0 && (
                    <div className="text-muted">
                      Đã thanh toán {formatCurrency(qr.paid_amount)} / {formatCurrency(qr.total_amount)}
                    </div>
                  )}
                </div>
              </div>
            )}

            {qr && (
              <div style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end', marginTop: '20px' }}>
                <a className="btn btn-secondary btn-sm" href={qr.qr_data_url} download={`QR-${qr.order_code}.png`}>
                  <Download size={14} /> Tải ảnh QR
                </a>
                <button className="btn btn-secondary btn-sm" onClick={printQr}>
                  <Printer size={14} /> In
                </button>
              </div>
            )}
          </>
        )}
    </Modal>
  );
}

export default PaymentQrModal;
