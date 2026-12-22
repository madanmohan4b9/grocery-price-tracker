// Personal data in LocalStorage: load, save, migrate from version 1, back up, restore and export.
// Every function takes the storage object as a parameter so the tests can pass an in-memory one.
import { validatePurchase, purchaseSignature, primaryUnitPrice, UNITS } from './purchases.js';
import { CATEGORY_LABELS, findNameConflict, buildCatalog } from './products.js';
import { localIsoDate, newId, round } from './util.js';
import { referenceProblems } from './market.js';
import { COMPARISON_DEFAULTS } from './comparison.js';

export const STORAGE_KEY = 'sgpt.v2';
export const CORRUPT_PREFIX = 'sgpt.v2.unreadable.';
export const LEGACY_KEYS = ['smart-grocery-purchases-v1', 'sabzi-purchases-v1'];
export const LEGACY_THEME_KEYS = ['smart-grocery-theme', 'sabzi-theme'];
export const BACKUP_APP = 'smart-grocery-price-tracker';
export const SCHEMA_VERSION = 2;

export const DEFAULT_SHOPS = ['Horamavu Local Market', 'Nearby Vegetable Shop', 'Supermarket', 'Other'];

export function defaultPrefs() {
  return {
    theme: 'system',
    tolerancePct: COMPARISON_DEFAULTS.tolerancePct,
    freshDays: COMPARISON_DEFAULTS.freshDays,
    maxAgeDays: COMPARISON_DEFAULTS.maxAgeDays,
    lastShop: null,
  };
}

export function emptyState() {
  return {
    schemaVersion: SCHEMA_VERSION,
    purchases: [],
    customProducts: [],
    favorites: [],
    shops: [...DEFAULT_SHOPS],
    manualRetail: [],
    lastUnits: {},
    prefs: defaultPrefs(),
    // Records that failed validation on load or import. Kept, exported in backups, never shown as real.
    quarantine: [],
    meta: {},
  };
}

/**
 * Load personal data.
 * - Unreadable JSON is copied to a separate key before anything else happens, and the app
 *   starts read-only so the next save cannot overwrite it.
 * - Version 1 data is migrated. Its generated demo rows (ids starting "seed-") are dropped,
 *   unknown product names become custom products instead of silently turning into another product,
 *   and the version 1 keys are left untouched.
 * Returns { state, notices: string[], readOnly: boolean }.
 */
export function loadState(storage, builtInProducts, { today = localIsoDate() } = {}) {
  const notices = [];
  let raw;
  try {
    raw = storage.getItem(STORAGE_KEY);
  } catch (error) {
    return { state: emptyState(), notices: [`Browser storage is not available (${error.message}). Nothing will be saved.`], readOnly: true };
  }

  if (raw !== null) {
    let parsed;
    try {
      parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.purchases)) throw new Error('unexpected shape');
    } catch {
      const copyKey = CORRUPT_PREFIX + new Date().toISOString();
      let copied = false;
      try {
        storage.setItem(copyKey, raw);
        copied = true;
      } catch { /* storage full: stay read-only below */ }
      return {
        state: emptyState(),
        notices: [copied
          ? 'Your saved data could not be read. A copy was kept and can be downloaded in Settings. Saving is paused until you choose what to do.'
          : 'Your saved data could not be read and there was no room to keep a copy. Saving is paused so it is not overwritten. Download it in Settings.'],
        readOnly: true,
        unreadableKey: copied ? copyKey : STORAGE_KEY,
      };
    }
    return { state: sanitizeState(parsed, builtInProducts, notices, today), notices, readOnly: false };
  }

  const migrated = migrateLegacy(storage, builtInProducts, notices);
  return { state: migrated ?? emptyState(), notices, readOnly: false, migrated: Boolean(migrated) };
}

