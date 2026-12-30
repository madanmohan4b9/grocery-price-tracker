// Browser entry point: loads data, renders the five screens and handles user input.
// All calculations live in the pure modules imported below; this file only wires them to the DOM.
import {
  escapeHtml as e, localIsoDate, formatMoney, formatSignedMoney, formatPercent, formatDate, formatMonth,
  formatQuantity, monthKey, addDays, weekStart, normalizeName,
} from './util.js';
import {
  UNITS, validatePurchase, findDuplicate, filterPurchases, comparePurchasesNewestFirst, primaryUnitPrice, totalAmount,
} from './purchases.js';
import {
  buildCatalog, searchProducts, validateCustomProduct, validateCatalogData, CATEGORY_LABELS, CATEGORIES, PRODUCT_UNITS,
} from './products.js';
import { comparePurchase, freshness, INDICATOR_TEXT, referenceBase } from './comparison.js';
import { parseBillText } from './bill.js';
import { apmcRecords, historyRecords, retailRecords, eggWholesaleRecords, mergeRecords, latestRecords } from './market.js';
import {
  loadState, saveState, createBackup, parseBackup, restoreBackup, purchasesToCsv, clearAllData, unreadableCopies,
  validateManualRetail, STORAGE_KEY,
} from './storage.js';
import {
  spendingOn, spendingInMonth, spendingByCategory, monthlyTrend, frequentProducts, retailDifference, shopComparison,
  priceSeries, productStats, priceChanges,
} from './dashboard.js';
import { barChart, lineChart } from './charts.js';

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const main = $('#main');

const ctx = {
  builtIn: [],
  catalog: buildCatalog([]),
  state: null,
  readOnly: false,
  unreadableKey: null,
  notices: [],
  market: { apmcFile: null, retailFile: null, historyFile: null, eggFile: null, errors: [] },
  refs: { apmc: [], retail: [], eggWholesale: [] },
  historyFilters: { text: '', productId: '', category: '', shop: '', from: '', to: '' },
  historyLimit: 50,
  granularity: 'day',
};

const today = () => localIsoDate();
const product = (id) => ctx.catalog.get(id);
const productLabel = (id) => product(id)?.name ?? `Unknown product (${id})`;
const unitLabel = (unit, qty = 1) => (unit === 'piece' || unit === 'bunch') && qty !== 1 ? (unit === 'bunch' ? 'bunches' : 'pieces') : unit;
const compareOptions = () => ({
  tolerancePct: Number(ctx.state.prefs.tolerancePct),
  freshDays: Number(ctx.state.prefs.freshDays),
  maxAgeDays: Number(ctx.state.prefs.maxAgeDays),
});
const compareRetail = (p) => comparePurchase(p, ctx.refs.retail, compareOptions());
const compareApmc = (p) => comparePurchase(p, ctx.refs.apmc, compareOptions());
const compareEggWholesale = (p) => comparePurchase(p, ctx.refs.eggWholesale, compareOptions());

// ---------- Startup ----------

async function fetchJson(path) {
  const response = await fetch(path, { cache: 'no-cache' });
  if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
  try {
    return await response.json();
  } catch {
    throw new Error(`${path} is not valid JSON`);
  }
}

async function init() {
  try {
    const catalogFile = await fetchJson('data/products.json');
    const problems = validateCatalogData(catalogFile);
    if (problems.length) throw new Error(`data/products.json has problems: ${problems.slice(0, 3).join('; ')}`);
    ctx.builtIn = catalogFile.products;
  } catch (error) {
    main.innerHTML = `<section class="panel error-state"><h1 tabindex="-1">The product catalog could not be loaded</h1>
      <p>${e(error.message)}</p><p>Your saved purchases are safe in this browser. Check your connection and try again.</p>
      <button class="btn primary" type="button" id="retry">Try again</button></section>`;
    $('#retry').addEventListener('click', () => location.reload());
    return;
  }

  const loaded = loadState(window.localStorage, ctx.builtIn);
  ctx.state = loaded.state;
  ctx.readOnly = loaded.readOnly;
  ctx.unreadableKey = loaded.unreadableKey ?? null;
  ctx.notices = loaded.notices;
  if (loaded.migrated) persist({ quiet: true });
  rebuildCatalog();
  applyTheme();

  await loadMarket();
  window.addEventListener('hashchange', route);
  route();
  registerServiceWorker();
}

async function loadMarket() {
  const errors = [];
  const settle = async (path) => {
    try {
      return await fetchJson(path);
    } catch (error) {
      errors.push(error.message);
      return null;
    }
  };
  const [apmcFile, retailFile, historyFile, eggFile] = await Promise.all([
    settle('data/apmc-prices.json'), settle('data/retail-prices.json'), settle('data/price-history.json'),
    settle('data/egg-wholesale-prices.json'),
  ]);
  ctx.market = { apmcFile, retailFile, historyFile, eggFile, errors };
  rebuildReferences();
}

function rebuildCatalog() {
  ctx.catalog = buildCatalog(ctx.builtIn, ctx.state.customProducts);
}

function rebuildReferences() {
  const opts = { today: today(), knownProduct: (id) => Boolean(product(id)), onRejected: (list) => console.warn('Rejected market records', list) };
  ctx.refs.apmc = mergeRecords(apmcRecords(ctx.market.apmcFile, opts), historyRecords(ctx.market.historyFile, opts));
  ctx.refs.retail = mergeRecords(
    retailRecords(ctx.market.retailFile?.records, opts, 'file'),
    retailRecords(ctx.state.manualRetail, opts, 'manual'),
  );
  ctx.refs.eggWholesale = eggWholesaleRecords(ctx.market.eggFile, opts);
}

function registerServiceWorker() {
  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('sw.js').catch((error) => console.warn('Offline support unavailable', error));
  }
}

function persist({ quiet = false } = {}) {
  if (ctx.readOnly) {
    toast('Saving is paused because your earlier data could not be read. See Settings.', true);
    return false;
  }
  const result = saveState(window.localStorage, ctx.state);
  if (!result.ok) {
    toast(result.message, true);
    return false;
  }
  if (!quiet) renderBanners();
  return true;
}

function applyTheme() {
  const theme = ctx.state?.prefs.theme ?? 'system';
  if (theme === 'system') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = theme;
}

// ---------- Routing ----------

