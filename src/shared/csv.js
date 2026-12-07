const HEADERS = [
  'platform', 'orderId', 'placedAt', 'status', 'grossPaise', 'refundPaise', 'netPaise', 'itemCount',
  'verification', 'legacyPlacedAt', 'legacyGrossPaise', 'legacyRefundPaise',
];

function escapeCsvCell(value) {
  const str = String(value ?? '');
  return /[",\r\n]/.test(str) ? `"${str.replaceAll('"', '""')}"` : str;
}

function formatPlacedAt(value) {
  if (typeof value !== 'number') return '';
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString().slice(0, 10) : '';
}

export function ordersToCsv(orders = []) {
  const lines = [HEADERS.join(',')];
  for (const order of orders) {
    const verified = order.verified && !order.needsReview;
    const legacy = order.legacyRecord ?? (order.verified ? null : order);
    const row = [
      order.platform, order.orderId,
      order.verified ? formatPlacedAt(order.placedAt) : '',
      order.status,
      verified ? order.grossAmountPaise : '',
      verified ? order.refundAmountPaise : '',
      verified ? order.netAmountPaise : '',
      verified ? order.itemCount : '',
      verified ? 'verified' : 'needs review',
      formatPlacedAt(legacy?.placedAt), legacy?.grossAmountPaise, legacy?.refundAmountPaise,
    ];
    lines.push(row.map(escapeCsvCell).join(','));
  }
  return lines.join('\r\n');
}
