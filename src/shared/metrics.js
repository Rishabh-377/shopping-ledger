import { NON_COUNTED, FULFILLED, STATUS_RANK } from './constants.js';

export function computeAggregates(orders, now = Date.now()) {
  const counted = orders.filter(o => !NON_COUNTED.has(o.status));
  let grossSpendPaise = 0, refundPaise = 0, fulfilled = 0, superCoins = 0;
  const byMonth = {}, byYear = {};

  for (const o of counted) {
    grossSpendPaise += o.grossAmountPaise || 0;
    refundPaise += o.refundAmountPaise || 0;
    if (o.superCoinsEarned) superCoins += o.superCoinsEarned;
    if (FULFILLED.has(o.status)) fulfilled++;

    const d = new Date(o.placedAt);
    const ym = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    const y = String(d.getFullYear());
    const net = o.netAmountPaise || 0;

    byMonth[ym] ??= { netSpendPaise: 0, ordersFulfilled: 0 };
    byMonth[ym].netSpendPaise += net;
    if (FULFILLED.has(o.status)) byMonth[ym].ordersFulfilled++;

    byYear[y] ??= { netSpendPaise: 0, ordersFulfilled: 0 };
    byYear[y].netSpendPaise += net;
    if (FULFILLED.has(o.status)) byYear[y].ordersFulfilled++;
  }

  const netSpendPaise = grossSpendPaise - refundPaise;
  return {
    computedAt: now,
    lifetime: {
      ordersPlaced: orders.length,
      ordersFulfilled: fulfilled,
      netSpendPaise,
      grossSpendPaise,
      refundPaise,
      avgOrderValuePaise: counted.length ? Math.round(netSpendPaise / counted.length) : 0,
    },
    byMonth, byYear,
    superCoinsEarned: superCoins || undefined,
  };
}

export function mergeOrder(existing, incoming, options = {}) {
  if (!existing) return incoming;
  const keepIncoming = (STATUS_RANK[incoming.status] ?? 0) >= (STATUS_RANK[existing.status] ?? 0);
  const refundAmountPaise = Math.max(existing.refundAmountPaise || 0, incoming.refundAmountPaise || 0);

  if (options.isReSync) {
    const grossAmountPaise = incoming.grossAmountPaise ?? existing.grossAmountPaise;
    return {
      ...existing,
      ...incoming,
      id: existing.id,
      grossAmountPaise,
      refundAmountPaise,
      netAmountPaise: grossAmountPaise - refundAmountPaise,
      status: keepIncoming ? incoming.status : existing.status,
      counted: !NON_COUNTED.has(keepIncoming ? incoming.status : existing.status),
      sellerSplitCount: incoming.sellerSplitCount || existing.sellerSplitCount || 1,
      lastStatusUpdate: Date.now(),
    };
  }

  const isReplacementPair =
    (existing.status === 'cancelled' && incoming.status === 'returned') ||
    (existing.status === 'returned' && incoming.status === 'cancelled');
  const grossAmountPaise = isReplacementPair
    ? Math.max(existing.grossAmountPaise || 0, incoming.grossAmountPaise || 0)
    : (existing.grossAmountPaise || 0) + (incoming.grossAmountPaise || 0);
  return {
    ...existing,
    grossAmountPaise,
    refundAmountPaise,
    netAmountPaise: grossAmountPaise - refundAmountPaise,
    status: keepIncoming ? incoming.status : existing.status,
    counted: !NON_COUNTED.has(keepIncoming ? incoming.status : existing.status),
    sellerSplitCount: isReplacementPair
      ? (existing.sellerSplitCount || 1)
      : (existing.sellerSplitCount || 1) + 1,
    itemCount: (existing.itemCount || 0) + (incoming.itemCount || 0),
    superCoinsEarned: (existing.superCoinsEarned || 0) + (incoming.superCoinsEarned || 0) || undefined,
    lastStatusUpdate: Date.now(),
  };
}