function parseHash() {
  const [path, query = ''] = location.hash.replace(/^#\/?/, '').split('?');
  return { path: path || 'dashboard', params: new URLSearchParams(query) };
}

function route() {
  const { path, params } = parseHash();
  const views = { dashboard: renderDashboard, add: renderAdd, market: renderMarket, history: renderHistory, settings: renderSettings };
  const view = views[path] ?? renderDashboard;
  const active = views[path] ? path : 'dashboard';
  $$('.tabs a').forEach((a) => {
    if (a.dataset.route === active) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
  renderBanners();
  view(params);
  const heading = $('h1', main);
  if (heading && document.activeElement !== document.body) heading.focus({ preventScroll: true });
  window.scrollTo(0, 0);
}

function go(hash) {
  if (location.hash === hash) route();
  else location.hash = hash;
}

// ---------- Shared UI pieces ----------

function toast(message, isError = false) {
  const t = $('#toast');
  t.textContent = message;
  t.classList.toggle('error', isError);
  t.classList.add('show');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => t.classList.remove('show'), isError ? 6000 : 2600);
}

function renderBanners() {
  const items = ctx.notices.map((n, i) => `<div class="banner" role="status"><p>${e(n)}</p><button class="btn ghost small" type="button" data-dismiss="${i}">Dismiss</button></div>`);
  if (ctx.readOnly) items.unshift(`<div class="banner danger" role="alert"><p>Saving is paused so your unreadable data is not overwritten. <a href="#settings">Go to Settings</a> to download it and resume.</p></div>`);
  $('#banners').innerHTML = items.join('');
  $$('[data-dismiss]', $('#banners')).forEach((b) => b.addEventListener('click', () => {
    ctx.notices.splice(Number(b.dataset.dismiss), 1);
    renderBanners();
  }));
}

function download(filename, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function productOptions(selected = '', { includeInactive = false, placeholder = 'Choose a product' } = {}) {
  const groups = CATEGORIES.map((c) => {
    const items = ctx.catalog.products.filter((p) => p.category === c && (includeInactive || p.active !== false || p.id === selected));
    if (!items.length) return '';
    return `<optgroup label="${e(CATEGORY_LABELS[c])}">${items.map((p) => `<option value="${e(p.id)}"${p.id === selected ? ' selected' : ''}>${e(p.name)}</option>`).join('')}</optgroup>`;
  }).join('');
  return `<option value="">${e(placeholder)}</option>${groups}`;
}

function unitPriceText(p) {
  const up = primaryUnitPrice(p);
  return up ? `${formatMoney(up.value)}/${up.unit}` : '—';
}

function quantityText(p) {
  const weight = p.weightKg ? ` (${formatQuantity(p.weightKg)} kg)` : '';
  return `${formatQuantity(p.quantity)} ${unitLabel(p.unit, p.quantity)}${weight}`;
}

function staleBadge(priceDate, base = today()) {
  const f = freshness(priceDate, base, Number(ctx.state.prefs.freshDays));
  if (f.state !== 'stale') return '';
  return ` <span class="badge warn" title="Reported ${f.ageDays} days ago">⚠ ${f.ageDays} days old</span>`;
}

/** One line describing a comparison result; never shows ₹0 for missing data. */
function comparisonHtml(c, kind) {
  const name = kind === 'retail' ? 'Retail reference' : kind === 'egg' ? 'Egg wholesale reference' : 'APMC wholesale';
  if (!c || c.status !== 'ok') {
    return `<p class="cmp unavailable"><strong>${name}:</strong> Comparison unavailable. ${e(c?.reason ?? '')}</p>`;
  }
  const ref = c.reference;
  const where = kind === 'apmc' || kind === 'egg' ? `${ref.market ?? 'Bengaluru'}` : `${ref.source}`;
  const eggDozen = kind === 'egg' && c.unit === 'piece';
  const displayReferencePrice = eggDozen ? c.referencePrice * 12 : c.referencePrice;
  const displayPurchasePrice = eggDozen ? c.purchasePrice * 12 : c.purchasePrice;
  const displayDifference = eggDozen ? c.difference * 12 : c.difference;
  const displayUnit = eggDozen ? 'dozen' : c.unit;
  const staleNote = c.stale
    ? `<span class="badge warn">⚠ Reference is from ${e(formatDate(ref.priceDate))}, ${Math.abs(c.gapDays)} days ${c.gapDays > 0 ? 'before' : 'after'} the purchase</span>`
    : '';
  const notes = c.notes.map((n) => `<small class="note">${e(n)}</small>`).join('');
  const varietyText = ref.variety ? `, ${e(ref.variety)}` : '';
  const head = kind === 'retail'
    ? `<span class="indicator ${c.indicator}">${INDICATOR_TEXT[c.indicator].icon} ${INDICATOR_TEXT[c.indicator].label}</span>`
    : `<strong>${name}</strong>`;
  const diffWord = displayDifference >= 0 ? 'more' : 'less';
  return `<div class="cmp ${kind}">${head}
    <p>${kind === 'retail' ? `${name} ` : ''}${formatMoney(displayReferencePrice)}/${displayUnit} (${e(where)}${varietyText}, ${e(formatDate(ref.priceDate))}).
    You paid ${formatMoney(displayPurchasePrice)}/${displayUnit}: ${formatMoney(Math.abs(displayDifference))}/${displayUnit} ${diffWord} (${formatPercent(c.percent)}), ${formatSignedMoney(c.totalDifference)} on this purchase.</p>
    ${kind === 'apmc' ? '<small class="note">Wholesale prices are a reference only, not a fair retail price.</small>' : ''}
    ${kind === 'egg' ? '<small class="note">NECC suggested wholesale reference; not mandatory and not a fair retail price.</small>' : ''}
    ${staleNote}${notes}</div>`;
}

function indicatorChip(p) {
  const c = compareRetail(p);
  if (c.status !== 'ok') return '<span class="chip muted" title="No comparable retail reference">No retail ref.</span>';
  const t = INDICATOR_TEXT[c.indicator];
  return `<span class="chip ${c.indicator}" title="${e(`${t.label}: ${formatSignedMoney(c.difference)}/${c.unit} (${formatPercent(c.percent)})`)}">${t.icon} ${formatPercent(c.percent)}${c.stale ? ' ⚠' : ''}</span>`;
}

function purchaseRow(p, { actions = false } = {}) {
  const prod = product(p.productId);
  return `<li class="purchase">
    <span class="avatar" aria-hidden="true">${e(prod?.emoji ?? '🛒')}</span>
    <div class="purchase-main">
      <strong>${e(productLabel(p.productId))}${p.variety ? ` <small>· ${e(p.variety)}</small>` : ''}</strong>
      <small>${e(formatDate(p.date))} · ${e(quantityText(p))}${p.shop ? ` · ${e(p.shop)}` : ''}</small>
      ${p.notes ? `<small class="note">${e(p.notes)}</small>` : ''}
    </div>
    <div class="purchase-side">
      <strong>${formatMoney(p.amount)}</strong>
      <small>${e(unitPriceText(p))}</small>
      ${indicatorChip(p)}
    </div>
    ${actions ? `<div class="purchase-actions"><a class="btn ghost small" href="#add?id=${encodeURIComponent(p.id)}">Edit</a>
      <button class="btn ghost small danger" type="button" data-delete="${e(p.id)}">Delete</button></div>` : ''}
  </li>`;
}

function bindDeleteButtons(root, after) {
  $$('[data-delete]', root).forEach((b) => b.addEventListener('click', () => {
    const p = ctx.state.purchases.find((x) => x.id === b.dataset.delete);
    if (!p) return;
    if (!confirm(`Delete ${productLabel(p.productId)} bought on ${formatDate(p.date)} for ${formatMoney(p.amount)}?`)) return;
    const before = ctx.state.purchases;
    ctx.state.purchases = before.filter((x) => x.id !== p.id);
    if (!persist()) { ctx.state.purchases = before; return; }
    toast('Purchase deleted');
    after();
  }));
}

// ---------- Dashboard ----------

function renderDashboard() {
  const t = today();
  const purchases = ctx.state.purchases;
  const month = monthKey(t);
  const monthPurchases = purchases.filter((p) => monthKey(p.date) === month);
  const todayPurchases = purchases.filter((p) => p.date === t);
  const diff = retailDifference(monthPurchases, compareRetail);
  const frequent = frequentProducts(purchases, 5);
  const recent = [...purchases].sort(comparePurchasesNewestFirst).slice(0, 10);
  const lastMonth = monthKey(addDays(`${month}-01`, -1));

  const diffCard = diff.comparable
    ? `<p class="stat-value ${diff.total > 0 ? 'above' : diff.total < 0 ? 'below' : ''}">${formatSignedMoney(diff.total)}</p>
       <small>Difference versus retail reference across ${diff.comparable} of ${diff.count} purchases this month. Not guaranteed money saved.${diff.stale ? ` ${diff.stale} use older references.` : ''}</small>`
    : `<p class="stat-value">Unavailable</p><small>No purchase this month has a comparable retail reference yet.</small>`;

  if (!purchases.length) {
    main.innerHTML = `<h1 tabindex="-1">Dashboard</h1>
      <section class="panel empty-state">
        <h2>Start tracking your grocery prices</h2>
        <p>Record what you pay at Horamavu shops. The app works out the price per kg, piece or bunch and compares it with Bengaluru retail reference prices and APMC wholesale prices, whenever verified prices are available.</p>
        <p class="note">Your purchases stay in this browser only. Data entered on your phone does not appear on your laptop; use Settings → Backup to move it.</p>
        <a class="btn primary big" href="#add">＋ Add your first purchase</a>
      </section>
      ${marketSummaryHtml([])}`;
    return;
  }

  const categories = spendingByCategory(monthPurchases, (id) => product(id)?.category);
  const maxCat = Math.max(1, ...categories.map((c) => c.amount));
  const trend = monthlyTrend(purchases, t, 6);
  const shops = shopComparison(purchases.filter((p) => p.date >= addDays(t, -89))).slice(0, 5);

  main.innerHTML = `<h1 tabindex="-1">Dashboard</h1>
    <section class="cards" aria-label="Summary">
      <article class="card"><h2>Today's spending</h2><p class="stat-value">${formatMoney(spendingOn(purchases, t))}</p><small>${todayPurchases.length} purchase(s) on ${e(formatDate(t))}</small></article>
      <article class="card"><h2>This month's spending</h2><p class="stat-value">${formatMoney(spendingInMonth(purchases, month))}</p><small>${e(formatMonth(month))} · last month ${formatMoney(spendingInMonth(purchases, lastMonth))}</small></article>
      <article class="card"><h2>Retail reference difference</h2>${diffCard}</article>
      <article class="card"><h2>Frequently purchased</h2>
        <div class="chips">${frequent.map((f) => `<a class="chip" href="#add?product=${encodeURIComponent(f.productId)}" title="Add ${e(productLabel(f.productId))}">${e(product(f.productId)?.emoji ?? '🛒')} ${e(productLabel(f.productId))} <small>×${f.count}</small></a>`).join('')}</div>
      </article>
    </section>
    <a class="btn primary big wide" href="#add">＋ Add purchase</a>
    ${marketSummaryHtml(frequent.map((f) => f.productId))}
    <section class="panel">
      <div class="panel-head"><h2>Recent purchases</h2><a href="#history">See all</a></div>
      <ul class="purchase-list">${recent.map((p) => purchaseRow(p)).join('')}</ul>
    </section>
    <div class="grid-2">
      <section class="panel">
        <h2>Spending by category, ${e(formatMonth(month))}</h2>
        ${categories.length ? `<ul class="hbars">${categories.map((c) => `<li><span>${e(CATEGORY_LABELS[c.category] ?? c.category)}</span>
          <span class="hbar-track"><span class="hbar" style="width:${(c.amount / maxCat) * 100}%"></span></span><strong>${formatMoney(c.amount)}</strong></li>`).join('')}</ul>`
          : '<p class="empty">No purchases this month yet.</p>'}
      </section>
      <section class="panel">
        <h2>Monthly spending</h2>
        ${barChart(trend.map((m) => ({ label: formatMonth(m.month).split(' ')[0], value: m.amount, title: `${formatMonth(m.month)}: ${formatMoney(m.amount)}` })), { format: (v) => formatMoney(v, { decimals: 0 }), ariaLabel: 'Spending per month for the last six months' })}
        <details><summary>Show as table</summary><table class="table"><thead><tr><th>Month</th><th class="num">Spent</th></tr></thead>
          <tbody>${trend.map((m) => `<tr><td>${e(formatMonth(m.month))}</td><td class="num">${formatMoney(m.amount)}</td></tr>`).join('')}</tbody></table></details>
      </section>
    </div>
    <section class="panel">
      <h2>Shop comparison <small>(last 90 days, same product and unit)</small></h2>
      ${shops.length ? shopComparisonHtml(shops) : '<p class="empty">Buy the same product at two or more shops to compare them here.</p>'}
    </section>`;
}

function shopComparisonHtml(groups) {
  return `<div class="table-wrap"><table class="table"><thead><tr><th>Product</th><th>Shop</th><th class="num">Average paid</th><th class="num">Purchases</th></tr></thead><tbody>
    ${groups.map((g) => g.shops.map((s, i) => `<tr>${i === 0 ? `<td rowspan="${g.shops.length}">${e(productLabel(g.productId))}</td>` : ''}
      <td>${e(s.shop)}${i === 0 ? ' <span class="badge good">Cheapest</span>' : ''}</td><td class="num">${formatMoney(s.averagePrice)}/${g.unit}</td><td class="num">${s.count}</td></tr>`).join('')).join('')}
  </tbody></table></div>`;
}

/** Latest APMC and retail lines for a product, or "Unavailable". */
function latestPricesHtml(productId, kind) {
  const refKey = kind === 'egg' ? 'eggWholesale' : kind;
  const records = latestRecords(ctx.refs[refKey].filter((r) => r.productId === productId))
    .sort((a, b) => b.priceDate.localeCompare(a.priceDate));
  if (!records.length) return '<span class="muted">Unavailable</span>';
  return records.slice(0, 3).map((r) => {
    const base = referenceBase(r);
    const range = kind === 'apmc' && r.minPrice != null ? `<small>${formatMoney(r.minPrice)}–${formatMoney(r.maxPrice)}</small>` : '';
    const where = kind === 'apmc' || kind === 'egg' ? r.market : r.source;
    const displayPrice = r.unit === 'dozen' ? r.price : base.price;
    const displayUnit = r.unit === 'dozen' ? 'dozen' : base.base;
    return `<div class="price-line"><strong>${formatMoney(displayPrice)}/${displayUnit}</strong>${r.unit === 'dozen' ? ' <small>(per dozen)</small>' : ''} ${range}
      <small>${r.variety ? `${e(r.variety)} · ` : ''}${e(where ?? '')} · ${e(formatDate(r.priceDate))}</small>${staleBadge(r.priceDate)}</div>`;
  }).join('') + (records.length > 3 ? `<small>+${records.length - 3} more</small>` : '');
}

function marketSummaryHtml(priorityIds) {
  const withData = new Set([...ctx.refs.apmc, ...ctx.refs.retail, ...ctx.refs.eggWholesale].map((r) => r.productId));
  const ids = [...new Set([...ctx.state.favorites, ...priorityIds, ...withData])].filter((id) => product(id)).slice(0, 8);
  const body = !withData.size
    ? `<p class="empty">No verified market prices are available yet. APMC prices appear once the daily update is set up (see README), and you can add Bengaluru retail reference prices yourself in <a href="#market">Market Prices</a>.</p>`
    : `<div class="table-wrap"><table class="table"><thead><tr><th>Product</th><th>APMC wholesale</th><th>Egg wholesale reference</th><th>Retail reference</th></tr></thead><tbody>
      ${ids.map((id) => `<tr><td>${e(product(id).emoji)} ${e(productLabel(id))}</td><td>${latestPricesHtml(id, 'apmc')}</td><td>${latestPricesHtml(id, 'egg')}</td><td>${latestPricesHtml(id, 'retail')}</td></tr>`).join('')}
      </tbody></table></div>`;
  return `<section class="panel"><div class="panel-head"><h2>Market prices</h2><a href="#market">All prices</a></div>${body}</section>`;
}

// ---------- Add / edit purchase ----------

function renderAdd(params) {
  const editing = params.get('id') ? ctx.state.purchases.find((p) => p.id === params.get('id')) : null;
  if (params.get('id') && !editing) {
    main.innerHTML = `<h1 tabindex="-1">Purchase not found</h1><p>It may have been deleted. <a href="#history">Back to history</a></p>`;
    return;
  }
  const initialProduct = editing ? product(editing.productId) : product(params.get('product') ?? '');
  const p = editing ?? {};
  main.innerHTML = `<h1 tabindex="-1">${editing ? 'Edit purchase' : 'Add purchase'}</h1>
    ${editing ? '' : `<section id="billScanner" class="panel bill-scanner">
      <h2>Scan a bill image</h2>
      <p class="note">Upload a photo or take a camera picture. OCR runs in your browser; the image is not uploaded. Review every row before saving.</p>
      <input id="billImage" type="file" accept="image/*" capture="environment" hidden>
      <div class="actions"><button class="btn primary" type="button" id="billChoose">Choose image / camera</button></div>
      <p id="billStatus" role="status" class="note"></p>
      <details><summary>OCR text</summary><pre id="billOcrText" class="ocr-text"></pre></details>
      <div id="billDrafts"></div>
    </section>`}
    <form id="purchaseForm" class="panel form" novalidate>
      <div class="field">
        <label for="productSearch">Product</label>
        <div id="productChosen" class="chosen" hidden></div>
        <input id="productSearch" type="search" autocomplete="off" placeholder="Search: tomato, bhindi, palak…" aria-describedby="productId-error" aria-controls="productResults">
        <div id="productResults" class="chips picker" aria-live="polite"></div>
        <input type="hidden" name="productId" id="productId">
        <p class="error" id="productId-error"></p>
      </div>
      <section id="refPrices" class="ref-prices" aria-live="polite" hidden></section>
      <div class="field">
        <label for="variety">Variety <small>(optional)</small></label>
        <input id="variety" name="variety" list="varietyList" maxlength="40" value="${e(p.variety ?? '')}" aria-describedby="variety-error">
        <datalist id="varietyList"></datalist>
        <p class="error" id="variety-error"></p>
      </div>
      <div class="row">
        <div class="field">
          <label for="quantity">Quantity</label>
          <input id="quantity" name="quantity" type="number" inputmode="decimal" step="any" min="0" value="${e(p.quantity ?? '')}" required aria-describedby="quantity-error">
          <p class="error" id="quantity-error"></p>
        </div>
        <fieldset class="field units">
          <legend>Unit</legend>
          <div class="segmented">${Object.keys(UNITS).map((u) => `<label><input type="radio" name="unit" value="${u}"${(p.unit ?? 'kg') === u ? ' checked' : ''}><span>${u}</span></label>`).join('')}</div>
          <p class="error" id="unit-error"></p>
        </fieldset>
      </div>
      <div class="field" id="weightField">
        <label for="weightKg">Actual weight in kg <small>(optional; lets a piece, dozen or bunch be compared with per-kg prices)</small></label>
        <input id="weightKg" name="weightKg" type="number" inputmode="decimal" step="any" min="0" value="${e(p.weightKg ?? '')}" aria-describedby="weightKg-error">
        <p class="error" id="weightKg-error"></p>
      </div>
      <div class="row">
        <div class="field">
          <label for="amount">Total amount paid (₹)</label>
          <input id="amount" name="amount" type="number" inputmode="decimal" step="any" min="0" value="${e(p.amount ?? '')}" required aria-describedby="amount-error">
          <p class="error" id="amount-error"></p>
        </div>
        <div class="field">
          <label for="date">Purchase date</label>
          <input id="date" name="date" type="date" max="${today()}" value="${e(p.date ?? today())}" required aria-describedby="date-error">
          <p class="error" id="date-error"></p>
        </div>
      </div>
      <div class="field">
        <label for="shop">Shop</label>
        <input id="shop" name="shop" list="shopList" maxlength="60" value="${e(editing ? (p.shop ?? '') : (ctx.state.prefs.lastShop ?? ''))}" aria-describedby="shop-error">
        <datalist id="shopList">${ctx.state.shops.map((s) => `<option value="${e(s)}"></option>`).join('')}</datalist>
        <div class="chips">${ctx.state.shops.slice(0, 6).map((s) => `<button type="button" class="chip" data-shop="${e(s)}">${e(s)}</button>`).join('')}</div>
        <p class="error" id="shop-error"></p>
      </div>
      <details class="field"${p.notes ? ' open' : ''}><summary>Notes</summary>
        <textarea id="notes" name="notes" maxlength="300" rows="2" aria-label="Notes" aria-describedby="notes-error">${e(p.notes ?? '')}</textarea>
        <p class="error" id="notes-error"></p>
      </details>
      <section id="preview" class="preview" aria-live="polite"></section>
      <div class="actions">
        <button class="btn primary big" type="submit" name="save">${editing ? 'Save changes' : 'Save purchase'}</button>
        ${editing ? `<button class="btn ghost danger" type="button" data-delete="${e(editing.id)}">Delete</button><a class="btn ghost" href="#history">Cancel</a>`
          : '<button class="btn ghost" type="submit" name="another">Save and add another</button>'}
      </div>
    </form>`;

  const form = $('#purchaseForm');
  let selected = null;

  if (!editing) {
    const billInput = $('#billImage');
    const billStatus = $('#billStatus');
    const billDrafts = $('#billDrafts');
    let drafts = [];

    const prepareBillImage = async (file) => {
      if (!window.createImageBitmap) return file;
      const bitmap = await createImageBitmap(file);
      const scale = Math.min(4, 2600 / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.filter = 'grayscale(1) contrast(1.8)';
      ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
      for (let i = 0; i < image.data.length; i += 4) {
        const gray = image.data[i] * .299 + image.data[i + 1] * .587 + image.data[i + 2] * .114;
        const contrast = Math.max(0, Math.min(255, (gray - 128) * 1.8 + 128));
        const value = contrast < 165 ? 0 : 255;
        image.data[i] = image.data[i + 1] = image.data[i + 2] = value;
        image.data[i + 3] = 255;
      }
      ctx.putImageData(image, 0, 0);
      bitmap.close();
      return new Promise((resolve) => canvas.toBlob((blob) => resolve(blob ?? file), 'image/png'));
    };

    const recognizeBill = async (prepared, logger) => {
      if (window.Tesseract.createWorker) {
        const worker = await window.Tesseract.createWorker('eng', 1, { logger });
        await worker.setParameters({
          tessedit_pageseg_mode: '6',
          preserve_interword_spaces: '1',
        });
        const result = await worker.recognize(prepared);
        await worker.terminate();
        return result;
      }
      return window.Tesseract.recognize(prepared, 'eng', {
        logger,
        tessedit_pageseg_mode: '6',
        preserve_interword_spaces: '1',
      });
    };

    const renderBillDrafts = (parsed) => {
      billDrafts.innerHTML = `<div class="row">
        <label class="field">Bill date<input id="billDate" type="date" max="${today()}" value="${e(parsed.date)}"></label>
        <label class="field">Shop<input id="billShop" maxlength="60" value="${e(parsed.shop)}"></label>
      </div>
      <p class="note">Line total ${formatMoney(parsed.lineTotal)}${parsed.netTotal !== null ? ` · Bill net ${formatMoney(parsed.netTotal)}` : ''}${parsed.roundOff !== null ? ` · Round off ${formatSignedMoney(parsed.roundOff)}` : ''}. Round-off is not a product purchase.</p>
      ${drafts.length ? `      <div class="table-wrap"><table class="table"><thead><tr><th>OCR item</th><th>Product</th><th>Variety</th><th>Qty</th><th>Unit</th><th>Amount</th><th></th></tr></thead><tbody>
        ${drafts.map((d, i) => `<tr>
          <td>${e(d.rawName)}<small>${d.confidence === 'unknown' ? 'Choose a product' : `Suggested: ${e(d.productName)}`}</small></td>
          <td><select data-bill-product="${i}"><option value="">Choose product</option>${ctx.catalog.products.filter((p) => p.active !== false).map((p) => {
            const aliases = p.aliases?.slice(0, 2).join(' / ');
            return `<option value="${e(p.id)}"${p.id === d.productId ? ' selected' : ''}>${e(p.name)}${aliases ? ` / ${e(aliases)}` : ''}</option>`;
          }).join('')}</select></td>
          <td><input type="text" maxlength="40" value="${e(d.variety ?? '')}" data-bill-variety="${i}" aria-label="Variety for ${e(d.rawName)}"></td>
          <td><input type="number" step="any" min="0" value="${d.quantity}" data-bill-qty="${i}" aria-label="Quantity for ${e(d.rawName)}"></td>
          <td><select data-bill-unit="${i}">${Object.keys(UNITS).map((u) => `<option${u === d.unit ? ' selected' : ''}>${u}</option>`).join('')}</select></td>
          <td><input type="number" step="any" min="0" value="${d.amount}" data-bill-amount="${i}" aria-label="Amount for ${e(d.rawName)}"></td>
          <td><button type="button" class="btn ghost small danger" data-bill-remove="${i}">Remove</button></td>
        </tr>`).join('')}
      </tbody></table></div><div class="actions"><button type="button" class="btn primary" id="billSave">Save all reviewed purchases</button></div>`
        : '<p class="empty">No item lines were recognised. Use manual Add purchase.</p>'}`;
      $$('[data-bill-remove]', billDrafts).forEach((b) => b.addEventListener('click', () => {
        drafts.splice(Number(b.dataset.billRemove), 1);
        parsed.lineTotal = drafts.reduce((sum, row) => sum + row.amount, 0);
        renderBillDrafts(parsed);
      }));
      $('#billSave')?.addEventListener('click', () => {
        const date = $('#billDate').value;
        const shop = $('#billShop').value.trim();
        const values = [];
        let invalid = false;
        drafts.forEach((d, i) => {
          const productId = $(`[data-bill-product="${i}"]`, billDrafts).value;
          const quantity = Number($(`[data-bill-qty="${i}"]`, billDrafts).value);
          const unit = $(`[data-bill-unit="${i}"]`, billDrafts).value;
          const amount = Number($(`[data-bill-amount="${i}"]`, billDrafts).value);
          const variety = $(`[data-bill-variety="${i}"]`, billDrafts).value;
          const result = validatePurchase({
            date, productId, variety, quantity, unit, amount, shop,
            notes: 'Imported from bill OCR. Reviewed before saving.',
          }, { productExists: (id) => Boolean(product(id)), today: today() });
          if (!result.ok) { invalid = true; return; }
          values.push(result.value);
        });
        if (invalid || !values.length) { billStatus.textContent = 'Review the product, quantity, unit and amount for every row.'; return; }
        const duplicates = values.filter((v) => findDuplicate(ctx.state.purchases, v));
        if (duplicates.length && !confirm(`${duplicates.length} row(s) look like purchases already saved. Save them again?`)) return;
        const before = structuredClone(ctx.state);
        ctx.state.purchases.push(...values);
        values.forEach((v) => {
          if (v.shop && !ctx.state.shops.some((s) => normalizeName(s) === normalizeName(v.shop))) ctx.state.shops.push(v.shop);
          ctx.state.lastUnits[v.productId] = v.unit;
        });
        ctx.state.prefs.lastShop = shop;
        if (!persist()) { ctx.state = before; return; }
        toast(`${values.length} bill purchase(s) saved`);
        go('#dashboard');
      });
    };

    $('#billChoose').addEventListener('click', () => billInput.click());
    billInput.addEventListener('change', async () => {
      const file = billInput.files?.[0];
      if (!file) return;
      if (!window.Tesseract?.recognize) {
        billStatus.textContent = 'OCR could not load. Check your connection or use manual Add purchase.';
        return;
      }
      billStatus.textContent = 'Reading bill image…';
      try {
        const prepared = await prepareBillImage(file);
        const result = await recognizeBill(prepared, (m) => {
          if (m.status === 'recognizing text') billStatus.textContent = `Reading bill… ${Math.round((m.progress ?? 0) * 100)}%`;
        });
        const text = result?.data?.text ?? '';
        $('#billOcrText').textContent = text;
        const parsed = parseBillText(text, ctx.catalog, { today: today() });
        drafts = parsed.lines;
        renderBillDrafts(parsed);
        billStatus.textContent = `${drafts.length} item line(s) recognised. Review every row before saving.`;
      } catch (error) {
        billStatus.textContent = `OCR failed (${error.message}). Use manual Add purchase.`;
      }
    });
  }

  const choose = (prod, { keepUnit = false } = {}) => {
    selected = prod;
    $('#productId').value = prod?.id ?? '';
    const chosen = $('#productChosen');
    if (prod) {
      const fav = ctx.state.favorites.includes(prod.id);
      chosen.hidden = false;
      chosen.innerHTML = `<span class="avatar" aria-hidden="true">${e(prod.emoji)}</span><strong>${e(prod.name)}</strong>
        <small>${e(CATEGORY_LABELS[prod.category])}${prod.localName ? ` · ${e(prod.localName)}` : ''}</small>
        <button type="button" class="btn ghost small" id="favToggle" aria-pressed="${fav}">${fav ? '★ Favourite' : '☆ Favourite'}</button>
        <button type="button" class="btn ghost small" id="changeProduct">Change</button>`;
      $('#productSearch').hidden = true;
      $('#productResults').hidden = true;
      // Latest reference prices, shown before anything is typed so they can be checked in the shop.
      const refs = $('#refPrices');
      refs.hidden = false;
      refs.innerHTML = `<h2>Market prices for ${e(prod.name)}</h2>
        <div class="ref-grid">
          <div><h3>APMC wholesale</h3>${latestPricesHtml(prod.id, 'apmc')}</div>
          <div><h3>Egg wholesale reference</h3>${latestPricesHtml(prod.id, 'egg')}</div>
          <div><h3>Bengaluru retail reference</h3>${latestPricesHtml(prod.id, 'retail')}</div>
        </div>
        <small class="note">Wholesale is a reference only, not a fair retail price. Egg wholesale is NECC suggested, not mandatory. Retail references are Bengaluru estimates, not prices at a particular shop.</small>`;
      $('#favToggle').addEventListener('click', () => {
        const set = new Set(ctx.state.favorites);
        if (set.has(prod.id)) set.delete(prod.id); else set.add(prod.id);
        ctx.state.favorites = [...set];
        persist({ quiet: true });
        choose(prod, { keepUnit: true });
      });
      $('#changeProduct').addEventListener('click', () => {
        choose(null);
        $('#productSearch').focus();
      });
      const usedVarieties = ctx.state.purchases.filter((x) => x.productId === prod.id && x.variety).map((x) => x.variety);
      $('#varietyList').innerHTML = [...new Set([...(prod.varieties ?? []), ...usedVarieties])].map((v) => `<option value="${e(v)}"></option>`).join('');
      if (!keepUnit) {
        const unit = ctx.state.lastUnits[prod.id] ?? prod.defaultUnit ?? 'kg';
        const radio = $(`input[name="unit"][value="${unit}"]`, form);
        if (radio) radio.checked = true;
      }
    } else {
      chosen.hidden = true;
      $('#refPrices').hidden = true;
      $('#productSearch').hidden = false;
      $('#productResults').hidden = false;
      showResults();
    }
    updateWeightField();
    updatePreview();
  };

  const showResults = () => {
    const q = $('#productSearch').value;
    let list;
    let title = '';
    if (q.trim()) {
      list = searchProducts(ctx.catalog, q, { favorites: ctx.state.favorites }).slice(0, 12);
    } else {
      const fav = ctx.state.favorites.map(product).filter((x) => x && x.active !== false);
      const freq = frequentProducts(ctx.state.purchases, 12).map((f) => product(f.productId)).filter((x) => x && x.active !== false);
      list = [...new Map([...fav, ...freq].map((x) => [x.id, x])).values()].slice(0, 12);
      title = list.length ? '<span class="picker-title">Favourites and frequent</span>' : '<span class="picker-title">Type to search all products</span>';
      if (!list.length) list = searchProducts(ctx.catalog, '', {}).slice(0, 12);
    }
    $('#productResults').innerHTML = title + (list.length
      ? list.map((x) => `<button type="button" class="chip" data-pick="${e(x.id)}">${e(x.emoji)} ${e(x.name)}</button>`).join('')
      : `<p class="empty">No product matches "${e(q)}". <a href="#settings">Add it as a custom product</a>.</p>`);
    $$('[data-pick]', $('#productResults')).forEach((b) => b.addEventListener('click', () => {
      choose(product(b.dataset.pick));
      $('#quantity').focus();
    }));
  };

  const updateWeightField = () => {
    const unit = form.unit.value;
    $('#weightField').hidden = UNITS[unit]?.base === 'kg';
  };

  const readInput = () => ({
    productId: $('#productId').value,
    variety: form.variety.value,
    quantity: form.quantity.value === '' ? NaN : Number(form.quantity.value),
    unit: form.unit.value,
    weightKg: form.weightKg.value,
    amount: form.amount.value === '' ? NaN : Number(form.amount.value),
    date: form.date.value,
    shop: form.shop.value,
    notes: form.notes.value,
  });

  const updatePreview = () => {
    const result = validatePurchase(readInput(), { productExists: (id) => Boolean(product(id)), today: today(), existing: editing });
    const box = $('#preview');
    if (!result.ok) {
      const partial = readInput();
      const unit = UNITS[partial.unit];
      if (unit && partial.quantity > 0 && partial.amount > 0) {
        const up = primaryUnitPrice({ ...partial, weightKg: Number(partial.weightKg) || null });
        box.innerHTML = up ? `<p class="unit-price">${formatMoney(up.value)}<small>/${up.unit}</small></p>` : '';
      } else {
        box.innerHTML = '<p class="muted">Enter the quantity and amount to see the price per unit.</p>';
      }
      return;
    }
    const v = result.value;
    const up = primaryUnitPrice(v);
    box.innerHTML = `<p class="unit-price">${formatMoney(up.value)}<small>/${up.unit}</small></p>
      ${comparisonHtml(compareRetail(v), 'retail')}${comparisonHtml(compareApmc(v), 'apmc')}
      ${v.productId === 'OTH001' ? comparisonHtml(compareEggWholesale(v), 'egg') : ''}`;
  };

  $('#productSearch').addEventListener('input', showResults);
  $('#productSearch').addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') {
      ev.preventDefault();
      const first = $('[data-pick]', $('#productResults'));
      if (first) first.click();
    }
  });
  $$('[data-shop]', form).forEach((b) => b.addEventListener('click', () => {
    form.shop.value = b.dataset.shop;
    updatePreview();
  }));
  form.addEventListener('input', updatePreview);
  form.addEventListener('change', () => { updateWeightField(); updatePreview(); });

  form.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const another = ev.submitter?.name === 'another';
    $$('.error', form).forEach((x) => { x.textContent = ''; });
    $$('[aria-invalid]', form).forEach((x) => x.removeAttribute('aria-invalid'));
    const result = validatePurchase(readInput(), { productExists: (id) => Boolean(product(id)), today: today(), existing: editing });
    if (!result.ok) {
      let first = null;
      for (const [field, message] of Object.entries(result.errors)) {
        const box = $(`#${field}-error`);
        if (box) box.textContent = message;
        const input = field === 'productId' ? $('#productSearch') : form.elements[field];
        const el = input instanceof RadioNodeList ? input[0] : input;
        if (el) { el.setAttribute('aria-invalid', 'true'); first ??= el; }
      }
      first?.focus();
      return;
    }
    const value = result.value;
    const dup = findDuplicate(ctx.state.purchases, value);
    if (dup && !confirm(`You already recorded the same purchase on ${formatDate(dup.date)} (${quantityText(dup)}, ${formatMoney(dup.amount)}${dup.shop ? `, ${dup.shop}` : ''}). Save it again?`)) return;

    const before = structuredClone(ctx.state);
    if (editing) ctx.state.purchases = ctx.state.purchases.map((x) => (x.id === editing.id ? value : x));
    else ctx.state.purchases.push(value);
    if (value.shop && !ctx.state.shops.some((s) => normalizeName(s) === normalizeName(value.shop))) ctx.state.shops.push(value.shop);
    ctx.state.lastUnits[value.productId] = value.unit;
    ctx.state.prefs.lastShop = value.shop;
    if (!persist()) { ctx.state = before; return; }
    const up = primaryUnitPrice(value);
    toast(`${editing ? 'Saved' : 'Purchase saved'}: ${productLabel(value.productId)} at ${formatMoney(up.value)}/${up.unit}`);
    if (editing) go('#history');
    else if (another) {
      const keep = { date: form.date.value, shop: form.shop.value };
      form.reset();
      form.date.value = keep.date;
      form.shop.value = keep.shop;
      choose(null);
      $('#productSearch').value = '';
      showResults();
      $('#productSearch').focus();
    } else go('#dashboard');
  });

  bindDeleteButtons(form, () => go('#history'));
  if (initialProduct) choose(initialProduct, { keepUnit: Boolean(editing) });
  else choose(null);
  if (!editing && !initialProduct) $('#productSearch').focus();
  else if (!editing) $('#quantity').focus();
}

