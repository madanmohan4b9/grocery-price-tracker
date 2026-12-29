#!/usr/bin/env node
// Daily official NECC Bengaluru (CC) Egg wholesale reference import.
// The official page reports suggested rates per 100 eggs. This script converts to Rs/dozen.
import { readFile, writeFile, rename } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { isIsoDate, round } from '../js/util.js';

export const OFFICIAL_URL = 'https://e2necc.com/home/eggprice';

export function istIsoDate(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(now);
  const get = (type) => parts.find((p) => p.type === type)?.value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}

export function parseBengaluruRate(html, day) {
  const row = html.match(/<tr align="center">\s*<td align='left'>Bengaluru \(CC\)<\/td>([\s\S]*?)<\/tr>/i);
  if (!row) throw new Error('Bengaluru (CC) row not found in official NECC page.');
  const values = [...row[1].matchAll(/<td[^>]*>([^<]*)<\/td>/gi)].map((m) => m[1].trim());
  const value = Number(values[day - 1]);
  if (!Number.isFinite(value) || value <= 0) throw new Error(`No positive NECC rate for Bengaluru (CC) day ${day}.`);
  return value;
}

async function writeJsonAtomic(file, data) {
  const text = JSON.stringify(data, null, 2) + '\n';
  JSON.parse(text);
  const tmp = `${file}.tmp`;
  await writeFile(tmp, text, 'utf8');
  await rename(tmp, file);
}

export async function run({ dataDir, fetchImpl = fetch, now = new Date(), dryRun = false, log = console.log }) {
  const response = await fetchImpl(OFFICIAL_URL, { headers: { accept: 'text/html' } });
  if (!response.ok) throw new Error(`NECC page returned HTTP ${response.status}`);
  const html = await response.text();
  const priceDate = istIsoDate(now);
  if (!isIsoDate(priceDate)) throw new Error(`Invalid IST date ${priceDate}`);
  const day = Number(priceDate.slice(-2));
  const per100 = parseBengaluruRate(html, day);
  const perDozen = round(per100 / 100 * 12, 2);
  const record = {
    productId: 'OTH001',
    variety: null,
    unit: 'dozen',
    price: perDozen,
    originalUnit: 'Rs/100 eggs',
    originalPrice: per100,
    market: 'Bengaluru (CC)',
    commodity: 'Egg',
    priceDate,
    source: 'NECC official suggested Egg wholesale reference',
  };
  const file = path.join(dataDir, 'egg-wholesale-prices.json');
  const current = JSON.parse(await readFile(file, 'utf8'));
  const existing = current.records?.find((r) => r.productId === 'OTH001' && r.market === 'Bengaluru (CC)');
  const summary = { fetched: 1, accepted: 1, rejected: 0, priceDate, originalPrice: per100, perDozen };
  log(`Summary: ${JSON.stringify(summary)}`);
  if (dryRun) return summary;
  if (existing?.priceDate >= priceDate) {
    log('Current record is already as new as the official page; no write.');
    return summary;
  }
  await writeJsonAtomic(file, {
    ...current,
    lastSuccessfulUpdate: now.toISOString(),
    lastRun: summary,
    records: [{ ...record }, ...(current.records ?? []).filter((r) => !(r.productId === 'OTH001' && r.market === 'Bengaluru (CC)'))],
  });
  return summary;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const dataDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'data');
  run({ dataDir, dryRun: process.argv.includes('--dry-run') })
    .then(() => process.exit(0))
    .catch((error) => {
      console.error(`::error::NECC Egg update failed, data left unchanged: ${error.message}`);
      process.exit(1);
    });
}
