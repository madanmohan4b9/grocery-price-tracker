// Price comparison engine. Pure functions: given a purchase and reference price records, pick the
// matching reference (same product, same variety, compatible unit, close date) and compute the
// differences. A missing, zero or incompatible reference is reported as unavailable, never as ₹0.
import { daysBetween, isIsoDate, isPositiveNumber, normalizeName } from './util.js';
import { measures } from './purchases.js';

export const COMPARISON_DEFAULTS = {
  /** Within ±tolerancePct of the reference counts as "near". */
  tolerancePct: 5,
  /** A reference more than freshDays from the purchase date is shown with a stale warning. */
  freshDays: 2,
  /** A reference more than maxAgeDays from the purchase date is not used at all. */
  maxAgeDays: 30,
};

/** Reference units: dozen is compared as pieces (price / 12). */
const REFERENCE_BASE = { kg: { base: 'kg', factor: 1 }, piece: { base: 'piece', factor: 1 }, dozen: { base: 'piece', factor: 12 }, bunch: { base: 'bunch', factor: 1 } };

/**
 * A reference record, as produced by market.js:
 * { kind: 'apmc'|'retail', productId, variety|null, unit, price, priceDate, market?, source }
 * `variety: null` means the source did not distinguish varieties.
 */
export function referenceBase(record) {
  const ref = REFERENCE_BASE[record.unit];
  if (!ref || !isPositiveNumber(record.price)) return null;
  return { base: ref.base, price: record.price / ref.factor };
}

function sameVariety(a, b) {
  return normalizeName(a) === normalizeName(b);
}

/**
 * Compare one purchase against reference records of one kind.
 * Returns { status: 'ok', ... } or { status: 'unavailable', reason, nearest? }.
 */
export function comparePurchase(purchase, records, options = {}) {
  const opts = { ...COMPARISON_DEFAULTS, ...options };
  const notes = [];
  let candidates = records.filter((r) => r.productId === purchase.productId && isIsoDate(r.priceDate) && referenceBase(r));
  if (!candidates.length) return unavailable('No reference price for this product.');

  // Varieties: never mix. A purchase with a variety only matches that variety, or a reference
  // that does not distinguish varieties. A purchase without a variety only matches when there
  // is no ambiguity.
  if (purchase.variety) {
    const exact = candidates.filter((r) => r.variety && sameVariety(r.variety, purchase.variety));
    const generic = candidates.filter((r) => !r.variety);
    if (exact.length) candidates = exact;
    else if (generic.length) {
      candidates = generic;
      notes.push('The reference does not state a variety.');
    } else {
      return unavailable(`No reference price for the ${purchase.variety} variety.`);
    }
  } else {
    const generic = candidates.filter((r) => !r.variety);
    const varieties = [...new Set(candidates.filter((r) => r.variety).map((r) => r.variety))];
    if (generic.length) candidates = generic;
    else if (varieties.length === 1) notes.push(`You did not set a variety; the only reference variety is ${varieties[0]}.`);
    else return unavailable(`The reference has several varieties (${varieties.join(', ')}). Set the variety to compare.`);
  }

  // Units: only compare like with like. Pieces are never compared with kilograms unless the
  // purchase records an actual weight.
  const bought = measures(purchase);
  const compatible = candidates.filter((r) => bought[referenceBase(r).base] !== undefined);
  if (!compatible.length) {
    const refUnits = [...new Set(candidates.map((r) => referenceBase(r).base))].join(' or ');
    const boughtUnits = Object.keys(bought).join(' and ') || 'an unknown unit';
    const hint = refUnits === 'kg' ? ' Add the weight to compare.' : '';
    return unavailable(`Units differ: you bought by ${boughtUnits}, the reference is per ${refUnits}.${hint}`);
  }

  // Dates: the closest report to the purchase date; on a tie the earlier one (it was known on the day).
  const markets = opts.preferredMarkets ?? [];
  const marketRank = (m) => {
    const i = markets.indexOf(m);
    return i === -1 ? markets.length : i;
  };
  compatible.sort((a, b) => {
    const da = Math.abs(daysBetween(a.priceDate, purchase.date));
    const db = Math.abs(daysBetween(b.priceDate, purchase.date));
    return da - db || a.priceDate.localeCompare(b.priceDate) || marketRank(a.market) - marketRank(b.market) || String(a.market ?? '').localeCompare(String(b.market ?? ''));
  });
  const reference = compatible[0];
  const gapDays = daysBetween(reference.priceDate, purchase.date);
  if (Math.abs(gapDays) > opts.maxAgeDays) {
    return unavailable(`The closest reference is from ${reference.priceDate}, ${Math.abs(gapDays)} days ${gapDays > 0 ? 'before' : 'after'} the purchase.`, reference);
  }

  const { base, price: referencePrice } = referenceBase(reference);
  const quantity = bought[base];
  const purchasePrice = purchase.amount / quantity;
  const difference = purchasePrice - referencePrice;
  const percent = (difference / referencePrice) * 100;
  return {
    status: 'ok',
    kind: reference.kind,
    reference,
    unit: base,
    quantity,
    purchasePrice,
    referencePrice,
    difference,
    percent,
    totalDifference: difference * quantity,
    indicator: indicatorFor(percent, opts.tolerancePct),
    gapDays,
    stale: Math.abs(gapDays) > opts.freshDays,
    notes,
  };
}

function unavailable(reason, nearest = null) {
  return { status: 'unavailable', reason, nearest };
}

/** 'below' | 'near' | 'above' relative to the reference, with a ± tolerance band. */
export function indicatorFor(percent, tolerancePct = COMPARISON_DEFAULTS.tolerancePct) {
  if (!Number.isFinite(percent)) return null;
  if (percent < -tolerancePct) return 'below';
  if (percent > tolerancePct) return 'above';
  return 'near';
}

export const INDICATOR_TEXT = {
  below: { icon: '🟢', label: 'Below retail reference' },
  near: { icon: '🟡', label: 'Near retail reference' },
  above: { icon: '🔴', label: 'Above retail reference' },
};

/**
 * Freshness of a reference record relative to a day (normally today), for the market screens.
 * 'fresh' within freshDays, otherwise 'stale' with the age in days.
 */
export function freshness(priceDate, today, freshDays = COMPARISON_DEFAULTS.freshDays) {
  if (!isIsoDate(priceDate) || !isIsoDate(today)) return { state: 'unknown', ageDays: null };
  const ageDays = daysBetween(priceDate, today);
  return { state: ageDays <= freshDays ? 'fresh' : 'stale', ageDays };
}
