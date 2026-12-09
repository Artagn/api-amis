import { useState } from 'react';
import { X, Upload, RefreshCw, FileSpreadsheet } from 'lucide-react';

import { apiFetch } from '../api';
import Modal from './Modal';
import { formatCurrency, formatDate, readJson } from '../format';

// Static file in frontend/public (regenerate with scripts/make-statement-template.mjs)
const TEMPLATE_URL = `${import.meta.env.BASE_URL}mau-so-phu-ngan-hang.xlsx`;

const FIELD_LABELS = [
  ['date', 'Ngày giao dịch', true],
  ['credit', 'Số tiền ghi có (tiền vào)', false],
  ['debit', 'Số tiền ghi nợ (tiền ra)', false],
  ['amount', 'Số tiền (1 cột, âm = tiền ra)', false],
  ['description', 'Nội dung / Diễn giải', false],
  ['reference', 'Số tham chiếu', false]
];

const columnName = (index) => {
  let name = '';
  let n = index + 1;
  while (n > 0) {
    const r = (n - 1) % 26;
    name = String.fromCharCode(65 + r) + name;
    n = Math.floor((n - 1) / 26);
  }
  return name;
};

/**
 * Bank statement import: upload Excel/CSV, check the detected header row and
 * columns (every bank exports a different layout), then import.
 */
