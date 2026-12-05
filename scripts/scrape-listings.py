"""Run the Rasamap scraper (MIT, github.com/alireza-zareian/Rasamap-Repository, scraper/) unattended.

The scraper is interactive (it asks which sources and media types) and saves listing photos; here every source and
type is chosen, photos are skipped (the site does not use them), and the detail-page workers are fewer and slower
than the original, so the source sites see a light, steady load. Usage: python3 scrape-listings.py <scraper dir>
"""
import builtins
import sys

sys.path.insert(0, sys.argv[1])
builtins.input = lambda *a, **k: "a"   # «All» for both questions

import scraper  # noqa: E402

no_photos = lambda *a, **k: []
scraper.download_images = no_photos
try:
    import scraper_billboardiha as bih
    bih.download_images = no_photos
    bih.DETAIL_WORKERS = 4
    bih.DETAIL_SLEEP_MIN, bih.DETAIL_SLEEP_MAX = 0.5, 1.2
except ImportError:
    pass

scraper.main()
