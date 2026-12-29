import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, cp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { normalizeApiRecords, mergeLatest, appendHistory, parseReportDate, run } from '../scripts/update-prices.mjs';
import { ROOT } from './helpers.mjs';

const mappings = JSON.parse(await readFile(path.join(ROOT, 'data/product-mappings.json'), 'utf8'));
const api = (o = {}) => ({ state: 'Karnataka', district: 'Bengaluru', market: 'Binny Mill (F&V), Bangalore', commodity: 'Tomato', variety: 'Hybrid', grade: 'FAQ', arrival_date: '22/12/2026', min_price: '2000', max_price: '3000', modal_price: '2500', ...o });
const normalize = (raw) => normalizeApiRecords(raw, mappings, { today: '2026-12-22', fetchedAt: 'T' });

test('APMC ₹2,500/quintal becomes ₹25/kg, keeping the original date, market and variety', () => {
  const { records } = normalize([api()]);
  assert.equal(records.length, 1);
  assert.deepEqual(records[0], {
    productId: 'VEG001', commodity: 'Tomato', variety: 'Hybrid', market: 'Binny Mill (F&V), Bangalore', grade: 'FAQ',
    minPrice: 20, maxPrice: 30, modalPrice: 25, unit: 'kg', originalUnit: 'Rs/quintal', originalModalPrice: 2500,
    priceDate: '2026-12-22', source: 'Agmarknet', fetchedAt: 'T',
  });
});

test('report dates are parsed strictly', () => {
  assert.equal(parseReportDate('22/12/2026'), '2026-12-22');
  assert.equal(parseReportDate('2/1/2026'), '2026-01-02');
  assert.equal(parseReportDate('2026-12-22'), '2026-12-22');
  assert.equal(parseReportDate('31/02/2026'), null);
  assert.equal(parseReportDate(''), null);
});

test('invalid records are rejected, never stored as zero', () => {
  const { records, rejected } = normalize([
    api({ modal_price: '0' }),
    api({ modal_price: '', commodity: 'Onion' }),
    api({ min_price: '-5', commodity: 'Potato' }),
    api({ modal_price: '3500', commodity: 'Carrot' }),
    api({ arrival_date: 'yesterday', commodity: 'Beans' }),
    api({ arrival_date: '30/12/2026', commodity: 'Cabbage' }),
    api({ min_price: '900000', max_price: '900000', modal_price: '900000', commodity: 'Garlic' }),
  ]);
  assert.deepEqual(records, []);
  assert.deepEqual(rejected.map((r) => r.reason), [
    'missing, zero or negative price', 'missing, zero or negative price', 'missing, zero or negative price',
    'modal price outside min-max range', 'unreadable arrival_date', 'arrival_date is in the future', 'implausible price 900000 per quintal',
  ]);
});

test('other districts, ignored and unmapped commodities are skipped and counted', () => {
  const r = normalize([api({ district: 'Mysore' }), api({ commodity: 'Coconut' }), api({ commodity: 'Seemebadnekai' }), api({ commodity: 'Seemebadnekai' })]);
  assert.deepEqual([r.records.length, r.outside, r.ignored, r.unmapped], [0, 1, 1, { Seemebadnekai: 2 }]);
});

test('generic varieties are stored as "no variety"; named varieties are kept apart', () => {
  const { records } = normalize([api({ variety: 'Other' }), api({ variety: 'Deshi' }), api({ variety: 'Hybrid' })]);
  assert.deepEqual(records.map((r) => r.variety), [null, 'Local', 'Hybrid']);
});

test('identical duplicates collapse; conflicting ones prefer FAQ grade or are skipped', () => {
  assert.equal(normalize([api(), api()]).records.length, 1);
  const graded = normalize([api({ grade: 'Non-FAQ', modal_price: '2200' }), api()]);
  assert.equal(graded.records[0].modalPrice, 25);
  const conflict = normalize([api({ grade: 'X', modal_price: '2200' }), api({ grade: 'Y' })]);
  assert.equal(conflict.records.length, 0);
  assert.match(conflict.rejected[0].reason, /2 conflicting reports/);
});

test('merging keeps previous verified prices and never replaces newer with older', () => {
  const old = { productId: 'VEG002', variety: null, market: 'M', priceDate: '2026-12-15', modalPrice: 30 };
  const current = { productId: 'VEG001', variety: null, market: 'M', priceDate: '2026-12-21', modalPrice: 25 };
  const { records, updated } = mergeLatest([old, current], [{ ...current, priceDate: '2026-12-20', modalPrice: 99 }, { ...current, priceDate: '2026-12-22', modalPrice: 26 }]);
  assert.equal(updated, 1);
  assert.deepEqual(records.map((r) => [r.productId, r.priceDate, r.modalPrice]), [['VEG001', '2026-12-22', 26], ['VEG002', '2026-12-15', 30]]);
});

