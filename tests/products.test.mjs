import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildCatalog, searchProducts, validateCustomProduct, validateCatalogData } from '../js/products.js';
import { builtIn, catalog } from './helpers.mjs';

test('the built-in catalog is valid and has every product from the requirements', () => {
  assert.deepEqual(validateCatalogData({ products: builtIn }), []);
  const required = ['Tomato', 'Onion', 'Potato', 'Carrot', 'Beans', 'Brinjal', 'Cabbage', 'Cauliflower', 'Capsicum', 'Cucumber', 'Ladies Finger', 'Bitter Gourd', 'Bottle Gourd', 'Ridge Gourd', 'Snake Gourd', 'Drumstick', 'Beetroot', 'Radish', 'Green Chilli', 'Ginger', 'Garlic', 'Coriander', 'Mint', 'Spinach', 'Green Peas', 'Apple', 'Banana', 'Orange', 'Grapes', 'Pomegranate', 'Papaya', 'Watermelon', 'Muskmelon', 'Guava', 'Sapota', 'Pineapple', 'Sweet Lime', 'Mango', 'Custard Apple'];
  const names = new Set(builtIn.map((p) => p.name));
  assert.deepEqual(required.filter((n) => !names.has(n)), []);
});

test('search finds products by name, alias and partial text', () => {
  assert.equal(searchProducts(catalog, 'tomato')[0].name, 'Tomato');
  assert.equal(searchProducts(catalog, 'Bhindi')[0].name, 'Ladies Finger');
  assert.equal(searchProducts(catalog, 'okra')[0].name, 'Ladies Finger');
  assert.equal(searchProducts(catalog, 'palak')[0].name, 'Spinach');
  assert.equal(searchProducts(catalog, 'cantaloupe')[0].name, 'Muskmelon');
  assert.ok(searchProducts(catalog, 'gourd').length >= 5);
  assert.deepEqual(searchProducts(catalog, 'xyzzy'), []);
});

test('search filters by category and ranks favourites first', () => {
  assert.ok(searchProducts(catalog, '', { category: 'fruit' }).every((p) => p.category === 'fruit'));
  const plain = searchProducts(catalog, 'gourd').map((p) => p.id);
  const fav = searchProducts(catalog, 'gourd', { favorites: ['VEG015'] }).map((p) => p.id);
  assert.notEqual(plain[0], 'VEG015');
  assert.equal(fav[0], 'VEG015');
});

test('inactive products are hidden from search unless asked for', () => {
  const c = buildCatalog(builtIn, [{ id: 'CUS-1', name: 'Kohlrabi', category: 'vegetable', aliases: [], varieties: [], localName: null, defaultUnit: 'kg', active: false }]);
  assert.deepEqual(searchProducts(c, 'kohlrabi'), []);
  assert.equal(searchProducts(c, 'kohlrabi', { includeInactive: true })[0].id, 'CUS-1');
});

test('a custom product can be added without touching code', () => {
  const r = validateCustomProduct({ name: 'Chow Chow', category: 'vegetable', defaultUnit: 'kg', aliases: 'Chayote, Seeme Badnekai', varieties: '' }, catalog);
  assert.equal(r.ok, true);
  assert.equal(r.value.name, 'Chow Chow');
  assert.deepEqual(r.value.aliases, ['Chayote', 'Seeme Badnekai']);
  assert.match(r.value.id, /^CUS-/);
  const c = buildCatalog(builtIn, [r.value]);
  assert.equal(searchProducts(c, 'chayote')[0].name, 'Chow Chow');
});

test('duplicate product names and aliases are rejected', () => {
  assert.match(validateCustomProduct({ name: 'tomato', category: 'vegetable', defaultUnit: 'kg' }, catalog).errors.name, /already used by Tomato/);
  assert.match(validateCustomProduct({ name: 'Tamatar', category: 'vegetable', defaultUnit: 'kg' }, catalog).errors.name, /already used by Tomato/);
  assert.match(validateCustomProduct({ name: 'New thing', aliases: 'Okra', category: 'vegetable', defaultUnit: 'kg' }, catalog).errors.name, /Ladies Finger/);
  assert.ok(validateCustomProduct({ name: 'X', aliases: 'x', category: 'vegetable', defaultUnit: 'kg' }, catalog).errors.aliases);
});

test('editing a custom product does not clash with itself', () => {
  const first = validateCustomProduct({ name: 'Chow Chow', category: 'vegetable', defaultUnit: 'kg' }, catalog).value;
  const c = buildCatalog(builtIn, [first]);
  const edited = validateCustomProduct({ name: 'Chow Chow', category: 'vegetable', defaultUnit: 'piece' }, c, first);
  assert.equal(edited.ok, true);
  assert.equal(edited.value.id, first.id);
  assert.equal(validateCustomProduct({ name: 'Chow Chow', category: 'vegetable', defaultUnit: 'kg' }, c).ok, false);
});

test('catalog validation catches duplicates, bad ids, empty lists and bad units', () => {
  assert.deepEqual(validateCatalogData({ products: [] }), ['products is empty']);
  assert.deepEqual(validateCatalogData({}), ['products must be an array']);
  const p = { id: 'VEG001', name: 'A', category: 'vegetable', aliases: [], varieties: [], localName: null, defaultUnit: 'kg', active: true };
  const problems = validateCatalogData({ products: [p, { ...p, name: 'Z' }, { ...p, id: 'VEG002', name: 'a' }, { ...p, id: 'X1', name: 'B', defaultUnit: 'litre' }] });
  assert.ok(problems.some((m) => /duplicate id/.test(m)));
  assert.ok(problems.some((m) => /"a" is also used/.test(m)));
  assert.ok(problems.some((m) => /id must look like/.test(m)));
  assert.ok(problems.some((m) => /defaultUnit/.test(m)));
});
