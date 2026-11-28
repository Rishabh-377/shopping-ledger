const HEADERS = [
  'platform',
  'orderId',
  'placedAt',
  'status',
  'grossPaise',
  'refundPaise',
  'netPaise',
  'itemCount',
];

function escapeCsvCell(value) {
  if (value === null || value === undefined) return '';
  const str = String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function formatPlacedAt(placedAt) {
  if (typeof placedAt === 'number' && Number.isFinite(placedAt)) {
    return new Date(placedAt).toISOString();
  }
  return placedAt ?? '';
}

/**
 * Converts an array of order records into an RFC 4180 CSV string.
 * Columns: platform, orderId, placedAt, status, grossPaise, refundPaise, netPaise, itemCount
 */
export function ordersToCsv(orders = []) {
  const lines = [HEADERS.join(',')];
  for (const o of orders) {
    const row = [
      o.platform ?? '',
      o.orderId ?? '',
      formatPlacedAt(o.placedAt),
      o.status ?? '',
      o.grossAmountPaise ?? o.grossPaise ?? 0,
      o.refundAmountPaise ?? o.refundPaise ?? 0,
      o.netAmountPaise ?? o.netPaise ?? 0,
      o.itemCount ?? o.sellerSplitCount ?? 1,
    ];
    lines.push(row.map(escapeCsvCell).join(','));
  }
  return lines.join('\n');
}
