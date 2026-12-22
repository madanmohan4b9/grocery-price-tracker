// Spending and price analytics for the dashboard and history screens. Pure functions over purchases.
import { unitPrices, totalAmount } from './purchases.js';
import { addDays, monthKey, round, weekStart } from './util.js';

export function spendingOn(purchases, date) {
  return totalAmount(purchases.filter((p) => p.date === date));
}

export function spendingInMonth(purchases, month) {
  return totalAmount(purchases.filter((p) => monthKey(p.date) === month));
}

/** Spending per category for the given purchases: [{ category, amount }], largest first. */
export function spendingByCategory(purchases, categoryOf) {
  const totals = new Map();
  for (const p of purchases) {
    const c = categoryOf(p.productId) ?? 'other';
    totals.set(c, (totals.get(c) ?? 0) + p.amount);
  }
  return [...totals].map(([category, amount]) => ({ category, amount: round(amount) })).sort((a, b) => b.amount - a.amount);
}

/** Total per month for the `count` months ending with `today`'s month, oldest first, including empty months. */
export function monthlyTrend(purchases, today, count = 6) {
  const months = [];
  let [y, m] = today.slice(0, 7).split('-').map(Number);
  for (let i = 0; i < count; i++) {
    months.unshift(`${y}-${String(m).padStart(2, '0')}`);
    m -= 1;
    if (m === 0) { m = 12; y -= 1; }
  }
  return months.map((month) => ({ month, amount: spendingInMonth(purchases, month) }));
}

/** Most often bought products: [{ productId, count, amount }]. */
export function frequentProducts(purchases, limit = 5) {
  const counts = new Map();
  for (const p of purchases) {
    const c = counts.get(p.productId) ?? { productId: p.productId, count: 0, amount: 0, lastDate: '' };
    c.count++;
    c.amount += p.amount;
    if (p.date > c.lastDate) c.lastDate = p.date;
    counts.set(p.productId, c);
  }
  return [...counts.values()].sort((a, b) => b.count - a.count || b.lastDate.localeCompare(a.lastDate)).slice(0, limit);
}

/**
 * Sum of (purchase price − retail reference) × quantity over purchases that have a usable comparison.
 * `compare(p)` returns the comparison result for a purchase. This is a difference versus the retail
 * reference, not money saved.
 */
export function retailDifference(purchases, compare) {
  let total = 0;
  let comparable = 0;
  let stale = 0;
  for (const p of purchases) {
    const c = compare(p);
    if (c?.status !== 'ok') continue;
    total += c.totalDifference;
    comparable++;
    if (c.stale) stale++;
  }
  return { total: round(total), comparable, count: purchases.length, stale };
}

/**
 * Per product and unit, the average price paid at each shop.
 * Only products bought at two or more shops in the same unit are returned, cheapest shop first.
 */
export function shopComparison(purchases) {
  const groups = new Map();
  for (const p of purchases) {
    const shop = p.shop || 'Unspecified shop';
    for (const [unit, price] of Object.entries(unitPrices(p))) {
      const key = `${p.productId}|${unit}`;
      if (!groups.has(key)) groups.set(key, { productId: p.productId, unit, shops: new Map() });
      const s = groups.get(key).shops.get(shop) ?? { shop, total: 0, quantity: 0, count: 0 };
      s.total += p.amount;
      s.quantity += p.amount / price;
      s.count++;
      groups.get(key).shops.set(shop, s);
    }
  }
  return [...groups.values()]
    .filter((g) => g.shops.size >= 2)
    .map((g) => ({
      productId: g.productId,
      unit: g.unit,
      shops: [...g.shops.values()]
        .map((s) => ({ shop: s.shop, averagePrice: s.total / s.quantity, count: s.count }))
        .sort((a, b) => a.averagePrice - b.averagePrice),
    }));
}

/**
 * Quantity-weighted average price per unit for one product, grouped by day, week or month.
 * Returns { unit, points: [{ period, averagePrice, quantity }] } for the unit most purchases use.
 */
export function priceSeries(purchases, productId, granularity = 'day') {
  const own = purchases.filter((p) => p.productId === productId);
  const unit = dominantUnit(own);
  if (!unit) return { unit: null, points: [] };
  const periodOf = { day: (d) => d, week: weekStart, month: monthKey }[granularity];
  const buckets = new Map();
  for (const p of own) {
    const price = unitPrices(p)[unit];
    if (price === undefined) continue;
    const period = periodOf(p.date);
    const b = buckets.get(period) ?? { period, amount: 0, quantity: 0 };
    b.amount += p.amount;
    b.quantity += p.amount / price;
    buckets.set(period, b);
  }
  const points = [...buckets.values()]
    .sort((a, b) => a.period.localeCompare(b.period))
    .map((b) => ({ period: b.period, averagePrice: b.amount / b.quantity, quantity: b.quantity }));
  return { unit, points };
}

function dominantUnit(purchases) {
  const counts = new Map();
  for (const p of purchases) for (const unit of Object.keys(unitPrices(p))) counts.set(unit, (counts.get(unit) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}

/** Average, cheapest and dearest price and cheapest shop for one product in its main unit. */
export function productStats(purchases, productId) {
  const own = purchases.filter((p) => p.productId === productId);
  const unit = dominantUnit(own);
  if (!unit) return null;
  let amount = 0;
  let quantity = 0;
  let min = null;
  let max = null;
  for (const p of own) {
    const price = unitPrices(p)[unit];
    if (price === undefined) continue;
    amount += p.amount;
    quantity += p.amount / price;
    if (!min || price < min.price) min = { price, date: p.date, shop: p.shop };
    if (!max || price > max.price) max = { price, date: p.date, shop: p.shop };
  }
  const shops = shopComparison(own).find((g) => g.unit === unit)?.shops ?? [];
  return {
    unit,
    count: own.length,
    totalSpent: totalAmount(own),
    averagePrice: amount / quantity,
    min,
    max,
    cheapestShop: shops[0] ?? null,
  };
}

/**
 * Average price this period vs the previous period of the same length, per product and unit.
 * Products bought in both periods only. Sorted by largest rise first.
 */
export function priceChanges(purchases, today, days = 30) {
  const startCurrent = addDays(today, -(days - 1));
  const startPrevious = addDays(startCurrent, -days);
  const avg = (list, productId, unit) => {
    let amount = 0;
    let quantity = 0;
    for (const p of list) {
      if (p.productId !== productId) continue;
      const price = unitPrices(p)[unit];
      if (price === undefined) continue;
      amount += p.amount;
      quantity += p.amount / price;
    }
    return quantity ? amount / quantity : null;
  };
  const current = purchases.filter((p) => p.date >= startCurrent && p.date <= today);
  const previous = purchases.filter((p) => p.date >= startPrevious && p.date < startCurrent);
  const keys = new Set();
  for (const p of current) for (const unit of Object.keys(unitPrices(p))) keys.add(`${p.productId}|${unit}`);
  const out = [];
  for (const key of keys) {
    const [productId, unit] = key.split('|');
    const now = avg(current, productId, unit);
    const before = avg(previous, productId, unit);
    if (now === null || before === null) continue;
    out.push({ productId, unit, current: now, previous: before, change: now - before, percent: ((now - before) / before) * 100 });
  }
  return out.sort((a, b) => b.percent - a.percent);
}
