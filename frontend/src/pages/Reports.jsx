import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { RefreshCw, Download, Table2, BarChart3 } from 'lucide-react';

import { apiFetch } from '../api';
import { formatCurrency, readJson } from '../format';

// ---------------------------------------------------------------------------
// Date ranges

const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

function presetRange(preset) {
  const now = new Date();
  const y = now.getFullYear();
  const m = now.getMonth();
  switch (preset) {
    case 'this-month': return { from: ymd(new Date(y, m, 1)), to: ymd(new Date(y, m + 1, 0)) };
    case 'last-month': return { from: ymd(new Date(y, m - 1, 1)), to: ymd(new Date(y, m, 0)) };
    case 'this-quarter': {
      const q = Math.floor(m / 3) * 3;
      return { from: ymd(new Date(y, q, 1)), to: ymd(new Date(y, q + 3, 0)) };
    }
    case 'this-year': return { from: `${y}-01-01`, to: `${y}-12-31` };
    default: return { from: '', to: '' }; // all
  }
}

const PRESETS = [
  ['this-month', 'Tháng này'],
  ['last-month', 'Tháng trước'],
  ['this-quarter', 'Quý này'],
  ['this-year', 'Năm nay'],
  ['all', 'Tất cả']
];

// ---------------------------------------------------------------------------
// Number formatting

const numberVi = (n, digits = 0) => new Intl.NumberFormat('vi-VN', { maximumFractionDigits: digits }).format(n);

/** Short money for axis ticks: 1,5 tỷ / 250 tr / 80 N */
function compactMoney(n) {
  const abs = Math.abs(n);
  if (abs >= 1e9) return `${numberVi(n / 1e9, 1)} tỷ`;
  if (abs >= 1e6) return `${numberVi(n / 1e6, 1)} tr`;
  if (abs >= 1e3) return `${numberVi(n / 1e3, 0)} N`;
  return numberVi(n);
}

/** Round the axis max up to 1/2/2.5/5 × 10^k and return evenly spaced ticks. */
function niceTicks(max, count = 4) {
  if (max <= 0) return [0];
  const rough = max / count;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map(f => f * power).find(s => s >= rough);
  const ticks = [];
  for (let v = 0; v <= max + step * 0.001; v += step) ticks.push(v);
  if (ticks[ticks.length - 1] < max) ticks.push(ticks[ticks.length - 1] + step);
  return ticks;
}

// ---------------------------------------------------------------------------
// Data loading

function useSalesReport(range, reloadKey) {
  const [state, setState] = useState({ data: null, loading: true, error: '' });
  useEffect(() => {
    let active = true;
    const params = new URLSearchParams();
    if (range.from) params.set('from', range.from);
    if (range.to) params.set('to', range.to);
    apiFetch(`/reports/sales?${params}`)
      .then(readJson)
      .then((res) => {
        if (!active) return;
        setState(res.success
          ? { data: res.data, loading: false, error: '' }
          : { data: null, loading: false, error: res.error || 'Lỗi tải báo cáo.' });
      })
      .catch(() => active && setState({ data: null, loading: false, error: 'Lỗi kết nối với backend.' }));
    return () => { active = false; };
  }, [range.from, range.to, reloadKey]);
  return state;
}

function useElementWidth() {
  const ref = useRef(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    setWidth(el.clientWidth);
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return [ref, width];
}

// ---------------------------------------------------------------------------
// Pieces

function Kpi({ title, value, note }) {
  return (
    <div className="glass-panel card-stat report-kpi">
      <span className="stat-title">{title}</span>
      <span className="stat-value">{value}</span>
      {note && <span className="text-muted">{note}</span>}
    </div>
  );
}

/** Share of revenue already collected (matched bank payments). */
function CollectionMeter({ summary }) {
  const share = summary.revenue > 0 ? Math.min(1, summary.paid / summary.revenue) : 0;
  return (
    <div className="glass-panel report-card">
      <div className="report-card-head">
        <h3>Thu tiền</h3>
        <span className="text-muted">Theo sổ phụ đã đối chiếu</span>
      </div>
      <div
        className="report-meter"
        role="meter"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(share * 100)}
        aria-label={`Đã thu ${numberVi(share * 100, 1)}% doanh số`}
      >
        <div className="report-meter-fill" style={{ width: `${share * 100}%` }} />
      </div>
      <div className="report-meter-legend">
        <span><i className="swatch swatch-paid" /> Đã thu <strong>{formatCurrency(summary.paid)}</strong> ({numberVi(share * 100, 1)}%)</span>
        <span><i className="swatch swatch-track" /> Còn phải thu <strong>{formatCurrency(summary.receivable)}</strong></span>
      </div>
    </div>
  );
}

