import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  loadState, saveState, createBackup, parseBackup, restoreBackup, purchasesToCsv, clearAllData, emptyState,
  validateManualRetail, STORAGE_KEY, CORRUPT_PREFIX,
} from '../js/storage.js';
import { validatePurchase } from '../js/purchases.js';
import { MemoryStorage, builtIn, catalog, purchase } from './helpers.mjs';

const add = (state, input) => {
  const r = validatePurchase({ date: '2026-12-22', productId: 'VEG001', unit: 'kg', quantity: 1, amount: 40, ...input });
  assert.equal(r.ok, true);
  state.purchases.push(r.value);
  return r.value;
};

test('a new browser starts empty: no generated demo purchases', () => {
  const { state, notices, readOnly } = loadState(new MemoryStorage(), builtIn);
  assert.deepEqual(state.purchases, []);
  assert.deepEqual(notices, []);
  assert.equal(readOnly, false);
});

test('purchases survive a page refresh', () => {
  const storage = new MemoryStorage();
  const state = emptyState();
  const p = add(state, { quantity: 500, unit: 'g', amount: 20 });
  assert.deepEqual(saveState(storage, state), { ok: true });
  const reloaded = loadState(storage, builtIn).state;
  assert.deepEqual(reloaded.purchases, [p]);
});

test('corrupted storage is kept, not overwritten, and saving pauses', () => {
  const storage = new MemoryStorage({ [STORAGE_KEY]: '{"purchases": [ broken' });
  const loaded = loadState(storage, builtIn);
  assert.equal(loaded.readOnly, true);
  assert.deepEqual(loaded.state.purchases, []);
  assert.match(loaded.notices[0], /could not be read/);
  const copyKey = [...storage.map.keys()].find((k) => k.startsWith(CORRUPT_PREFIX));
  assert.equal(storage.getItem(copyKey), '{"purchases": [ broken');
  assert.equal(storage.getItem(STORAGE_KEY), '{"purchases": [ broken');
});

test('one bad stored purchase is set aside, the rest load', () => {
  const good = purchase({ id: 'good' });
  const storage = new MemoryStorage({ [STORAGE_KEY]: JSON.stringify({ ...emptyState(), purchases: [good, { id: 'bad', quantity: 0 }] }) });
  const { state, notices } = loadState(storage, builtIn);
  assert.deepEqual(state.purchases.map((p) => p.id), ['good']);
  assert.equal(state.quarantine.length, 1);
  assert.equal(state.quarantine[0].record.id, 'bad');
  assert.match(notices[0], /1 saved purchase/);
});

test('a full storage reports an error instead of throwing', () => {
  const state = emptyState();
  add(state, {});
  const result = saveState(new MemoryStorage({}, { quota: 10 }), state);
  assert.equal(result.ok, false);
  assert.match(result.message, /storage is full/);
});

test('version 1 data is migrated: demo rows dropped, unknown names become custom products, never Egg', () => {
  const v1 = [
    { id: 'seed-Tomato-0', product: 'Tomato', category: 'Vegetable', date: '2026-12-20', qty: 1, price: 30, shop: 'Local vendor' },
    { id: 'abc', product: 'Bhindi(Ladies Finger)', category: 'Vegetable', date: '2026-12-21', qty: 0.5, price: 60, shop: 'Horamavu market' },
    { id: 'def', product: 'Dragon Fruit', category: 'Fruit', date: '2026-12-21', qty: 1, price: 200, shop: '' },
  ];
  const storage = new MemoryStorage({ 'smart-grocery-purchases-v1': JSON.stringify(v1) });
  const { state, notices, migrated } = loadState(storage, builtIn);
  assert.equal(migrated, true);
  assert.equal(state.purchases.length, 2);
  const [okra, dragon] = state.purchases;
  assert.equal(okra.productId, 'VEG011');
  assert.equal(okra.amount, 30);
  assert.equal(okra.unit, 'kg');
  assert.equal(dragon.productId, state.customProducts[0].id);
  assert.equal(state.customProducts[0].name, 'Dragon Fruit');
  assert.equal(state.customProducts[0].category, 'fruit');
  assert.ok(state.shops.includes('Horamavu market'));
  assert.match(notices[0], /Skipped 1 generated demo purchase/);
  assert.ok(storage.getItem('smart-grocery-purchases-v1'), 'old data is left in place');
});

test('export, clear and import restores the purchase history exactly', () => {
  const storage = new MemoryStorage();
  const state = emptyState();
  add(state, { quantity: 500, unit: 'g', amount: 20 });
  add(state, { productId: 'FRU002', quantity: 1, unit: 'dozen', amount: 60, variety: 'Yelakki', shop: 'Supermarket', notes: 'a "quoted" note' });
  state.favorites = ['VEG001'];
  state.customProducts.push({ id: 'CUS-x', name: 'Chow Chow', category: 'vegetable', emoji: '🥬', aliases: [], varieties: [], localName: null, defaultUnit: 'kg', active: true });
  add(state, { productId: 'CUS-x', quantity: 1, amount: 35 });
  saveState(storage, state);

  const file = JSON.stringify(createBackup(state));
  clearAllData(storage);
  assert.equal(storage.length, 0);

  const fresh = loadState(storage, builtIn).state;
  const { state: restored, report } = restoreBackup(fresh, parseBackup(file), builtIn);
  assert.deepEqual(restored.purchases, state.purchases);
  assert.deepEqual(restored.customProducts, state.customProducts);
  assert.deepEqual(restored.favorites, ['VEG001']);
  assert.deepEqual(report, { added: 3, duplicates: 0, rejected: 0, productsAdded: 1, productsMatched: 0, retailAdded: 0 });
  assert.deepEqual(saveState(storage, restored), { ok: true });
  assert.deepEqual(loadState(storage, builtIn).state.purchases, state.purchases);
});

