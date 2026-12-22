import { test } from 'node:test';
import assert from 'node:assert/strict';
import { comparePurchase, indicatorFor, freshness } from '../js/comparison.js';
import { purchase, retail } from './helpers.mjs';

test('retail ₹35/kg vs purchase ₹40/kg is ₹5/kg (14.29%) above, ₹10 on 2 kg', () => {
  const c = comparePurchase(purchase({ quantity: 2, amount: 80 }), [retail()]);
  assert.equal(c.status, 'ok');
  assert.equal(c.unit, 'kg');
  assert.equal(c.purchasePrice, 40);
  assert.equal(c.referencePrice, 35);
  assert.equal(c.difference, 5);
  assert.equal(c.percent.toFixed(2), '14.29');
  assert.equal(c.totalDifference, 10);
  assert.equal(c.indicator, 'above');
  assert.equal(c.stale, false);
});

test('missing reference data is "unavailable", never ₹0', () => {
  const c = comparePurchase(purchase(), []);
  assert.deepEqual(c, { status: 'unavailable', reason: 'No reference price for this product.', nearest: null });
});

test('a zero or negative reference price is ignored, not divided by', () => {
  assert.equal(comparePurchase(purchase(), [retail({ price: 0 })]).status, 'unavailable');
  assert.equal(comparePurchase(purchase(), [retail({ price: -3 })]).status, 'unavailable');
});

test('a reference from last week keeps its original date and is flagged stale', () => {
  const c = comparePurchase(purchase({ date: '2026-12-22' }), [retail({ priceDate: '2026-12-15' })]);
  assert.equal(c.status, 'ok');
  assert.equal(c.reference.priceDate, '2026-12-15');
  assert.equal(c.gapDays, 7);
  assert.equal(c.stale, true);
});

test('a reference older than the maximum age is not used', () => {
  const c = comparePurchase(purchase({ date: '2026-12-22' }), [retail({ priceDate: '2026-10-01' })]);
  assert.equal(c.status, 'unavailable');
  assert.equal(c.nearest.priceDate, '2026-10-01');
  assert.match(c.reason, /82 days before/);
});

test('the reference closest to the purchase date is used', () => {
  const refs = [retail({ priceDate: '2026-12-01', price: 20 }), retail({ priceDate: '2026-12-21', price: 38 }), retail({ priceDate: '2026-12-10', price: 30 })];
  assert.equal(comparePurchase(purchase(), refs).referencePrice, 38);
});

test('only matching varieties are compared', () => {
  const refs = [retail({ variety: 'Hybrid', price: 30 }), retail({ variety: 'Local', price: 50 })];
  assert.equal(comparePurchase(purchase({ variety: 'local' }), refs).referencePrice, 50);
  assert.equal(comparePurchase(purchase({ variety: 'Hybrid' }), refs).referencePrice, 30);
  const missing = comparePurchase(purchase({ variety: 'Cherry' }), refs);
  assert.equal(missing.status, 'unavailable');
  assert.match(missing.reason, /Cherry/);
});

test('a purchase without a variety is not compared when the reference has several', () => {
  const c = comparePurchase(purchase(), [retail({ variety: 'Hybrid' }), retail({ variety: 'Local' })]);
  assert.equal(c.status, 'unavailable');
  assert.match(c.reason, /Set the variety/);
});

test('a reference without a variety is used, with a note, for a purchase that has one', () => {
  const c = comparePurchase(purchase({ variety: 'Local' }), [retail()]);
  assert.equal(c.status, 'ok');
  assert.deepEqual(c.notes, ['The reference does not state a variety.']);
});

test('three pieces are not compared against a per-kg price', () => {
  const c = comparePurchase(purchase({ productId: 'FRU011', quantity: 3, unit: 'piece', amount: 150 }), [retail({ productId: 'FRU011', price: 60 })]);
  assert.equal(c.status, 'unavailable');
  assert.match(c.reason, /Units differ: you bought by piece, the reference is per kg/);
});

test('pieces with an actual weight are compared per kg', () => {
  const c = comparePurchase(purchase({ productId: 'FRU011', quantity: 3, unit: 'piece', amount: 150, weightKg: 2.5 }), [retail({ productId: 'FRU011', price: 60 })]);
  assert.equal(c.status, 'ok');
  assert.equal(c.purchasePrice, 60);
  assert.equal(c.indicator, 'near');
});

test('a per-dozen reference is compared per piece', () => {
  const c = comparePurchase(purchase({ productId: 'FRU002', quantity: 6, unit: 'piece', amount: 30 }), [retail({ productId: 'FRU002', unit: 'dozen', price: 72 })]);
  assert.equal(c.referencePrice, 6);
  assert.equal(c.purchasePrice, 5);
  assert.equal(c.indicator, 'below');
});

test('bunches only compare with bunches', () => {
  const p = purchase({ productId: 'VEG022', quantity: 1, unit: 'bunch', amount: 10 });
  assert.equal(comparePurchase(p, [retail({ productId: 'VEG022', unit: 'kg', price: 80 })]).status, 'unavailable');
  assert.equal(comparePurchase(p, [retail({ productId: 'VEG022', unit: 'bunch', price: 10 })]).indicator, 'near');
});

test('indicator uses the configurable tolerance band', () => {
  assert.equal(indicatorFor(-5.01, 5), 'below');
  assert.equal(indicatorFor(-5, 5), 'near');
  assert.equal(indicatorFor(5, 5), 'near');
  assert.equal(indicatorFor(5.01, 5), 'above');
  assert.equal(indicatorFor(8, 10), 'near');
  assert.equal(indicatorFor(NaN), null);
});

test('very large prices compute without overflow', () => {
  const c = comparePurchase(purchase({ amount: 99999 }), [retail({ price: 1 })]);
  assert.equal(c.difference, 99998);
  assert.equal(c.indicator, 'above');
});

test('freshness of market prices relative to today', () => {
  assert.deepEqual(freshness('2026-12-21', '2026-12-22', 2), { state: 'fresh', ageDays: 1 });
  assert.deepEqual(freshness('2026-12-15', '2026-12-22', 2), { state: 'stale', ageDays: 7 });
  assert.deepEqual(freshness(null, '2026-12-22'), { state: 'unknown', ageDays: null });
});
