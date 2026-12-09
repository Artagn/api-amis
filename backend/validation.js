// Input validation for the CRM REST API (no external dependencies).
// Every validator returns { errors: string[], value } where `value` is the
// normalized, safe-to-store data. Callers must reject the request when
// errors.length > 0.

const MAX_ITEMS = 200;
const MAX_QUANTITY = 1e9;
const MAX_PRICE = 1e13;
// Callbacks may be a little ahead of our clock, but not arbitrarily far: a far-future
// timestamp would make every later (genuine) callback look "outdated" and be ignored.
export const MAX_CALLBACK_CLOCK_SKEW_MS = 5 * 60 * 1000;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function optionalString(errors, obj, field, maxLen = 255) {
  const v = obj[field];
  if (v === undefined || v === null || v === '') return null;
  if (typeof v !== 'string') {
    errors.push(`${field} must be a string.`);
    return null;
  }
  if (v.length > maxLen) {
    errors.push(`${field} must be at most ${maxLen} characters.`);
    return null;
  }
  return v;
}

function requiredString(errors, obj, field, maxLen = 255) {
  const v = obj[field];
  if (typeof v !== 'string' || v.trim() === '') {
    errors.push(`${field} is required.`);
    return null;
  }
  if (v.length > maxLen) {
    errors.push(`${field} must be at most ${maxLen} characters.`);
    return null;
  }
  return v.trim();
}

function toNumber(v) {
  if (typeof v === 'number') return v;
  if (typeof v === 'string' && v.trim() !== '') return Number(v);
  return NaN;
}

