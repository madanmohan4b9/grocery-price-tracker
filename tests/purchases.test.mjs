import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validatePurchase, unitPrices, primaryUnitPrice, measures, findDuplicate, filterPurchases } from '../js/purchases.js';
import { purchase } from './helpers.mjs';

const valid = (input) => {
  const r = validatePurchase({ date: '2026-12-22', productId: 'VEG001', unit: 'kg', ...input }, { today: '2026-12-22' });
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  return r.value;
};

test('500 g of tomatoes for ₹20 is ₹40/kg', () => {
  assert.deepEqual(primaryUnitPrice(valid({ quantity: 500, unit: 'g', amount: 20 })), { value: 40, unit: 'kg' });
});

test('1.5 kg of potatoes for ₹60 is ₹40/kg', () => {
  assert.deepEqual(primaryUnitPrice(valid({ productId: 'VEG003', quantity: 1.5, amount: 60 })), { value: 40, unit: 'kg' });
});

test('a dozen is twelve pieces', () => {
  const p = valid({ productId: 'FRU002', quantity: 2, unit: 'dozen', amount: 120 });
  assert.deepEqual(measures(p), { piece: 24 });
  assert.deepEqual(unitPrices(p), { piece: 5 });
});

test('pieces have no per-kg price unless a weight is given', () => {
  const p = valid({ productId: 'FRU011', quantity: 3, unit: 'piece', amount: 150 });
  assert.deepEqual(unitPrices(p), { piece: 50 });
  const weighed = valid({ productId: 'FRU011', quantity: 3, unit: 'piece', amount: 150, weightKg: 3 });
  assert.deepEqual(unitPrices(weighed), { piece: 50, kg: 50 });
  assert.deepEqual(primaryUnitPrice(weighed), { value: 50, unit: 'kg' });
});

test('a bunch is never converted to a weight by assumption', () => {
  const p = valid({ productId: 'VEG022', quantity: 2, unit: 'bunch', amount: 30 });
  assert.deepEqual(unitPrices(p), { bunch: 15 });
});

test('the weight field is ignored for kg and g purchases', () => {
  assert.equal(valid({ quantity: 1, amount: 40, weightKg: 5 }).weightKg, null);
});

test('decimal quantities are kept exactly', () => {
  const p = valid({ quantity: 0.25, amount: 10 });
  assert.equal(p.quantity, 0.25);
  assert.equal(primaryUnitPrice(p).value, 40);
});

for (const [name, input, field] of [
  ['zero quantity', { quantity: 0, amount: 20 }, 'quantity'],
  ['negative quantity', { quantity: -1, amount: 20 }, 'quantity'],
  ['missing quantity', { quantity: NaN, amount: 20 }, 'quantity'],
  ['zero amount', { quantity: 1, amount: 0 }, 'amount'],
  ['negative amount', { quantity: 1, amount: -5 }, 'amount'],
  ['very large amount', { quantity: 1, amount: 1e9 }, 'amount'],
  ['very large quantity', { quantity: 100000, amount: 20 }, 'quantity'],
  ['unknown unit', { quantity: 1, unit: 'litre', amount: 20 }, 'unit'],
  ['invalid date', { quantity: 1, amount: 20, date: '2026-02-30' }, 'date'],
  ['future date', { quantity: 1, amount: 20, date: '2026-12-23' }, 'date'],
  ['missing product', { quantity: 1, amount: 20, productId: '' }, 'productId'],
  ['zero weight', { quantity: 1, unit: 'piece', amount: 20, weightKg: 0 }, 'weightKg'],
]) {
  test(`rejects ${name}`, () => {
    const r = validatePurchase({ date: '2026-12-22', productId: 'VEG001', unit: 'kg', ...input }, { today: '2026-12-22' });
    assert.equal(r.ok, false);
    assert.ok(r.errors[field], `expected an error on ${field}, got ${JSON.stringify(r.errors)}`);
  });
}

test('rejects a product that is not in the catalog', () => {
  const r = validatePurchase({ date: '2026-12-22', productId: 'VEG999', unit: 'kg', quantity: 1, amount: 1 }, { productExists: () => false });
  assert.equal(r.errors.productId, 'This product is not in the catalog.');
});

test('finds a purchase entered twice, but not itself', () => {
  const a = purchase({ id: 'a' });
  assert.equal(findDuplicate([a], { ...a, id: 'b' }), a);
  assert.equal(findDuplicate([a], a), null);
  assert.equal(findDuplicate([a], { ...a, id: 'b', amount: 41 }), null);
});

test('filters by date range, product, shop and text, newest first', () => {
  const list = [
    purchase({ id: '1', date: '2026-12-01', shop: 'A' }),
    purchase({ id: '2', date: '2026-12-10', productId: 'VEG002', shop: 'B' }),
    purchase({ id: '3', date: '2026-12-20', shop: 'B', notes: 'ripe' }),
  ];
  const names = { VEG001: 'Tomato', VEG002: 'Onion' };
  const opts = { productName: (id) => names[id], productCategory: () => 'vegetable' };
  assert.deepEqual(filterPurchases(list, { from: '2026-12-05' }, opts).map((p) => p.id), ['3', '2']);
  assert.deepEqual(filterPurchases(list, { productId: 'VEG001' }, opts).map((p) => p.id), ['3', '1']);
  assert.deepEqual(filterPurchases(list, { shop: 'B' }, opts).map((p) => p.id), ['3', '2']);
  assert.deepEqual(filterPurchases(list, { text: 'onion' }, opts).map((p) => p.id), ['2']);
  assert.deepEqual(filterPurchases(list, { text: 'RIPE' }, opts).map((p) => p.id), ['3']);
  assert.deepEqual(filterPurchases(list, { to: '2026-12-01' }, opts).map((p) => p.id), ['1']);
});
