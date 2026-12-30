# Smart Grocery Price Tracker

A mobile-friendly web app for recording what you pay for vegetables and fruits in Horamavu, Bengaluru, and
comparing it with Bengaluru retail reference prices and APMC wholesale prices. It is a static site on GitHub
Pages: no server, no database, no account. Your purchases stay in your browser.

## What it does

- **Add a purchase in a few taps:** search by name or alias (bhindi, palak, okra…), pick favourites, enter the
  quantity in kg, g, pieces, dozens or bunches and the total you paid. The price per kg, piece or bunch is
  worked out for you.
- **Compare honestly:**
  - against the retail reference: 🟢 below, 🟡 near (± 5 %, configurable), 🔴 above;
  - against APMC wholesale: shown for information only, never treated as a fair retail price.
- **Scan a bill image:** upload a photo or use the camera, OCR runs in the browser, and every recognised item
  is reviewed and edited before multiple purchases are saved. Unknown items require manual product selection.
- **Dashboard:** today's and this month's spending, the difference versus the retail reference, frequent
  products, latest market prices, recent purchases, spending by category, the monthly trend and a shop
  comparison.
- **History:** search and filter by date, product, category and shop; edit and delete purchases. For each
  product it shows your average, cheapest and dearest price, the cheapest shop, daily, weekly or monthly trends
  against APMC and retail, and which products got more expensive in the last 30 days.
- **Market Prices:** the latest APMC and retail reference prices, each with its date, source and a stale-data
  warning, plus a form for adding retail reference prices yourself.
- **Settings:** JSON backup and restore, CSV export, custom products, shops, the comparison tolerance, the theme,
  and clearing your data.
- Works offline after the first visit, and can be installed to the home screen.

## Comparison rules

A purchase is compared with a reference price only when all of these hold:

1. **Same product.**
2. **Same variety.** If the reference distinguishes varieties and the purchase has no variety, no comparison is
   made.
3. **Compatible unit.** Grams convert to kg and dozens to pieces. A bunch is never converted to a weight. Pieces
   are never compared with a per-kg price unless you enter the actual weight.
4. **Close enough in date.** The closest report is used. A report more than 2 days from the purchase is flagged
   stale with its original date. One more than 30 days away is not used (both limits can be changed in
   Settings).

Otherwise the app shows **"Comparison unavailable"** and the reason. A missing price is never treated as ₹0.

Formulas (₹/kg shown; the same applies per piece or per bunch):

- difference = your price − reference price
- percent = difference ÷ reference price × 100
- difference on the purchase = difference × quantity

The dashboard total is labelled "difference versus retail reference". It is not money saved.

## Where the prices come from

| Kind | Source | How it updates |
|---|---|---|
| APMC wholesale | Agmarknet, through the data.gov.in API *Current Daily Price of Various Commodities from Various Markets (Mandi)*, Government Open Data License – India | Daily GitHub Action, once you add an API key (below) |
| Egg wholesale reference | Official NECC suggested Bengaluru (CC) Egg prices at `e2necc.com`, per 100 eggs | Daily GitHub Action; converted to ₹/dozen |
| Bengaluru retail reference | Typed in by hand: in the app (Market Prices), or in `data/retail-prices.json` | By hand. No retail source with permitted automated access was found, so nothing scrapes websites. |
| Your purchases | You | Stored in this browser only |

APMC prices are reported in ₹/quintal and converted to ₹/kg (÷ 100). Not every product is reported every day.
NECC Egg rates are suggested wholesale references, not mandatory. The official page reports ₹/100 eggs; the app converts that to ₹/dozen (÷ 100 × 12).
A product missing from a day's report keeps its last verified price, with its original date and a stale warning.
The repository ships with **no prices at all** until real data arrives; there is no demo or sample data.

## Set up on GitHub Pages

1. Push this folder to `main` of `github.com/madanmohan4b9/grocery-price-tracker`.
2. **Settings → Pages → Source: GitHub Actions.**
3. The *Test and deploy* workflow validates the data, runs the tests and publishes the site to
   `https://madanmohan4b9.github.io/grocery-price-tracker/`. If any check fails, nothing is published.

### Daily APMC prices

