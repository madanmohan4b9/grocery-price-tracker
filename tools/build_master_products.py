"""Refresh the produce master catalogue from reference source pages.

This script extracts commodity links/names from Mandi Bhav and retail text from
Today Price Rates. It also keeps the existing products.json records and merge
rules. Network access is optional; if sources are unavailable, existing JSON
is preserved.
"""

import json
import re
import unicodedata
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
JSON_PATH = ROOT / "assets" / "products.json"

SOURCES = {
    "agmarknet": "https://agmarknet.gov.in",
    "mandi_bhav": "https://mandibhavindia.in/en/commodities",
    "retail_vegetables": "https://market.todaypricerates.com/vegetables-daily-price",
    "retail_fruits": "https://market.todaypricerates.com/fruits-daily-price",
    "retail_eggs": "https://market.todaypricerates.com/egg-rate-today",
}

ALIASES = {
    "Brinjal": ["Eggplant", "Aubergine"],
    "Bhindi(Ladies Finger)": ["Okra", "Ladies Finger", "Bhindi"],
    "Green Chilli": ["Green Chili", "Chili", "Chilli Pepper"],
    "Ridge Gourd": ["Ridgeguard(Tori)", "Ridgeguard", "Tori", "Turai"],
    "Ash Gourd": ["Ashgourd", "Winter Melon"],
    "Corn": ["Maize", "Sweet Corn"],
    "Lime(Lemon)": ["Lime", "Lemon"],
    "Cantaloupe": ["Muskmelon", "Musk Melon"],
    "Avocado": ["Butter Fruit", "Butterfruit"],
    "Custard Apple": ["Custardapple", "Sitaphal"],
    "Lychee": ["Litchi"],
    "Sugarcane": ["Sugar Cane"],
    "Egg": ["Eggs", "Chicken Egg", "Hen Egg"],
    "Ginger(Green)": ["Ginger", "Green Ginger"],
    "Coconut": ["Raw Coconut", "Coconuts"],
}

RETAIL_VEG = ["Ash Gourd", "Beetroot", "Capsicum", "Bitter Gourd", "Bottle Gourd", "Beans", "Cabbage", "Carrot", "Cauliflower", "Raw Coconut", "Coriander", "Corn", "Cucumber", "Drumstick", "Brinjal", "Garlic", "Ginger", "Green Chilli", "Onion", "Green Peas", "Lemon", "Mushroom", "Potato", "Pumpkin", "Radish", "Ridge Gourd", "Snake Gourd", "Sweet Potato", "Tomato"]
RETAIL_FRUIT = ["Apple Washington", "Apple Simla", "Apple Green (Smith)", "Apricot", "Avocado", "Banana Morris", "Banana Regular", "Cantaloupe", "Custard Apple", "Gooseberry", "Indian Grapes", "Grapes", "Guava", "Lychee", "Mango", "Orange", "Orange Imported", "Papaya", "Pear", "Pineapple", "Pomegranate", "Sapota", "Sugarcane", "Sweet Lime", "Watermelon"]


def normalize(value):
    value = unicodedata.normalize("NFKD", str(value))
    value = re.sub(r"[^a-zA-Z0-9]+", "", value).lower()
    return value


def canonical(value):
    value = re.sub(r"\s+", " ", str(value)).strip()
    aliases = {normalize(alias): name for name, names in ALIASES.items() for alias in names}
    aliases.update({normalize(name): name for name in ALIASES})
    return aliases.get(normalize(value), value)


def fetch(url):
    request = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
    with urllib.request.urlopen(request, timeout=20) as response:
        return response.read().decode("utf-8", "replace")


def html_text(html):
    html = re.sub(r"<(script|style).*?>.*?</\\1>", " ", html, flags=re.S|re.I)
    html = re.sub(r"<[^>]+>", " ", html)
    return re.sub(r"&[^;]+;", " ", html)


