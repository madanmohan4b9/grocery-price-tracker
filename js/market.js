// Market reference data: turn the JSON files into validated reference records. Pure functions, no DOM.
import { isIsoDate, isPositiveNumber } from './util.js';

const REFERENCE_UNITS = ['kg', 'piece', 'dozen', 'bunch'];

/**
 * Check one reference record. Returns a list of problems; empty means valid.
 * `today` (YYYY-MM-DD) rejects records dated in the future.
 */
export function referenceProblems(r, { today, knownProduct = () => true } = {}) {
  const problems = [];
  if (!r || typeof r !== 'object') return ['not an object'];
  if (!r.productId || !knownProduct(r.productId)) problems.push(`unknown productId ${r.productId}`);
  if (!isPositiveNumber(r.price)) problems.push('price must be a number above zero');
  if (!REFERENCE_UNITS.includes(r.unit)) problems.push(`unit must be one of ${REFERENCE_UNITS.join(', ')}`);
  if (!isIsoDate(r.priceDate)) problems.push('priceDate must be YYYY-MM-DD');
  else if (today && r.priceDate > today) problems.push('priceDate is in the future');
  if (r.variety !== null && r.variety !== undefined && typeof r.variety !== 'string') problems.push('variety must be text or null');
  if (!r.source || typeof r.source !== 'string') problems.push('source is required');
  if (r.minPrice !== undefined && r.minPrice !== null && r.maxPrice !== undefined && r.maxPrice !== null) {
    if (!(r.minPrice <= r.price && r.price <= r.maxPrice)) problems.push('price must lie between minPrice and maxPrice');
  }
  return problems;
}

export function referenceKey(r) {
  return [r.kind, r.productId, (r.variety ?? '').toLowerCase(), r.unit, r.market ?? r.location ?? '', r.priceDate, r.source].join('|');
}

/** APMC file -> reference records. Invalid records are dropped and reported, never shown as ₹0. */
export function apmcRecords(file, options = {}) {
  return collect(file?.records, (r) => ({
    kind: 'apmc',
    productId: r.productId,
    variety: r.variety ?? null,
    unit: 'kg',
    price: r.modalPrice,
    minPrice: r.minPrice ?? null,
    maxPrice: r.maxPrice ?? null,
    market: r.market ?? null,
    commodity: r.commodity ?? null,
    priceDate: r.priceDate,
    source: r.source ?? 'Agmarknet',
  }), options);
}

/** Official NECC Egg wholesale reference file -> reference records. */
export function eggWholesaleRecords(file, options = {}) {
  return collect(file?.records, (r) => ({
    kind: 'egg-wholesale',
    productId: r.productId,
    variety: r.variety ?? null,
    unit: r.unit,
    price: r.price,
    market: r.market ?? null,
    commodity: r.commodity ?? 'Egg',
    priceDate: r.priceDate,
    source: r.source ?? 'NECC official suggested Egg wholesale reference',
  }), options);
}

/** Compact history rows -> reference records. */
export function historyRecords(file, options = {}) {
  const cols = file?.columns ?? [];
  const at = (name) => cols.indexOf(name);
  return collect(file?.rows, (row) => ({
    kind: 'apmc',
    productId: row[at('productId')],
    variety: row[at('variety')] ?? null,
    unit: 'kg',
    price: row[at('modalPrice')],
    minPrice: row[at('minPrice')] ?? null,
    maxPrice: row[at('maxPrice')] ?? null,
    market: row[at('market')] ?? null,
    commodity: row[at('commodity')] ?? null,
    priceDate: row[at('priceDate')],
    source: 'Agmarknet',
  }), options);
}

/** Retail records from the repo file or from the user's own manual entries. */
export function retailRecords(list, options = {}, origin = 'file') {
  return collect(list, (r) => ({
    kind: 'retail',
    id: r.id ?? null,
    origin,
    productId: r.productId,
    variety: r.variety ?? null,
    unit: r.unit,
    price: r.price,
    location: r.location ?? 'Bengaluru',
    market: r.location ?? 'Bengaluru',
    priceDate: r.priceDate,
    source: r.source,
  }), options);
}

function collect(list, map, options) {
  const out = [];
  const seen = new Set();
  const rejected = [];
  for (const raw of Array.isArray(list) ? list : []) {
    let record;
    try {
      record = map(raw);
    } catch {
      rejected.push({ raw, problems: ['unreadable record'] });
      continue;
    }
    const problems = referenceProblems(record, options);
    if (problems.length) {
      rejected.push({ raw, problems });
      continue;
    }
    const key = referenceKey(record);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(record);
  }
  if (rejected.length && options.onRejected) options.onRejected(rejected);
  return out;
}

/** Merge record lists, dropping exact duplicates (same kind, product, variety, unit, market, date, source). */
export function mergeRecords(...lists) {
  const seen = new Set();
  const out = [];
  for (const r of lists.flat()) {
    const key = referenceKey(r);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(r);
  }
  return out;
}

/** The most recent record per product, variety and market or location. */
export function latestRecords(records) {
  const latest = new Map();
  for (const r of records) {
    const key = [r.kind, r.productId, r.variety ?? '', r.unit, r.market ?? ''].join('|');
    const current = latest.get(key);
    if (!current || r.priceDate > current.priceDate) latest.set(key, r);
  }
  return [...latest.values()];
}
