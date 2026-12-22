import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spendingOn, spendingInMonth, spendingByCategory, monthlyTrend, frequentProducts, retailDifference, shopComparison, priceSeries, productStats, priceChanges } from '../js/dashboard.js';
import { comparePurchase } from '../js/comparison.js';
import { purchase, retail, catalog } from './helpers.mjs';

const list = [
  purchase({ id: '1', date: '2026-12-22', amount: 40, shop: 'A' }),
  purchase({ id: '2', date: '2026-12-22', productId: 'FRU001', amount: 150, shop: 'A' }),
  purchase({ id: '3', date: '2026-12-02', amount: 30, shop: 'B' }),
  purchase({ id: '4', date: '2026-11-15', amount: 25, quantity: 0.5, shop: 'B' }),
  purchase({ id: '5', date: '2026-12-20', productId: 'FRU011', quantity: 1, unit: 'piece', amount: 60, shop: 'A' }),
];

test('spending today and this month', () => {
  assert.equal(spendingOn(list, '2026-12-22'), 190);
  assert.equal(spendingInMonth(list, '2026-12'), 280);
  assert.equal(spendingInMonth(list, '2026-11'), 25);
});

test('spending by category', () => {
  assert.deepEqual(spendingByCategory(list, (id) => catalog.get(id).category), [{ category: 'fruit', amount: 210 }, { category: 'vegetable', amount: 95 }]);
});

test('monthly trend includes empty months and crosses the year', () => {
  assert.deepEqual(monthlyTrend(list, '2027-01-05', 3), [{ month: '2026-11', amount: 25 }, { month: '2026-12', amount: 280 }, { month: '2027-01', amount: 0 }]);
});

test('frequently purchased products', () => {
  assert.deepEqual(frequentProducts(list, 2).map((f) => [f.productId, f.count]), [['VEG001', 3], ['FRU001', 1]]);
});

test('retail difference counts only comparable purchases', () => {
  const refs = [retail({ price: 35, priceDate: '2026-12-22' })];
  const r = retailDifference(list, (p) => comparePurchase(p, refs));
  // Tomato 22 Dec: 40-35 = +5; 2 Dec: 30-35 = -5 (20 days, stale); 15 Nov: 50/kg vs 35 is 37 days away, unused.
  assert.deepEqual(r, { total: 0, comparable: 2, count: 5, stale: 1 });
});

test('shop comparison only for the same product and unit at two or more shops', () => {
  const groups = shopComparison(list);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].productId, 'VEG001');
  // B: 1 kg for 30 and 0.5 kg for 25 = 55 / 1.5 kg; A: 1 kg for 40.
  assert.deepEqual(groups[0].shops.map((s) => [s.shop, s.averagePrice.toFixed(2), s.count]), [['B', '36.67', 2], ['A', '40.00', 1]]);
});

test('cheapest shop is first', () => {
  const g = shopComparison([purchase({ id: 'a', shop: 'Dear', amount: 50 }), purchase({ id: 'b', shop: 'Cheap', amount: 30 })]);
  assert.deepEqual(g[0].shops.map((s) => s.shop), ['Cheap', 'Dear']);
});

test('price series groups by day, week and month, weighted by quantity', () => {
  const ps = [purchase({ id: 'a', date: '2026-12-21', quantity: 1, amount: 40 }), purchase({ id: 'b', date: '2026-12-22', quantity: 3, amount: 60 })];
  assert.deepEqual(priceSeries(ps, 'VEG001', 'day').points.map((p) => p.averagePrice), [40, 20]);
  const week = priceSeries(ps, 'VEG001', 'week');
  assert.deepEqual(week.points.map((p) => [p.period, p.averagePrice]), [['2026-12-21', 25]]);
  assert.equal(priceSeries(ps, 'VEG001', 'month').points[0].period, '2026-12');
  assert.deepEqual(priceSeries(ps, 'VEG002', 'day'), { unit: null, points: [] });
});

test('product statistics answer "average price" and "cheapest shop"', () => {
  const s = productStats(list, 'VEG001');
  assert.equal(s.unit, 'kg');
  assert.equal(s.count, 3);
  assert.equal(s.min.price, 30);
  assert.equal(s.max.price, 50);
  assert.equal(s.averagePrice, 95 / 2.5);
  assert.equal(s.cheapestShop.shop, 'B');
  assert.equal(productStats(list, 'VEG999'), null);
});

test('price changes compare the last 30 days with the 30 before', () => {
  const ps = [purchase({ id: 'a', date: '2026-11-10', amount: 30 }), purchase({ id: 'b', date: '2026-12-20', amount: 45 })];
  const [c] = priceChanges(ps, '2026-12-22', 30);
  assert.equal(c.productId, 'VEG001');
  assert.equal(c.previous, 30);
  assert.equal(c.current, 45);
  assert.equal(c.percent, 50);
});
