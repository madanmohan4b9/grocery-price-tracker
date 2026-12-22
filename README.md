# Smart Grocery Price Tracker

A responsive, browser-only dashboard for comparing daily vegetable and fruit purchase prices in Horamavu with APMC wholesale and Horamavu retail prices.

## Run locally

Open `index.html` in a browser, or serve the folder with any static server:

```powershell
python -m http.server 8000
```

Then visit `http://localhost:8000`.

## GitHub Pages

1. Push this repository to GitHub.
2. Open **Settings → Pages**.
3. Set **Source** to `Deploy from a branch` and choose `main` / `/ (root)`.
4. Save. Your site will be available at the GitHub Pages URL shown in Settings.

## Master product data and sources

The canonical produce names and demo retail/APMC values are maintained in `assets/products.json`. Update this file to add or maintain products without editing JavaScript.

Reference sources:
- Agmarknet/eNAM: https://agmarknet.gov.in
- Mandi Bhav India: https://mandibhavindia.in/en/mandi
- Today Price Rates: https://market.todaypricerates.com

The app currently uses demonstration comparison values. Live price integration should be added only after confirming a permitted API or data feed from the selected source.

## Rebuild and merge master products

Run:

```powershell
python tools/build_master_products.py
```

The script merges and normalizes Agmarknet/eNAM, Mandi Bhav India, and Today Price Rates commodity names. It removes duplicate normalized keys and uses aliases to resolve variants such as Eggplant/Brinjal, Okra/Bhindi, and Muskmelon/Cantaloupe.

## Notes

The included prices are demonstration data. Replace the seed values in `assets/app.js` with current local market observations. Purchases are stored in browser `localStorage`; export the table to CSV at any time.

The master catalogue includes vegetables, fruits, Sweet Potato, and Egg. Egg uses a `dozen` unit in the JSON where defined.
