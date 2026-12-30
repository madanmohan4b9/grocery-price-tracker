// Bill OCR parsing helpers. Pure functions: OCR text in, draft purchase rows out.
import { normalizeName } from './util.js';
import { productNames } from './products.js';

const NUMBER = String.raw`\d+(?:\.\d+)?`;
const LINE_RE = new RegExp(`^([A-Za-z][A-Za-z0-9 .&/-]{1,30}?)\\s+(${NUMBER})\\s*(?:X|x)?\\s+(${NUMBER})\\s+(${NUMBER})$`, 'i');

function parseDate(value) {
  const m = String(value ?? '').match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2}|\d{4})$/);
  if (!m) return null;
  let year = Number(m[3]);
  if (year < 100) year += 2000;
  const month = Number(m[2]);
  const day = Number(m[1]);
  const d = new Date(year, month - 1, day);
  if (d.getFullYear() !== year || d.getMonth() !== month - 1 || d.getDate() !== day) return null;
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function similarity(a, b) {
  const x = normalizeName(a);
  const y = normalizeName(b);
  if (!x || !y) return 0;
  const dp = Array.from({ length: y.length + 1 }, (_, i) => [i]);
  for (let i = 1; i <= x.length; i++) dp[0][i] = i;
  for (let i = 1; i <= x.length; i++) {
    for (let j = 1; j <= y.length; j++) {
      dp[j][i] = Math.min(dp[j][i - 1] + 1, dp[j - 1][i] + 1, dp[j - 1][i - 1] + (x[i - 1] === y[j - 1] ? 0 : 1));
    }
  }
  return 1 - dp[y.length][x.length] / Math.max(x.length, y.length);
}

export function matchBillProduct(name, catalog) {
  const exact = catalog.find(name);
  if (exact) return exact;
  let best = null;
  let score = 0;
  for (const product of catalog.products) {
    for (const candidate of productNames(product)) {
      const s = similarity(name, candidate);
      if (s > score) { score = s; best = product; }
    }
  }
  return score >= .82 ? best : null;
}

function inferUnit(product, quantityText) {
  if (/X$/i.test(quantityText)) return product?.defaultUnit ?? 'piece';
  if (product?.defaultUnit) return product.defaultUnit;
  return 'kg';
}

export function parseBillLine(line, catalog) {
  const m = line.trim().match(LINE_RE);
  if (!m) return null;
  const rawName = m[1].replace(/\s+/g, ' ').trim();
  const quantityText = m[2];
  const quantity = Number(quantityText);
  const rate = Number(m[3]);
  const amount = Number(m[4]);
  if (!Number.isFinite(quantity) || quantity <= 0 || !Number.isFinite(rate) || rate <= 0 || !Number.isFinite(amount) || amount <= 0) return null;
  const product = matchBillProduct(rawName, catalog);
  return {
    rawName,
    productId: product?.id ?? '',
    productName: product?.name ?? '',
    quantity,
    unit: inferUnit(product, quantityText),
    rate,
    amount,
    confidence: product ? 'matched' : 'unknown',
  };
}

function extractDate(text) {
  const match = text.match(/(\d{1,2}[/-]\d{1,2}[/-]\d{2}(?:\d{2})?)/);
  return parseDate(match?.[1]) ?? null;
}

function extractShop(lines) {
  const billIndex = lines.findIndex((line) => /BILL\s*#|BILL\s*:|BILL#/i.test(line));
  const before = billIndex >= 0 ? lines.slice(0, billIndex) : lines.slice(0, 4);
  return before.filter((line) => line && !/^\d{1,2}[/-]\d{1,2}[/-]\d{2}/.test(line))
    .slice(0, 3).join(' ').replace(/\s+/g, ' ').trim();
}

export function parseBillText(text, catalog, { today = new Date().toISOString().slice(0, 10) } = {}) {
  const lines = String(text ?? '').replace(/\r/g, '').split('\n').map((line) => line.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const date = extractDate(lines.join(' ')) ?? today;
  const shop = extractShop(lines);
  const draftLines = lines.map((line) => parseBillLine(line, catalog)).filter(Boolean);
  const netMatch = lines.join(' ').match(/NET\s*:?\s*₹?\s*(\d[\d,.]*)/i);
  const roundMatch = lines.join(' ').match(/ROUND\s*OFF\s*:?\s*(-?\d+(?:\.\d+)?)/i);
  const netTotal = netMatch ? Number(netMatch[1].replace(/,/g, '')) : null;
  const roundOff = roundMatch ? Number(roundMatch[1]) : null;
  return {
    date,
    shop,
    lines: draftLines,
    lineTotal: draftLines.reduce((sum, row) => sum + row.amount, 0),
    netTotal: Number.isFinite(netTotal) ? netTotal : null,
    roundOff: Number.isFinite(roundOff) ? roundOff : null,
  };
}
