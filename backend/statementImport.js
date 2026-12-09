// Bank statement (sổ phụ) import from Excel (.xlsx/.xls) or CSV.
// Every bank exports a different layout, so the header row and the columns are
// detected heuristically and can be overridden by the user (column mapping).
import crypto from 'crypto';
import * as XLSX from 'xlsx';

export const MAX_STATEMENT_ROWS = 20000;
const HEADER_SCAN_ROWS = 40;

/** Lowercase, strip Vietnamese diacritics, collapse whitespace. */
export function normalizeText(value) {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

// Header keywords per field (already diacritic-free, lowercase). Order matters:
// the first field whose pattern matches a header cell claims it.
const HEADER_PATTERNS = [
  ['balance', /(so du|balance)/],
  // Before credit/debit: "Ref No." / "Transaction No" must not be read as "Nợ" (debit).
  ['reference', /(tham chieu|ma giao dich|ma gd|so but toan|so ct|so chung tu|reference|\bref\b|transaction no|trans no|so gd)/],
  ['credit', /(ghi co|so tien co|tien vao|phat sinh co|credit|\bco\b)/],
  ['debit', /(ghi no|so tien no|tien ra|phat sinh no|debit|\bno\b)/],
  ['date', /(ngay|date|thoi gian)/],
  ['description', /(noi dung|dien giai|mo ta|description|remark|detail|narrative|chi tiet)/],
  ['amount', /(so tien|amount)/]
];

export const MAPPING_FIELDS = ['date', 'credit', 'debit', 'amount', 'description', 'reference'];

/** Read the first sheet of a workbook as a 2D array of raw cell values. */
export function readSheetRows(buffer) {
  let workbook;
  try {
    workbook = XLSX.read(buffer, { type: 'buffer', cellDates: false, raw: false, dense: true });
  } catch (error) {
    throw new Error(`Không đọc được file sổ phụ: ${error.message}`);
  }
  const sheetName = workbook.SheetNames[0];
  if (!sheetName) throw new Error('File không có sheet nào.');
  const rows = XLSX.utils.sheet_to_json(workbook.Sheets[sheetName], { header: 1, raw: true, defval: '', blankrows: true });
  if (rows.length > MAX_STATEMENT_ROWS) {
    throw new Error(`File có ${rows.length} dòng, vượt giới hạn ${MAX_STATEMENT_ROWS} dòng mỗi lần nhập.`);
  }
  return { sheetName, rows };
}

/** Find the header row and suggest which column holds each field. */
export function detectMapping(rows) {
  let best = null;
  const limit = Math.min(rows.length, HEADER_SCAN_ROWS);
  for (let r = 0; r < limit; r++) {
    const mapping = {};
    (rows[r] || []).forEach((cell, c) => {
      const text = normalizeText(cell);
      if (!text || text.length > 60) return;
      for (const [field, pattern] of HEADER_PATTERNS) {
        if (pattern.test(text)) {
          if (mapping[field] === undefined) mapping[field] = c;
          break;
        }
      }
    });
    const hasMoney = mapping.credit !== undefined || mapping.amount !== undefined;
    const score = Object.keys(mapping).length + (hasMoney ? 2 : 0) + (mapping.date !== undefined ? 1 : 0);
    if (hasMoney && mapping.date !== undefined && (!best || score > best.score)) {
      best = { score, headerRow: r, mapping };
    }
  }
  if (!best) return { header_row: null, mapping: {} };
  const mapping = {};
  for (const field of MAPPING_FIELDS) {
    mapping[field] = best.mapping[field] ?? null;
  }
  return { header_row: best.headerRow, mapping };
}

/** Parse "1.500.000", "1,500,000.00", "1.500.000,50", "+2,000", "(300)" or a number. */
export function parseAmount(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  let s = String(value ?? '').trim();
  if (!s) return null;
  let negative = false;
  if (/^\(.*\)$/.test(s)) { negative = true; s = s.slice(1, -1); }
  s = s.replace(/[^\d.,-]/g, '');
  if (s.startsWith('-')) { negative = !negative; s = s.slice(1); }
  s = s.replace(/-/g, '');
  if (!/\d/.test(s)) return null;

  const lastDot = s.lastIndexOf('.');
  const lastComma = s.lastIndexOf(',');
  if (lastDot >= 0 && lastComma >= 0) {
    const decimalSep = lastDot > lastComma ? '.' : ',';
    const thousandSep = decimalSep === '.' ? ',' : '.';
    s = s.split(thousandSep).join('').replace(decimalSep, '.');
  } else {
    const sep = lastDot >= 0 ? '.' : lastComma >= 0 ? ',' : null;
    if (sep) {
      const parts = s.split(sep);
      const thousands = parts.length > 2 || parts[parts.length - 1].length === 3;
      s = thousands ? parts.join('') : parts.join('.');
    }
  }
  const n = Number(s);
  if (!Number.isFinite(n)) return null;
  return Math.round((negative ? -n : n) * 100) / 100;
}

const pad = (n) => String(n).padStart(2, '0');

/** Parse an Excel serial date, dd/mm/yyyy[ hh:mm[:ss]], dd-mm-yy or yyyy-mm-dd into YYYY-MM-DD. */
export function parseDate(value) {
  if (typeof value === 'number' && value > 20000 && value < 80000) {
    const d = XLSX.SSF.parse_date_code(value);
    if (d) return `${d.y}-${pad(d.m)}-${pad(d.d)}`;
  }
  const s = String(value ?? '').trim();
  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  let y, mo, d;
  if (m) {
    [, y, mo, d] = m;
  } else {
    m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})/);
    if (!m) return null;
    [, d, mo, y] = m;
    if (y.length === 2) y = `20${y}`;
  }
  const yi = Number(y), mi = Number(mo), di = Number(d);
  const date = new Date(Date.UTC(yi, mi - 1, di));
  if (date.getUTCFullYear() !== yi || date.getUTCMonth() !== mi - 1 || date.getUTCDate() !== di) return null;
  return `${yi}-${pad(mi)}-${pad(di)}`;
}