function sanitizeState(parsed, builtInProducts, notices, today) {
  const state = { ...emptyState(), ...parsed, prefs: { ...defaultPrefs(), ...(parsed.prefs ?? {}) } };
  for (const key of ['customProducts', 'favorites', 'shops', 'manualRetail', 'quarantine']) {
    if (!Array.isArray(state[key])) state[key] = [];
  }
  if (!state.lastUnits || typeof state.lastUnits !== 'object') state.lastUnits = {};
  if (!state.meta || typeof state.meta !== 'object') state.meta = {};
  const catalog = buildCatalog(builtInProducts, state.customProducts);
  const purchases = [];
  for (const p of state.purchases) {
    const result = validatePurchase(p ?? {}, { productExists: (id) => Boolean(catalog.get(id)) });
    if (result.ok) purchases.push({ ...result.value, updatedAt: p.updatedAt ?? result.value.updatedAt });
    else state.quarantine.push({ record: p, problems: Object.values(result.errors), at: today });
  }
  if (purchases.length !== state.purchases.length) {
    notices.push(`${state.purchases.length - purchases.length} saved purchase(s) could not be read and were set aside. They are kept in your backup file.`);
  }
  state.purchases = purchases;
  return state;
}

function migrateLegacy(storage, builtInProducts, notices) {
  let key = null;
  let raw = null;
  for (const k of LEGACY_KEYS) {
    try {
      raw = storage.getItem(k);
    } catch {
      raw = null;
    }
    if (raw) { key = k; break; }
  }
  if (!raw) return null;
  let rows;
  try {
    rows = JSON.parse(raw);
    if (!Array.isArray(rows)) throw new Error('not a list');
  } catch {
    notices.push(`Old (version 1) data under "${key}" could not be read. It was left untouched.`);
    return null;
  }

  const state = emptyState();
  let catalog = buildCatalog(builtInProducts, state.customProducts);
  let demoRows = 0;
  const shops = new Set(state.shops);
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    if (String(row.id ?? '').startsWith('seed-')) { demoRows++; continue; }
    let product = catalog.find(row.product);
    if (!product && row.product) {
      const category = { vegetable: 'vegetable', fruit: 'fruit' }[String(row.category).toLowerCase()] ?? 'other';
      product = { id: newId('CUS-'), name: String(row.product).trim().slice(0, 40), category, emoji: '🛒', aliases: [], localName: null, varieties: [], defaultUnit: 'kg', active: true };
      state.customProducts.push(product);
      catalog = buildCatalog(builtInProducts, state.customProducts);
    }
    const qty = Number(row.qty);
    const price = Number(row.price);
    const result = validatePurchase({
      id: row.id ? `v1-${row.id}` : undefined,
      date: row.date,
      productId: product?.id,
      quantity: qty,
      unit: 'kg',
      amount: round(qty * price, 2),
      shop: row.shop,
      notes: 'Imported from version 1 (entered as price per kg).',
    }, { productExists: (id) => Boolean(catalog.get(id)) });
    if (result.ok) {
      state.purchases.push(result.value);
      if (result.value.shop) shops.add(result.value.shop);
    } else {
      state.quarantine.push({ record: row, problems: Object.values(result.errors), at: localIsoDate() });
    }
  }
  state.shops = [...shops];
  state.meta.migratedFrom = key;
  const parts = [`Moved ${state.purchases.length} purchase(s) from the previous version.`];
  if (demoRows) parts.push(`Skipped ${demoRows} generated demo purchase(s); they were never yours.`);
  if (state.customProducts.length) parts.push(`Added ${state.customProducts.length} unrecognised product name(s) as custom products.`);
  if (state.quarantine.length) parts.push(`${state.quarantine.length} row(s) could not be read and were set aside.`);
  parts.push('The old data was left in place.');
  notices.push(parts.join(' '));
  return state;
}

/** Save. Returns { ok: true } or { ok: false, message } (for example when storage is full). */
export function saveState(storage, state) {
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(state));
    return { ok: true };
  } catch (error) {
    const full = error?.name === 'QuotaExceededError' || /quota/i.test(String(error?.message));
    return {
      ok: false,
      message: full
        ? 'Browser storage is full, so this change was not saved. Export a backup, then delete old purchases.'
        : `Could not save: ${error?.message ?? error}`,
    };
  }
}

/** Remove every key this app has written, including old-version and unreadable copies. */
export function clearAllData(storage) {
  const keys = [];
  for (let i = 0; i < storage.length; i++) keys.push(storage.key(i));
  for (const k of keys) {
    if (k === STORAGE_KEY || k?.startsWith(CORRUPT_PREFIX) || LEGACY_KEYS.includes(k) || LEGACY_THEME_KEYS.includes(k)) storage.removeItem(k);
  }
}

