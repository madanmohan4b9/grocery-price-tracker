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
    ['GALAPPLE', 'FRU001', .305, 'kg', 85.40],
    ['PALAK', 'VEG024', 1, 'bunch', 15],
    ['NON PLU', '', .850, 'kg', 93.50],
  ]);
  assert.equal(parsed.lineTotal, 273.17);
  assert.equal(parsed.netTotal, 273);
  assert.equal(parsed.roundOff, -.17);
});

test('OCR item name and numeric values on separate lines are paired', () => {
  const text = `Ma
1.385 35.00 48.47
im
0.220 140.00 30.80
oa
0.305 280.00 85.40
PALAK
1X 15.00 15.00
NON PLU
0.850 110.00 93.50`;
  const parsed = parseBillText(text, catalog, { today: '2026-12-30' });
  assert.deepEqual(parsed.lines.map((r) => [r.rawName, r.quantity, r.rate, r.amount]), [
    ['Ma', 1.385, 35, 48.47],
    ['im', .220, 140, 30.80],
    ['oa', .305, 280, 85.40],
    ['PALAK', 1, 15, 15],
    ['NON PLU', .850, 110, 93.50],
  ]);
});

test('thermal OCR fragments recover quantity, amount and product suggestions', () => {
  const text = `I ll 1.385 34 00 48.47
MA lop 14000 30.80
VALAPPLE 305 080 00 85.40
EF PALAK 1X 15.00 15.00
NON PLU v.850 110.00 93.50`;
  const parsed = parseBillText(text, catalog, { today: '2026-12-30' });
  assert.deepEqual(parsed.lines.map((r) => [r.rawName, r.productId, r.quantity, r.rate, r.amount]), [
    ['I ll', 'FRU006', 1.385, 35, 48.47],
    ['MA lop', 'FRU018', .22, 140, 30.80],
    ['VALAPPLE', 'FRU001', .305, 280, 85.40],
    ['EF PALAK', 'VEG024', 1, 15, 15],
    ['NON PLU', '', .850, 110, 93.50],
  ]);
});

test('OCR date, shop and round-off corrections recover the shown bill', () => {
  const text = `Ne
Very Hs SHAK THI
) NN Jag ANE Fy pe TORE
by qo CRYO 15 pope 43
§ N09 0812/26 20:51:00
I ll 1.385 34 00 48.47
MA lop 14000 30.80
VALAPPLE 305 080 00 85.40
EF PALAK 1X 15.00 15.00
NON PLU v.850 110.00 93.50
213.17
ROURD OFF 0aT`;
  const parsed = parseBillText(text, catalog, { today: '2026-12-30' });
  assert.equal(parsed.date, '2026-12-08');
  assert.equal(parsed.shop, 'OM SHAKTHI VEGETABLE AND FRUIT STORE');
  assert.equal(parsed.roundOff, -.17);
  assert.equal(parsed.netTotal, 273);
});