test('history is append-only and skips rows it already has', () => {
  const history = { columns: ['priceDate', 'productId', 'variety', 'market', 'minPrice', 'maxPrice', 'modalPrice', 'commodity'], rows: [['2026-12-21', 'VEG001', null, 'M', 20, 30, 25, 'Tomato']] };
  const rec = { priceDate: '2026-12-22', productId: 'VEG001', variety: null, market: 'M', minPrice: 21, maxPrice: 31, modalPrice: 26, commodity: 'Tomato' };
  const once = appendHistory(history, [rec, { ...rec, priceDate: '2026-12-21', modalPrice: 99 }]);
  assert.equal(once.added, 1);
  assert.deepEqual(once.history.rows, [history.rows[0], ['2026-12-22', 'VEG001', null, 'M', 21, 31, 26, 'Tomato']]);
  assert.equal(appendHistory(once.history, [rec]).added, 0);
});

async function tempData() {
  const dir = await mkdtemp(path.join(tmpdir(), 'sgpt-'));
  await cp(path.join(ROOT, 'data'), dir, { recursive: true });
  return dir;
}
const snapshot = async (dir) => Promise.all(['apmc-prices.json', 'price-history.json'].map((f) => readFile(path.join(dir, f), 'utf8')));
const jsonResponse = (body, status = 200) => ({ ok: status === 200, status, json: async () => body });

test('a failed update leaves the verified data untouched', async () => {
  const dir = await tempData();
  await writeFile(path.join(dir, 'apmc-prices.json'), JSON.stringify({ records: [{ productId: 'VEG001', variety: null, market: 'M', priceDate: '2026-12-15', modalPrice: 30 }] }));
  const before = await snapshot(dir);
  const failures = [
    () => { throw new Error('network down'); },
    () => jsonResponse({}, 503),
    () => jsonResponse({ error: 'Invalid key' }),
    () => ({ ok: true, status: 200, json: async () => { throw new SyntaxError('bad'); } }),
  ];
  for (const fetchImpl of failures) {
    await assert.rejects(run({ dataDir: dir, apiKey: 'k', fetchImpl: async () => fetchImpl(), log: () => {} }));
  }
  await assert.rejects(run({ dataDir: dir, apiKey: '', fetchImpl: async () => jsonResponse({ records: [] }), log: () => {} }), /DATA_GOV_IN_API_KEY/);
  assert.deepEqual(await snapshot(dir), before);
});

test('a successful update writes latest prices, history and the update time', async () => {
  const dir = await tempData();
  await writeFile(path.join(dir, 'egg-wholesale-prices.json'), JSON.stringify({
    schemaVersion: 2,
    kind: 'egg-wholesale',
    source: {
      name: 'NECC official suggested Egg prices',
      url: 'https://e2necc.com/home/eggprice',
      note: 'Suggested wholesale reference, not mandatory.',
    },
    lastSuccessfulUpdate: null,
    records: [],
  }));
  await writeFile(path.join(dir, 'apmc-prices.json'), JSON.stringify({
    schemaVersion: 2,
    kind: 'apmc',
    source: {
      name: 'Agmarknet',
      url: 'https://agmarknet.gov.in',
      licence: 'Government Open Data License - India',
    },
    lastSuccessfulUpdate: null,
    records: [],
  }));
  await writeFile(path.join(dir, 'price-history.json'), JSON.stringify({
    schemaVersion: 2,
    kind: 'apmc-history',
    columns: ['priceDate', 'productId', 'variety', 'market', 'minPrice', 'maxPrice', 'modalPrice', 'commodity'],
    rows: [],
  }));
  const fetchImpl = async (url) => {
    assert.equal(url.searchParams.get('filters[state.keyword]'), 'Karnataka');
    return jsonResponse({ total: 3, records: [api(), api({ commodity: 'Onion', variety: 'Local', modal_price: '3000', max_price: '3500' }), api({ commodity: 'Unknownfruit' })] });
  };
  const summary = await run({ dataDir: dir, apiKey: 'k', fetchImpl, now: new Date('2026-12-22T12:00:00Z'), log: () => {} });
  assert.deepEqual(summary, { fetched: 3, accepted: 2, rejected: 0, ignored: 0, outsideArea: 0, unmapped: 1, latestUpdated: 2, historyAdded: 2 });
  const apmc = JSON.parse(await readFile(path.join(dir, 'apmc-prices.json'), 'utf8'));
  assert.equal(apmc.lastSuccessfulUpdate, '2026-12-22T12:00:00.000Z');
  assert.deepEqual(apmc.records.map((r) => [r.productId, r.modalPrice]), [['VEG001', 25], ['VEG002', 30]]);
  const history = JSON.parse(await readFile(path.join(dir, 'price-history.json'), 'utf8'));
  assert.equal(history.rows.length, 2);
  // The written files pass the same validation as CI.
  const { validateDataDir } = await import('../scripts/validate-data.mjs');
  assert.deepEqual(await validateDataDir(dir, { today: '2026-12-23' }), []);
});
