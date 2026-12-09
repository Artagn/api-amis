// Matching incoming bank transactions with CRM orders.
// The QR transfer content is the order code, but banks often rewrite it (drop "-",
// add prefixes like "CT DEN:123 ..."), so codes are compared alphanumerics-only.

// Amounts within this many VND are treated as equal (rounding in bank exports).
export const AMOUNT_TOLERANCE = 1;
// Very short codes would match random text in transfer descriptions.
const MIN_CODE_LENGTH = 4;

export const normalizeCode = (text) =>
  String(text ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[đĐ]/g, 'D')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');

const isCancelled = (order) => order.order_status === 3;
const round2 = (n) => Math.round(n * 100) / 100;

/** Total paid per order id, from matched transactions. */
export function computePaidByOrder(transactions) {
  const paid = new Map();
  for (const t of transactions) {
    if (t.status !== 'matched') continue;
    for (const a of t.allocations || []) {
      paid.set(a.order_id, round2((paid.get(a.order_id) || 0) + a.amount));
    }
  }
  return paid;
}

/** unpaid | partial | paid | overpaid */
export function paymentStatus(total, paid) {
  if (paid <= AMOUNT_TOLERANCE) return 'unpaid';
  if (paid < total - AMOUNT_TOLERANCE) return 'partial';
  if (paid > total + AMOUNT_TOLERANCE) return 'overpaid';
  return 'paid';
}

export function paymentSummary(order, paidByOrder) {
  const total = Number(order.total_amount) || 0;
  const paid = paidByOrder.get(order.id) || 0;
  return {
    paid_amount: paid,
    remaining_amount: round2(Math.max(0, total - paid)),
    payment_status: paymentStatus(total, paid)
  };
}

/**
 * Orders whose code appears in the transaction description. When one matched code
 * is contained in another (DH-1 vs DH-12), only the longer one is kept.
 */
export function findCandidateOrders(description, orders) {
  const text = normalizeCode(description);
  if (!text) return [];
  const hits = orders.filter(o => {
    if (isCancelled(o)) return false;
    const code = normalizeCode(o.order_code);
    return code.length >= MIN_CODE_LENGTH && text.includes(code);
  });
  return hits.filter(o => {
    const code = normalizeCode(o.order_code);
    return !hits.some(other => other !== o && normalizeCode(other.order_code).length > code.length &&
      normalizeCode(other.order_code).includes(code));
  });
}

/**
 * Decide how an unmatched transaction would be auto-matched.
 * - exactly one order code found -> the whole amount goes to that order
 * - several codes found and the amount equals the sum of their remaining balances
 *   -> each order receives its remaining balance
 * - otherwise no auto match; the candidates are returned as suggestions.
 */
export function proposeMatch(transaction, orders, paidByOrder) {
  const candidates = findCandidateOrders(transaction.description, orders);
  if (candidates.length === 1) {
    return { allocations: [{ order_id: candidates[0].id, amount: transaction.amount }], suggestions: [] };
  }
  if (candidates.length > 1) {
    const remaining = candidates.map(o => paymentSummary(o, paidByOrder).remaining_amount);
    const sum = remaining.reduce((a, b) => a + b, 0);
    if (remaining.every(r => r > 0) && Math.abs(sum - transaction.amount) <= AMOUNT_TOLERANCE) {
      return {
        allocations: candidates.map((o, i) => ({ order_id: o.id, amount: remaining[i] })),
        suggestions: []
      };
    }
  }
  return { allocations: null, suggestions: candidates.map(o => o.id) };
}

/**
 * Auto-match every unmatched transaction in `transactions` (mutates them).
 * Returns the number of transactions matched.
 */
export function autoMatchTransactions(transactions, allTransactions, orders, onMatched = () => {}) {
  const paidByOrder = computePaidByOrder(allTransactions);
  let matched = 0;
  for (const t of transactions) {
    if (t.status !== 'unmatched') continue;
    const { allocations, suggestions } = proposeMatch(t, orders, paidByOrder);
    if (allocations) {
      t.status = 'matched';
      t.match_type = 'auto';
      t.allocations = allocations;
      t.matched_at = new Date().toISOString();
      t.suggested_order_ids = [];
      for (const a of allocations) {
        paidByOrder.set(a.order_id, round2((paidByOrder.get(a.order_id) || 0) + a.amount));
      }
      matched++;
      onMatched(t);
    } else {
      t.suggested_order_ids = suggestions;
    }
  }
  return matched;
}
