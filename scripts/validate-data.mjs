#!/usr/bin/env node
// Checks every file in data/ before it is published. Exits 1 with a list of problems.
// Run: node scripts/validate-data.mjs
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { validateCatalogData } from '../js/products.js';
import { apmcRecords, historyRecords, retailRecords, eggWholesaleRecords } from '../js/market.js';
import { localIsoDate, addDays } from '../js/util.js';

export async function validateDataDir(dataDir, { today = addDays(localIsoDate(), 1) } = {}) {
  const problems = [];
  const read = async (name) => {
    try {
      return JSON.parse(await readFile(path.join(dataDir, name), 'utf8'));
    } catch (error) {
      problems.push(`${name}: ${error instanceof SyntaxError ? 'invalid JSON' : error.message}`);
      return null;
    }
  };
  const [catalog, mappings, apmc, retail, history, egg] = await Promise.all(
    ['products.json', 'product-mappings.json', 'apmc-prices.json', 'retail-prices.json', 'price-history.json', 'egg-wholesale-prices.json'].map(read),
  );
  if (catalog) problems.push(...validateCatalogData(catalog).map((p) => `products.json: ${p}`));
  const ids = new Set((catalog?.products ?? []).map((p) => p.id));
  const knownProduct = (id) => ids.has(id);

  if (mappings) {
    for (const [name, id] of Object.entries(mappings.agmarknet?.commodities ?? {})) {
      if (!ids.has(id)) problems.push(`product-mappings.json: "${name}" maps to unknown product ${id}`);
    }
    if (!mappings.agmarknet?.query?.state || !mappings.agmarknet?.query?.district) problems.push('product-mappings.json: agmarknet.query needs state and district');
  }
  const check = (file, list, count) => {
    if (!list) return;
    let rejected = [];
    const ok = list(rejectedList => { rejected = rejectedList; });
    for (const r of rejected) problems.push(`${file}: ${JSON.stringify(r.raw).slice(0, 120)}: ${r.problems.join('; ')}`);
    if (ok.length + rejected.length < count) problems.push(`${file}: ${count - ok.length - rejected.length} duplicate record(s)`);
  };
  if (apmc) {
    if (!Array.isArray(apmc.records)) problems.push('apmc-prices.json: records must be an array');
    else check('apmc-prices.json', (onRejected) => apmcRecords(apmc, { today, knownProduct, onRejected }), apmc.records.length);
  }
  if (retail) {
    if (!Array.isArray(retail.records)) problems.push('retail-prices.json: records must be an array');
    else check('retail-prices.json', (onRejected) => retailRecords(retail.records, { today, knownProduct, onRejected }), retail.records.length);
  }
  if (history) {
    if (!Array.isArray(history.rows) || !Array.isArray(history.columns)) problems.push('price-history.json: needs columns and rows arrays');
    else check('price-history.json', (onRejected) => historyRecords(history, { today, knownProduct, onRejected }), history.rows.length);
  }
  if (egg) {
    if (!Array.isArray(egg.records)) problems.push('egg-wholesale-prices.json: records must be an array');
    else check('egg-wholesale-prices.json', (onRejected) => eggWholesaleRecords(egg, { today, knownProduct, onRejected }), egg.records.length);
  }
  return problems;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const dataDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'data');
  const problems = await validateDataDir(dataDir);
  if (problems.length) {
    for (const p of problems) console.error(`::error::${p}`);
    process.exit(1);
  }
  console.log('All data files are valid.');
}