// ---------- Market prices ----------

function renderMarket() {
  const apmcFile = ctx.market.apmcFile;
  const retailFile = ctx.market.retailFile;
  const eggFile = ctx.market.eggFile;
  const lastApmc = apmcFile?.lastSuccessfulUpdate;
  const latestApmcDate = ctx.refs.apmc.reduce((m, r) => (r.priceDate > m ? r.priceDate : m), '');
  const f = { text: '', category: '' };

  main.innerHTML = `<h1 tabindex="-1">Market prices</h1>
    <section class="panel sources">
      <div><h2>APMC wholesale</h2>
        <p>${lastApmc ? `Last successful update ${e(formatDate(lastApmc.slice(0, 10)))}. Latest report dated ${e(formatDate(latestApmcDate))}.${staleBadge(latestApmcDate)}`
          : 'No verified APMC prices yet. They appear once the daily update is set up with a data.gov.in API key (see README).'}</p>
        <small>Source: <a href="${e(apmcFile?.source?.url ?? 'https://agmarknet.gov.in')}" target="_blank" rel="noopener">${e(apmcFile?.source?.name ?? 'Agmarknet')}</a>. Converted from ₹/quintal to ₹/kg (÷ 100). Wholesale is not a retail price.</small></div>
      <div><h2>Bengaluru retail reference</h2>
        <p>${ctx.refs.retail.length ? `${(retailFile?.records ?? []).length} published and ${ctx.state.manualRetail.length} of your own reference prices.` : 'No retail reference prices yet. Add them below as you see them.'}</p>
        <small>Estimates for Bengaluru, not prices guaranteed at Horamavu shops. No retail source allows automatic collection, so these are entered by hand.</small></div>
      <div><h2>Egg wholesale reference</h2>
        <p>${ctx.refs.eggWholesale.length ? `Latest NECC suggested Egg rate dated ${e(formatDate(ctx.refs.eggWholesale[0].priceDate))}.` : 'No verified NECC Egg wholesale reference yet.'}</p>
        <small>Source: <a href="${e(eggFile?.source?.url ?? 'https://e2necc.com/home/eggprice')}" target="_blank" rel="noopener">${e(eggFile?.source?.name ?? 'NECC official suggested Egg prices')}</a>. Official NECC rates are per 100 eggs and shown here per dozen (÷ 100 × 12). Suggested, not mandatory.</small></div>
      ${ctx.market.errors.length ? `<p class="banner danger">Some market files could not be loaded: ${e(ctx.market.errors.join('; '))}. Showing what is available.</p>` : ''}
    </section>
    <section class="panel">
      <div class="filters">
        <label class="grow"><span class="sr-only">Search products</span><input id="mSearch" type="search" placeholder="Search products"></label>
        <label><span class="sr-only">Category</span><select id="mCategory"><option value="">All categories</option>${CATEGORIES.map((c) => `<option value="${c}">${e(CATEGORY_LABELS[c])}</option>`).join('')}</select></label>
        <label class="check"><input type="checkbox" id="mOnly"> Only with prices</label>
      </div>
      <div class="table-wrap"><table class="table market"><thead><tr><th>Product</th><th>APMC wholesale (modal, min–max)</th><th>Egg wholesale reference</th><th>Retail reference</th></tr></thead><tbody id="mBody"></tbody></table></div>
    </section>
    <section class="panel">
      <h2>Add a Bengaluru retail reference price</h2>
      <p class="note">Use a price you read from a published Bengaluru source (newspaper, market website) for a specific date. It is saved in this browser and included in your backup.</p>
      <form id="retailForm" class="form" novalidate>
        <div class="row">
          <label class="field">Product<select name="productId" required>${productOptions()}</select></label>
          <label class="field">Variety <small>(optional)</small><input name="variety" maxlength="40"></label>
        </div>
        <div class="row">
          <label class="field">Price (₹)<input name="price" type="number" inputmode="decimal" step="any" min="0" required></label>
          <label class="field">Per<select name="unit">${PRODUCT_UNITS.map((u) => `<option>${u}</option>`).join('')}</select></label>
          <label class="field">Price date<input name="priceDate" type="date" max="${today()}" value="${today()}" required></label>
        </div>
        <label class="field">Source<input name="source" maxlength="80" placeholder="e.g. newspaper or website name"></label>
        <p class="error" id="retail-error" role="alert"></p>
        <button class="btn primary" type="submit">Add reference price</button>
      </form>
      <h3>Your reference prices</h3>
      <ul class="plain-list" id="manualList"></ul>
    </section>`;

  const renderRows = () => {
    const ids = new Set([...ctx.refs.apmc, ...ctx.refs.retail, ...ctx.refs.eggWholesale].map((r) => r.productId));
    let list = f.text ? searchProducts(ctx.catalog, f.text, { category: f.category }) : searchProducts(ctx.catalog, '', { category: f.category });
    if ($('#mOnly').checked) list = list.filter((p) => ids.has(p.id));
    $('#mBody').innerHTML = list.map((p) => `<tr><td><a href="#add?product=${encodeURIComponent(p.id)}" title="Record a purchase of ${e(p.name)}">${e(p.emoji)} ${e(p.name)}</a></td><td>${latestPricesHtml(p.id, 'apmc')}</td><td>${latestPricesHtml(p.id, 'egg')}</td><td>${latestPricesHtml(p.id, 'retail')}</td></tr>`).join('')
      || '<tr><td colspan="4" class="empty">No products match.</td></tr>';
  };
  const renderManual = () => {
    const list = [...ctx.state.manualRetail].sort((a, b) => b.priceDate.localeCompare(a.priceDate));
    $('#manualList').innerHTML = list.map((r) => `<li><span>${e(productLabel(r.productId))}${r.variety ? ` (${e(r.variety)})` : ''}: <strong>${formatMoney(r.price)}/${e(r.unit)}</strong>
      <small>${e(formatDate(r.priceDate))} · ${e(r.source)}</small></span><button class="btn ghost small danger" type="button" data-remove="${e(r.id)}">Delete</button></li>`).join('')
      || '<li class="empty">None yet.</li>';
    $$('[data-remove]', $('#manualList')).forEach((b) => b.addEventListener('click', () => {
      if (!confirm('Delete this reference price?')) return;
      const before = ctx.state.manualRetail;
      ctx.state.manualRetail = before.filter((r) => r.id !== b.dataset.remove);
      if (!persist()) { ctx.state.manualRetail = before; return; }
      rebuildReferences();
      renderManual();
      renderRows();
    }));
  };

  $('#mSearch').addEventListener('input', (ev) => { f.text = ev.target.value; renderRows(); });
  $('#mCategory').addEventListener('change', (ev) => { f.category = ev.target.value; renderRows(); });
  $('#mOnly').addEventListener('change', renderRows);
  $('#retailForm').addEventListener('submit', (ev) => {
    ev.preventDefault();
    const data = Object.fromEntries(new FormData(ev.target));
    const result = validateManualRetail(data, { knownProduct: (id) => Boolean(product(id)), today: today(), existing: ctx.state.manualRetail });
    if (!result.ok) {
      $('#retail-error').textContent = `Not added: ${result.problems.join('; ')}.`;
      return;
    }
    $('#retail-error').textContent = '';
    ctx.state.manualRetail.push(result.value);
    if (!persist()) { ctx.state.manualRetail.pop(); return; }
    rebuildReferences();
    ev.target.reset();
    ev.target.priceDate.value = today();
    toast('Reference price added');
    renderManual();
    renderRows();
  });
  $('#mOnly').checked = ctx.refs.apmc.length + ctx.refs.retail.length + ctx.refs.eggWholesale.length > 0;
  renderRows();
  renderManual();
}

