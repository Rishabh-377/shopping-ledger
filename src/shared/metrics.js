import { FULFILLED, STATUS_RANK } from './constants.js';

const isAmount = value => Number.isSafeInteger(value) && value >= 0;
const rank = status => STATUS_RANK[status] ?? 0;

export function mergeOrder(existing, incoming, { completeHistory } = {}) {
  const { orderId, id, platform, dedupeKey } = incoming;
  const base = existing ?? { orderId, id, platform, dedupeKey };
  // Preserve the original v1 record wholesale once a clean order can replace it.
  const legacy = existing && !existing.verified && 'grossAmountPaise' in existing;
  const reviewKeys = new Set([
    ...(existing?.reviewKeys ?? []),
    ...(existing?.lines ?? []).map(line => line.key),
  ]);
  const observed = {
    ...base, lastObservation: incoming, needsReview: true,
    reviewKeys: [...new Set([...reviewKeys, ...incoming.lines.map(line => line.key)])],
  };
  if (legacy) observed.legacyRecord = existing.legacyRecord ?? existing;
  if (incoming.incomplete || (legacy && !completeHistory)) return observed;

  const lines = new Map((existing?.lines ?? []).map(line => [line.key, line]));
  for (const next of incoming.lines) {
    const prior = lines.get(next.key);
    if (!prior) {
      lines.set(next.key, next);
      continue;
    }
    if (prior.status === 'cancelled' || next.status === 'cancelled') {
      lines.set(next.key, prior.status === 'cancelled' ? prior : next);
      continue;
    }
    if (prior.gross !== next.gross || (next.refund > 0 && next.refund < prior.refund)) return observed;
    lines.set(next.key, {
      ...next,
      refund: Math.max(prior.refund, next.refund),
      status: rank(prior.status) > rank(next.status) ? prior.status : next.status,
    });
  }
  if (lines.size > 1 && lines.has('order')) return observed;
  // Clear an earlier conflict only after re-observing every affected line.
  if (existing?.needsReview) {
    const observedKeys = new Set(incoming.lines.map(line => line.key));
    if ([...reviewKeys].some(key => !observedKeys.has(key))) return observed;
  }
  const items = [...lines.values()];
  const grossAmountPaise = items.reduce((sum, line) => sum + line.gross, 0);
  const refundAmountPaise = items.reduce((sum, line) => sum + line.refund, 0);
  if (!isAmount(grossAmountPaise) || !isAmount(refundAmountPaise) || refundAmountPaise > grossAmountPaise) {
    return observed;
  }
  const active = items.filter(line => line.status !== 'cancelled');
  const status = active.reduce((current, line) => rank(line.status) > rank(current) ? line.status : current,
    active[0]?.status ?? 'cancelled');
  const dateConflict = incoming.dateConflict || existing?.dateConflict || (existing?.lines && existing.placedAt != null &&
    incoming.placedAt != null && existing.placedAt !== incoming.placedAt);
  const placedAt = dateConflict ? null : incoming.placedAt ?? (existing?.lines ? existing.placedAt : null) ?? null;
  const { lastObservation, reviewKeys: oldReviewKeys, ...previous } = base;
  return {
    ...previous, ...incoming, id: base.id,
    ...(legacy ? { legacyRecord: existing.legacyRecord ?? existing } : {}),
    verified: true, needsReview: false, placedAt, dateConflict: !!dateConflict, lines: items, status,
    itemCount: items.length === 1 && lines.has('order') ? null : items.length,
    grossAmountPaise, refundAmountPaise, netAmountPaise: grossAmountPaise - refundAmountPaise,
  };
}

export function computeAggregates(orders, now = Date.now()) {
  const lifetime = {
    ordersPlaced: orders.length, ordersFulfilled: 0, netSpendPaise: 0,
    grossSpendPaise: 0, refundPaise: 0, avgOrderValuePaise: 0,
  };
  const byMonth = {}, byYear = {};
  let unverifiedOrders = 0, undatedOrders = 0, counted = 0;
  for (const order of orders) {
    const { grossAmountPaise: gross, refundAmountPaise: refund } = order;
    if (!order.verified || order.needsReview || !isAmount(gross) || !isAmount(refund) || refund > gross) {
      unverifiedOrders++;
      continue;
    }
    if (order.status === 'cancelled') continue;
    counted++;
    const fulfilled = Number(FULFILLED.has(order.status));
    const net = gross - refund;
    lifetime.ordersFulfilled += fulfilled;
    lifetime.grossSpendPaise += gross;
    lifetime.refundPaise += refund;
    lifetime.netSpendPaise += net;

    const date = new Date(order.placedAt);
    if (order.placedAt == null || !Number.isFinite(date.getTime())) {
      undatedOrders++;
      continue;
    }
    const year = String(date.getUTCFullYear());
    const month = `${year}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
    for (const [buckets, key] of [[byMonth, month], [byYear, year]]) {
      const bucket = buckets[key] ??= { netSpendPaise: 0, ordersFulfilled: 0 };
      bucket.netSpendPaise += net;
      bucket.ordersFulfilled += fulfilled;
    }
  }
  if (counted) lifetime.avgOrderValuePaise = Math.round(lifetime.netSpendPaise / counted);
  return { computedAt: now, lifetime, byMonth, byYear, unverifiedOrders, undatedOrders };
}
