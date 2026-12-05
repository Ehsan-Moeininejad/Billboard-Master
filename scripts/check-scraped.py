"""Accept a fresh scraper run only when it is complete enough; then publish it as data/scraped/.

Usage: python3 check-scraped.py <scraper output billboards.json> <scraper geocode_cache.json>
Exit 0 and write data/scraped/{billboards.json,geocode_cache.json,meta.json} when the run has at least
MIN_ITEMS listings (or 60% of the last accepted run) and most of them have coordinates; exit 1 otherwise,
leaving the last accepted listings in place.
"""
import json, os, shutil, sys, time

out, cache = sys.argv[1], sys.argv[2]
MIN_ITEMS = 1500
try:
    items = json.load(open(out, encoding="utf-8"))
except Exception as e:
    print(f"no usable scraper output: {e}"); sys.exit(1)
n = len(items)
with_coords = sum(1 for x in items if (x.get("lat") or x.get("latitude")) and (x.get("lng") or x.get("longitude")))
prev = 0
if os.path.exists("data/scraped/meta.json"):
    prev = json.load(open("data/scraped/meta.json")).get("count", 0)
need = max(MIN_ITEMS, int(prev * 0.6))
print(f"scraped {n} listings, {with_coords} with coordinates (need {need}+)")
if n < need or with_coords < n * 0.5:
    print("run not complete enough; keeping the last accepted listings"); sys.exit(1)
os.makedirs("data/scraped", exist_ok=True)
shutil.copy(out, "data/scraped/billboards.json")
if os.path.exists(cache):
    shutil.copy(cache, "data/scraped/geocode_cache.json")
json.dump({"at": int(time.time()), "count": n, "withCoords": with_coords,
           "source": "Rasamap scraper (MIT) run by .github/workflows/scrape.yml"},
          open("data/scraped/meta.json", "w"), indent=1)
print("accepted")
