import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseBillText } from '../js/bill.js';
import { buildCatalog } from '../js/products.js';
import { builtIn } from './helpers.mjs';

const catalog = buildCatalog(builtIn);

test('shown thermal bill parses items, date, shop, net and round-off', () => {
  const text = `OM SHAKTHI
VEGETABLE AND FRUITS STORE
BANJARA LAYOUT B-CORE-43
BILL#89709 08/12/26
ITEM NAME QTY/WT RATE AMT
PAPAYA 1.385 35.00 48.47
AMLA 0.220 140.00 30.80
GALAPPLE 0.305 280.00 85.40
PALAK 1X 15.00 15.00
NON PLU 0.850 110.00 93.50
NET ₹273.00
ROUND OFF -0.17`;
  const parsed = parseBillText(text, catalog, { today: '2026-12-30' });
  assert.equal(parsed.date, '2026-12-08');
  assert.match(parsed.shop, /OM SHAKTHI VEGETABLE AND FRUITS STORE/);
  assert.equal(parsed.lines.length, 5);
  assert.deepEqual(parsed.lines.map((r) => [r.rawName, r.productId, r.quantity, r.unit, r.amount]), [
    ['PAPAYA', 'FRU006', 1.385, 'kg', 48.47],
    ['AMLA', 'FRU018', .220, 'kg', 30.80],
    ['GALAPPLE', 'FRU009', .305, 'kg', 85.40],
    ['PALAK', 'VEG024', 1, 'bunch', 15],
    ['NON PLU', '', .850, 'kg', 93.50],
  ]);
  assert.equal(parsed.lineTotal, 273.17);
  assert.equal(parsed.netTotal, 273);
  assert.equal(parsed.roundOff, -.17);
});
