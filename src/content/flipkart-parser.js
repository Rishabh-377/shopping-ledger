// Chrome serializes this function for execution in the tab's isolated world.
export async function scanOrderPage({ maxPages, pageSettleMs, pageTimeoutMs }) {
  const links = 'a[href*="order_details"], a[href*="view-order"], a[href*="order_id="]';
  const errors = new Set();
  const orders = new Map();
  const statuses = [
    [/^(?:order confirmed|order placed)\b/i, 'placed'],
    [/^(?:packed|packing)\b/i, 'processing'],
    [/^(?:ready to (?:ship|dispatch)|out for pickup)\b/i, 'ready_to_dispatch'],
    [/^(?:shipped|out for delivery|arriving|on the way)\b/i, 'shipped'],
    [/^(?:order )?delivered\b/i, 'delivered'],
    [/^return requested\b/i, 'return_requested'],
    [/^(?:returned|return completed)\b/i, 'returned'],
    [/^(?:refunded|refund completed)\b/i, 'refunded'],
    [/^(?:cancelled|order cancelled)\b/i, 'cancelled'],
  ];

  function identity(anchor) {
    const url = new URL(anchor.href, location.href);
    if (url.origin !== location.origin) return null;
    const orderId = (url.searchParams.get('order_id') ??
      url.pathname.match(/\/(?:view-order|order_details)\/(OD[A-Z0-9]+)(?:\/|$)/i)?.[1])?.toUpperCase();
    const itemId = url.searchParams.get('item_id') ?? url.searchParams.get('order_item_id');
    return /^OD[A-Z0-9]{6,}$/.test(orderId ?? '') ? { orderId, itemId } : null;
  }

  function money(raw) {
    const match = raw.trim().match(/^(?:₹\s*)?(\d+|\d{1,3}(?:,\d{3})+|\d{1,2}(?:,\d{2})*,\d{3})(?:\.(\d{1,2}))?$/);
    if (!match) return null;
    const value = Number(match[1].replaceAll(',', '')) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
    return Number.isSafeInteger(value) ? value : null;
  }

  function amount(lines, label) {
    const values = lines.flatMap((line, i) => {
      const match = line.match(label);
      return match ? [money(match[1] || lines[i + 1] || '')] : [];
    });
    return values.length && values.every(value => value === values[0]) ? values[0] : null;
  }

  function placedDate(lines) {
    const dates = lines.filter(line => /^(?:order date|(?:order )?placed on|ordered on)\b/i.test(line));
    const timestamps = dates.map(line => {
      const value = line.replace(/^(?:order date|(?:order )?placed on|ordered on)\s*:?\s*/i, '')
        .replace(/^(?:mon|tue|wed|thu|fri|sat|sun),?\s+/i, '');
      const dayFirst = value.match(/^(\d{1,2})\s+([a-z]{3,9}),?\s+(\d{4})$/i);
      const monthFirst = value.match(/^([a-z]{3,9})\s+(\d{1,2}),?\s+(\d{4})$/i);
      if (!dayFirst && !monthFirst) return null;
      const [, day, month, year] = dayFirst ?? [null, monthFirst[2], monthFirst[1], monthFirst[3]];
      const index = 'january february march april may june july august september october november december'
        .split(' ').findIndex(name => [name, name.slice(0, 3)].includes(month.toLowerCase()));
      const date = new Date(Date.UTC(Number(year), index, Number(day)));
      return index >= 0 && date.getUTCDate() === Number(day) ? date.getTime() : null;
    });
    return timestamps.length && timestamps.every(date => date === timestamps[0]) ? timestamps[0] : null;
  }

  function cardFor(anchor, id) {
    const paid = id.itemId === null
      ? /^(?:amount paid|order total paid|total paid)\b/i
      : /^(?:item total|item amount paid|item price paid)\b/i;
    let fallback = [];
    let node = anchor;
    for (let depth = 0; depth < 6 && node && !['BODY', 'MAIN', 'HTML'].includes(node.tagName); depth++) {
      const others = [...node.querySelectorAll(links)].map(identity).filter(Boolean);
      if (others.some(other => other.orderId !== id.orderId || other.itemId !== id.itemId)) break;
      const lines = (node.innerText ?? '').split(/\n/).map(line => line.trim()).filter(Boolean);
      if (lines.some(line => statuses.some(([pattern]) => pattern.test(line)) ||
          /^(?:free )?replacement\b/i.test(line))) {
        if (!fallback.length) fallback = lines;
        if (lines.some(line => paid.test(line)) || node.matches('article,li,[data-order-id]')) return lines;
      }
      node = node.parentElement;
    }
    return fallback;
  }

  function readPage() {
    const snapshot = [];
    for (const anchor of document.querySelectorAll(links)) {
      if (!anchor.getClientRects().length) continue;
      const id = identity(anchor);
      if (!id) {
        errors.add('UNRECOGNIZED_ORDER_LINK');
        continue;
      }
      const lines = cardFor(anchor, id);
      snapshot.push([id, lines]);
    }
    return snapshot;
  }

  function capture(snapshot) {
    const visibleOrders = new Set(snapshot.map(([id]) => id.orderId));
    for (const [, id] of document.body.innerText.matchAll(/^(?:order id|order #)\s*[:#]?\s*(OD[A-Z0-9]+)/gim)) {
      if (!visibleOrders.has(id.toUpperCase())) errors.add('UNSUPPORTED_ORDER_CARD');
    }
    for (const [{ orderId, itemId }, lines] of snapshot) {
      const order = orders.get(orderId) ?? { orderId, lines: new Map(), conflict: false };
      orders.set(orderId, order);
      const replacement = lines.some(line => /^(?:free )?replacement\b/i.test(line));
      const statusesSeen = statuses.filter(([pattern]) => lines.some(line => pattern.test(line)));
      const status = statusesSeen.at(-1)?.[1] ?? (replacement ? 'replacement' : null);
      const cancelled = status === 'cancelled';
      // Order totals on item cards can repeat for each seller. Only read item-scoped labels there.
      const chargeLabel = itemId
        ? /^(?:item total|item amount paid|item price paid)\s*:?\s*(.*)$/i
        : /^(?:amount paid|order total paid|total paid)\s*:?\s*(.*)$/i;
      const refundLabel = itemId
        ? /^(?:item refunded|item refund received|item refund completed)\s*:?\s*(.*)$/i
        : /^(?:refunded|refund received|refund completed)\s*:?\s*(.*)$/i;
      const charge = amount(lines, chargeLabel);
      const refund = amount(lines, refundLabel);
      const refundMentioned = lines.some(line => /\brefund(?:ed|s)?\b/i.test(line));
      const explicitFree = replacement && (charge === 0 ||
        lines.some(line => /^(?:free replacement|replacement at no extra cost)$/i.test(line)));
      const voided = lines.some(line => /^(?:no payment was taken|payment not charged)$/i.test(line));
      // A replacement label can describe either the free item or the original purchase.
      // Cancellation alone does not establish that a charge was voided or refunded.
      const cancelledWithoutBalance = (charge === 0 || (charge === null && voided)) && !refundMentioned;
      const cancelledWithRefund = charge > 0 && refund === charge;
      const uncertain = !status ||
        (cancelled ? !(cancelledWithoutBalance || cancelledWithRefund)
          : replacement ? !explicitFree || charge > 0 || refundMentioned
          : charge === null || ((refundMentioned || status === 'returned') && refund === null) || refund > charge);
      const line = {
        key: itemId === null ? 'order' : `item:${itemId}`,
        status, gross: cancelled || explicitFree ? 0 : charge,
        refund: cancelled || explicitFree ? 0 : refund ?? 0,
        placedAt: placedDate(lines), uncertain,
      };
      const prior = order.lines.get(line.key);
      if (!prior) {
        order.lines.set(line.key, line);
      } else {
        const dateConflict = prior.placedAt !== null && line.placedAt !== null && prior.placedAt !== line.placedAt;
        const statusConflict = prior.status !== line.status;
        order.conflict ||= dateConflict || statusConflict || prior.gross !== line.gross || prior.refund !== line.refund ||
          prior.uncertain !== line.uncertain;
        prior.placedAt ??= line.placedAt;
      }
    }
  }

  const control = () => [...document.querySelectorAll('button,a,[role="button"]')].find(el =>
    el.getClientRects().length && (el.getAttribute('rel') === 'next' ||
      /^(?:(?:show|view|load) more(?: orders?)?|next(?: page)?)$/i
        .test((el.getAttribute('aria-label') || el.innerText || '').trim())) &&
    !el.disabled && el.getAttribute('aria-disabled') !== 'true');
  const onOrdersPage = () => /^\/account\/orders\/?$/.test(location.pathname);
  if (!onOrdersPage()) throw new Error('Open your Flipkart orders page first.');

  const emptyHistory = () => /^(?:you have no orders(?: yet)?|no orders found)[.!]?$/im.test(document.body.innerText);
  const wait = () => new Promise(resolve => setTimeout(resolve, Math.min(200, pageSettleMs)));
  let snapshot = readPage();
  const initialDeadline = Date.now() + pageTimeoutMs;
  while (!snapshot.length && !emptyHistory() && Date.now() < initialDeadline) {
    await wait();
    if (!onOrdersPage()) throw new Error('The tab left Flipkart order history during the scan.');
    snapshot = readPage();
  }
  let pagesScraped = 1;
  capture(snapshot);
  let next;
  while ((next = control())) {
    if (pagesScraped >= maxPages) { errors.add('PAGE_LIMIT'); break; }
    if (next.tagName === 'A' && next.href && !next.getAttribute('href')?.startsWith('#')) {
      errors.add('NAVIGATION_REQUIRED');
      break;
    }
    const previous = JSON.stringify(snapshot);
    next.click();
    const deadline = Date.now() + pageTimeoutMs;
    let changedAt = null;
    let observed = previous;
    do {
      await wait();
      if (!onOrdersPage()) throw new Error('The tab left Flipkart order history during the scan.');
      snapshot = readPage();
      const signature = JSON.stringify(snapshot);
      if (signature !== observed) { observed = signature; changedAt = Date.now(); }
      if (snapshot.length && observed !== previous && Date.now() - changedAt >= pageSettleMs) break;
    } while (Date.now() < deadline);
    if (!snapshot.length || observed === previous || Date.now() - changedAt < pageSettleMs) {
      errors.add('PAGINATION_STALLED');
      break;
    }
    pagesScraped++;
    capture(snapshot);
  }

  if (!orders.size && !emptyHistory()) {
    errors.add('NO_ORDER_CARDS');
  }
  const result = [...orders.values()].map(order => {
    const lines = [...order.lines.values()];
    const dates = new Set(lines.map(line => line.placedAt).filter(date => date !== null));
    if (dates.size !== 1) errors.add('UNKNOWN_ORDER_DATE');
    const incomplete = order.conflict || (lines.length > 1 && order.lines.has('order')) ||
      lines.some(line => line.uncertain);
    if (incomplete) errors.add('UNVERIFIED_ORDER');
    return { orderId: order.orderId, lines, incomplete, placedAt: dates.size === 1 ? [...dates][0] : null,
      dateConflict: dates.size > 1 };
  });
  return { orders: result, errors: [...errors], pagesScraped };
}