export function unreadableCopies(storage) {
  const out = [];
  for (let i = 0; i < storage.length; i++) {
    const k = storage.key(i);
    if (k?.startsWith(CORRUPT_PREFIX)) out.push(k);
  }
  return out;
}

// ---------- Backup ----------

export function createBackup(state, now = new Date()) {
  return {
    app: BACKUP_APP,
    schemaVersion: SCHEMA_VERSION,
    exportedAt: now.toISOString(),
    data: {
      purchases: state.purchases,
      customProducts: state.customProducts,
      favorites: state.favorites,
      shops: state.shops,
      manualRetail: state.manualRetail,
      lastUnits: state.lastUnits,
      prefs: state.prefs,
      quarantine: state.quarantine,
    },
  };
}

/** Parse and check a backup file. Throws an Error with a readable message when it is not usable. */
export function parseBackup(text) {
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('This file is not valid JSON.');
  }
  if (!parsed || parsed.app !== BACKUP_APP) throw new Error('This is not a Smart Grocery Price Tracker backup.');
  if (parsed.schemaVersion !== SCHEMA_VERSION) throw new Error(`Unsupported backup version ${parsed.schemaVersion}.`);
  const d = parsed.data;
  if (!d || !Array.isArray(d.purchases)) throw new Error('The backup has no purchase list.');
  return parsed;
}

/**
 * Restore a backup into the current state.
 * mode 'merge' adds what is new and skips duplicates (same id, or same date, product, quantity,
 * amount and shop), so importing the same file twice changes nothing.
 * mode 'replace' starts from an empty state first.
 * Returns { state, report }.
 */
export function restoreBackup(current, backup, builtInProducts, { mode = 'merge', today = localIsoDate() } = {}) {
  const d = backup.data;
  const state = mode === 'replace' ? emptyState() : structuredClone(current);
  if (mode === 'replace') {
    state.shops = [];
    state.prefs = { ...defaultPrefs(), ...(d.prefs ?? {}) };
  }
  const report = { added: 0, duplicates: 0, rejected: 0, productsAdded: 0, productsMatched: 0, retailAdded: 0 };

  // Custom products first, so purchases can refer to them. A product whose name already exists
  // (built in, or a custom product from another device) is matched to that product, not duplicated.
  const idMap = new Map();
  for (const p of Array.isArray(d.customProducts) ? d.customProducts : []) {
    if (!p?.id || !p.name) continue;
    const catalog = buildCatalog(builtInProducts, state.customProducts);
    if (catalog.get(p.id)) { idMap.set(p.id, p.id); continue; }
    const conflict = findNameConflict(catalog, [p.name], null);
    if (conflict) {
      idMap.set(p.id, conflict.product.id);
      report.productsMatched++;
      continue;
    }
    state.customProducts.push({ aliases: [], varieties: [], localName: null, active: true, defaultUnit: 'kg', emoji: '🛒', ...p });
    idMap.set(p.id, p.id);
    report.productsAdded++;
  }

  const catalog = buildCatalog(builtInProducts, state.customProducts);
  const ids = new Set(state.purchases.map((p) => p.id));
  const signatures = new Set(state.purchases.map(purchaseSignature));
  for (const raw of d.purchases) {
    const input = { ...raw, productId: idMap.get(raw?.productId) ?? raw?.productId };
    const result = validatePurchase(input ?? {}, { productExists: (id) => Boolean(catalog.get(id)) });
    if (!result.ok) {
      state.quarantine.push({ record: raw, problems: Object.values(result.errors), at: today });
      report.rejected++;
      continue;
    }
    const value = { ...result.value, updatedAt: raw.updatedAt ?? result.value.updatedAt };
    const sig = purchaseSignature(value);
    if (ids.has(value.id) || signatures.has(sig)) { report.duplicates++; continue; }
    ids.add(value.id);
    signatures.add(sig);
    state.purchases.push(value);
    report.added++;
  }

  const knownProduct = (id) => Boolean(catalog.get(id));
  const retailKeys = new Set(state.manualRetail.map(manualRetailKey));
  for (const r of Array.isArray(d.manualRetail) ? d.manualRetail : []) {
    const record = { ...r, productId: idMap.get(r?.productId) ?? r?.productId };
    if (referenceProblems({ ...record, kind: 'retail' }, { knownProduct }).length) { report.rejected++; continue; }
    if (retailKeys.has(manualRetailKey(record))) continue;
    retailKeys.add(manualRetailKey(record));
    state.manualRetail.push({ ...record, id: record.id ?? newId('r-') });
    report.retailAdded++;
  }

  state.favorites = [...new Set([...state.favorites, ...(Array.isArray(d.favorites) ? d.favorites.map((id) => idMap.get(id) ?? id) : [])])].filter(knownProduct);
  state.shops = [...new Set([...state.shops, ...(Array.isArray(d.shops) ? d.shops.filter((s) => typeof s === 'string' && s.trim()) : [])])];
  if (d.lastUnits && typeof d.lastUnits === 'object') {
    for (const [id, unit] of Object.entries(d.lastUnits)) {
      const target = idMap.get(id) ?? id;
      if (UNITS[unit] && !state.lastUnits[target]) state.lastUnits[target] = unit;
    }
  }
  if (Array.isArray(d.quarantine)) state.quarantine.push(...d.quarantine);
  return { state, report };
}

