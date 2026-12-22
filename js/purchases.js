// Purchase model: units, normalised unit prices, validation and filtering. Pure functions, no DOM.
import { isIsoDate, isPositiveNumber, normalizeName, round, newId } from './util.js';

/**
 * Every unit a purchase can be entered in. `base` is what the unit converts to for comparisons:
 * grams become kilograms and dozens become pieces. A bunch is never converted to a weight,
 * because bunches have no fixed weight.
 */
export const UNITS = {
  kg: { label: 'kg', base: 'kg', factor: 1, max: 500 },
  g: { label: 'g', base: 'kg', factor: 0.001, max: 500000 },
  piece: { label: 'piece', base: 'piece', factor: 1, max: 1000 },
  dozen: { label: 'dozen', base: 'piece', factor: 12, max: 100 },
  bunch: { label: 'bunch', base: 'bunch', factor: 1, max: 200 },
};

export const BASE_UNIT_LABELS = { kg: 'kg', piece: 'piece', bunch: 'bunch' };

export const LIMITS = {
  maxAmount: 100000,
  maxWeightKg: 500,
  maxText: { variety: 40, shop: 60, notes: 300 },
};

/**
 * Quantities of the purchase in each base unit it can be measured in.
 * 3 pieces -> { piece: 3 }; 3 pieces weighing 0.6 kg -> { piece: 3, kg: 0.6 }; 500 g -> { kg: 0.5 }.
 */
export function measures(purchase) {
  const unit = UNITS[purchase.unit];
  if (!unit || !isPositiveNumber(purchase.quantity)) return {};
  const result = { [unit.base]: purchase.quantity * unit.factor };
  if (unit.base !== 'kg' && isPositiveNumber(purchase.weightKg)) result.kg = purchase.weightKg;
  return result;
}

/** Price per base unit for every base unit the purchase can be measured in. */
export function unitPrices(purchase) {
  const out = {};
  if (!isPositiveNumber(purchase.amount)) return out;
  for (const [base, qty] of Object.entries(measures(purchase))) out[base] = purchase.amount / qty;
  return out;
}

/** The price per unit to show first: per kg when a weight is known, else per piece or bunch. */
export function primaryUnitPrice(purchase) {
  const prices = unitPrices(purchase);
  if (prices.kg !== undefined) return { value: prices.kg, unit: 'kg' };
  const base = UNITS[purchase.unit]?.base;
  if (base && prices[base] !== undefined) return { value: prices[base], unit: base };
  return null;
}

function cleanText(value, max) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  return text.length > max ? null : text;
}

/**
 * Validate form input (or an imported record) and return a normalised purchase.
 * `productExists(id)` lets callers check the id against the catalog.
 * Returns { ok: true, value } or { ok: false, errors: { field: message } }.
 */
export function validatePurchase(input, { productExists = () => true, today, existing } = {}) {
  const errors = {};
  const date = String(input.date ?? '');
  if (!isIsoDate(date)) errors.date = 'Enter a valid date.';
  else if (today && date > today) errors.date = 'The purchase date cannot be in the future.';

  const productId = String(input.productId ?? '').trim();
  if (!productId) errors.productId = 'Choose a product.';
  else if (!productExists(productId)) errors.productId = 'This product is not in the catalog.';

  const unit = String(input.unit ?? '');
  const quantity = typeof input.quantity === 'string' ? Number(input.quantity) : input.quantity;
  if (!UNITS[unit]) errors.unit = 'Choose a unit.';
  if (!isPositiveNumber(quantity)) errors.quantity = 'Quantity must be more than zero.';
  else if (UNITS[unit] && quantity > UNITS[unit].max) errors.quantity = `Quantity looks too large (maximum ${UNITS[unit].max} ${unit}).`;

  const amount = typeof input.amount === 'string' ? Number(input.amount) : input.amount;
  if (!isPositiveNumber(amount)) errors.amount = 'Amount paid must be more than zero.';
  else if (amount > LIMITS.maxAmount) errors.amount = `Amount looks too large (maximum ₹${LIMITS.maxAmount.toLocaleString('en-IN')}).`;

  let weightKg = input.weightKg === '' || input.weightKg == null ? null : Number(input.weightKg);
  if (UNITS[unit]?.base === 'kg') weightKg = null;
  if (weightKg !== null && (!isPositiveNumber(weightKg) || weightKg > LIMITS.maxWeightKg)) {
    errors.weightKg = 'Weight must be more than zero and at most 500 kg, or left empty.';
  }

  const variety = cleanText(input.variety, LIMITS.maxText.variety);
  const shop = cleanText(input.shop, LIMITS.maxText.shop);
  const notes = cleanText(input.notes, LIMITS.maxText.notes);
  if (variety === null) errors.variety = `Variety can be at most ${LIMITS.maxText.variety} characters.`;
  if (shop === null) errors.shop = `Shop can be at most ${LIMITS.maxText.shop} characters.`;
  if (notes === null) errors.notes = `Notes can be at most ${LIMITS.maxText.notes} characters.`;

  if (Object.keys(errors).length) return { ok: false, errors };

  const now = new Date().toISOString();
  return {
    ok: true,
    value: {
      id: existing?.id ?? input.id ?? newId('p-'),
      date,
      productId,
      variety: variety || null,
      quantity,
      unit,
      weightKg,
      amount: round(amount, 2),
      shop: shop || null,
      notes: notes || null,
      createdAt: existing?.createdAt ?? input.createdAt ?? now,
      updatedAt: now,
    },
  };
}

/** Two purchases with the same signature are almost certainly the same purchase entered twice. */
export function purchaseSignature(p) {
  return [p.date, p.productId, normalizeName(p.variety), p.quantity, p.unit, p.weightKg ?? '', round(p.amount, 2), normalizeName(p.shop)].join('|');
}

export function findDuplicate(purchases, candidate) {
  const sig = purchaseSignature(candidate);
  return purchases.find((p) => p.id !== candidate.id && purchaseSignature(p) === sig) ?? null;
}

/**
 * Filter purchases for the history screen. Every filter is optional.
 * `productName(id)` and `productCategory(id)` resolve catalog data for the text search and category filter.
 */
export function filterPurchases(purchases, filters, { productName = () => '', productCategory = () => '' } = {}) {
  const text = normalizeName(filters.text);
  return purchases
    .filter((p) => {
      if (filters.productId && p.productId !== filters.productId) return false;
      if (filters.category && productCategory(p.productId) !== filters.category) return false;
      if (filters.shop && (p.shop ?? '') !== filters.shop) return false;
      if (filters.from && p.date < filters.from) return false;
      if (filters.to && p.date > filters.to) return false;
      if (text) {
        const haystack = normalizeName([productName(p.productId), p.variety, p.shop, p.notes].join(' '));
        if (!haystack.includes(text)) return false;
      }
      return true;
    })
    .sort(comparePurchasesNewestFirst);
}

export function comparePurchasesNewestFirst(a, b) {
  return b.date.localeCompare(a.date) || String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? ''));
}

export function totalAmount(purchases) {
  return round(purchases.reduce((sum, p) => sum + p.amount, 0), 2);
}