// ---------- History ----------

function renderHistory() {
  const f = ctx.historyFilters;
  const t = today();
  const presets = {
    week: [weekStart(t), t],
    month: [`${monthKey(t)}-01`, t],
    days30: [addDays(t, -29), t],
    all: ['', ''],
  };
  main.innerHTML = `<h1 tabindex="-1">History</h1>
    <section class="panel">
      <form id="historyFilters" class="filters wrap">
        <label class="grow"><span class="sr-only">Search</span><input name="text" type="search" placeholder="Search product, shop, notes" value="${e(f.text)}"></label>
        <label><span class="sr-only">Product</span><select name="productId">${productOptions(f.productId, { includeInactive: true, placeholder: 'All products' })}</select></label>
        <label><span class="sr-only">Category</span><select name="category"><option value="">All categories</option>${CATEGORIES.map((c) => `<option value="${c}"${f.category === c ? ' selected' : ''}>${e(CATEGORY_LABELS[c])}</option>`).join('')}</select></label>
        <label><span class="sr-only">Shop</span><select name="shop"><option value="">All shops</option>${[...new Set([...ctx.state.shops, ...ctx.state.purchases.map((p) => p.shop).filter(Boolean)])].map((s) => `<option${f.shop === s ? ' selected' : ''}>${e(s)}</option>`).join('')}</select></label>
        <label>From <input name="from" type="date" value="${e(f.from)}"></label>
        <label>To <input name="to" type="date" value="${e(f.to)}"></label>
        <div class="chips">${Object.entries({ week: 'This week', month: 'This month', days30: 'Last 30 days', all: 'All time' }).map(([k, label]) => `<button type="button" class="chip" data-preset="${k}">${label}</button>`).join('')}</div>
      </form>
    </section>
    <div id="historyBody"></div>`;

  const form = $('#historyFilters');
  form.addEventListener('input', () => {
    Object.assign(f, Object.fromEntries(new FormData(form)));
    ctx.historyLimit = 50;
    renderHistoryBody();
  });
  $$('[data-preset]', form).forEach((b) => b.addEventListener('click', () => {
    [f.from, f.to] = presets[b.dataset.preset];
    form.from.value = f.from;
    form.to.value = f.to;
    renderHistoryBody();
  }));
  renderHistoryBody();
}