test('importing the same backup twice adds nothing the second time', () => {
  const state = emptyState();
  add(state, {});
  const backup = parseBackup(JSON.stringify(createBackup(state)));
  const once = restoreBackup(emptyState(), backup, builtIn).state;
  const twice = restoreBackup(once, backup, builtIn);
  assert.equal(twice.state.purchases.length, 1);
  assert.equal(twice.report.duplicates, 1);
  assert.equal(twice.report.added, 0);
});

test('the same purchase under a different id (another device) is a duplicate', () => {
  const state = emptyState();
  const p = add(state, {});
  const other = { ...createBackup(emptyState()), data: { ...createBackup(emptyState()).data, purchases: [{ ...p, id: 'other-device' }] } };
  const { report } = restoreBackup(state, other, builtIn);
  assert.equal(report.duplicates, 1);
});

test('a custom product with an existing name is matched, not duplicated', () => {
  const backup = createBackup(emptyState());
  backup.data.customProducts = [{ id: 'CUS-other', name: 'tomato', category: 'vegetable', defaultUnit: 'kg' }];
  backup.data.purchases = [purchase({ id: 'x', productId: 'CUS-other' })];
  const { state, report } = restoreBackup(emptyState(), backup, builtIn);
  assert.equal(report.productsMatched, 1);
  assert.equal(state.customProducts.length, 0);
  assert.equal(state.purchases[0].productId, 'VEG001');
});

test('invalid records in a backup are set aside, valid ones imported', () => {
  const backup = createBackup(emptyState());
  backup.data.purchases = [purchase({ id: 'ok' }), purchase({ id: 'zero', quantity: 0 }), purchase({ id: 'ghost', productId: 'VEG999' })];
  const { state, report } = restoreBackup(emptyState(), backup, builtIn);
  assert.deepEqual(state.purchases.map((p) => p.id), ['ok']);
  assert.equal(report.rejected, 2);
  assert.equal(state.quarantine.length, 2);
});

test('replace mode drops current data', () => {
  const current = emptyState();
  add(current, { amount: 99 });
  const incoming = emptyState();
  add(incoming, { amount: 11 });
  const { state } = restoreBackup(current, parseBackup(JSON.stringify(createBackup(incoming))), builtIn, { mode: 'replace' });
  assert.deepEqual(state.purchases.map((p) => p.amount), [11]);
});

for (const [name, text, message] of [
  ['invalid JSON', '{nope', /not valid JSON/],
  ['another app', '{"app":"other","schemaVersion":2,"data":{"purchases":[]}}', /not a Smart Grocery/],
  ['wrong version', '{"app":"smart-grocery-price-tracker","schemaVersion":9,"data":{"purchases":[]}}', /Unsupported backup version 9/],
  ['no purchases', '{"app":"smart-grocery-price-tracker","schemaVersion":2,"data":{}}', /no purchase list/],
]) {
  test(`rejects a backup with ${name}`, () => assert.throws(() => parseBackup(text), message));
}

test('CSV export quotes text, neutralises formulas and keeps units', () => {
  const csv = purchasesToCsv([
    purchase({ notes: '=HYPERLINK("x")', shop: 'Shop, "Big"' }),
    purchase({ id: 'p2', productId: 'FRU002', quantity: 1, unit: 'dozen', amount: 60 }),
  ], catalog);
  const lines = csv.replace('\uFEFF', '').trim().split('\r\n');
  assert.equal(lines.length, 3);
  assert.equal(lines[0], 'Date,Product,Category,Variety,Quantity,Unit,Weight (kg),Amount paid (INR),Price per unit (INR),Per,Shop,Notes,Product ID,Purchase ID');
  assert.equal(lines[1], '2026-12-22,"Tomato","Vegetables","",1,kg,,40.00,40.00,kg,"Shop, ""Big""","\'=HYPERLINK(""x"")",VEG001,p-test');
  assert.equal(lines[2], '2026-12-22,"Banana","Fruits","",1,dozen,,60.00,5.00,piece,"Horamavu Local Market","",FRU002,p2');
});

test('manual retail prices are validated and duplicates refused', () => {
  const knownProduct = (id) => Boolean(catalog.get(id));
  const ok = validateManualRetail({ productId: 'VEG001', price: '35', unit: 'kg', priceDate: '2026-12-22', source: 'Paper' }, { knownProduct, today: '2026-12-22' });
  assert.equal(ok.ok, true);
  assert.equal(ok.value.price, 35);
  const dup = validateManualRetail({ productId: 'VEG001', price: '36', unit: 'kg', priceDate: '2026-12-22', source: 'paper' }, { knownProduct, today: '2026-12-22', existing: [ok.value] });
  assert.equal(dup.ok, false);
  assert.ok(validateManualRetail({ productId: 'VEG001', price: '-1', unit: 'kg', priceDate: '2026-12-22' }, { knownProduct, today: '2026-12-22' }).problems.some((p) => /above zero/.test(p)));
  assert.ok(validateManualRetail({ productId: 'VEG001', price: '1', unit: 'kg', priceDate: '2026-12-30' }, { knownProduct, today: '2026-12-22' }).problems.some((p) => /future/.test(p)));
});

test('clearing data removes only this app\'s keys', () => {
  const storage = new MemoryStorage({ [STORAGE_KEY]: '{}', [`${CORRUPT_PREFIX}x`]: 'x', 'smart-grocery-purchases-v1': '[]', 'other-app': 'keep' });
  clearAllData(storage);
  assert.deepEqual([...storage.map.keys()], ['other-app']);
});