const CHART_HEIGHT = 260;
const MARGIN = { top: 12, right: 8, bottom: 28, left: 64 };

/** Revenue per day/month. One series: the title names it, no legend. */
function RevenueChart({ timeline, granularity }) {
  const [wrapRef, width] = useElementWidth();
  const [hover, setHover] = useState(null);
  const [showTable, setShowTable] = useState(false);

  const plotW = Math.max(0, width - MARGIN.left - MARGIN.right);
  const plotH = CHART_HEIGHT - MARGIN.top - MARGIN.bottom;
  const ticks = niceTicks(Math.max(0, ...timeline.map(t => t.revenue)));
  const yMax = ticks[ticks.length - 1] || 1;
  const band = timeline.length ? plotW / timeline.length : 0;
  const barW = Math.max(2, Math.min(24, band - 2)); // <=24px, 2px air between neighbours
  const y = (v) => MARGIN.top + plotH - (v / yMax) * plotH;
  // Show at most ~10 x labels so they never collide.
  const labelEvery = Math.max(1, Math.ceil(timeline.length / Math.max(1, Math.floor(plotW / 72))));
  const shortLabel = (t) => (granularity === 'day' ? t.label.slice(0, 5) : t.label);

  const barPath = (x, top, w, h) => {
    const r = Math.min(4, w / 2, h);
    const bottom = top + h;
    return `M${x},${bottom} V${top + r} Q${x},${top} ${x + r},${top} H${x + w - r} Q${x + w},${top} ${x + w},${top + r} V${bottom} Z`;
  };

  const hovered = hover !== null ? timeline[hover] : null;
  // Above the bar top, or below it when the bar is too tall to leave room (never over the title).
  const TOOLTIP_ROOM = 100;
  const tooltipBelow = hovered ? y(hovered.revenue) < TOOLTIP_ROOM : false;

  return (
    <div className="glass-panel report-card">
      <div className="report-card-head">
        <h3>Doanh số theo {granularity === 'day' ? 'ngày' : 'tháng'}</h3>
        <button className="btn btn-secondary btn-sm" onClick={() => setShowTable(v => !v)}>
          {showTable ? <><BarChart3 size={14} /> Xem biểu đồ</> : <><Table2 size={14} /> Xem bảng</>}
        </button>
      </div>

      {showTable ? (
        <div className="table-wrapper report-table-scroll">
          <table className="custom-table compact">
            <thead><tr><th>{granularity === 'day' ? 'Ngày' : 'Tháng'}</th><th className="num">Số đơn</th><th className="num">Doanh số</th><th className="num">Đã thu</th></tr></thead>
            <tbody>
              {timeline.map(t => (
                <tr key={t.period}><td>{t.label}</td><td className="num">{t.order_count}</td><td className="num">{formatCurrency(t.revenue)}</td><td className="num">{formatCurrency(t.paid)}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div ref={wrapRef} className="report-chart" onMouseLeave={() => setHover(null)}>
          {width > 0 && (
            <svg width={width} height={CHART_HEIGHT} role="img" aria-label="Biểu đồ cột doanh số theo thời gian; bấm Xem bảng để đọc số liệu">
              {ticks.map(t => (
                <g key={t}>
                  <line x1={MARGIN.left} x2={width - MARGIN.right} y1={y(t)} y2={y(t)} className={t === 0 ? 'axis-base' : 'axis-grid'} />
                  <text x={MARGIN.left - 8} y={y(t)} dy="0.32em" textAnchor="end" className="axis-label">{compactMoney(t)}</text>
                </g>
              ))}
              {timeline.map((t, i) => {
                const cx = MARGIN.left + band * i + band / 2;
                const h = Math.max(0, y(0) - y(t.revenue));
                return (
                  <g key={t.period}>
                    {h > 0 && (
                      <path d={barPath(cx - barW / 2, y(t.revenue), barW, h)} className={`bar${hover === i ? ' bar-hover' : ''}`} />
                    )}
                    {i % labelEvery === 0 && (
                      <text x={cx} y={CHART_HEIGHT - 8} textAnchor="middle" className="axis-label">{shortLabel(t)}</text>
                    )}
                    {/* Hit target: the whole band, taller than the bar */}
                    <rect
                      x={MARGIN.left + band * i} y={MARGIN.top} width={band} height={plotH}
                      fill="transparent" onMouseEnter={() => setHover(i)}
                    />
                  </g>
                );
              })}
            </svg>
          )}
          {hovered && (
            <div
              className={`report-tooltip${tooltipBelow ? ' below' : ''}`}
              style={{
                left: Math.min(Math.max(MARGIN.left + band * hover + band / 2, 90), width - 90),
                top: tooltipBelow ? y(hovered.revenue) + 12 : y(hovered.revenue) - 8
              }}
            >
              <div className="report-tooltip-title">{hovered.label}</div>
              <div><span>Doanh số</span><strong>{formatCurrency(hovered.revenue)}</strong></div>
              <div><span>Số đơn</span><strong>{hovered.order_count}</strong></div>
              <div><span>Đã thu</span><strong>{formatCurrency(hovered.paid)}</strong></div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

const BREAKDOWNS = {
  customers: {
    label: 'Khách hàng',
    key: (r) => r.customer_id || r.customer_name,
    columns: [
      ['Khách hàng', (r) => <><div>{r.customer_name}</div><div className="text-muted">{r.customer_code}</div></>],
      ['Số đơn', (r) => r.order_count, 'num'],
      ['Còn phải thu', (r) => formatCurrency(r.receivable), 'num']
    ]
  },
  products: {
    label: 'Sản phẩm',
    key: (r) => r.item_id || r.item_code || r.item_name,
    columns: [
      ['Sản phẩm', (r) => <><div>{r.item_name}</div><div className="text-muted">{r.item_code}</div></>],
      ['Số lượng', (r) => `${numberVi(r.quantity, 2)} ${r.unit_name || ''}`.trim(), 'num'],
      ['Số đơn', (r) => r.order_count, 'num']
    ]
  },
  employees: {
    label: 'Nhân viên',
    key: (r) => r.employee_id || '__none__',
    columns: [
      ['Nhân viên', (r) => <><div>{r.employee_name}</div><div className="text-muted">{r.employee_code}</div></>],
      ['Số đơn', (r) => r.order_count, 'num']
    ]
  }
};
const BREAKDOWN_LIMIT = 15;

/** Ranked table with an inline bar (share of the top row) in the revenue column. */
function Breakdown({ report }) {
  const [tab, setTab] = useState('customers');
  const [showAll, setShowAll] = useState(false);
  const def = BREAKDOWNS[tab];
  const rows = report[tab];
  const visible = showAll ? rows : rows.slice(0, BREAKDOWN_LIMIT);
  const top = Math.max(1, ...rows.map(r => r.revenue));
  const total = report.summary.revenue || 1;

  return (
    <div className="glass-panel report-card">
      <div className="report-card-head">
        <h3>Doanh số theo {def.label.toLowerCase()}</h3>
        <div className="tab-bar" style={{ marginBottom: 0 }}>
          {Object.entries(BREAKDOWNS).map(([key, d]) => (
            <button key={key} className={`btn btn-secondary btn-sm${tab === key ? ' active' : ''}`}
              onClick={() => { setTab(key); setShowAll(false); }}>
              {d.label}
            </button>
          ))}
        </div>
      </div>
      {rows.length === 0 ? (
        <p className="text-muted" style={{ padding: '16px 0' }}>Không có dữ liệu trong khoảng thời gian này.</p>
      ) : (
        <div className="table-wrapper">
          <table className="custom-table compact">
            <thead>
              <tr>
                <th style={{ width: '40px' }}>#</th>
                {def.columns.map(([title, , cls]) => <th key={title} className={cls}>{title}</th>)}
                <th style={{ width: '38%' }}>Doanh số</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((r, i) => (
                <tr key={def.key(r)}>
                  <td className="text-muted">{i + 1}</td>
                  {def.columns.map(([title, render, cls]) => <td key={title} className={cls}>{render(r)}</td>)}
                  <td>
                    <div className="rank-cell">
                      <div className="rank-track"><div className="rank-bar" style={{ width: `${(r.revenue / top) * 100}%` }} /></div>
                      <span className="rank-value">{formatCurrency(r.revenue)}</span>
                      <span className="text-muted rank-share">{numberVi((r.revenue / total) * 100, 1)}%</span>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {rows.length > BREAKDOWN_LIMIT && (
            <button className="btn btn-secondary btn-sm" style={{ marginTop: '12px' }} onClick={() => setShowAll(v => !v)}>
              {showAll ? 'Thu gọn' : `Xem tất cả ${rows.length} dòng`}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Page

export default function Reports() {
  const [preset, setPreset] = useState('this-month');
  const [range, setRange] = useState(() => presetRange('this-month'));
  const [reloadKey, setReloadKey] = useState(0);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState('');
  const { data: report, loading, error } = useSalesReport(range, reloadKey);

  const choosePreset = (key) => {
    setPreset(key);
    setRange(presetRange(key));
  };
  const setBound = (field, value) => {
    setPreset('custom');
    setRange(r => ({ ...r, [field]: value }));
  };

  const exportExcel = async () => {
    setExporting(true);
    setExportError('');
    try {
      const params = new URLSearchParams();
      if (range.from) params.set('from', range.from);
      if (range.to) params.set('to', range.to);
      const res = await apiFetch(`/reports/sales/export?${params}`);
      if (!res.ok) {
        const body = await readJson(res);
        throw new Error(body.error || `HTTP ${res.status}`);
      }
      const name = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') || '')?.[1] || 'bao-cao-ban-hang.xlsx';
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement('a');
      a.href = url;
      a.download = name;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setExportError(`Xuất Excel thất bại: ${err.message}`);
    } finally {
      setExporting(false);
    }
  };

  const s = report?.summary;
  const rangeInvalid = range.from && range.to && range.from > range.to;

  return (
    <div className="animate-fade-in report-page">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '24px', gap: '16px', flexWrap: 'wrap' }}>
        <div>
          <h1 style={{ fontSize: '32px', marginBottom: '4px' }}>Báo cáo bán hàng</h1>
          <p style={{ color: '#94a3b8' }}>Doanh số sau chiết khấu, không tính đơn đã huỷ. Đã thu lấy từ sổ phụ đã đối chiếu.</p>
        </div>
        <div style={{ display: 'flex', gap: '8px' }}>
          <button className="btn btn-secondary" onClick={() => setReloadKey(k => k + 1)}><RefreshCw size={16} /> Làm mới</button>
          <button className="btn btn-primary" onClick={exportExcel} disabled={exporting || !report || rangeInvalid}>
            <Download size={16} /> {exporting ? 'Đang xuất...' : 'Xuất Excel'}
          </button>
        </div>
      </div>

      {/* Filters: one row above the charts */}
      <div className="report-filters">
        <div className="tab-bar" style={{ marginBottom: 0 }}>
          {PRESETS.map(([key, label]) => (
            <button key={key} className={`btn btn-secondary btn-sm${preset === key ? ' active' : ''}`} onClick={() => choosePreset(key)}>
              {label}
            </button>
          ))}
        </div>
        <label className="report-date">
          Từ <input type="date" className="form-control" value={range.from} max={range.to || undefined} onChange={e => setBound('from', e.target.value)} />
        </label>
        <label className="report-date">
          Đến <input type="date" className="form-control" value={range.to} min={range.from || undefined} onChange={e => setBound('to', e.target.value)} />
        </label>
      </div>

      {(error || exportError || rangeInvalid) && (
        <div className="glass-panel" style={{ padding: '12px 16px', background: 'rgba(239, 68, 68, 0.1)', borderColor: 'rgba(239, 68, 68, 0.2)', color: '#f87171', marginBottom: '16px' }}>
          {rangeInvalid ? 'Ngày bắt đầu phải trước ngày kết thúc.' : (exportError || error)}
        </div>
      )}

      {loading && !report ? (
        <div style={{ display: 'flex', justifyContent: 'center', padding: '48px 0' }}><div className="loader"></div></div>
      ) : report && (
        <div className="report-grid" style={{ opacity: loading ? 0.6 : 1 }}>
          <div className="report-kpis">
            <Kpi title="Doanh số" value={formatCurrency(s.revenue)}
              note={s.discount > 0 ? `Chiết khấu ${formatCurrency(s.discount)}` : null} />
            <Kpi title="Số đơn hàng" value={numberVi(s.order_count)}
              note={s.cancelled_count > 0 ? `${s.cancelled_count} đơn đã huỷ (không tính)` : `${s.customer_count} khách hàng`} />
            <Kpi title="Giá trị đơn trung bình" value={formatCurrency(s.avg_order_value)} />
            <Kpi title="Còn phải thu" value={formatCurrency(s.receivable)}
              note={`${s.synced_count}/${s.order_count} đơn đã đồng bộ MISA`} />
          </div>

          {s.order_count === 0 ? (
            <div className="glass-panel report-card">
              <p className="text-muted" style={{ fontSize: '14px' }}>Không có đơn hàng nào trong khoảng thời gian này.</p>
            </div>
          ) : (
            <>
              <CollectionMeter summary={s} />
              <RevenueChart timeline={report.timeline} granularity={report.granularity} />
              <Breakdown report={report} />
            </>
          )}
        </div>
      )}
    </div>
  );
}
