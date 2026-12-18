# RecallBeagle

Static recall-lookup site built from CPSC, openFDA and NHTSA data. Recall lookup for cars, products, food and medicine.

## Commands

| Command | What it does |
|---|---|
| `npm run fetch` | Pulls all sources into `data/cache/` (keeps last good data per source on failure). `FULL=1` forces a full FDA re-pull; `ONLY=cpsc,nhtsa` limits sources. |
| `npm run build` | Generates the whole site into `dist/` (~64k pages, ~20 s). |
| `npm run serve` | Local preview at http://localhost:4173. |
| `npm run health` | Daily health check against `SITE_ORIGIN` (default https://recallbeagle.com). Prints `All clear: site is up and working` or one line per problem. |

## Morning email

`worker/watchdog.js` is a Cloudflare Worker (`rb-watchdog`) that checks the live site every day at 14:00 UTC and emails "website is working" or "errors with website, requires your look", plus visit counts. Publish with `./deploy-watchdog.sh` (`TEST=1` for a one-time test link). The alert address is read from `.alert-to` (not in git); keys come from the macOS Keychain.

## Hosting

GitHub Pages, deployed by `.github/workflows/refresh.yml` daily at 09:17 UTC and on every push to `main`. The data cache lives in the Actions cache, so a failed source keeps yesterday's data.

Repository settings the workflow reads:

- Secret `OPENFDA_API_KEY` (optional, raises openFDA rate limits; free at https://open.fda.gov/apis/authentication/)
- Variables `CNAME` (`recallbeagle.com`), `SITE_ORIGIN`, `CONTACT_EMAIL`, and after AdSense approval `ADSENSE_CLIENT`, `ADSENSE_SLOT_DETAIL`, `ADSENSE_SLOT_LIST`

## Layout

- `scripts/sources/` one fetcher per agency, each returning normalized records
- `scripts/build.mjs` pages, search index (`/data/t`, `/data/u`, `/data/d`), sitemap, PWA files
- `src/` front-end: styles, search, scanner (`scan.js`, ZXing WebAssembly polyfill served from `/assets/`), service worker

## Decisions

- Vehicle pages are one per make/model with year sections (`/cars/honda/accord/#y2019`), not one per year, to avoid ~40k near-duplicate pages.
- NHTSA static pages cover campaigns since 2010; VIN scans query NHTSA live, so they cover every year.
- USDA FSIS is not included (its API returned 403).
- Ads render only when `ADSENSE_CLIENT` is set; no placeholder boxes on the live site.
