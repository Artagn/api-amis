// Payment collection & reconciliation routes:
// bank accounts, VietQR per order, bank statement import, matching.
import crypto from 'crypto';
import express from 'express';
import QRCode from 'qrcode';
import { VIETQR_BANKS, buildVietQrPayload, sanitizeTransferContent } from './vietqr.js';
import {
  readSheetRows,
  detectMapping,
  extractTransactions,
  assignDedupeKeys,
  previewRows,
  MAPPING_FIELDS
} from './statementImport.js';
import {
  AMOUNT_TOLERANCE,
  computePaidByOrder,
  paymentSummary,
  autoMatchTransactions,
  findCandidateOrders
} from './reconcile.js';
import {
  validateBankAccountInput,
  validateMatchInput,
  validateIgnoreInput
} from './validation.js';

const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
const uploadParser = express.raw({ type: () => true, limit: MAX_UPLOAD_BYTES });

/** Parse the optional ?mapping={"header_row":3,"date":1,...} query parameter. */
function parseMappingParam(raw, HttpError) {
  if (raw === undefined || raw === '') return null;
  let m;
  try {
    m = JSON.parse(String(raw));
  } catch {
    throw new HttpError(400, 'mapping must be valid JSON.');
  }
  const isCol = (v) => v === null || v === undefined || (Number.isInteger(v) && v >= 0 && v < 500);
  if (!m || typeof m !== 'object' || !Number.isInteger(m.header_row) || m.header_row < 0) {
    throw new HttpError(400, 'mapping.header_row must be a non-negative integer.');
  }
  const mapping = {};
  for (const field of MAPPING_FIELDS) {
    if (!isCol(m[field])) throw new HttpError(400, `mapping.${field} must be a column index or null.`);
    mapping[field] = m[field] ?? null;
  }
  return { header_row: m.header_row, mapping };
}