const cell = (row, col) => (col === null || col === undefined ? '' : row[col]);

/**
 * Turn sheet rows into incoming transactions (credits only).
 * Returns { transactions, stats } where stats counts skipped rows.
 */
export function extractTransactions(rows, headerRow, mapping) {
  if (headerRow === null || headerRow === undefined) {
    throw new Error('Chưa xác định được dòng tiêu đề của sổ phụ. Hãy chọn cột thủ công.');
  }
  if (mapping.date === null || mapping.date === undefined) throw new Error('Chưa chọn cột Ngày giao dịch.');
  if ((mapping.credit ?? null) === null && (mapping.amount ?? null) === null) {
    throw new Error('Chưa chọn cột Số tiền ghi có (hoặc cột Số tiền).');
  }

  const transactions = [];
  const stats = { rows: 0, debit: 0, invalid: 0 };
  for (let r = headerRow + 1; r < rows.length; r++) {
    const row = rows[r] || [];
    if (row.every(v => String(v ?? '').trim() === '')) continue;
    stats.rows++;

    const date = parseDate(cell(row, mapping.date));
    let amount = null;
    if ((mapping.credit ?? null) !== null) {
      amount = parseAmount(cell(row, mapping.credit));
    } else {
      amount = parseAmount(cell(row, mapping.amount));
    }
    if (!date || amount === null || amount === 0) {
      // A debit-only row (money out) is expected; anything else is a footer/total/blank row.
      const debit = (mapping.debit ?? null) !== null ? parseAmount(cell(row, mapping.debit)) : null;
      if (date && debit) stats.debit++;
      else stats.invalid++;
      continue;
    }
    if (amount < 0) { stats.debit++; continue; }

    transactions.push({
      row_number: r + 1,
      txn_date: date,
      amount,
      description: String(cell(row, mapping.description) ?? '').trim().slice(0, 1000),
      reference: String(cell(row, mapping.reference) ?? '').trim().slice(0, 100)
    });
  }
  return { transactions, stats };
}

/**
 * Stable de-duplication keys so re-importing the same (or an overlapping) statement
 * does not create duplicates. Identical rows inside one file get an occurrence index.
 */
export function assignDedupeKeys(bankAccountId, transactions) {
  const seen = new Map();
  return transactions.map(t => {
    const base = t.reference
      ? `${bankAccountId}|ref|${t.reference}|${t.amount}`
      : `${bankAccountId}|${t.txn_date}|${t.amount}|${normalizeText(t.description)}`;
    const n = (seen.get(base) || 0) + 1;
    seen.set(base, n);
    const dedupe_key = crypto.createHash('sha256').update(`${base}#${n}`).digest('hex').slice(0, 32);
    return { ...t, dedupe_key };
  });
}

/** Cell values as display strings, for the mapping preview in the UI. */
export function previewRows(rows, count = 40) {
  return rows.slice(0, count).map(row => (row || []).map(v => String(v ?? '').slice(0, 120)));
}
