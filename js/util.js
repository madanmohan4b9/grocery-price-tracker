// Small helpers shared by the browser app, the Node scripts and the tests. No DOM access here.

const HTML_ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

/** Escape any value for use inside HTML text or a quoted attribute. */
export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => HTML_ESCAPES[c]);
}

/** Lower-case and drop everything but letters and digits: "Bhindi (Ladies Finger)" -> "bhindiladiesfinger". */
export function normalizeName(value) {
  return String(value ?? '')
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9\u0C80-\u0CFF]+/g, '');
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** True for a real calendar date written as YYYY-MM-DD. */
export function isIsoDate(value) {
  if (typeof value !== 'string' || !ISO_DATE.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}

/** The local calendar date (not UTC), so the default is right between 00:00 and 05:30 IST. */
export function localIsoDate(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** Whole days from date a to date b (both YYYY-MM-DD); positive when b is later. */
export function daysBetween(a, b) {
  const toUtc = (s) => {
    const [y, m, d] = s.split('-').map(Number);
    return Date.UTC(y, m - 1, d);
  };
  return Math.round((toUtc(b) - toUtc(a)) / 86400000);
}

export function addDays(iso, days) {
  const [y, m, d] = iso.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d + days));
  return date.toISOString().slice(0, 10);
}

export function monthKey(iso) {
  return iso.slice(0, 7);
}

/** Monday of the ISO week containing the date, as YYYY-MM-DD. */
export function weekStart(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  const offset = (date.getUTCDay() + 6) % 7;
  return addDays(iso, -offset);
}

export function round(value, places = 2) {
  const f = 10 ** places;
  return Math.round((value + Number.EPSILON) * f) / f;
}

export function isPositiveNumber(value) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

/** "₹1,234.50". Two decimals below ₹100 so per-kg prices stay readable, none above ₹10,000. */
export function formatMoney(value, { decimals } = {}) {
  if (!Number.isFinite(value)) return '—';
  const places = decimals ?? (Math.abs(value) >= 10000 ? 0 : 2);
  const sign = value < 0 ? '−' : '';
  return sign + '₹' + Math.abs(value).toLocaleString('en-IN', {
    minimumFractionDigits: places,
    maximumFractionDigits: places,
  });
}

export function formatSignedMoney(value) {
  if (!Number.isFinite(value)) return '—';
  return (value > 0 ? '+' : '') + formatMoney(value);
}

export function formatPercent(value) {
  if (!Number.isFinite(value)) return '—';
  return (value > 0 ? '+' : value < 0 ? '−' : '') + Math.abs(value).toFixed(1) + '%';
}

export function formatQuantity(value) {
  return Number(value).toLocaleString('en-IN', { maximumFractionDigits: 3 });
}

/** "22 Dec 2026" without time-zone surprises. */
export function formatDate(iso, { year = true } = {}) {
  if (!isIsoDate(iso)) return '—';
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-IN', {
    day: 'numeric', month: 'short', ...(year ? { year: 'numeric' } : {}), timeZone: 'UTC',
  });
}

export function formatMonth(key) {
  const [y, m] = key.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('en-IN', { month: 'short', year: 'numeric', timeZone: 'UTC' });
}

export function newId(prefix = '') {
  const random = globalThis.crypto?.randomUUID?.()
    ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  return prefix + random;
}