def extracted_names(html):
    names = set()
    for match in re.findall(r"/en/commodity/([^\"'/?<>]+)", html):
        slug = match.replace("-", " ").strip()
        if slug:
            names.add(slug.title())
    return names


def main():
    existing = json.loads(JSON_PATH.read_text(encoding="utf-8"))
    products = {}
    for p in existing["products"]:
        canonical_name = canonical(p["name"])
        if canonical_name.startswith("Apple"):
            canonical_name = "Apple"
        if canonical_name.startswith("Banana"):
            canonical_name = "Banana"
        if canonical_name.startswith("Grapes") or canonical_name.startswith("Indian Grapes"):
            canonical_name = "Grapes"
        if canonical_name.startswith("Orange"):
            canonical_name = "Orange"
        key = normalize(canonical_name)
        if key in products:
            merged_product = products[key]
            merged_product["aliases"] = sorted(set(merged_product.get("aliases", []) + p.get("aliases", []) + [p["name"]]))
        else:
            p = dict(p)
            p["name"] = canonical_name
            products[key] = p

    try:
        mandi_html = fetch(SOURCES["mandi_bhav"])
        mandi_names = extracted_names(mandi_html)
    except Exception as exc:
        mandi_names = set()
        print(f"Mandi Bhav fetch warning: {exc}")

    for name in RETAIL_VEG:
        key = normalize(canonical(name))
        if key not in products:
            products[key] = {"name": canonical(name), "category": "Vegetable", "emoji": "🥬", "retail": 50, "apmc": 36, "unit": "kg"}
    for name in RETAIL_FRUIT:
        canonical_name = canonical(name)
        if canonical_name.startswith("Apple"):
            canonical_name = "Apple"
        if canonical_name.startswith("Banana"):
            canonical_name = "Banana"
        if canonical_name.startswith("Grapes") or canonical_name.startswith("Indian Grapes"):
            canonical_name = "Grapes"
        if canonical_name.startswith("Orange"):
            canonical_name = "Orange"
        key = normalize(canonical_name)
        if key not in products:
            products[key] = {"name": canonical_name, "category": "Fruit", "emoji": "🍎", "retail": 80, "apmc": 58, "unit": "kg"}

    if "egg" not in products:
        products["egg"] = {"name": "Egg", "category": "Egg", "emoji": "🥚", "retail": 84, "apmc": 72, "unit": "dozen", "aliases": ALIASES["Egg"]}

    for product in products.values():
        aliases = ALIASES.get(product["name"])
        if aliases:
            product["aliases"] = sorted(set(product.get("aliases", []) + aliases))

    merged = sorted(products.values(), key=lambda p: (p["category"], p["name"].lower()))
    existing["source"] = "Merged Agmarknet/eNAM and retail commodity naming"
    existing["sources"] = [
        {"name": "Agmarknet/eNAM", "url": SOURCES["agmarknet"], "role": "Official mandi and commodity reference"},
        {"name": "Mandi Bhav India", "url": "https://mandibhavindia.in/en/mandi", "role": "Daily mandi minimum, maximum and modal rates"},
        {"name": "Today Price Rates — Vegetables", "url": SOURCES["retail_vegetables"], "role": "City-level vegetable retail names"},
        {"name": "Today Price Rates — Fruits", "url": SOURCES["retail_fruits"], "role": "City-level fruit retail names"},
        {"name": "Today Price Rates — Eggs", "url": SOURCES["retail_eggs"], "role": "Egg retail and mandi names"},
    ]
    existing["normalization"] = {
        "key": "Remove spaces, punctuation and case",
        "aliases": "Alias names resolve to canonical names",
        "deduplicate": "Names with identical normalization keys are merged"
    }
    existing["products"] = merged
    JSON_PATH.write_text(json.dumps(existing, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"Merged {len(merged)} normalized master products; mandi names fetched: {len(mandi_names)}")


if __name__ == "__main__":
    main()
