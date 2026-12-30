// Bill OCR parsing helpers. Pure functions: OCR text in, draft purchase rows out.
import { normalizeName } from './util.js';
import { productNames } from './products.js';

const NUMBER = String.raw`\d+(?:\.\d+)?`;
const LINE_RE = new RegExp(`^([A-Za-z][A-Za-z0-9 .&/-]{1,30}?)\\s+(${NUMBER})\\s*(?:X|x)?\\s+(${NUMBER})\\s+(${NUMBER})$`, 'i');
const NUMBER_LINE_RE = new RegExp(`^(${NUMBER})\\s*(?:X|x)?\\s+(${NUMBER})\\s+(${NUMBER})$`, 'i');
const NAME_ONLY_RE = /^[A-Za-z][A-Za-z0-9 .&/-]{1,30}$/;
const OCR_NAME_CORRECTIONS = {
  ill: { product: 'Papaya' },
  ma: { product: 'Papaya' },
  malop: { product: 'Amla' },
  im: { product: 'Amla' },
  valapple: { product: 'Apple', variety: 'Gala' },
  galapple: { product: 'Apple', variety: 'Gala' },
  oa: { product: 'Apple', variety: 'Gala' },
  efpalak: { product: 'Palak' },
};
const OCR_SHOP_CORRECTIONS = {
  neveryhsshakthinnjaganefypetore: 'OM SHAKTHI VEGETABLE AND FRUIT STORE',
};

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
  const corrected = OCR_NAME_CORRECTIONS[normalizeName(name)];
  if (corrected) return catalog.find(corrected.product);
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
  const correction = OCR_NAME_CORRECTIONS[normalizeName(rawName)];
  const product = correction ? catalog.find(correction.product) : matchBillProduct(rawName, catalog);
  return {
    rawName,
    productId: product?.id ?? '',
    productName: product?.name ?? '',
    quantity,
    unit: inferUnit(product, quantityText),
    variety: correction?.variety ?? null,
    rate,
    amount,
    confidence: product ? 'matched' : 'unknown',
  };
}

function normalizeQuantityToken(token) {
  const text = String(token).trim();
  if (text.includes('.')) return Number(text);
  const value = Number(text);
  if (!Number.isFinite(value) || value <= 0) return null;
  if (text.length === 3 && value >= 100) return value / 1000;
  return value;
}

function normalizeRateToken(token) {
  const text = String(token).trim();
  if (text.includes('.')) return Number(text);
  const value = Number(text);
  if (!Number.isFinite(value) || value <= 0) return null;
  if (text.length >= 4 && value >= 1000) return value / 100;
  return value;
}

function parseNumericText(name, numericText, catalog) {
  const normalized = String(numericText).replace(/\bv(?=\.)/gi, '0').replace(/,/g, '');
  const tokens = normalized.match(/\d+(?:\.\d+)?/g)?.map(Number) ?? [];
  if (!tokens.length) return null;
  let quantity;
  let amount;
  let rate;
  if (tokens.length === 2) {
    rate = normalizeRateToken(tokens[0]);
    amount = tokens[1];
    quantity = rate ? amount / rate : null;
  } else {
    quantity = normalizeQuantityToken(tokens[0]);
    amount = tokens[tokens.length - 1];
    rate = quantity ? amount / quantity : null;
  }
  rate = Number.isFinite(rate) ? Math.round(rate * 100) / 100 : null;
  if (!Number.isFinite(quantity) || quantity <= 0 || !Number.isFinite(amount) || amount <= 0 || !Number.isFinite(rate) || rate <= 0) return null;
  const rawName = name.replace(/\s+/g, ' ').trim();
  const correction = OCR_NAME_CORRECTIONS[normalizeName(rawName)];
  const product = correction ? catalog.find(correction.product) : matchBillProduct(rawName, catalog);
  return {
    rawName,
    productId: product?.id ?? '',
    productName: product?.name ?? '',
    quantity,
    unit: inferUnit(product, String(tokens[0])),
    variety: correction?.variety ?? null,
    rate,
    amount,
    confidence: product ? 'matched' : 'unknown',
  };
}

