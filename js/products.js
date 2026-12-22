// Product catalog: merge built-in and custom products, search, validate, prevent duplicates. Pure functions.
import { normalizeName, newId } from './util.js';

export const CATEGORIES = ['vegetable', 'fruit', 'other'];
export const CATEGORY_LABELS = { vegetable: 'Vegetables', fruit: 'Fruits', other: 'Other' };
export const PRODUCT_UNITS = ['kg', 'piece', 'dozen', 'bunch'];
const ID_PATTERN = /^(VEG|FRU|OTH)\d{3}$|^CUS-[A-Za-z0-9-]+$/;

/** Every name a product can be found by: name, aliases and local name. */
export function productNames(product) {
  return [product.name, product.localName, ...(product.aliases ?? [])].filter(Boolean);
}

/**
 * Build the in-memory catalog from the built-in list and the user's custom products.
 * Returns { products, byId, find(name) }.
 */
export function buildCatalog(builtIn, custom = []) {
  const products = [
    ...builtIn.map((p) => ({ ...p, custom: false })),
    ...custom.map((p) => ({ ...p, custom: true })),
  ];
  const byId = new Map(products.map((p) => [p.id, p]));
  const byName = new Map();
  for (const p of products) {
    for (const name of productNames(p)) {
      const key = normalizeName(name);
      if (key && !byName.has(key)) byName.set(key, p);
    }
  }
  return {
    products,
    byId,
    get: (id) => byId.get(id) ?? null,
    find: (name) => byName.get(normalizeName(name)) ?? null,
  };
}

/**
 * Search by name, alias or local name. Ranks exact matches, then prefixes, then substrings;
 * favourites rank first within each group.
 */
export function searchProducts(catalog, query, { category = '', includeInactive = false, favorites = [] } = {}) {
  const q = normalizeName(query);
  const fav = new Set(favorites);
  const results = [];
  for (const p of catalog.products) {
    if (!includeInactive && p.active === false) continue;
    if (category && p.category !== category) continue;
    let rank = 3;
    if (q) {
      rank = 99;
      for (const name of productNames(p)) {
        const key = normalizeName(name);
        if (key === q) rank = Math.min(rank, 0);
        else if (key.startsWith(q)) rank = Math.min(rank, 1);
        else if (key.includes(q)) rank = Math.min(rank, 2);
      }
      if (rank === 99) continue;
    }
    results.push({ p, rank: rank * 2 + (fav.has(p.id) ? 0 : 1) });
  }
  return results
    .sort((a, b) => a.rank - b.rank || a.p.name.localeCompare(b.p.name))
    .map((r) => r.p);
}

/** Which existing product already uses one of these names, ignoring `exceptId`. */
export function findNameConflict(catalog, names, exceptId) {
  for (const name of names) {
    const key = normalizeName(name);
    if (!key) continue;
    for (const p of catalog.products) {
      if (p.id === exceptId) continue;
      if (productNames(p).some((n) => normalizeName(n) === key)) return { name, product: p };
    }
  }
  return null;
}

function splitList(value) {
  if (Array.isArray(value)) return value.map((v) => String(v).trim()).filter(Boolean);
  return String(value ?? '').split(',').map((v) => v.trim()).filter(Boolean);
}

/**
 * Validate a custom product from the settings form. Rejects names or aliases that already belong
 * to another product, so "tomato" or "Tamatar" cannot be added twice.
 */
export function validateCustomProduct(input, catalog, existing = null) {
  const errors = {};
  const name = String(input.name ?? '').replace(/\s+/g, ' ').trim();
  if (!name) errors.name = 'Enter a product name.';
  else if (name.length > 40) errors.name = 'Name can be at most 40 characters.';
  const category = String(input.category ?? '');
  if (!CATEGORIES.includes(category)) errors.category = 'Choose a category.';
  const defaultUnit = String(input.defaultUnit ?? '');
  if (!PRODUCT_UNITS.includes(defaultUnit)) errors.defaultUnit = 'Choose a unit.';
  const aliases = [...new Set(splitList(input.aliases))];
  const varieties = [...new Set(splitList(input.varieties))];
  const localName = String(input.localName ?? '').trim() || null;
  if (aliases.length > 20 || varieties.length > 20) errors.aliases = 'At most 20 aliases and 20 varieties.';

  if (!errors.name) {
    const ownNames = [name, localName, ...aliases].filter(Boolean);
    const keys = ownNames.map(normalizeName);
    if (new Set(keys).size !== keys.length) errors.aliases = 'The name, local name and aliases must all be different.';
    const conflict = findNameConflict(catalog, ownNames, existing?.id);
    if (conflict) errors.name = `"${conflict.name}" is already used by ${conflict.product.name}.`;
  }
  if (Object.keys(errors).length) return { ok: false, errors };
  return {
    ok: true,
    value: {
      id: existing?.id ?? newId('CUS-'),
      name,
      category,
      emoji: existing?.emoji ?? (category === 'fruit' ? '🍎' : category === 'vegetable' ? '🥬' : '🛒'),
      aliases,
      localName,
      varieties,
      defaultUnit,
      active: input.active !== false,
    },
  };
}

/** Check a catalog file. Returns a list of problems; empty means valid. Used by tests and CI. */
export function validateCatalogData(data) {
  const problems = [];
  if (!data || !Array.isArray(data.products)) return ['products must be an array'];
  if (!data.products.length) problems.push('products is empty');
  const ids = new Set();
  const names = new Map();
  data.products.forEach((p, i) => {
    const where = `products[${i}] (${p?.id ?? '?'})`;
    if (!p || typeof p !== 'object') { problems.push(`${where}: not an object`); return; }
    if (!ID_PATTERN.test(p.id ?? '')) problems.push(`${where}: id must look like VEG001, FRU001 or OTH001`);
    if (ids.has(p.id)) problems.push(`${where}: duplicate id`);
    ids.add(p.id);
    if (!p.name || typeof p.name !== 'string') problems.push(`${where}: name is required`);
    if (!CATEGORIES.includes(p.category)) problems.push(`${where}: category must be one of ${CATEGORIES.join(', ')}`);
    if (!PRODUCT_UNITS.includes(p.defaultUnit)) problems.push(`${where}: defaultUnit must be one of ${PRODUCT_UNITS.join(', ')}`);
    if (!Array.isArray(p.aliases)) problems.push(`${where}: aliases must be an array`);
    if (!Array.isArray(p.varieties)) problems.push(`${where}: varieties must be an array`);
    if (typeof p.active !== 'boolean') problems.push(`${where}: active must be true or false`);
    if (p.localName !== null && typeof p.localName !== 'string') problems.push(`${where}: localName must be a string or null`);
    for (const n of productNames(p)) {
      const key = normalizeName(n);
      const owner = names.get(key);
      if (owner && owner !== p.id) problems.push(`${where}: name or alias "${n}" is also used by ${owner}`);
      names.set(key, p.id);
    }
  });
  return problems;
}