function renderHistoryBody() {
  const f = ctx.historyFilters;
  const rows = filterPurchases(ctx.state.purchases, f, { productName: productLabel, productCategory: (id) => product(id)?.category });
  const shown = rows.slice(0, ctx.historyLimit);
  const t = today();
  const changes = priceChanges(ctx.state.purchases, t, 30);
  const body = $('#historyBody');
  body.innerHTML = `
    ${f.productId ? productInsightHtml(f.productId) : ''}
    <section class="panel">
      <div class="panel-head"><h2>${rows.length} purchase(s) · ${formatMoney(totalAmount(rows))}</h2>
        <button class="btn ghost small" type="button" id="exportFiltered"${rows.length ? '' : ' disabled'}>Export these as CSV</button></div>
      ${rows.length ? `<ul class="purchase-list">${shown.map((p) => purchaseRow(p, { actions: true })).join('')}</ul>` : '<p class="empty">No purchases match these filters.</p>'}
      ${rows.length > shown.length ? `<button class="btn ghost wide" type="button" id="more">Show ${Math.min(50, rows.length - shown.length)} more</button>` : ''}
    </section>
    <section class="panel">
      <h2>Price changes <small>(your average price, last 30 days vs the 30 days before)</small></h2>
      ${changes.length ? `<div class="table-wrap"><table class="table"><thead><tr><th>Product</th><th class="num">Before</th><th class="num">Now</th><th class="num">Change</th></tr></thead><tbody>
        ${changes.map((c) => `<tr><td>${e(productLabel(c.productId))}</td><td class="num">${formatMoney(c.previous)}/${c.unit}</td><td class="num">${formatMoney(c.current)}/${c.unit}</td>
          <td class="num ${c.change > 0 ? 'above' : c.change < 0 ? 'below' : ''}">${c.change > 0 ? '▲' : c.change < 0 ? '▼' : '■'} ${formatPercent(c.percent)}</td></tr>`).join('')}
      </tbody></table></div>` : '<p class="empty">Buy the same product in both periods to see how its price changed.</p>'}
    </section>
    <section class="panel">
      <h2>Shop comparison <small>(all time)</small></h2>
      ${(() => { const s = shopComparison(rows); return s.length ? shopComparisonHtml(s) : '<p class="empty">No product in this list was bought at more than one shop.</p>'; })()}
    </section>`;

  $('#more')?.addEventListener('click', () => { ctx.historyLimit += 50; renderHistoryBody(); });
  $('#exportFiltered')?.addEventListener('click', () => download(`grocery-purchases-${t}.csv`, purchasesToCsv(rows, ctx.catalog), 'text/csv;charset=utf-8'));
  $$('[data-granularity]', body).forEach((b) => b.addEventListener('click', () => { ctx.granularity = b.dataset.granularity; renderHistoryBody(); }));
  bindDeleteButtons(body, renderHistoryBody);
}

