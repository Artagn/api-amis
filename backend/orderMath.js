// Single source of truth for order line/total amounts, used both when an order is
// stored in the CRM and when it is sent to MISA, so the two totals always agree.

/**
 * Effective discount of a line:
 * - discount_amount > 0 wins (rate is derived from it when missing),
 * - otherwise the amount is computed from discount_rate (%).
 */
export function computeLineAmounts(item) {
  const quantity = Number(item.quantity) || 0;
  const price = Number(item.price) || 0;
  const lineTotal = quantity * price;

  let discountAmount = Number(item.discount_amount) || 0;
  let discountRate = Number(item.discount_rate) || 0;

  if (discountAmount > 0) {
    if (!discountRate && lineTotal > 0) {
      discountRate = (discountAmount / lineTotal) * 100;
    }
  } else {
    discountAmount = lineTotal * (discountRate / 100);
  }

  return {
    lineTotal,
    discountRate,
    discountAmount,
    amount: lineTotal - discountAmount
  };
}

export function computeOrderTotals(items) {
  return items.reduce(
    (acc, item) => {
      const line = computeLineAmounts(item);
      acc.totalSaleAmount += line.lineTotal;
      acc.totalDiscountAmount += line.discountAmount;
      acc.totalAmount += line.amount;
      return acc;
    },
    { totalSaleAmount: 0, totalDiscountAmount: 0, totalAmount: 0 }
  );
}
