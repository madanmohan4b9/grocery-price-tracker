# Smart Grocery Price Tracker

- Plain HTML, CSS and JavaScript ES modules; no framework, no bundler, no backend. Node is only a dev/CI tool.
- GitHub Pages under a sub-path: use relative paths only (no leading `/`). `tests/site.test.mjs` checks this.
- Calculations live in pure modules (`js/purchases.js`, `js/comparison.js`, `js/products.js`, `js/storage.js`,
  `js/dashboard.js`, `js/market.js`); `js/app.js` only wires them to the DOM. Add a test for every rule change.
- Never invent prices. Missing or invalid reference data is "unavailable", never ₹0. Never compare different
  varieties or incompatible units (piece vs kg without a weight). Never present wholesale as retail.
- Personal data stays in LocalStorage (`sgpt.v2`). Never commit backups or exports. Never overwrite data that
  failed to load.
- Escape every value inserted into HTML with `escapeHtml`.
- Products are referenced by stable id; never renumber or reuse an id in `data/products.json`.
- Before handing over: `node scripts/validate-data.mjs`, `node --test "tests/*.test.mjs"`, `node tests/e2e/smoke.mjs`.
