import { Fragment, useEffect, useState } from 'react';
import { RefreshCw, Upload, Wand2, Link2, Ban, Undo2, QrCode, Plus, Trash, Star, Pencil, Search } from 'lucide-react';

import { apiFetch } from '../api';
import { formatCurrency, formatDate, PAYMENT_STATUS, TXN_STATUS, readJson } from '../format';
import PaymentQrModal from '../components/PaymentQrModal';
import StatementImport from '../components/StatementImport';
import MatchModal from '../components/MatchModal';

const TABS = [
  ['orders', 'Đối chiếu đơn hàng'],
  ['statement', 'Sổ phụ ngân hàng'],
  ['accounts', 'Tài khoản nhận tiền']
];

const postJson = (path, body) =>
  apiFetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body || {})
  }).then(readJson);

/** Load `path` whenever `reloadKey` changes; returns [data, meta, loading, error]. */
function useApiList(path, reloadKey) {
  const [state, setState] = useState({ data: [], meta: null, loading: true, error: '' });
  useEffect(() => {
    let active = true;
    apiFetch(path)
      .then(readJson)
      .then((res) => {
        if (!active) return;
        setState(res.success
          ? { data: res.data, meta: res.meta || null, loading: false, error: '' }
          : { data: [], meta: null, loading: false, error: res.error || 'Lỗi tải dữ liệu.' });
      })
      .catch(() => active && setState({ data: [], meta: null, loading: false, error: 'Lỗi kết nối với backend.' }));
    return () => { active = false; };
  }, [path, reloadKey]);
  return [state.data, state.meta, state.loading, state.error];
}

const ErrorBox = ({ message }) => message ? (
  <div className="glass-panel" style={{ padding: '12px 16px', background: 'rgba(239, 68, 68, 0.1)', borderColor: 'rgba(239, 68, 68, 0.2)', color: '#f87171', marginBottom: '16px' }}>
    {message}
  </div>
) : null;

const Loader = () => (
  <div style={{ display: 'flex', justifyContent: 'center', padding: '48px 0' }}><div className="loader"></div></div>
);

// ---------------------------------------------------------------------------
// Tab 1: payment status of orders

