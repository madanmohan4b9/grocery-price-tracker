#!/usr/bin/env node
// Daily APMC price import from the data.gov.in Agmarknet API ("Current Daily Price of Various
// Commodities from Various Markets (Mandi)", Government Open Data License - India).
//
// Usage: DATA_GOV_IN_API_KEY=... node scripts/update-prices.mjs [--dry-run]
//
// Rules:
// - Never invents a price. Records that fail validation are logged and skipped.
// - Files are written only after the whole fetch succeeded. Any failure exits non-zero and leaves
//   data/apmc-prices.json and data/price-history.json exactly as they were.
// - A product missing from today's report keeps its previous verified price and original date.
// - History is append-only.
import { readFile, writeFile, rename } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { normalizeName, round, isIsoDate, localIsoDate, addDays } from '../js/util.js';

export const RESOURCE_ID = '9ef84268-d588-465a-a308-a864a43d0070';
export const API_BASE = `https://api.data.gov.in/resource/${RESOURCE_ID}`;
const PAGE_SIZE = 1000;
const MAX_PAGES = 30;
/** Rs/kg above this is treated as a data-entry error (no fruit or vegetable here costs that wholesale). */
const MAX_PLAUSIBLE_PER_KG = 2000;

/** Read a field whatever its capitalisation ("arrival_date" or "Arrival_Date"). */
export function field(record, name) {
  if (record[name] !== undefined) return record[name];
  const key = Object.keys(record).find((k) => k.toLowerCase() === name.toLowerCase());
  return key === undefined ? undefined : record[key];
}

