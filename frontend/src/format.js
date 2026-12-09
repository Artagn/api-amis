// Shared display helpers.

export const formatCurrency = (val) =>
  new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' }).format(Number(val) || 0);

export const formatDate = (isoDate) => {
  if (!isoDate) return '';
  const [y, m, d] = String(isoDate).slice(0, 10).split('-');
  return d ? `${d}/${m}/${y}` : String(isoDate);
};

export const PAYMENT_STATUS = {
  unpaid: { label: 'Chưa thanh toán', badge: 'badge-warning' },
  partial: { label: 'TT một phần', badge: 'badge-warning' },
  paid: { label: 'Đã thanh toán', badge: 'badge-success' },
  overpaid: { label: 'Thanh toán thừa', badge: 'badge-danger' }
};

export const TXN_STATUS = {
  unmatched: { label: 'Chưa đối chiếu', badge: 'badge-warning' },
  matched: { label: 'Đã ghép', badge: 'badge-success' },
  ignored: { label: 'Không phải TT đơn', badge: 'badge-secondary' }
};

/** fetch JSON through apiFetch and return the parsed body. */
export async function readJson(response) {
  try {
    return await response.json();
  } catch {
    return { success: false, error: `Phản hồi không hợp lệ (HTTP ${response.status}).` };
  }
}
