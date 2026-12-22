import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { buildCatalog } from '../js/products.js';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const builtIn = JSON.parse(readFileSync(path.join(ROOT, 'data/products.json'), 'utf8')).products;
export const catalog = buildCatalog(builtIn);

/** In-memory stand-in for window.localStorage. `quota` (characters) simulates a full store. */
export class MemoryStorage {
  constructor(initial = {}, { quota = Infinity } = {}) {
    this.map = new Map(Object.entries(initial));
    this.quota = quota;
  }
  get length() { return this.map.size; }
  key(i) { return [...this.map.keys()][i] ?? null; }
  getItem(k) { return this.map.has(k) ? this.map.get(k) : null; }
  setItem(k, v) {
    const size = [...this.map].reduce((s, [key, val]) => s + (key === k ? 0 : val.length), 0) + String(v).length;
    if (size > this.quota) { const e = new Error('quota exceeded'); e.name = 'QuotaExceededError'; throw e; }
    this.map.set(k, String(v));
  }
  removeItem(k) { this.map.delete(k); }
}

export function purchase(overrides = {}) {
  return { id: 'p-test', date: '2026-12-22', productId: 'VEG001', variety: null, quantity: 1, unit: 'kg', weightKg: null, amount: 40, shop: 'Horamavu Local Market', notes: null, createdAt: '2026-12-22T10:00:00.000Z', updatedAt: '2026-12-22T10:00:00.000Z', ...overrides };
}

export function retail(overrides = {}) {
  return { kind: 'retail', productId: 'VEG001', variety: null, unit: 'kg', price: 35, priceDate: '2026-12-22', market: 'Bengaluru', source: 'Test source', ...overrides };
}