1. Create a free account at [data.gov.in](https://data.gov.in) and copy your API key from *My Account*.
2. Add it to the repository as **Settings → Secrets and variables → Actions → New repository secret**, named
   `DATA_GOV_IN_API_KEY`.
3. Run **Actions → Update APMC prices → Run workflow** once, and read its log:
   - `Summary:` shows how many records were fetched, accepted and rejected;
   - `Unmapped commodities` lists Agmarknet names that are not linked to a product yet. Add the ones you want
     to `data/product-mappings.json`.

After that it runs every day at 19:00 IST. It merges new reports into `data/apmc-prices.json`, appends them to
`data/price-history.json` (never overwriting old rows), commits, and the site redeploys. If the API fails or
returns something unexpected, the job fails and the data files are left unchanged.

> **Check on the first run:** the API documentation could not be read while this was built, so the field names
> (`state`, `district`, `market`, `commodity`, `variety`, `arrival_date`, `min_price`, `max_price`,
> `modal_price`) and the filter `filters[state.keyword]` are based on the dataset's known format. If they differ,
> the script stops with a message listing the fields it received and writes nothing. The market area is set in
> `data/product-mappings.json` (`"district": "Bengaluru"`).

### Adding retail reference prices to the repository

Add records to `data/retail-prices.json` (the file contains an example), then run
`node scripts/validate-data.mjs`. Use one record per product, variety, unit and date, and give the source.
Prices you add in the app are stored in your browser and included in your backup instead.

## Products

The catalog is in `data/products.json`: 56 vegetables and fruits with stable ids (`VEG001`, `FRU001`, …),
aliases, varieties and default units. To add one, either:

- use **Settings → Custom products** in the app (no code change), or
- add an entry to `data/products.json` with the next free id. Never renumber or reuse an id, because purchases
  refer to products by id.

`localName` (Kannada) is empty everywhere until a name has been verified; fill it in when you have checked it.
Duplicate names and aliases are rejected in both places.

## Your data and privacy

- Purchases, custom products, shops, favourites and settings are stored in this browser's LocalStorage under
  `sgpt.v2`. They are never uploaded.
- Bill images are processed on the device with Tesseract.js. The image is not uploaded. OCR language/worker
  files are loaded from jsDelivr, so the first scan needs internet access. Thermal receipt OCR can be wrong;
  review every product, quantity, unit and amount before saving.
- **LocalStorage belongs to one browser on one device.** Your phone and laptop do not sync, and clearing browser
  data deletes it. Use **Settings → Export backup** regularly. To move data, import that file on the other
  device; importing the same file twice adds nothing twice.
- Backups and CSV exports are git-ignored so they cannot be committed by accident.
- If saved data cannot be read, the app keeps a copy, pauses saving and offers the copy for download. It never
  silently replaces your data.

**Upgrading from the first version:** purchases saved by the old app are moved over on first load. The ~540
demo purchases the old app generated (ids starting `seed-`) are skipped. Product names it does not recognise
become custom products instead of being changed into another product. The old data is left in place.

## Develop and test

Requires Node 22 or newer (for development only; the site itself needs no Node).

```sh
node scripts/serve.mjs --base /grocery-price-tracker/   # http://127.0.0.1:8000/grocery-price-tracker/
node scripts/validate-data.mjs                          # check data/*.json
node --test "tests/*.test.mjs"                          # unit tests
node tests/e2e/smoke.mjs                                # browser test (Chrome or Edge, or set CHROME_PATH)
DATA_GOV_IN_API_KEY=... node scripts/update-prices.mjs --dry-run   # try the API without writing
```

Opening `index.html` directly from disk does not work: browsers block module scripts and `fetch` on `file://`.
Use the local server.

```
index.html, manifest.webmanifest, sw.js   page, install manifest, offline cache
css/style.css                             styles (light and dark)
js/app.js                                 screens and event handling
js/purchases.js                           units, unit prices, validation, filtering
js/comparison.js                          comparison engine
js/products.js                            catalog, search, custom products, duplicate checks
js/market.js                              reading and validating market data
js/storage.js                             LocalStorage, migration, backup, CSV
js/dashboard.js                           spending and price analytics
js/charts.js                              SVG charts
data/                                     catalog, mappings, APMC, retail and history data
scripts/                                  price update, data validation, local server
tests/                                    unit tests and the browser smoke test
.github/workflows/                        deploy and daily price update
```

## Known limitations

- APMC coverage depends on what Bengaluru markets report; some products will often show "Unavailable".
- Retail references exist only once you or the repository add them.
- Kannada names are not filled in yet.
- No licence file is included; choose one if you want others to reuse the code.