export function registerPaymentRoutes(app, { getDb, updateDb, HttpError, sendError, conflict, addHistory }) {
  const badRequest = (res, errors) => res.status(400).json({ success: false, error: errors.join(' ') });
  const findAccount = (db, id) => {
    const account = db.bank_accounts.find(a => a.id === id);
    if (!account) throw new HttpError(404, 'Bank account not found.');
    return account;
  };
  const accountLabel = (a) => (a ? `${a.bank_name} - ${a.account_number}` : '');

  /** Transaction with order codes / account label resolved for the UI. */
  function describeTransaction(t, ordersById, accountsById) {
    const orderRef = (id) => {
      const o = ordersById.get(id);
      return o ? { order_id: id, order_code: o.order_code, customer_name: o.customer_name } : { order_id: id, order_code: '(đã xoá)' };
    };
    return {
      ...t,
      bank_account_label: accountLabel(accountsById.get(t.bank_account_id)),
      allocations: (t.allocations || []).map(a => ({ ...a, ...orderRef(a.order_id) })),
      suggestions: (t.suggested_order_ids || []).filter(id => ordersById.has(id)).map(orderRef)
    };
  }

  // ---- Banks & accounts ------------------------------------------------------

  app.get('/api/banks', (req, res) => {
    res.json({ success: true, data: VIETQR_BANKS });
  });

  app.get('/api/bank-accounts', async (req, res) => {
    try {
      const db = await getDb();
      const counts = new Map();
      for (const t of db.bank_transactions) counts.set(t.bank_account_id, (counts.get(t.bank_account_id) || 0) + 1);
      res.json({ success: true, data: db.bank_accounts.map(a => ({ ...a, transaction_count: counts.get(a.id) || 0 })) });
    } catch (error) {
      sendError(res, error);
    }
  });

  app.post('/api/bank-accounts', async (req, res) => {
    try {
      const { errors, value } = validateBankAccountInput(req.body);
      if (errors.length) return badRequest(res, errors);
      let created = null;
      await updateDb(async (db) => {
        if (db.bank_accounts.some(a => a.bank_bin === value.bank_bin && a.account_number === value.account_number)) {
          throw conflict('Tài khoản ngân hàng này đã tồn tại.', 'DUPLICATE_BANK_ACCOUNT');
        }
        const isFirst = db.bank_accounts.length === 0;
        if (value.is_default) db.bank_accounts.forEach(a => { a.is_default = false; });
        created = { id: crypto.randomUUID(), ...value, is_default: value.is_default || isFirst, created_at: new Date().toISOString() };
        db.bank_accounts.push(created);
      });
      res.json({ success: true, data: created });
    } catch (error) {
      sendError(res, error);
    }
  });

  app.put('/api/bank-accounts/:id', async (req, res) => {
    try {
      const { errors, value } = validateBankAccountInput(req.body);
      if (errors.length) return badRequest(res, errors);
      let updated = null;
      await updateDb(async (db) => {
        const account = findAccount(db, req.params.id);
        if (db.bank_accounts.some(a => a.id !== account.id && a.bank_bin === value.bank_bin && a.account_number === value.account_number)) {
          throw conflict('Tài khoản ngân hàng này đã tồn tại.', 'DUPLICATE_BANK_ACCOUNT');
        }
        if (value.is_default) db.bank_accounts.forEach(a => { a.is_default = false; });
        Object.assign(account, value, { is_default: value.is_default || account.is_default, updated_at: new Date().toISOString() });
        updated = account;
      });
      res.json({ success: true, data: updated });
    } catch (error) {
      sendError(res, error);
    }
  });

  app.delete('/api/bank-accounts/:id', async (req, res) => {
    try {
      await updateDb(async (db) => {
        const account = findAccount(db, req.params.id);
        if (db.bank_transactions.some(t => t.bank_account_id === account.id)) {
          throw conflict('Tài khoản đã có sổ phụ. Xoá các lần nhập sổ phụ trước khi xoá tài khoản.', 'ACCOUNT_IN_USE');
        }
        db.bank_accounts = db.bank_accounts.filter(a => a.id !== account.id);
        if (account.is_default && db.bank_accounts.length > 0) db.bank_accounts[0].is_default = true;
      });
      res.json({ success: true });
    } catch (error) {
      sendError(res, error);
    }
  });

  // ---- VietQR for an order ---------------------------------------------------

  app.get('/api/orders/:id/payment-qr', async (req, res) => {
    try {
      const db = await getDb();
      const order = db.orders.find(o => o.id === req.params.id);
      if (!order) throw new HttpError(404, 'Order not found.');
      if (order.order_status === 3) throw conflict('Đơn hàng đã huỷ.', 'ORDER_CANCELLED');
      const account = req.query.bank_account_id
        ? findAccount(db, String(req.query.bank_account_id))
        : db.bank_accounts.find(a => a.is_default) || db.bank_accounts[0];
      if (!account) throw conflict('Chưa có tài khoản ngân hàng nhận tiền. Thêm tài khoản ở trang Thanh toán.', 'NO_BANK_ACCOUNT');

      const summary = paymentSummary(order, computePaidByOrder(db.bank_transactions));
      let amount = summary.remaining_amount;
      if (req.query.amount !== undefined && req.query.amount !== '') {
        amount = Number(req.query.amount);
        if (!Number.isFinite(amount) || amount <= 0) throw new HttpError(400, 'amount must be > 0.');
      }
      if (amount <= 0) throw conflict('Đơn hàng đã được thanh toán đủ.', 'ALREADY_PAID');
      amount = Math.round(amount);

      const content = sanitizeTransferContent(order.order_code);
      let payload;
      try {
        payload = buildVietQrPayload({ bin: account.bank_bin, accountNumber: account.account_number, amount, content });
      } catch (qrError) {
        throw new HttpError(422, qrError.message);
      }
      const qr_data_url = await QRCode.toDataURL(payload, { errorCorrectionLevel: 'M', margin: 2, width: 360 });
      res.json({
        success: true,
        data: {
          order_id: order.id,
          order_code: order.order_code,
          bank_account_id: account.id,
          bank_name: account.bank_name,
          bank_bin: account.bank_bin,
          account_number: account.account_number,
          account_name: account.account_name,
          amount,
          content,
          ...summary,
          total_amount: order.total_amount,
          payload,
          qr_data_url
        }
      });
    } catch (error) {
      sendError(res, error);
    }
  });

  // ---- Statement import ------------------------------------------------------

  function parseUpload(req) {
    if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
      throw new HttpError(400, 'Chưa có nội dung file (gửi file dạng application/octet-stream).');
    }
    return readSheetRows(req.body);
  }

  // Preview: detected header row / column mapping, raw rows and parsed sample.
  app.post('/api/bank-accounts/:id/statements/preview', uploadParser, async (req, res) => {
    try {
      const db = await getDb();
      findAccount(db, req.params.id);
      let sheet;
      try {
        sheet = parseUpload(req);
      } catch (parseError) {
        if (parseError.status) throw parseError;
        throw new HttpError(422, parseError.message);
      }
      const detected = detectMapping(sheet.rows);
      const chosen = parseMappingParam(req.query.mapping, HttpError) || detected;
      let sample = [];
      let stats = null;
      let parse_error = null;
      try {
        const result = extractTransactions(sheet.rows, chosen.header_row, chosen.mapping);
        sample = result.transactions.slice(0, 20);
        stats = { ...result.stats, credits: result.transactions.length };
      } catch (e) {
        parse_error = e.message;
      }
      res.json({
        success: true,
        data: {
          sheet_name: sheet.sheetName,
          total_rows: sheet.rows.length,
          rows: previewRows(sheet.rows),
          detected,
          mapping: chosen,
          sample,
          stats,
          parse_error
        }
      });
    } catch (error) {
      sendError(res, error);
    }
  });

  app.post('/api/bank-accounts/:id/statements/import', uploadParser, async (req, res) => {
    try {
      let sheet;
      try {
        sheet = parseUpload(req);
      } catch (parseError) {
        if (parseError.status) throw parseError;
        throw new HttpError(422, parseError.message);
      }
      const chosen = parseMappingParam(req.query.mapping, HttpError) || detectMapping(sheet.rows);
      let extracted;
      try {
        extracted = extractTransactions(sheet.rows, chosen.header_row, chosen.mapping);
      } catch (e) {
        throw new HttpError(422, e.message);
      }
      const fileName = String(req.query.file_name || 'sổ phụ').slice(0, 200);

      let result = null;
      await updateDb(async (db) => {
        const account = findAccount(db, req.params.id);
        const existing = new Set(db.bank_transactions.map(t => t.dedupe_key));
        const batchId = crypto.randomUUID();
        const now = new Date().toISOString();
        const fresh = assignDedupeKeys(account.id, extracted.transactions)
          .filter(t => !existing.has(t.dedupe_key))
          .map(t => ({
            id: crypto.randomUUID(),
            bank_account_id: account.id,
            batch_id: batchId,
            ...t,
            status: 'unmatched',
            allocations: [],
            suggested_order_ids: [],
            imported_at: now
          }));
        db.bank_transactions.push(...fresh);

        const autoMatched = autoMatchTransactions(fresh, db.bank_transactions, db.orders, (t) => {
          for (const a of t.allocations) {
            const order = db.orders.find(o => o.id === a.order_id);
            if (order) addHistory(order, 'payment_matched', `Tự động: ${a.amount.toLocaleString('vi-VN')}đ, sổ phụ ${t.txn_date}`);
          }
        });

        const batch = {
          id: batchId,
          bank_account_id: account.id,
          file_name: fileName,
          imported_at: now,
          mapping: chosen,
          rows_total: extracted.stats.rows,
          credits_found: extracted.transactions.length,
          imported: fresh.length,
          duplicates: extracted.transactions.length - fresh.length,
          skipped_debit: extracted.stats.debit,
          skipped_invalid: extracted.stats.invalid,
          auto_matched: autoMatched
        };
        db.statement_batches.push(batch);
        result = batch;
      });
      console.log(`[Payments] Imported ${result.imported} transactions (${result.duplicates} duplicates, ${result.auto_matched} auto-matched).`);
      res.json({ success: true, data: result });
    } catch (error) {
      sendError(res, error);
    }
  });

  app.get('/api/statement-batches', async (req, res) => {
    try {
      const db = await getDb();
      const accountsById = new Map(db.bank_accounts.map(a => [a.id, a]));
      const data = [...db.statement_batches]
        .filter(b => !req.query.bank_account_id || b.bank_account_id === req.query.bank_account_id)
        .sort((a, b) => b.imported_at.localeCompare(a.imported_at))
        .map(b => ({ ...b, bank_account_label: accountLabel(accountsById.get(b.bank_account_id)) }));
      res.json({ success: true, data });
    } catch (error) {
      sendError(res, error);
    }
  });

  // Undo a wrong import. Blocked while any of its lines is matched to an order.
  app.delete('/api/statement-batches/:id', async (req, res) => {
    try {
      let removed = 0;
      await updateDb(async (db) => {
        const batch = db.statement_batches.find(b => b.id === req.params.id);
        if (!batch) throw new HttpError(404, 'Import batch not found.');
        if (db.bank_transactions.some(t => t.batch_id === batch.id && t.status === 'matched')) {
          throw conflict('Lần nhập này có dòng đã ghép với đơn hàng. Huỷ ghép các dòng đó trước.', 'BATCH_HAS_MATCHES');
        }
        const before = db.bank_transactions.length;
        db.bank_transactions = db.bank_transactions.filter(t => t.batch_id !== batch.id);
        removed = before - db.bank_transactions.length;
        db.statement_batches = db.statement_batches.filter(b => b.id !== batch.id);
      });
      res.json({ success: true, data: { removed } });
    } catch (error) {
      sendError(res, error);
    }
  });

  // ---- Transactions & matching ----------------------------------------------

  app.get('/api/bank-transactions', async (req, res) => {
    try {
      const db = await getDb();
      const ordersById = new Map(db.orders.map(o => [o.id, o]));
      const accountsById = new Map(db.bank_accounts.map(a => [a.id, a]));
      const { bank_account_id, status } = req.query;
      const data = db.bank_transactions
        .filter(t => !bank_account_id || t.bank_account_id === bank_account_id)
        .filter(t => !status || status === 'all' || t.status === status)
        .sort((a, b) => b.txn_date.localeCompare(a.txn_date) || (a.row_number || 0) - (b.row_number || 0))
        .map(t => describeTransaction(t, ordersById, accountsById));
      const counts = { unmatched: 0, matched: 0, ignored: 0 };
      db.bank_transactions
        .filter(t => !bank_account_id || t.bank_account_id === bank_account_id)
        .forEach(t => { counts[t.status] = (counts[t.status] || 0) + 1; });
      res.json({ success: true, data, meta: { counts } });
    } catch (error) {
      sendError(res, error);
    }
  });

  /** Apply a mutation to one transaction inside the DB lock and return it described. */
  async function mutateTransaction(id, mutate) {
    let described = null;
    await updateDb(async (db) => {
      const t = db.bank_transactions.find(x => x.id === id);
      if (!t) throw new HttpError(404, 'Bank transaction not found.');
      mutate(t, db);
      described = describeTransaction(t, new Map(db.orders.map(o => [o.id, o])), new Map(db.bank_accounts.map(a => [a.id, a])));
    });
    return described;
  }

  // Manual match: the allocations must add up to the transaction amount.
  app.post('/api/bank-transactions/:id/match', async (req, res) => {
    try {
      const { errors, value } = validateMatchInput(req.body);
      if (errors.length) return badRequest(res, errors);
      const data = await mutateTransaction(req.params.id, (t, db) => {
        if (t.status !== 'unmatched') {
          throw conflict('Chỉ ghép được dòng chưa đối chiếu. Huỷ ghép hoặc khôi phục dòng trước.', 'NOT_UNMATCHED');
        }
        const sum = value.allocations.reduce((s, a) => s + a.amount, 0);
        if (Math.abs(sum - t.amount) > AMOUNT_TOLERANCE) {
          throw new HttpError(400, `Tổng phân bổ (${sum.toLocaleString('vi-VN')}) phải bằng số tiền giao dịch (${t.amount.toLocaleString('vi-VN')}).`);
        }
        for (const a of value.allocations) {
          const order = db.orders.find(o => o.id === a.order_id);
          if (!order) throw new HttpError(400, `Không tìm thấy đơn hàng ${a.order_id}.`);
          if (order.order_status === 3) throw conflict(`Đơn ${order.order_code} đã huỷ.`, 'ORDER_CANCELLED');
        }
        t.status = 'matched';
        t.match_type = 'manual';
        t.allocations = value.allocations;
        t.match_note = value.note || '';
        t.matched_at = new Date().toISOString();
        t.suggested_order_ids = [];
        for (const a of value.allocations) {
          addHistory(db.orders.find(o => o.id === a.order_id), 'payment_matched',
            `Ghép tay: ${a.amount.toLocaleString('vi-VN')}đ, sổ phụ ${t.txn_date}${value.note ? ` — ${value.note}` : ''}`);
        }
      });
      res.json({ success: true, data });
    } catch (error) {
      sendError(res, error);
    }
  });

  app.post('/api/bank-transactions/:id/unmatch', async (req, res) => {
    try {
      const data = await mutateTransaction(req.params.id, (t, db) => {
        if (t.status !== 'matched') throw conflict('Dòng này chưa được ghép.', 'NOT_MATCHED');
        for (const a of t.allocations) {
          const order = db.orders.find(o => o.id === a.order_id);
          if (order) addHistory(order, 'payment_unmatched', `Huỷ ghép ${a.amount.toLocaleString('vi-VN')}đ, sổ phụ ${t.txn_date}`);
        }
        t.status = 'unmatched';
        t.allocations = [];
        t.match_type = null;
        t.matched_at = null;
        t.match_note = '';
        t.suggested_order_ids = findCandidateOrders(t.description, db.orders).map(o => o.id);
      });
      res.json({ success: true, data });
    } catch (error) {
      sendError(res, error);
    }
  });

  // Mark a statement line as not being an order payment (refund, interest, internal transfer...).
  app.post('/api/bank-transactions/:id/ignore', async (req, res) => {
    try {
      const { errors, value } = validateIgnoreInput(req.body);
      if (errors.length) return badRequest(res, errors);
      const data = await mutateTransaction(req.params.id, (t) => {
        if (t.status !== 'unmatched') throw conflict('Chỉ bỏ qua được dòng chưa đối chiếu.', 'NOT_UNMATCHED');
        t.status = 'ignored';
        t.ignore_reason = value.reason;
        t.ignored_at = new Date().toISOString();
      });
      res.json({ success: true, data });
    } catch (error) {
      sendError(res, error);
    }
  });

  app.post('/api/bank-transactions/:id/unignore', async (req, res) => {
    try {
      const data = await mutateTransaction(req.params.id, (t) => {
        if (t.status !== 'ignored') throw conflict('Dòng này không ở trạng thái bỏ qua.', 'NOT_IGNORED');
        t.status = 'unmatched';
        t.ignore_reason = '';
        t.ignored_at = null;
      });
      res.json({ success: true, data });
    } catch (error) {
      sendError(res, error);
    }
  });

  // Re-run automatic matching on all unmatched lines (e.g. after new orders were created).
  app.post('/api/reconciliation/auto-match', async (req, res) => {
    try {
      let matched = 0;
      await updateDb(async (db) => {
        const scope = db.bank_transactions.filter(t =>
          t.status === 'unmatched' && (!req.body?.bank_account_id || t.bank_account_id === req.body.bank_account_id));
        matched = autoMatchTransactions(scope, db.bank_transactions, db.orders, (t) => {
          for (const a of t.allocations) {
            const order = db.orders.find(o => o.id === a.order_id);
            if (order) addHistory(order, 'payment_matched', `Tự động: ${a.amount.toLocaleString('vi-VN')}đ, sổ phụ ${t.txn_date}`);
          }
        });
      });
      res.json({ success: true, data: { matched } });
    } catch (error) {
      sendError(res, error);
    }
  });

  // Payment status of every order, with the statement lines paying it.
  app.get('/api/reconciliation/orders', async (req, res) => {
    try {
      const db = await getDb();
      const paidByOrder = computePaidByOrder(db.bank_transactions);
      const accountsById = new Map(db.bank_accounts.map(a => [a.id, a]));
      const paymentsByOrder = new Map();
      for (const t of db.bank_transactions) {
        if (t.status !== 'matched') continue;
        for (const a of t.allocations) {
          if (!paymentsByOrder.has(a.order_id)) paymentsByOrder.set(a.order_id, []);
          paymentsByOrder.get(a.order_id).push({
            transaction_id: t.id,
            txn_date: t.txn_date,
            amount: a.amount,
            description: t.description,
            match_type: t.match_type,
            bank_account_label: accountLabel(accountsById.get(t.bank_account_id))
          });
        }
      }
      const data = db.orders
        .map(o => ({
          id: o.id,
          order_code: o.order_code,
          order_date: o.order_date,
          customer_name: o.customer_name,
          customer_code: o.customer_code,
          total_amount: o.total_amount,
          cancelled: o.order_status === 3,
          ...paymentSummary(o, paidByOrder),
          payments: paymentsByOrder.get(o.id) || []
        }))
        .sort((a, b) => String(b.order_date).localeCompare(String(a.order_date)));
      res.json({ success: true, data });
    } catch (error) {
      sendError(res, error);
    }
  });
}