function StatementImport({ account, onClose, onImported }) {
  const [file, setFile] = useState(null);
  const [fileBytes, setFileBytes] = useState(null);
  const [preview, setPreview] = useState(null);
  const [mapping, setMapping] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState(null);

  const post = (action, bytes, map) => {
    const params = new URLSearchParams();
    if (map) params.set('mapping', JSON.stringify(map));
    if (action === 'import' && file) params.set('file_name', file.name);
    return apiFetch(`/bank-accounts/${account.id}/statements/${action}?${params}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: bytes
    }).then(readJson);
  };

  const loadPreview = async (bytes, map) => {
    setBusy(true);
    setError('');
    try {
      const res = await post('preview', bytes, map);
      if (!res.success) {
        setError(res.error);
        setPreview(null);
        return;
      }
      setPreview(res.data);
      const m = res.data.mapping;
      setMapping({ header_row: m.header_row ?? 0, ...m.mapping });
    } catch {
      setError('Lỗi kết nối khi đọc file.');
    } finally {
      setBusy(false);
    }
  };

  const handleFile = async (e) => {
    const selected = e.target.files?.[0];
    if (!selected) return;
    if (selected.size > 10 * 1024 * 1024) {
      setError('File tối đa 10 MB.');
      return;
    }
    const bytes = await selected.arrayBuffer();
    setFile(selected);
    setFileBytes(bytes);
    setResult(null);
    loadPreview(bytes, null);
  };

  const setField = (field, value) => {
    setMapping((m) => ({ ...m, [field]: value === '' ? null : Number(value) }));
  };

  const handleImport = async () => {
    setBusy(true);
    setError('');
    try {
      const res = await post('import', fileBytes, mapping);
      if (res.success) {
        setResult(res.data);
        onImported?.();
      } else {
        setError(res.error);
      }
    } catch {
      setError('Lỗi kết nối khi nhập sổ phụ.');
    } finally {
      setBusy(false);
    }
  };

  const headerCells = preview && mapping ? preview.rows[mapping.header_row] || [] : [];
  const columnCount = preview ? Math.max(0, ...preview.rows.map((r) => r.length)) : 0;
  const columnOptions = Array.from({ length: columnCount }, (_, i) => ({
    value: i,
    label: `${columnName(i)}${headerCells[i] ? `: ${headerCells[i]}` : ''}`
  }));

  return (
    <Modal onClose={onClose} wide>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
          <div>
            <h3 style={{ fontSize: '18px' }}>Nhập sổ phụ</h3>
            <span className="text-muted">{account.bank_name} - {account.account_number} · Excel (.xlsx, .xls) hoặc CSV</span>
          </div>
          <button className="btn btn-secondary btn-icon" onClick={onClose} title="Đóng" style={{ padding: '6px' }}>
            <X size={16} />
          </button>
        </div>

        {result ? (
          <div>
            <p style={{ marginBottom: '12px' }}>Đã nhập <strong>{result.imported}</strong> giao dịch tiền vào từ {result.file_name}.</p>
            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: '20px' }}>
              <span className="stat-chip">Tự động ghép <strong>{result.auto_matched}</strong></span>
              <span className="stat-chip">Trùng (đã nhập trước đó) <strong>{result.duplicates}</strong></span>
              <span className="stat-chip">Tiền ra (bỏ qua) <strong>{result.skipped_debit}</strong></span>
              <span className="stat-chip">Dòng không hợp lệ / tổng cộng <strong>{result.skipped_invalid}</strong></span>
            </div>
            <div style={{ textAlign: 'right' }}>
              <button className="btn btn-primary btn-sm" onClick={onClose}>Xong</button>
            </div>
          </div>
        ) : (
          <>
            <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap', marginBottom: '16px' }}>
              <label className="btn btn-secondary btn-sm" style={{ cursor: 'pointer' }}>
                <Upload size={14} /> {file ? `Đổi file (${file.name})` : 'Chọn file sổ phụ'}
                <input type="file" accept=".xlsx,.xls,.csv" onChange={handleFile} style={{ display: 'none' }} />
              </label>
              <a className="btn btn-secondary btn-sm" href={TEMPLATE_URL} download="mau-so-phu-ngan-hang.xlsx">
                <FileSpreadsheet size={14} /> Tải file mẫu
              </a>
              {!file && (
                <span className="text-muted">
                  Dùng file xuất từ ngân hàng; nếu CRM không nhận đúng cột, chép dữ liệu sang file mẫu rồi nhập lại.
                </span>
              )}
            </div>

            {error && (
              <div style={{ padding: '12px', borderRadius: '8px', background: 'rgba(239, 68, 68, 0.1)', color: '#f87171', marginBottom: '16px', fontSize: '14px' }}>
                {error}
              </div>
            )}

            {busy && !preview && <div style={{ display: 'flex', justifyContent: 'center', padding: '24px' }}><div className="loader"></div></div>}

            {preview && mapping && (
              <>
                <h4 style={{ fontSize: '14px', color: '#818cf8', marginBottom: '8px' }}>Cột dữ liệu</h4>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: '12px', marginBottom: '12px' }}>
                  <div className="form-group" style={{ marginBottom: 0 }}>
                    <label className="form-label">Dòng tiêu đề</label>
                    <select className="form-control form-select" value={mapping.header_row} onChange={(e) => setField('header_row', e.target.value)}>
                      {preview.rows.map((row, i) => (
                        <option key={i} value={i}>Dòng {i + 1}: {row.filter(Boolean).slice(0, 3).join(' | ').slice(0, 50)}</option>
                      ))}
                    </select>
                  </div>
                  {FIELD_LABELS.map(([field, label, required]) => (
                    <div className="form-group" style={{ marginBottom: 0 }} key={field}>
                      <label className="form-label">{label}{required ? ' *' : ''}</label>
                      <select className="form-control form-select" value={mapping[field] ?? ''} onChange={(e) => setField(field, e.target.value)}>
                        <option value="">-- Không dùng --</option>
                        {columnOptions.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
                      </select>
                    </div>
                  ))}
                </div>
                <button className="btn btn-secondary btn-sm" disabled={busy} onClick={() => loadPreview(fileBytes, mapping)} style={{ marginBottom: '16px' }}>
                  <RefreshCw size={14} /> Áp dụng cột đã chọn
                </button>

                <h4 style={{ fontSize: '14px', color: '#818cf8', marginBottom: '8px' }}>
                  Xem trước giao dịch tiền vào
                  {preview.stats && (
                    <span className="text-muted" style={{ marginLeft: '8px' }}>
                      {preview.stats.credits} dòng tiền vào · {preview.stats.debit} dòng tiền ra · {preview.stats.invalid} dòng bỏ qua
                    </span>
                  )}
                </h4>
                {preview.parse_error ? (
                  <p style={{ color: '#f87171', fontSize: '14px', marginBottom: '16px' }}>{preview.parse_error}</p>
                ) : (
                  <div className="table-wrapper" style={{ marginBottom: '16px' }}>
                    <table className="custom-table" style={{ fontSize: '13px' }}>
                      <thead>
                        <tr><th>Dòng</th><th>Ngày</th><th style={{ textAlign: 'right' }}>Số tiền</th><th>Nội dung</th><th>Tham chiếu</th></tr>
                      </thead>
                      <tbody>
                        {preview.sample.map((t) => (
                          <tr key={t.row_number}>
                            <td>{t.row_number}</td>
                            <td>{formatDate(t.txn_date)}</td>
                            <td style={{ textAlign: 'right', fontWeight: 600 }}>{formatCurrency(t.amount)}</td>
                            <td>{t.description}</td>
                            <td className="text-muted">{t.reference}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    {preview.stats && preview.stats.credits > preview.sample.length && (
                      <p className="text-muted" style={{ marginTop: '8px' }}>… và {preview.stats.credits - preview.sample.length} dòng nữa.</p>
                    )}
                  </div>
                )}

                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
                  <button className="btn btn-secondary btn-sm" onClick={onClose}>Huỷ</button>
                  <button className="btn btn-primary btn-sm" disabled={busy || !!preview.parse_error || !preview.stats?.credits} onClick={handleImport}>
                    <Upload size={14} /> Nhập {preview.stats?.credits || 0} giao dịch
                  </button>
                </div>
              </>
            )}
          </>
        )}
    </Modal>
  );
}

export default StatementImport;