/** The most common (variety, market) series for a product's reference records, converted to `unit`. */
function referenceSeries(kind, productId, unit, granularity) {
  const groups = new Map();
  for (const r of ctx.refs[kind]) {
    if (r.productId !== productId) continue;
    const base = referenceBase(r);
    if (!base || base.base !== unit) continue;
    const key = `${r.variety ?? ''}|${r.market ?? ''}|${r.source}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push({ date: r.priceDate, price: base.price, variety: r.variety, market: kind === 'apmc' ? r.market : r.source });
  }
  const best = [...groups.values()].sort((a, b) => b.length - a.length)[0];
  if (!best) return null;
  const periodOf = { day: (d) => d, week: weekStart, month: monthKey }[granularity];
  const buckets = new Map();
  for (const x of best) {
    const k = periodOf(x.date);
    const b = buckets.get(k) ?? { sum: 0, n: 0 };
    b.sum += x.price;
    b.n++;
    buckets.set(k, b);
  }
  return {
    label: [best[0].variety, best[0].market].filter(Boolean).join(', '),
    points: [...buckets].map(([x, b]) => ({ x, y: b.sum / b.n })),
  };
}

function productInsightHtml(productId) {
  const stats = productStats(ctx.state.purchases, productId);
  const name = productLabel(productId);
  if (!stats) return `<section class="panel"><h2>${e(name)}</h2><p class="empty">No purchases of ${e(name)} yet.</p></section>`;
  const g = ctx.granularity;
  const own = priceSeries(ctx.state.purchases, productId, g);
  const apmc = referenceSeries('apmc', productId, own.unit, g);
  const retail = referenceSeries('retail', productId, own.unit, g);
  const formatX = g === 'month' ? formatMonth : (x) => formatDate(x, { year: false });
  const series = [
    { name: 'My price', className: 's1', points: own.points.map((p) => ({ x: p.period, y: p.averagePrice })) },
    apmc && { name: `APMC (${apmc.label})`, className: 's2', points: apmc.points },
    retail && { name: `Retail reference (${retail.label})`, className: 's3', points: retail.points },
  ].filter(Boolean);
  // Reference series use the same period keys (day, Monday of the week, or YYYY-MM) as the purchase series.
  const allX = [...new Set(series.flatMap((s) => s.points.map((p) => p.x)))].sort();
  return `<section class="panel">
    <h2>${e(name)}: your prices per ${stats.unit}</h2>
    <dl class="stats">
      <div><dt>Average paid</dt><dd>${formatMoney(stats.averagePrice)}/${stats.unit}</dd></div>
      <div><dt>Cheapest</dt><dd>${formatMoney(stats.min.price)} <small>${e(formatDate(stats.min.date))}${stats.min.shop ? `, ${e(stats.min.shop)}` : ''}</small></dd></div>
      <div><dt>Dearest</dt><dd>${formatMoney(stats.max.price)} <small>${e(formatDate(stats.max.date))}${stats.max.shop ? `, ${e(stats.max.shop)}` : ''}</small></dd></div>
      <div><dt>Cheapest shop</dt><dd>${stats.cheapestShop ? `${e(stats.cheapestShop.shop)} <small>${formatMoney(stats.cheapestShop.averagePrice)} avg</small>` : '<small>Needs two or more shops</small>'}</dd></div>
      <div><dt>Bought</dt><dd>${stats.count} times, ${formatMoney(stats.totalSpent)}</dd></div>
    </dl>
    <div class="chips" role="group" aria-label="Group by">${['day', 'week', 'month'].map((k) => `<button type="button" class="chip" data-granularity="${k}" aria-pressed="${g === k}">${k === 'day' ? 'Daily' : k === 'week' ? 'Weekly' : 'Monthly'}</button>`).join('')}</div>
    <ul class="legend">${series.map((s) => `<li><i class="${s.className}"></i>${e(s.name)}</li>`).join('')}</ul>
    ${lineChart(series, { format: (v) => formatMoney(v, { decimals: 0 }), formatX, ariaLabel: `${name} price per ${stats.unit} over time` })}
    ${!apmc && !retail ? `<p class="note">No APMC or retail reference prices per ${stats.unit} for ${e(name)} yet.</p>` : ''}
    <details><summary>Show as table</summary><div class="table-wrap"><table class="table"><thead><tr><th>${g === 'day' ? 'Date' : g === 'week' ? 'Week of' : 'Month'}</th>${series.map((s) => `<th class="num">${e(s.name)}</th>`).join('')}</tr></thead><tbody>
      ${allX.map((x) => `<tr><td>${e(formatX(x))}</td>${series.map((s) => { const p = s.points.find((q) => q.x === x); return `<td class="num">${p ? formatMoney(p.y) : '—'}</td>`; }).join('')}</tr>`).join('')}
    </tbody></table></div></details>
  </section>`;
}

// ---------- Settings ----------

function renderSettings() {
  const prefs = ctx.state.prefs;
  const custom = ctx.state.customProducts;
  const unreadable = unreadableCopies(window.localStorage);
  let used = 0;
  try { used = (window.localStorage.getItem(STORAGE_KEY) ?? '').length; } catch { /* ignore */ }

  main.innerHTML = `<h1 tabindex="-1">Settings</h1>
    ${ctx.readOnly || unreadable.length ? `<section class="panel danger-zone">
      <h2>Unreadable saved data</h2>
      <p>Earlier data in this browser could not be read. Download it to keep a copy, then resume saving. Resuming starts a fresh record; the copy stays until you clear all data.</p>
      <div class="actions">${unreadable.map((k) => `<button class="btn ghost" type="button" data-raw="${e(k)}">Download ${e(k.replace('sgpt.v2.unreadable.', 'copy from '))}</button>`).join('')}
      ${ctx.readOnly ? '<button class="btn primary" type="button" id="resume">Resume saving</button>' : ''}</div>
    </section>` : ''}
    <section class="panel">
      <h2>Backup and restore</h2>
      <p class="note">Your data lives only in this browser on this device. It does not sync between your phone and laptop, and clearing browser data deletes it. Export a backup regularly and import it on another device to move your data.</p>
      <div class="actions">
        <button class="btn primary" type="button" id="exportJson">Export backup (JSON)</button>
        <button class="btn ghost" type="button" id="exportCsv"${ctx.state.purchases.length ? '' : ' disabled'}>Export purchases (CSV)</button>
      </div>
      <form id="importForm" class="form">
        <label class="field">Import a backup<input type="file" name="file" accept="application/json,.json" required></label>
        <fieldset class="field"><legend>When importing</legend>
          <label class="check"><input type="radio" name="mode" value="merge" checked> Add to my current data (duplicates are skipped)</label>
          <label class="check"><input type="radio" name="mode" value="replace"> Replace my current data</label>
        </fieldset>
        <button class="btn ghost" type="submit">Import</button>
        <p id="importResult" role="status"></p>
      </form>
      <p class="note">${ctx.state.purchases.length} purchases, ${custom.length} custom products, ${ctx.state.manualRetail.length} reference prices, about ${Math.ceil(used / 1024)} KB of browser storage.${ctx.state.quarantine.length ? ` ${ctx.state.quarantine.length} unreadable record(s) are set aside and included in backups.` : ''}</p>
    </section>
    <section class="panel">
      <h2>Comparison</h2>
      <form id="prefsForm" class="form">
        <div class="row">
          <label class="field">"Near" band (± %)<input name="tolerancePct" type="number" min="0" max="50" step="0.5" value="${e(prefs.tolerancePct)}"></label>
          <label class="field">Fresh for (days)<input name="freshDays" type="number" min="0" max="30" step="1" value="${e(prefs.freshDays)}"></label>
          <label class="field">Ignore references older than (days)<input name="maxAgeDays" type="number" min="1" max="365" step="1" value="${e(prefs.maxAgeDays)}"></label>
        </div>
        <label class="field">Theme<select name="theme">${['system', 'light', 'dark'].map((t) => `<option value="${t}"${prefs.theme === t ? ' selected' : ''}>${t[0].toUpperCase() + t.slice(1)}</option>`).join('')}</select></label>
        <button class="btn primary" type="submit">Save settings</button>
      </form>
    </section>
    <section class="panel">
      <h2>Shops</h2>
      <p class="note">Your own labels for where you shop. Renaming a shop also renames it in past purchases.</p>
      <ul class="plain-list">${ctx.state.shops.map((s, i) => `<li><span>${e(s)}</span><span>
        <button class="btn ghost small" type="button" data-rename-shop="${i}">Rename</button>
        <button class="btn ghost small danger" type="button" data-delete-shop="${i}">Remove</button></span></li>`).join('') || '<li class="empty">No shops yet.</li>'}</ul>
      <form id="shopForm" class="inline-form"><label class="grow"><span class="sr-only">New shop</span><input name="shop" maxlength="60" placeholder="New shop name" required></label><button class="btn ghost" type="submit">Add shop</button></form>
    </section>
    <section class="panel">
      <h2>Custom products</h2>
      <p class="note">Add anything missing from the catalog. Names and aliases must not repeat an existing product.</p>
      <ul class="plain-list">${custom.map((p) => `<li><span>${e(p.emoji)} ${e(p.name)} <small>${e(CATEGORY_LABELS[p.category])} · per ${e(p.defaultUnit)}${p.active === false ? ' · hidden' : ''}</small></span>
        <button class="btn ghost small" type="button" data-edit-product="${e(p.id)}">Edit</button></li>`).join('') || '<li class="empty">None yet.</li>'}</ul>
      <form id="productForm" class="form" novalidate>
        <input type="hidden" name="id">
        <div class="row">
          <label class="field">Name<input name="name" maxlength="40" required></label>
          <label class="field">Category<select name="category">${CATEGORIES.map((c) => `<option value="${c}">${e(CATEGORY_LABELS[c])}</option>`).join('')}</select></label>
          <label class="field">Usually bought per<select name="defaultUnit">${PRODUCT_UNITS.map((u) => `<option>${u}</option>`).join('')}</select></label>
        </div>
        <div class="row">
          <label class="field">Aliases <small>(comma separated)</small><input name="aliases"></label>
          <label class="field">Varieties <small>(comma separated)</small><input name="varieties"></label>
          <label class="field">Kannada name <small>(optional)</small><input name="localName" lang="kn"></label>
        </div>
        <label class="check"><input type="checkbox" name="active" checked> Show in product search</label>
        <p class="error" id="product-error" role="alert"></p>
        <div class="actions"><button class="btn primary" type="submit" id="productSubmit">Add product</button><button class="btn ghost" type="reset">Clear form</button></div>
      </form>
    </section>
    <section class="panel">
      <h2>Favourite products</h2>
      <div class="chips">${ctx.state.favorites.map((id) => `<button type="button" class="chip" data-unfav="${e(id)}" title="Remove from favourites">★ ${e(productLabel(id))} ✕</button>`).join('') || '<p class="empty">Mark favourites with ☆ on the Add purchase screen.</p>'}</div>
    </section>
    <section class="panel danger-zone">
      <h2>Clear personal data</h2>
      <p>Deletes all purchases, custom products, shops, reference prices and settings from this browser. Export a backup first if you want to keep them.</p>
      <button class="btn danger" type="button" id="clearAll">Clear all my data</button>
    </section>
    <section class="panel">
      <h2>About the data</h2>
      <ul class="note">
        <li>APMC wholesale prices: Agmarknet via data.gov.in, Government Open Data License - India. Reported in ₹/quintal and shown in ₹/kg. Not every product is reported every day.</li>
        <li>Egg wholesale reference: official NECC suggested Bengaluru (CC) rate, per 100 eggs and shown per dozen. Suggested, not mandatory.</li>
        <li>Retail reference prices: estimates for Bengaluru, entered by hand. Not prices at any particular Horamavu shop.</li>
        <li>Comparisons only use the same product, the same variety and a compatible unit, within ${e(prefs.maxAgeDays)} days of the purchase.</li>
      </ul>
    </section>`;

  $$('[data-raw]').forEach((b) => b.addEventListener('click', () => {
    download(`grocery-unreadable-${b.dataset.raw.slice(-24).replace(/[:.]/g, '-')}.txt`, window.localStorage.getItem(b.dataset.raw) ?? '', 'text/plain');
  }));
  $('#resume')?.addEventListener('click', () => {
    if (!confirm('Resume saving? New data will be saved; the unreadable copy is kept separately until you clear all data.')) return;
    ctx.readOnly = false;
    ctx.notices = [];
    persist();
    renderSettings();
  });
  $('#exportJson').addEventListener('click', () => {
    download(`grocery-backup-${today()}.json`, JSON.stringify(createBackup(ctx.state), null, 2), 'application/json');
    toast('Backup downloaded');
  });
  $('#exportCsv').addEventListener('click', () => download(`grocery-purchases-${today()}.csv`, purchasesToCsv([...ctx.state.purchases].sort(comparePurchasesNewestFirst), ctx.catalog), 'text/csv;charset=utf-8'));
  $('#importForm').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const out = $('#importResult');
    const file = ev.target.file.files[0];
    if (!file) return;
    try {
      const backup = parseBackup(await file.text());
      const mode = ev.target.mode.value;
      if (mode === 'replace' && !confirm('Replace all current data with this backup?')) return;
      const { state, report } = restoreBackup(ctx.state, backup, ctx.builtIn, { mode });
      const before = ctx.state;
      ctx.state = state;
      if (!persist()) { ctx.state = before; return; }
      rebuildCatalog();
      rebuildReferences();
      applyTheme();
      out.textContent = `Imported ${report.added} purchase(s); ${report.duplicates} duplicate(s) skipped; ${report.rejected} invalid record(s) set aside; ${report.productsAdded} custom product(s) added, ${report.productsMatched} matched to existing products; ${report.retailAdded} reference price(s) added.`;
      toast('Backup imported');
    } catch (error) {
      out.textContent = `Import failed: ${error.message} Nothing was changed.`;
    }
  });
  $('#prefsForm').addEventListener('submit', (ev) => {
    ev.preventDefault();
    const d = Object.fromEntries(new FormData(ev.target));
    const num = (v, min, max, fallback) => { const n = Number(v); return Number.isFinite(n) && n >= min && n <= max ? n : fallback; };
    Object.assign(ctx.state.prefs, {
      tolerancePct: num(d.tolerancePct, 0, 50, prefs.tolerancePct),
      freshDays: num(d.freshDays, 0, 30, prefs.freshDays),
      maxAgeDays: num(d.maxAgeDays, 1, 365, prefs.maxAgeDays),
      theme: ['system', 'light', 'dark'].includes(d.theme) ? d.theme : 'system',
    });
    if (persist()) { applyTheme(); toast('Settings saved'); renderSettings(); }
  });
  $('#shopForm').addEventListener('submit', (ev) => {
    ev.preventDefault();
    const name = ev.target.shop.value.replace(/\s+/g, ' ').trim();
    if (!name) return;
    if (ctx.state.shops.some((s) => normalizeName(s) === normalizeName(name))) { toast(`${name} is already in the list`, true); return; }
    ctx.state.shops.push(name);
    if (persist()) renderSettings();
  });
  $$('[data-rename-shop]').forEach((b) => b.addEventListener('click', () => {
    const old = ctx.state.shops[Number(b.dataset.renameShop)];
    const name = prompt('New name for this shop', old)?.replace(/\s+/g, ' ').trim();
    if (!name || name === old) return;
    if (name.length > 60) { toast('Shop names can be at most 60 characters', true); return; }
    if (ctx.state.shops.some((s) => s !== old && normalizeName(s) === normalizeName(name))) { toast(`${name} is already in the list`, true); return; }
    ctx.state.shops = ctx.state.shops.map((s) => (s === old ? name : s));
    ctx.state.purchases = ctx.state.purchases.map((p) => (p.shop === old ? { ...p, shop: name } : p));
    if (ctx.state.prefs.lastShop === old) ctx.state.prefs.lastShop = name;
    if (persist()) renderSettings();
  }));
  $$('[data-delete-shop]').forEach((b) => b.addEventListener('click', () => {
    const shop = ctx.state.shops[Number(b.dataset.deleteShop)];
    if (!confirm(`Remove "${shop}" from the list? Past purchases keep the name.`)) return;
    ctx.state.shops = ctx.state.shops.filter((s) => s !== shop);
    if (persist()) renderSettings();
  }));
  $$('[data-unfav]').forEach((b) => b.addEventListener('click', () => {
    ctx.state.favorites = ctx.state.favorites.filter((id) => id !== b.dataset.unfav);
    if (persist()) renderSettings();
  }));

  const pForm = $('#productForm');
  $$('[data-edit-product]').forEach((b) => b.addEventListener('click', () => {
    const p = custom.find((x) => x.id === b.dataset.editProduct);
    pForm.id.value = p.id;
    pForm.name.value = p.name;
    pForm.category.value = p.category;
    pForm.defaultUnit.value = p.defaultUnit;
    pForm.aliases.value = (p.aliases ?? []).join(', ');
    pForm.varieties.value = (p.varieties ?? []).join(', ');
    pForm.localName.value = p.localName ?? '';
    pForm.active.checked = p.active !== false;
    $('#productSubmit').textContent = 'Save product';
    pForm.name.focus();
  }));
  pForm.addEventListener('reset', () => { $('#productSubmit').textContent = 'Add product'; $('#product-error').textContent = ''; });
  pForm.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const d = Object.fromEntries(new FormData(pForm));
    const existing = custom.find((x) => x.id === d.id) ?? null;
    const result = validateCustomProduct({ ...d, active: pForm.active.checked }, ctx.catalog, existing);
    if (!result.ok) { $('#product-error').textContent = Object.values(result.errors).join(' '); return; }
    const before = ctx.state.customProducts;
    ctx.state.customProducts = existing ? custom.map((x) => (x.id === existing.id ? result.value : x)) : [...custom, result.value];
    if (!persist()) { ctx.state.customProducts = before; return; }
    rebuildCatalog();
    toast(existing ? 'Product saved' : `${result.value.name} added`);
    renderSettings();
  });
  $('#clearAll').addEventListener('click', () => {
    if (!confirm('Delete ALL your purchases and settings from this browser? This cannot be undone.')) return;
    if (!confirm('Last check: have you exported a backup? Press OK to delete everything.')) return;
    clearAllData(window.localStorage);
    location.hash = '#dashboard';
    location.reload();
  });
}

init();