function isValidDateString(v) {
  if (typeof v !== 'string' || !DATE_RE.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

function optionalDate(errors, obj, field) {
  const v = obj[field];
  if (v === undefined || v === null || v === '') return null;
  if (!isValidDateString(v)) {
    errors.push(`${field} must be a valid date in YYYY-MM-DD format.`);
    return null;
  }
  return v;
}

function validateOrderItem(errors, item, index) {
  const p = `items[${index}]`;
  if (!isPlainObject(item)) {
    errors.push(`${p} must be an object.`);
    return null;
  }
  const itemErrors = [];
  const value = {
    item_id: requiredString(itemErrors, item, 'item_id', 100),
    item_code: optionalString(itemErrors, item, 'item_code', 100),
    item_name: optionalString(itemErrors, item, 'item_name', 500),
    unit_id: optionalString(itemErrors, item, 'unit_id', 100),
    unit_name: optionalString(itemErrors, item, 'unit_name', 100),
    stock_id: optionalString(itemErrors, item, 'stock_id', 100),
    stock_code: optionalString(itemErrors, item, 'stock_code', 100),
    stock_name: optionalString(itemErrors, item, 'stock_name', 255)
  };

  const quantity = toNumber(item.quantity);
  if (!Number.isFinite(quantity) || quantity <= 0 || quantity > MAX_QUANTITY) {
    itemErrors.push(`quantity must be a number greater than 0 and at most ${MAX_QUANTITY}.`);
  }
  const price = toNumber(item.price);
  if (!Number.isFinite(price) || price < 0 || price > MAX_PRICE) {
    itemErrors.push(`price must be a number between 0 and ${MAX_PRICE}.`);
  }

  let discountRate = 0;
  if (item.discount_rate !== undefined && item.discount_rate !== null && item.discount_rate !== '') {
    discountRate = toNumber(item.discount_rate);
    if (!Number.isFinite(discountRate) || discountRate < 0 || discountRate > 100) {
      itemErrors.push('discount_rate must be a number between 0 and 100.');
    }
  }

  let discountAmount = 0;
  if (item.discount_amount !== undefined && item.discount_amount !== null && item.discount_amount !== '') {
    discountAmount = toNumber(item.discount_amount);
    if (!Number.isFinite(discountAmount) || discountAmount < 0) {
      itemErrors.push('discount_amount must be a number >= 0.');
    } else if (Number.isFinite(quantity) && Number.isFinite(price) && discountAmount > quantity * price) {
      itemErrors.push('discount_amount cannot exceed quantity * price.');
    }
  }

  if (itemErrors.length > 0) {
    errors.push(...itemErrors.map(e => `${p}.${e}`));
    return null;
  }
  return { ...value, quantity, price, discount_rate: discountRate, discount_amount: discountAmount };
}

export function validateOrderInput(body) {
  const errors = [];
  if (!isPlainObject(body)) {
    return { errors: ['Request body must be a JSON object.'], value: null };
  }

  const value = {
    order_code: requiredString(errors, body, 'order_code', 50),
    customer_id: requiredString(errors, body, 'customer_id', 100),
    customer_name: optionalString(errors, body, 'customer_name', 500),
    customer_code: optionalString(errors, body, 'customer_code', 100),
    order_date: optionalDate(errors, body, 'order_date'),
    delivery_date: optionalDate(errors, body, 'delivery_date'),
    employee_id: optionalString(errors, body, 'employee_id', 100),
    employee_code: optionalString(errors, body, 'employee_code', 100),
    employee_name: optionalString(errors, body, 'employee_name', 255),
    payment_term_id: optionalString(errors, body, 'payment_term_id', 100),
    payment_term_code: optionalString(errors, body, 'payment_term_code', 100),
    payment_term_name: optionalString(errors, body, 'payment_term_name', 255),
    journal_memo: optionalString(errors, body, 'journal_memo', 2000),
    receiver: optionalString(errors, body, 'receiver', 255),
    syncImmediately: body.syncImmediately === true,
    due_day: 0,
    items: []
  };

  if (body.due_day !== undefined && body.due_day !== null && body.due_day !== '') {
    const dueDay = toNumber(body.due_day);
    if (!Number.isInteger(dueDay) || dueDay < 0 || dueDay > 3650) {
      errors.push('due_day must be an integer between 0 and 3650.');
    } else {
      value.due_day = dueDay;
    }
  }

  if (!Array.isArray(body.items) || body.items.length === 0) {
    errors.push('items must be a non-empty array.');
  } else if (body.items.length > MAX_ITEMS) {
    errors.push(`items must contain at most ${MAX_ITEMS} lines.`);
  } else {
    body.items.forEach((item, i) => {
      const v = validateOrderItem(errors, item, i);
      if (v) value.items.push(v);
    });
  }

  return { errors, value };
}

export function validateConfigInput(body) {
  const errors = [];
  if (!isPlainObject(body)) {
    return { errors: ['Request body must be a JSON object.'], value: null };
  }
  const value = {
    app_id: optionalString(errors, body, 'app_id', 100) || '',
    access_code: optionalString(errors, body, 'access_code', 2000),
    org_company_code: requiredString(errors, body, 'org_company_code', 100),
    env: body.env === undefined || body.env === null || body.env === '' ? 'test' : body.env
  };
  if (value.env !== 'test' && value.env !== 'prod') {
    errors.push('env must be "test" or "prod".');
  }
  return { errors, value };
}

const CALLBACK_TYPES = new Set(['save_result', 'delivery_sim']);

/**
 * Validates a callback payload (real MISA webhook or local simulation).
 * Returns value.payloadTime (ms since epoch) for the idempotency check.
 */
export function validateCallbackPayload(body, now = Date.now()) {
  const errors = [];
  if (!isPlainObject(body)) {
    return { errors: ['Request body must be a JSON object.'], value: null };
  }

  const value = {
    callback_type: body.callback_type ?? null,
    org_refid: optionalString(errors, body, 'org_refid', 100),
    org_refno: optionalString(errors, body, 'org_refno', 100),
    misa_refid: optionalString(errors, body, 'misa_refid', 100),
    error_message: optionalString(errors, body, 'error_message', 2000),
    status: body.status,
    order_status: undefined,
    items: undefined,
    payloadTime: now
  };

  if (value.callback_type !== null && !CALLBACK_TYPES.has(value.callback_type)) {
    errors.push('callback_type must be "save_result" or "delivery_sim" when provided.');
  }

  if (!value.org_refid && !value.org_refno) {
    errors.push('Missing org_refid or org_refno for order identification.');
  }

  if (body.status !== undefined && typeof body.status !== 'boolean' && typeof body.status !== 'string') {
    errors.push('status must be a boolean or a string.');
  }

  if (body.timestamp !== undefined && body.timestamp !== null && body.timestamp !== '') {
    const t = typeof body.timestamp === 'string' || typeof body.timestamp === 'number'
      ? new Date(body.timestamp).getTime()
      : NaN;
    if (!Number.isFinite(t)) {
      errors.push('timestamp must be a valid ISO-8601 date-time.');
    } else if (t > now + MAX_CALLBACK_CLOCK_SKEW_MS) {
      errors.push('timestamp is too far in the future.');
    } else {
      value.payloadTime = t;
    }
  }

  if (body.order_status !== undefined && body.order_status !== null) {
    const s = toNumber(body.order_status);
    if (!Number.isInteger(s) || s < 0 || s > 3) {
      errors.push('order_status must be an integer between 0 and 3.');
    } else {
      value.order_status = s;
    }
  }

  if (body.items !== undefined && body.items !== null) {
    if (!Array.isArray(body.items) || body.items.length > MAX_ITEMS) {
      errors.push(`items must be an array of at most ${MAX_ITEMS} entries.`);
    } else {
      value.items = [];
      body.items.forEach((item, i) => {
        const p = `items[${i}]`;
        if (!isPlainObject(item)) {
          errors.push(`${p} must be an object.`);
          return;
        }
        const itemErrors = [];
        const v = {
          item_id: optionalString(itemErrors, item, 'item_id', 100),
          item_code: optionalString(itemErrors, item, 'item_code', 100),
          quantity_delivered: undefined,
          status: undefined
        };
        if (!v.item_id && !v.item_code) {
          itemErrors.push('item_id or item_code is required.');
        }
        if (item.quantity_delivered !== undefined && item.quantity_delivered !== null) {
          const q = toNumber(item.quantity_delivered);
          if (!Number.isFinite(q) || q < 0 || q > MAX_QUANTITY) {
            itemErrors.push(`quantity_delivered must be a number between 0 and ${MAX_QUANTITY}.`);
          } else {
            v.quantity_delivered = q;
          }
        }
        if (item.status !== undefined && item.status !== null) {
          const s = toNumber(item.status);
          if (!Number.isInteger(s) || s < 0 || s > 9) {
            itemErrors.push('status must be a small non-negative integer.');
          } else {
            v.status = s;
          }
        }
        if (itemErrors.length > 0) {
          errors.push(...itemErrors.map(e => `${p}.${e}`));
        } else {
          value.items.push(v);
        }
      });
    }
  }

  return { errors, value };
}

/** Body of POST /api/orders/:id/cancel: { reason } (required, for the audit trail). */
export function validateCancelInput(body) {
  const errors = [];
  const reason = requiredString(errors, isPlainObject(body) ? body : {}, 'reason', 500);
  return { errors, value: { reason } };
}

/** Body of POST /api/orders/:id/confirm-misa: { misa_refid?, note? }. */
export function validateConfirmMisaInput(body) {
  const errors = [];
  const src = isPlainObject(body) ? body : {};
  const value = {
    misa_refid: optionalString(errors, src, 'misa_refid', 100),
    note: optionalString(errors, src, 'note', 500)
  };
  return { errors, value };
}

/** Body of POST/PUT /api/bank-accounts. */
export function validateBankAccountInput(body) {
  const errors = [];
  const src = isPlainObject(body) ? body : {};
  const bank_bin = requiredString(errors, src, 'bank_bin', 6);
  if (bank_bin && !/^\d{6}$/.test(bank_bin)) errors.push('bank_bin must be 6 digits (NAPAS BIN).');
  const bank_name = requiredString(errors, src, 'bank_name', 100);
  const account_number = requiredString(errors, src, 'account_number', 19);
  if (account_number && !/^[A-Za-z0-9]+$/.test(account_number)) errors.push('account_number may only contain letters and digits.');
  const account_name = requiredString(errors, src, 'account_name', 100);
  if (src.is_default !== undefined && typeof src.is_default !== 'boolean') errors.push('is_default must be a boolean.');
  return {
    errors,
    value: {
      bank_bin,
      bank_name,
      bank_code: optionalString(errors, src, 'bank_code', 20),
      account_number,
      account_name: account_name ? account_name.toUpperCase() : account_name,
      note: optionalString(errors, src, 'note', 200),
      is_default: src.is_default === true
    }
  };
}

/** Body of POST /api/bank-transactions/:id/match: { allocations: [{ order_id, amount }] }. */
export function validateMatchInput(body) {
  const errors = [];
  const src = isPlainObject(body) ? body : {};
  const allocations = [];
  if (!Array.isArray(src.allocations) || src.allocations.length === 0) {
    errors.push('allocations must be a non-empty array.');
  } else if (src.allocations.length > 50) {
    errors.push('At most 50 allocations per transaction.');
  } else {
    const seen = new Set();
    src.allocations.forEach((a, i) => {
      if (!isPlainObject(a)) { errors.push(`allocations[${i}] must be an object.`); return; }
      const order_id = requiredString(errors, a, 'order_id', 100);
      const amount = toNumber(a.amount);
      if (!Number.isFinite(amount) || amount <= 0) errors.push(`allocations[${i}].amount must be > 0.`);
      if (order_id && seen.has(order_id)) errors.push(`allocations[${i}]: order listed twice.`);
      seen.add(order_id);
      allocations.push({ order_id, amount: Math.round(amount * 100) / 100 });
    });
  }
  return { errors, value: { allocations, note: optionalString(errors, src, 'note', 500) } };
}

/** Body of POST /api/bank-transactions/:id/ignore: { reason } (required). */
export function validateIgnoreInput(body) {
  const errors = [];
  const reason = requiredString(errors, isPlainObject(body) ? body : {}, 'reason', 500);
  return { errors, value: { reason } };
}