export function manualRetailKey(r) {
  return [r.productId, (r.variety ?? '').toLowerCase(), r.unit, r.priceDate, (r.source ?? '').toLowerCase()].join('|');
}

/** Validate a manual retail reference price entered in the app. */
export function validateManualRetail(input, { knownProduct, today, existing = [] }) {
  const record = {
    id: input.id ?? newId('r-'),
    productId: input.productId,
    variety: String(input.variety ?? '').trim() || null,
    price: round(Number(input.price), 2),
    unit: input.unit,
    location: 'Bengaluru',
    priceDate: input.priceDate,
    source: String(input.source ?? '').trim() || 'Entered by me',
  };
  const problems = referenceProblems({ ...record, kind: 'retail' }, { knownProduct, today });
  if (record.price > 100000) problems.push('price looks too large');
  if (existing.some((r) => r.id !== record.id && manualRetailKey(r) === manualRetailKey(record))) {
    problems.push('a price for this product, variety, unit, date and source already exists');
  }
  return problems.length ? { ok: false, problems } : { ok: true, value: record };
}

// ---------- CSV ----------

/** Text cells that start with = + - @ would run as formulas in a spreadsheet; prefix them with '. */
function csvCell(value, { text = false } = {}) {
  let s = value === null || value === undefined ? '' : String(value);
  if (text && /^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return /[",\n\r]/.test(s) || text ? `"${s.replaceAll('"', '""')}"` : s;
}

export function purchasesToCsv(purchases, catalog) {
  const header = ['Date', 'Product', 'Category', 'Variety', 'Quantity', 'Unit', 'Weight (kg)', 'Amount paid (INR)', 'Price per unit (INR)', 'Per', 'Shop', 'Notes', 'Product ID', 'Purchase ID'];
  const lines = [header.map((h) => csvCell(h)).join(',')];
  for (const p of purchases) {
    const product = catalog.get(p.productId);
    const unitPrice = primaryUnitPrice(p);
    lines.push([
      csvCell(p.date),
      csvCell(product?.name ?? `Unknown product (${p.productId})`, { text: true }),
      csvCell(product ? CATEGORY_LABELS[product.category] : '', { text: true }),
      csvCell(p.variety ?? '', { text: true }),
      csvCell(p.quantity),
      csvCell(p.unit),
      csvCell(p.weightKg ?? ''),
      csvCell(p.amount.toFixed(2)),
      csvCell(unitPrice ? unitPrice.value.toFixed(2) : ''),
      csvCell(unitPrice?.unit ?? ''),
      csvCell(p.shop ?? '', { text: true }),
      csvCell(p.notes ?? '', { text: true }),
      csvCell(p.productId),
      csvCell(p.id),
    ].join(','));
  }
  // Leading BOM so Excel reads ₹ and Kannada text as UTF-8.
  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}