/** "22/12/2026" -> "2026-12-22"; also accepts "2026-12-22". Returns null for anything else. */
export function parseReportDate(value) {
  const s = String(value ?? '').trim();
  let m = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  let iso = null;
  if (m) iso = `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) iso = `${m[1]}-${m[2]}-${m[3]}`;
  return iso && isIsoDate(iso) ? iso : null;
}

function toNumber(value) {
  if (typeof value === 'number') return value;
  const s = String(value ?? '').replace(/,/g, '').trim();
  return s === '' ? NaN : Number(s);
}

/**
 * Validate and convert raw API records.
 * Returns { records, rejected: [{ commodity, reason }], unmapped: { name: count }, ignored, outside }.
 */
export function normalizeApiRecords(raw, mappings, { today = localIsoDate(), fetchedAt = new Date().toISOString() } = {}) {
  const cfg = mappings.agmarknet;
  const commodityIds = new Map(Object.entries(cfg.commodities).map(([k, v]) => [normalizeName(k), v]));
  const ignoredNames = new Set(Object.keys(cfg.ignore ?? {}).map(normalizeName));
  const generic = new Set((cfg.genericVarieties ?? []).map(normalizeName));
  const varietyMap = new Map(Object.entries(cfg.varieties ?? {}).map(([k, v]) => [normalizeName(k), v]));
  const wantState = normalizeName(cfg.query.state);
  const wantDistrict = normalizeName(cfg.query.district);
  // Reports are dated in IST; allow one day of slack for a run near midnight UTC.
  const latestAllowed = addDays(today, 1);

  const rejected = [];
  const unmapped = {};
  let ignored = 0;
  let outside = 0;
  const groups = new Map();

  for (const r of raw) {
    const commodity = String(field(r, 'commodity') ?? '').trim();
    if (normalizeName(field(r, 'state')) !== wantState || normalizeName(field(r, 'district')) !== wantDistrict) { outside++; continue; }
    const key = normalizeName(commodity);
    if (ignoredNames.has(key)) { ignored++; continue; }
    const productId = commodityIds.get(key);
    if (!productId) { unmapped[commodity || '(blank)'] = (unmapped[commodity || '(blank)'] ?? 0) + 1; continue; }

    const reject = (reason) => rejected.push({ commodity, market: field(r, 'market'), date: field(r, 'arrival_date'), reason });
    const priceDate = parseReportDate(field(r, 'arrival_date'));
    if (!priceDate) { reject('unreadable arrival_date'); continue; }
    if (priceDate > latestAllowed) { reject('arrival_date is in the future'); continue; }
    const min = toNumber(field(r, 'min_price'));
    const max = toNumber(field(r, 'max_price'));
    const modal = toNumber(field(r, 'modal_price'));
    if (![min, max, modal].every((n) => Number.isFinite(n) && n > 0)) { reject('missing, zero or negative price'); continue; }
    if (!(min <= modal && modal <= max)) { reject('modal price outside min-max range'); continue; }
    if (modal / 100 > MAX_PLAUSIBLE_PER_KG) { reject(`implausible price ${modal} per quintal`); continue; }
    const market = String(field(r, 'market') ?? '').trim();
    if (!market) { reject('missing market'); continue; }

    const rawVariety = String(field(r, 'variety') ?? '').trim();
    const vKey = normalizeName(rawVariety);
    const variety = !vKey || generic.has(vKey) ? null : (varietyMap.get(vKey) ?? rawVariety);
    const grade = String(field(r, 'grade') ?? '').trim() || null;

    const record = {
      productId,
      commodity,
      variety,
      market,
      grade,
      minPrice: round(min / 100),
      maxPrice: round(max / 100),
      modalPrice: round(modal / 100),
      unit: 'kg',
      originalUnit: 'Rs/quintal',
      originalModalPrice: modal,
      priceDate,
      source: 'Agmarknet',
      fetchedAt,
    };
    const gkey = latestKey(record) + '|' + priceDate;
    if (!groups.has(gkey)) groups.set(gkey, []);
    groups.get(gkey).push(record);
  }

  // Several reports for the same product, variety, market and day: identical ones collapse; if they
  // differ (usually different grades) prefer the FAQ grade, otherwise skip rather than guess.
  const records = [];
  for (const group of groups.values()) {
    const distinct = [...new Map(group.map((g) => [g.modalPrice + '|' + g.minPrice + '|' + g.maxPrice, g])).values()];
    if (distinct.length === 1) { records.push(distinct[0]); continue; }
    const faq = distinct.filter((g) => normalizeName(g.grade) === 'faq');
    if (faq.length === 1) { records.push(faq[0]); continue; }
    rejected.push({ commodity: group[0].commodity, market: group[0].market, date: group[0].priceDate, reason: `${distinct.length} conflicting reports for the same day` });
  }
  return { records, rejected, unmapped, ignored, outside };
}

export function latestKey(r) {
  return [r.productId, normalizeName(r.variety), normalizeName(r.market)].join('|');
}

/** Keep the newest record per product, variety and market. Older reports never replace newer ones. */
export function mergeLatest(existing, incoming) {
  const map = new Map(existing.map((r) => [latestKey(r), r]));
  let updated = 0;
  for (const r of incoming) {
    const current = map.get(latestKey(r));
    if (!current || r.priceDate > current.priceDate) {
      map.set(latestKey(r), r);
      updated++;
    }
  }
  const records = [...map.values()].sort((a, b) => a.productId.localeCompare(b.productId) || String(a.variety ?? '').localeCompare(String(b.variety ?? '')) || a.market.localeCompare(b.market));
  return { records, updated };
}

/** Append new rows to the history; existing rows are never changed. */
export function appendHistory(history, incoming) {
  const cols = history.columns;
  const idx = (n) => cols.indexOf(n);
  const key = (date, productId, variety, market) => [date, productId, normalizeName(variety), normalizeName(market)].join('|');
  const seen = new Set(history.rows.map((row) => key(row[idx('priceDate')], row[idx('productId')], row[idx('variety')], row[idx('market')])));
  const rows = [...history.rows];
  let added = 0;
  for (const r of incoming) {
    const k = key(r.priceDate, r.productId, r.variety, r.market);
    if (seen.has(k)) continue;
    seen.add(k);
    const row = cols.map((c) => (r[c] === undefined ? null : r[c]));
    rows.push(row);
    added++;
  }
  rows.sort((a, b) => String(a[idx('priceDate')]).localeCompare(String(b[idx('priceDate')])) || String(a[idx('productId')]).localeCompare(String(b[idx('productId')])));
  return { history: { ...history, rows }, added };
}

/** Fetch every page for the configured state. Throws on HTTP errors or an unexpected response. */
export async function fetchAll({ apiKey, query, fetchImpl = fetch, log = console.log }) {
  const all = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    const url = new URL(API_BASE);
    url.searchParams.set('api-key', apiKey);
    url.searchParams.set('format', 'json');
    url.searchParams.set('limit', String(PAGE_SIZE));
    url.searchParams.set('offset', String(page * PAGE_SIZE));
    url.searchParams.set('filters[state.keyword]', query.state);
    url.searchParams.set('filters[district]', query.district);
    const response = await fetchImpl(url, { headers: { accept: 'application/json' } });
    if (!response.ok) throw new Error(`API returned HTTP ${response.status} for page ${page + 1}`);
    let body;
    try {
      body = await response.json();
    } catch {
      throw new Error(`API returned a response that is not JSON for page ${page + 1}`);
    }
    if (!Array.isArray(body?.records)) {
      throw new Error(`Unexpected API response (no records list). Keys: ${Object.keys(body ?? {}).join(', ')}${body?.error ? `; error: ${body.error}` : ''}`);
    }
    all.push(...body.records);
    const total = Number(body.total);
    log(`Fetched page ${page + 1}: ${body.records.length} records${Number.isFinite(total) ? ` of ${total}` : ''}`);
    if (body.records.length < PAGE_SIZE || (Number.isFinite(total) && all.length >= total)) return all;
  }
  throw new Error(`More than ${MAX_PAGES * PAGE_SIZE} records; the state filter was probably ignored. Nothing was written.`);
}

async function writeJsonAtomic(file, data) {
  const text = JSON.stringify(data, null, 2) + '\n';
  JSON.parse(text);
  const tmp = `${file}.tmp`;
  await writeFile(tmp, text, 'utf8');
  await rename(tmp, file);
}

/** The whole run. Returns a summary; throws (without writing) on any failure. */
export async function run({ dataDir, apiKey, fetchImpl = fetch, now = new Date(), dryRun = false, log = console.log }) {
  if (!apiKey) throw new Error('DATA_GOV_IN_API_KEY is not set. Get a free key at https://data.gov.in and add it as a repository secret.');
  const read = async (name) => JSON.parse(await readFile(path.join(dataDir, name), 'utf8'));
  const [mappings, apmc, history] = await Promise.all([read('product-mappings.json'), read('apmc-prices.json'), read('price-history.json')]);

  const raw = await fetchAll({ apiKey, query: mappings.agmarknet.query, fetchImpl, log });
  if (raw.length && field(raw[0], 'commodity') === undefined) {
    throw new Error(`Records have no "commodity" field; the API format may have changed. Fields: ${Object.keys(raw[0]).join(', ')}`);
  }
  const today = localIsoDate(now);
  const result = normalizeApiRecords(raw, mappings, { today, fetchedAt: now.toISOString() });
  const merged = mergeLatest(apmc.records, result.records);
  const appended = appendHistory(history, result.records);

  for (const r of result.rejected) log(`::warning::Rejected ${r.commodity} at ${r.market} on ${r.date}: ${r.reason}`);
  const unmappedList = Object.entries(result.unmapped).sort((a, b) => b[1] - a[1]);
  if (unmappedList.length) log(`Unmapped commodities (add to data/product-mappings.json if wanted): ${unmappedList.map(([n, c]) => `${n} (${c})`).join(', ')}`);

  const summary = {
    fetched: raw.length,
    accepted: result.records.length,
    rejected: result.rejected.length,
    ignored: result.ignored,
    outsideArea: result.outside,
    unmapped: unmappedList.length,
    latestUpdated: merged.updated,
    historyAdded: appended.added,
  };
  log(`Summary: ${JSON.stringify(summary)}`);
  if (dryRun) return summary;

  await writeJsonAtomic(path.join(dataDir, 'price-history.json'), appended.history);
  await writeJsonAtomic(path.join(dataDir, 'apmc-prices.json'), {
    ...apmc,
    lastSuccessfulUpdate: now.toISOString(),
    lastRun: summary,
    records: merged.records,
  });
  return summary;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const dataDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'data');
  run({ dataDir, apiKey: process.env.DATA_GOV_IN_API_KEY, dryRun: process.argv.includes('--dry-run') })
    .then(() => process.exit(0))
    .catch((error) => {
      console.error(`::error::Price update failed, data files left unchanged: ${error.message}`);
      process.exit(1);
    });
}