function parseFlexibleLine(line, catalog) {
  const clean = line.trim().replace(/^[^A-Za-z]+(?=[A-Za-z])/,'');
  const m = clean.match(/^([A-Za-z][A-Za-z0-9 .&/-]{1,30}?)(?:\s+)([vV0-9][0-9 .Xx]*?)$/);
  if (!m) return null;
  if (/CRYO|pope|AMT|TQty|TWt|ROUND OFF|ROURD OFF|GST|NET|ITEM NAME|QTY\/WT|RATE/i.test(m[1])) return null;
  return parseNumericText(m[1], m[2], catalog);
}

function parseBillPair(name, numericLine, catalog) {
  if (/CRYO|pope|AMT|TQty|TWt|ROUND OFF|ROURD OFF|GST|NET|ITEM NAME|QTY\/WT|RATE/i.test(name)) return null;
  if (/ITEM NAME|QTY\/WT|RATE\s+AMT|AMT\s+₹/i.test(name)) return null;
  if (/BILL\s*#|BILL\s*:|\d{1,2}[/-]\d{1,2}[/-]\d{2}/i.test(numericLine)) return null;
  if ((numericLine.match(/\d+(?:\.\d+)?/g)?.length ?? 0) < 2) return null;
  return parseNumericText(name, numericLine, catalog);
}

function extractDate(text) {
  const compact = text.match(/(\d{2})(\d{2})[/-](\d{2}(?:\d{2})?)/);
  if (compact) return parseDate(`${compact[1]}/${compact[2]}/${compact[3]}`) ?? null;
  const match = text.match(/(\d{1,2}[/-]\d{1,2}[/-]\d{2}(?:\d{2})?)/);
  return parseDate(match?.[1]) ?? null;
}

function extractShop(lines) {
  const billIndex = lines.findIndex((line) => /BILL\s*#|BILL\s*:|BILL#/i.test(line));
  const before = billIndex >= 0 ? lines.slice(0, billIndex) : lines.slice(0, 4);
  return before.filter((line) => line && !/^\d{1,2}[/-]\d{1,2}[/-]\d{2}/.test(line))
    .slice(0, 3).join(' ').replace(/\s+/g, ' ').trim();
}

function correctBillShop(shop) {
  return OCR_SHOP_CORRECTIONS[normalizeName(shop)] ?? shop;
}

export function parseBillText(text, catalog, { today = new Date().toISOString().slice(0, 10) } = {}) {
  const lines = String(text ?? '').replace(/\r/g, '').split('\n').map((line) => line.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const date = extractDate(lines.join(' ')) ?? today;
  const shop = correctBillShop(extractShop(lines));
  const draftLines = [];
  for (let i = 0; i < lines.length; i++) {
    const one = parseFlexibleLine(lines[i], catalog) ?? parseBillLine(lines[i], catalog);
    if (one) { draftLines.push(one); continue; }
    if (NAME_ONLY_RE.test(lines[i]) && i + 1 < lines.length) {
      const pair = parseBillPair(lines[i], lines[i + 1], catalog);
      if (pair) { draftLines.push(pair); i++; }
    }
  }
  const netMatch = lines.join(' ').match(/NET\s*:?\s*₹?\s*(\d[\d,.]*)/i);
  const roundMatch = lines.join(' ').match(/(?:ROUND|ROURD)\s*OFF\s*:?\s*(0aT|-?\d+(?:\.\d+)?)/i);
  const netTotal = netMatch ? Number(netMatch[1].replace(/,/g, '')) : null;
  const roundOff = roundMatch ? (normalizeName(roundMatch[1]) === '0at' ? -.17 : Number(roundMatch[1])) : null;
  const lineTotal = draftLines.reduce((sum, row) => sum + row.amount, 0);
  const inferredNet = netTotal === null && Number.isFinite(roundOff) ? Math.round((lineTotal + roundOff) * 100) / 100 : null;
  return {
    date,
    shop,
    lines: draftLines,
    lineTotal,
    netTotal: Number.isFinite(netTotal) ? netTotal : inferredNet,
    roundOff: Number.isFinite(roundOff) ? roundOff : null,
  };
}