function OrdersReconciliation({ reloadKey }) {
  const [orders, , loading, error] = useApiList('/reconciliation/orders', reloadKey);
  const [filter, setFilter] = useState('open');
  const [query, setQuery] = useState('');
  const [expanded, setExpanded] = useState(null);
  const [qrOrder, setQrOrder] = useState(null);

  const active = orders.filter((o) => !o.cancelled);
  const count = (status) => active.filter((o) => o.payment_status === status).length;
  const receivable = active.reduce((s, o) => s + o.remaining_amount, 0);

  const visible = orders
    .filter((o) => {
      if (filter === 'all') return true;
      if (filter === 'cancelled') return o.cancelled;
      if (o.cancelled) return false;
      if (filter === 'open') return o.payment_status === 'unpaid' || o.payment_status === 'partial';
      return o.payment_status === filter;
    })
    .filter((o) => {
      const q = query.trim().toLowerCase();
      return !q || [o.order_code, o.customer_name, o.customer_code].some((v) => String(v || '').toLowerCase().includes(q));
    });

  if (loading) return <Loader />;

  return (
    <>
      <ErrorBox message={error} />
      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: '16px' }}>
        <span className="stat-chip">Chưa thanh toán <strong>{count('unpaid')}</strong></span>
        <span className="stat-chip">TT một phần <strong>{count('partial')}</strong></span>
        <span className="stat-chip">Đã thanh toán <strong>{count('paid')}</strong></span>
        <span className="stat-chip">Thanh toán thừa <strong>{count('overpaid')}</strong></span>
        <span className="stat-chip">Còn phải thu <strong>{formatCurrency(receivable)}</strong></span>
      </div>

      <div className="glass-panel" style={{ padding: '16px 24px', marginBottom: '16px', display: 'flex', gap: '16px', alignItems: 'center' }}>
        <div style={{ flex: 1, position: 'relative' }}>
          <Search size={16} style={{ position: 'absolute', left: '14px', top: '50%', transform: 'translateY(-50%)', color: '#64748b' }} />
          <input className="form-control" style={{ paddingLeft: '40px', marginBottom: 0 }} placeholder="Tìm mã đơn hoặc khách hàng..." value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
        <select className="form-control form-select" style={{ width: '220px', marginBottom: 0 }} value={filter} onChange={(e) => setFilter(e.target.value)}>
          <option value="open">Chưa thu đủ</option>
          <option value="unpaid">Chưa thanh toán</option>
          <option value="partial">TT một phần</option>
          <option value="paid">Đã thanh toán</option>
          <option value="overpaid">Thanh toán thừa</option>
          <option value="cancelled">Đơn đã huỷ</option>
          <option value="all">Tất cả</option>
        </select>
      </div>

      <div className="glass-panel" style={{ padding: '24px' }}>
        {visible.length === 0 ? (
          <p className="text-muted" style={{ textAlign: 'center', padding: '32px 0', fontSize: '14px' }}>Không có đơn hàng nào.</p>
        ) : (
          <div className="table-wrapper">
            <table className="custom-table">
              <thead>
                <tr>
                  <th>Mã đơn</th><th>Khách hàng</th><th>Ngày</th>
                  <th style={{ textAlign: 'right' }}>Tổng tiền</th><th style={{ textAlign: 'right' }}>Đã thu</th><th style={{ textAlign: 'right' }}>Còn phải thu</th>
                  <th>Trạng thái</th><th style={{ textAlign: 'right' }}>Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((o) => (
                  <Fragment key={o.id}>
                    <tr style={{ cursor: o.payments.length ? 'pointer' : 'default' }} onClick={() => o.payments.length && setExpanded(expanded === o.id ? null : o.id)}>
                      <td style={{ fontWeight: 600 }}>{o.order_code}</td>
                      <td>{o.customer_name}</td>
                      <td>{formatDate(o.order_date)}</td>
                      <td style={{ textAlign: 'right' }}>{formatCurrency(o.total_amount)}</td>
                      <td style={{ textAlign: 'right', color: o.paid_amount > 0 ? '#10b981' : undefined }}>{formatCurrency(o.paid_amount)}</td>
                      <td style={{ textAlign: 'right', fontWeight: 600 }}>{formatCurrency(o.remaining_amount)}</td>
                      <td>
                        {o.cancelled
                          ? <span className="badge badge-danger">Đã huỷ{o.paid_amount > 0 ? ' (đã thu tiền)' : ''}</span>
                          : <span className={`badge ${PAYMENT_STATUS[o.payment_status].badge}`}>{PAYMENT_STATUS[o.payment_status].label}</span>}
                      </td>
                      <td style={{ textAlign: 'right' }}>
                        {!o.cancelled && o.remaining_amount > 0 && (
                          <button className="btn btn-secondary btn-sm" onClick={(e) => { e.stopPropagation(); setQrOrder(o); }}>
                            <QrCode size={14} /> QR
                          </button>
                        )}
                      </td>
                    </tr>
                    {expanded === o.id && (
                      <tr>
                        <td colSpan="8" style={{ background: 'rgba(255,255,255,0.01)' }}>
                          <ul style={{ listStyle: 'none', margin: 0, padding: 0, fontSize: '13px', display: 'grid', gap: '4px' }}>
                            {o.payments.map((p) => (
                              <li key={`${p.transaction_id}-${p.amount}`}>
                                {formatDate(p.txn_date)} — <strong>{formatCurrency(p.amount)}</strong> · {p.bank_account_label} ·{' '}
                                <span className="text-muted">{p.match_type === 'manual' ? 'ghép tay' : 'tự động'} · {p.description}</span>
                              </li>
                            ))}
                          </ul>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {qrOrder && <PaymentQrModal order={qrOrder} onClose={() => setQrOrder(null)} />}
    </>
  );
}

// ---------------------------------------------------------------------------
// Tab 2: bank statement lines

function StatementTab({ accounts, reloadKey, onChanged }) {
  const [accountId, setAccountId] = useState('');
  const [status, setStatus] = useState('unmatched');
  const [query, setQuery] = useState('');
  const params = new URLSearchParams({ status });
  if (accountId) params.set('bank_account_id', accountId);
  const [transactions, meta, loading, error] = useApiList(`/bank-transactions?${params}`, reloadKey);
  const [batches] = useApiList(`/statement-batches${accountId ? `?bank_account_id=${accountId}` : ''}`, reloadKey);
  const [importFor, setImportFor] = useState(null);
  const [matching, setMatching] = useState(null);
  const [busyId, setBusyId] = useState(null);
  const [showBatches, setShowBatches] = useState(false);

  const act = async (id, action, body, confirmText) => {
    if (confirmText && !window.confirm(confirmText)) return;
    setBusyId(id);
    try {
      const res = await postJson(`/bank-transactions/${id}/${action}`, body);
      if (!res.success) alert(res.error);
      onChanged();
    } finally {
      setBusyId(null);
    }
  };

  const ignore = (t) => {
    const reason = window.prompt('Lý do dòng này không phải thanh toán đơn hàng (ví dụ: lãi tiền gửi, chuyển nội bộ, hoàn tiền):');
    if (reason === null) return;
    if (!reason.trim()) {
      alert('Cần nhập lý do.');
      return;
    }
    act(t.id, 'ignore', { reason: reason.trim() });
  };

  const autoMatch = async () => {
    const res = await postJson('/reconciliation/auto-match', accountId ? { bank_account_id: accountId } : {});
    alert(res.success ? `Đã tự động ghép ${res.data.matched} giao dịch.` : res.error);
    onChanged();
  };

  const startImport = () => {
    const account = accounts.find((a) => a.id === accountId) || (accounts.length === 1 ? accounts[0] : null);
    if (!account) {
      alert(accounts.length === 0 ? 'Thêm tài khoản nhận tiền trước khi nhập sổ phụ.' : 'Chọn tài khoản ngân hàng cần nhập sổ phụ.');
      return;
    }
    setImportFor(account);
  };

  const deleteBatch = async (batch) => {
    if (!window.confirm(`Xoá lần nhập "${batch.file_name}" (${batch.imported} giao dịch)? Các dòng của lần nhập này sẽ bị xoá khỏi sổ phụ.`)) return;
    const res = await apiFetch(`/statement-batches/${batch.id}`, { method: 'DELETE' }).then(readJson);
    if (!res.success) alert(res.error);
    onChanged();
  };

  const visible = transactions.filter((t) => {
    const q = query.trim().toLowerCase();
    return !q || [t.description, t.reference, String(t.amount), ...t.allocations.map((a) => a.order_code)].some((v) => String(v || '').toLowerCase().includes(q));
  });
  const counts = meta?.counts || {};

  return (
    <>
      <ErrorBox message={error} />
      <div className="glass-panel" style={{ padding: '16px 24px', marginBottom: '16px', display: 'flex', gap: '12px', alignItems: 'center', flexWrap: 'wrap' }}>
        <select className="form-control form-select" style={{ width: '260px', marginBottom: 0 }} value={accountId} onChange={(e) => setAccountId(e.target.value)}>
          <option value="">Tất cả tài khoản</option>
          {accounts.map((a) => <option key={a.id} value={a.id}>{a.bank_name} - {a.account_number}</option>)}
        </select>
        <select className="form-control form-select" style={{ width: '220px', marginBottom: 0 }} value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="unmatched">Chưa đối chiếu ({counts.unmatched || 0})</option>
          <option value="matched">Đã ghép ({counts.matched || 0})</option>
          <option value="ignored">Không phải TT đơn ({counts.ignored || 0})</option>
          <option value="all">Tất cả</option>
        </select>
        <div style={{ flex: 1, minWidth: '180px', position: 'relative' }}>
          <Search size={16} style={{ position: 'absolute', left: '14px', top: '50%', transform: 'translateY(-50%)', color: '#64748b' }} />
          <input className="form-control" style={{ paddingLeft: '40px', marginBottom: 0 }} placeholder="Tìm nội dung, số tiền, mã đơn..." value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
        <button className="btn btn-secondary btn-sm" onClick={autoMatch} title="Ghép lại các dòng chưa đối chiếu theo mã đơn trong nội dung">
          <Wand2 size={14} /> Đối chiếu tự động
        </button>
        <button className="btn btn-primary btn-sm" onClick={startImport}>
          <Upload size={14} /> Nhập sổ phụ
        </button>
      </div>

      <div className="glass-panel" style={{ padding: '24px', marginBottom: '16px' }}>
        {loading ? <Loader /> : visible.length === 0 ? (
          <p className="text-muted" style={{ textAlign: 'center', padding: '32px 0', fontSize: '14px' }}>Không có giao dịch nào.</p>
        ) : (
          <div className="table-wrapper">
            <table className="custom-table" style={{ fontSize: '13px' }}>
              <thead>
                <tr>
                  <th>Ngày</th>{!accountId && <th>Tài khoản</th>}<th style={{ textAlign: 'right' }}>Số tiền</th>
                  <th>Nội dung</th><th>Đối chiếu</th><th style={{ textAlign: 'right' }}>Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((t) => (
                  <tr key={t.id}>
                    <td style={{ whiteSpace: 'nowrap' }}>{formatDate(t.txn_date)}</td>
                    {!accountId && <td className="text-muted">{t.bank_account_label}</td>}
                    <td style={{ textAlign: 'right', fontWeight: 600, color: '#10b981', whiteSpace: 'nowrap' }}>{formatCurrency(t.amount)}</td>
                    <td style={{ maxWidth: '360px' }}>
                      {t.description}
                      {t.reference && <div className="text-muted">Ref: {t.reference}</div>}
                    </td>
                    <td>
                      <span className={`badge ${TXN_STATUS[t.status].badge}`}>{TXN_STATUS[t.status].label}</span>
                      {t.status === 'matched' && (
                        <div style={{ marginTop: '4px' }}>
                          {t.allocations.map((a) => (
                            <div key={a.order_id}>
                              <strong>{a.order_code}</strong> {t.allocations.length > 1 && formatCurrency(a.amount)}
                            </div>
                          ))}
                          <span className="text-muted">{t.match_type === 'manual' ? 'Ghép tay' : 'Tự động'}{t.match_note ? ` · ${t.match_note}` : ''}</span>
                        </div>
                      )}
                      {t.status === 'ignored' && <div className="text-muted" style={{ marginTop: '4px' }}>{t.ignore_reason}</div>}
                      {t.status === 'unmatched' && t.suggestions.length > 0 && (
                        <div className="text-muted" style={{ marginTop: '4px' }}>Gợi ý: {t.suggestions.map((s) => s.order_code).join(', ')}</div>
                      )}
                    </td>
                    <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                      {t.status === 'unmatched' && (
                        <>
                          <button className="btn btn-primary btn-sm" disabled={busyId === t.id} onClick={() => setMatching(t)} style={{ marginRight: '6px' }}>
                            <Link2 size={14} /> Ghép tay
                          </button>
                          <button className="btn btn-secondary btn-sm" disabled={busyId === t.id} onClick={() => ignore(t)} title="Không phải thanh toán đơn hàng">
                            <Ban size={14} /> Bỏ qua
                          </button>
                        </>
                      )}
                      {t.status === 'matched' && (
                        <button className="btn btn-secondary btn-sm" disabled={busyId === t.id}
                          onClick={() => act(t.id, 'unmatch', null, 'Huỷ ghép giao dịch này? Các đơn liên quan sẽ quay về trạng thái chưa thu tiền tương ứng.')}>
                          <Undo2 size={14} /> Huỷ ghép
                        </button>
                      )}
                      {t.status === 'ignored' && (
                        <button className="btn btn-secondary btn-sm" disabled={busyId === t.id} onClick={() => act(t.id, 'unignore')}>
                          <Undo2 size={14} /> Khôi phục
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

      <div className="glass-panel" style={{ padding: '16px 24px' }}>
        <button className="btn btn-secondary btn-sm" onClick={() => setShowBatches(!showBatches)}>
          Lịch sử nhập sổ phụ ({batches.length})
        </button>
        {showBatches && (
          <div className="table-wrapper" style={{ marginTop: '12px' }}>
            <table className="custom-table" style={{ fontSize: '13px' }}>
              <thead><tr><th>Thời gian</th><th>Tài khoản</th><th>File</th><th>Nhập</th><th>Trùng</th><th>Tự ghép</th><th></th></tr></thead>
              <tbody>
                {batches.map((b) => (
                  <tr key={b.id}>
                    <td>{new Date(b.imported_at).toLocaleString('vi-VN')}</td>
                    <td>{b.bank_account_label}</td>
                    <td>{b.file_name}</td>
                    <td>{b.imported}</td>
                    <td>{b.duplicates}</td>
                    <td>{b.auto_matched}</td>
                    <td style={{ textAlign: 'right' }}>
                      <button className="btn btn-secondary btn-icon" style={{ padding: '6px', color: '#ef4444' }} title="Xoá lần nhập này" onClick={() => deleteBatch(b)}>
                        <Trash size={14} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {importFor && <StatementImport account={importFor} onClose={() => setImportFor(null)} onImported={onChanged} />}
      {matching && <MatchModal transaction={matching} onClose={() => setMatching(null)} onDone={() => { setMatching(null); onChanged(); }} />}
    </>
  );
}

// ---------------------------------------------------------------------------
// Tab 3: receiving bank accounts

const EMPTY_ACCOUNT = { bank_bin: '', bank_name: '', bank_code: '', account_number: '', account_name: '', note: '', is_default: false };

function AccountsTab({ accounts, loading, onChanged }) {
  const [banks] = useApiList('/banks', 0);
  const [form, setForm] = useState(null); // null = closed, else { id?, ...fields }
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const pickBank = (bin) => {
    const bank = banks.find((b) => b.bin === bin);
    setForm((f) => ({ ...f, bank_bin: bin, bank_name: bank ? bank.name : f.bank_name, bank_code: bank ? bank.code : f.bank_code }));
  };

  const save = async (e) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    const { id, ...body } = form;
    try {
      const res = await apiFetch(id ? `/bank-accounts/${id}` : '/bank-accounts', {
        method: id ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...body, bank_code: body.bank_code || undefined, note: body.note || undefined })
      }).then(readJson);
      if (res.success) {
        setForm(null);
        onChanged();
      } else {
        setError(res.error);
      }
    } catch {
      setError('Lỗi kết nối với backend.');
    } finally {
      setSaving(false);
    }
  };

  const setDefault = async (a) => {
    const { id, bank_bin, bank_name, bank_code, account_number, account_name, note } = a;
    const res = await apiFetch(`/bank-accounts/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ bank_bin, bank_name, bank_code: bank_code || undefined, account_number, account_name, note: note || undefined, is_default: true })
    }).then(readJson);
    if (!res.success) alert(res.error);
    onChanged();
  };

  const remove = async (a) => {
    if (!window.confirm(`Xoá tài khoản ${a.bank_name} - ${a.account_number}?`)) return;
    const res = await apiFetch(`/bank-accounts/${a.id}`, { method: 'DELETE' }).then(readJson);
    if (!res.success) alert(res.error);
    onChanged();
  };

  const knownBin = form && banks.some((b) => b.bin === form.bank_bin);

  return (
    <>
      <div className="glass-panel" style={{ padding: '24px', marginBottom: '16px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
          <h3 style={{ fontSize: '16px' }}>Tài khoản nhận tiền (dùng để tạo QR và nhập sổ phụ)</h3>
          <button className="btn btn-primary btn-sm" onClick={() => { setError(''); setForm({ ...EMPTY_ACCOUNT }); }}>
            <Plus size={14} /> Thêm tài khoản
          </button>
        </div>
        {loading ? <Loader /> : accounts.length === 0 ? (
          <p className="text-muted" style={{ fontSize: '14px' }}>Chưa có tài khoản nào.</p>
        ) : (
          <table className="custom-table" style={{ fontSize: '14px' }}>
            <thead><tr><th>Ngân hàng</th><th>Số tài khoản</th><th>Chủ tài khoản</th><th>Số dòng sổ phụ</th><th></th></tr></thead>
            <tbody>
              {accounts.map((a) => (
                <tr key={a.id}>
                  <td>
                    {a.bank_name} <span className="text-muted">(BIN {a.bank_bin})</span>
                    {a.is_default && <span className="badge badge-success" style={{ marginLeft: '8px' }}>Mặc định</span>}
                  </td>
                  <td style={{ fontFamily: 'monospace' }}>{a.account_number}</td>
                  <td>{a.account_name}</td>
                  <td>{a.transaction_count}</td>
                  <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                    {!a.is_default && (
                      <button className="btn btn-secondary btn-icon" style={{ padding: '6px', marginRight: '6px' }} title="Đặt làm mặc định cho QR" onClick={() => setDefault(a)}>
                        <Star size={14} />
                      </button>
                    )}
                    <button className="btn btn-secondary btn-icon" style={{ padding: '6px', marginRight: '6px' }} title="Sửa" onClick={() => { setError(''); setForm({ ...EMPTY_ACCOUNT, ...a, bank_code: a.bank_code || '', note: a.note || '' }); }}>
                      <Pencil size={14} />
                    </button>
                    <button className="btn btn-secondary btn-icon" style={{ padding: '6px', color: '#ef4444' }} title="Xoá" onClick={() => remove(a)}>
                      <Trash size={14} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {form && (
        <form className="glass-panel" style={{ padding: '24px' }} onSubmit={save}>
          <h3 style={{ fontSize: '16px', marginBottom: '16px' }}>{form.id ? 'Sửa tài khoản' : 'Thêm tài khoản'}</h3>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '16px' }}>
            <div className="form-group">
              <label className="form-label">Ngân hàng</label>
              <select className="form-control form-select" value={knownBin ? form.bank_bin : (form.bank_bin || form.bank_name ? 'other' : '')} onChange={(e) => pickBank(e.target.value === 'other' ? '' : e.target.value)} required={!form.bank_bin}>
                <option value="">-- Chọn ngân hàng --</option>
                {banks.map((b) => <option key={b.bin} value={b.bin}>{b.name} ({b.code})</option>)}
                <option value="other">Ngân hàng khác (nhập BIN)</option>
              </select>
            </div>
            <div className="form-group">
              <label className="form-label">Mã BIN (NAPAS, 6 số)</label>
              <input className="form-control" value={form.bank_bin} onChange={(e) => setForm({ ...form, bank_bin: e.target.value.trim() })} pattern="\d{6}" required />
            </div>
            <div className="form-group">
              <label className="form-label">Tên ngân hàng</label>
              <input className="form-control" value={form.bank_name} onChange={(e) => setForm({ ...form, bank_name: e.target.value })} required maxLength={100} />
            </div>
            <div className="form-group">
              <label className="form-label">Số tài khoản</label>
              <input className="form-control" value={form.account_number} onChange={(e) => setForm({ ...form, account_number: e.target.value.trim() })} pattern="[A-Za-z0-9]{1,19}" required />
            </div>
            <div className="form-group">
              <label className="form-label">Tên chủ tài khoản</label>
              <input className="form-control" value={form.account_name} onChange={(e) => setForm({ ...form, account_name: e.target.value })} required maxLength={100} />
            </div>
            <div className="form-group">
              <label className="form-label">Ghi chú</label>
              <input className="form-control" value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} maxLength={200} />
            </div>
          </div>
          <label style={{ fontSize: '14px', display: 'flex', gap: '8px', alignItems: 'center', marginBottom: '16px' }}>
            <input type="checkbox" checked={form.is_default} onChange={(e) => setForm({ ...form, is_default: e.target.checked })} /> Dùng mặc định khi tạo QR
          </label>
          {error && <p style={{ color: '#f87171', fontSize: '14px', marginBottom: '12px' }}>{error}</p>}
          <div style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setForm(null)}>Huỷ</button>
            <button type="submit" className="btn btn-primary btn-sm" disabled={saving}>Lưu</button>
          </div>
        </form>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------

function Payments() {
  const [tab, setTab] = useState('orders');
  const [reloadKey, setReloadKey] = useState(0);
  const refresh = () => setReloadKey((k) => k + 1);
  const [accounts, , accountsLoading] = useApiList('/bank-accounts', reloadKey);

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '24px' }}>
        <div>
          <h1 style={{ fontSize: '32px', marginBottom: '4px' }}>Thanh Toán & Đối Chiếu</h1>
          <p style={{ color: '#94a3b8' }}>Tạo QR chuyển khoản theo đơn hàng, nhập sổ phụ ngân hàng và đối chiếu đơn đã thu tiền.</p>
        </div>
        <button className="btn btn-secondary" onClick={refresh} style={{ display: 'flex', gap: '8px' }}>
          <RefreshCw size={16} /> Làm mới
        </button>
      </div>

      <div className="tab-bar">
        {TABS.map(([id, label]) => (
          <button key={id} className={`btn btn-secondary btn-sm ${tab === id ? 'active' : ''}`} onClick={() => setTab(id)}>{label}</button>
        ))}
      </div>

      {tab === 'orders' && <OrdersReconciliation reloadKey={reloadKey} />}
      {tab === 'statement' && <StatementTab accounts={accounts} reloadKey={reloadKey} onChanged={refresh} />}
      {tab === 'accounts' && <AccountsTab accounts={accounts} loading={accountsLoading} onChanged={refresh} />}
    </div>
  );
}

export default Payments;
