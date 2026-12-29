# Yu, Yao-Hsing 尤耀星 — Personal Portfolio

My research in random matrix theory, the apps and packages that came out of it, and the live data pages behind them.

**Live site:** [yu314-coder.github.io](https://yu314-coder.github.io/)

The research is mine. The apps, packages and this site are built with AI coding assistants (Claude, ChatGPT).

---

## Research

- **Paper** — on the limiting spectral distributions of products of sample covariance matrices with deterministic
  sequences. *Cambridge Journal for Junior Scientists*, Vol. 3 (2026) No. 2, pp. 365–382,
  doi:[10.4310/CJJS.260626162006](https://doi.org/10.4310/CJJS.260626162006).
- **2025 S. T. Yau High School Science Award** — Grand Finals, Bronze Medal; Asia Regional, Silver Medal.

---

## Pages

| Page | What it is |
|------|------------|
| [Home](https://yu314-coder.github.io/) | Animated eigenvalue-spiral hero, the published-research bar, live counters (apps shipped, app downloads, PyPI installs, countries) and ten "selected work" cards whose version badges come from the store snapshots |
| [About](https://yu314-coder.github.io/about.html) | Education, the paper and its advisors, skills, timeline |
| [Projects](https://yu314-coder.github.io/projects.html) | Grouped tiles: **Apps** (ManimStudio, CodeBench, Bootbox, Blender Local, GPS-location-app, SidecarBridge, others), **Research & AI** (Generalized Covariance + EigenDenoise, Apple on-device model teardown), **Tools** (py2bin). Versions are filled from the snapshots |
| [PyPI Stats](https://yu314-coder.github.io/pypi-stats.html) | Download analytics for my packages |
| [Store Stats](https://yu314-coder.github.io/store-stats.html) | App Store and Microsoft Store download dashboard |
| [Typhoon Tracks](https://yu314-coder.github.io/typhoon-tracks.html) | Western Pacific typhoon explorer with the Trackformer AI overlay |
| [TrackFormer](https://yu314-coder.github.io/trackformer.html) | TrackFormer 1.4, my weather and typhoon model: a real forecast on a globe, examples beside what happened, how it works, every test, limits, downloads |
| [Privacy](https://yu314-coder.github.io/privacy.html) | Privacy policies for every published app |

### 🌀 Typhoon Tracks
A Western Pacific explorer on real agency data — nothing simulated, nothing filled in where a source hasn't published.

**History (IBTrACS v04r01, WP basin, 1945–present)** — about 2,090 storms in per-season shards under
`assets/data/typhoons/`, refreshed daily. A storm that crosses in from the east Pacific or the Indian Ocean keeps its
whole track. Active storms are topped up in the browser from NCEI's IBTrACS active-storms feed and the JTWC working
best track (ATCF b-deck via UCAR/RAL, mirrored into `assets/data/typhoons/live/`), marked `LIVE`. Per-point Beaufort
force 8/10/12 wind radii, a time scrubber that animates position, wind, pressure, Dvorak T and radii together, season
overviews, ACE, rapid-intensification detection and ENSO (NOAA CPC ONI) badges. Two classification standards:
Saffir–Simpson-style on 1-minute winds, and Taiwan **CWA** on its official 10-minute thresholds applied to JMA's
10-minute wind analysis. Where CWA fixed a storm every hour (its warnings near Taiwan), the track runs through CWA's
hourly positions instead of IBTrACS's 3-hourly ones, so Gaemi 2024's loop off Hualien draws as a loop.

**Official forecasts (CWA, JMA, JTWC, KMA, CMA, HKO)** — as Taiwan's NCDR draws them on its
[WATCH map](https://watch.ncdr.nat.gov.tw/watch_tracks_pro), copied here because NCDR sends no CORS header
(`scripts/ncdr_official.py`). Live mode shows every agency's current forecast beside JMA's; the history view replays
each agency's latest forecast under the playhead, beside TrackFormer, for storms since 2016 (CWA only in 2016).
Each agency can be switched on and off.

**Forecast (live JMA)** — JMA's 5-day forecasts fetched in the browser, the past leg enriched with Digital Typhoon
(NII) wind radii and UW-CIMSS ADT Dvorak numbers (mirrored, matched to the JMA storm by position), and joined to the
storm's earlier life when it formed in another basin.

**AI overlay — Trackformer** ([typhoon-predict](https://github.com/yu314-coder/typhoon-predict))
- **TrackFormer 1.4 for live storms and for storms since 2024, 1.3 for older ones, read live in the visitor's browser**
  from the Trackformer Weather Lab API (`https://trackformer-weather-lab.euler-yu.workers.dev`, documented at
  `/history-api`): `/api/history/v2/live`, `/api/history/v2/catalog?season=YYYY&model=1.4` (1.4's saved issues of a
  season), `/api/history/v2/storms/{id}` (a storm's 1.3 issues), `/api/history/v2/forecasts/{id}`,
  `/api/benchmarks/v2/released`. Nothing is mirrored into this repo, and there is no second host. Every file names its
  model and checkpoint; the two must belong together (`TF_MODELS` in `app.js`) and the forecast is drawn under that name.
  One storm is drawn with one model: 1.3 only where 1.4 has nothing saved for it (weak storms without a 00 UTC issue).
  - 1.4's saved forecasts are 00 UTC issues (a few at 06/12/18 UTC); 1.3's cover western-Pacific storms of tropical-storm
    strength or more from 1980. The latest issue up to 21 h before the playhead is the one drawn.
  - The live list names storms with the American centre's numbers (31W), JMA with its own (TC2639): they are matched by id,
    then name, then the nearest analysis within 500 km. A live run is only used within 12 h of the JMA analysis on screen.
  - The shaded band is the drawn model's mean track error per lead (1.4: `TF14_BENCH` in `app.js`, its test since July 2025;
    1.3: its published 2024-2026 benchmark), not the spread of the run.
  - Files carry route and central pressure, and the saved ones one-minute wind, 10-minute wind and category computed from
    that pressure (labelled that way). Live 1.4 files have pressure only; `tf14Wind` applies the same published relation.
    Forecast files are requested with `?w=2`. No wind radii, so no rings are drawn.
  - The forecast under the playhead is fetched as soon as the storm is idle, so the button draws at once. The rest
    of the storm's runs follow in playback order, six at a time.
  - Runs a browser has fetched are kept in its localStorage (24 storms), so a storm seen before makes no Lab request.
  - The overlay is drawn on its own SVG layer over the map, so playback stays at 60 fps.
- **Trackformer 1.1 as the fallback** — a live run written every few hours by `refresh-typhoon-forecast.yml` (a
  causal route built only from GFS analyses), and committed history hindcasts: 1,221 storms, seasons 1979–2026,
  44,620 runs under `assets/typhoon-tracker/model/trackformer11/`.
- **Track mode** ("Run my AI model") forecasts from any scrubbed point on a past storm and draws it against what the
  storm actually did.
- An **intensity chip** names the model and gives the category at +24 / 48 / 72 / 96 / 120 h on the chosen scale
  (Saffir–Simpson-style or CWA 輕度 / 中度 / 強烈).
- If neither model has a run for a time, nothing is drawn rather than a different model substituted. Clearly
  flagged experimental — not an operational forecast.

### TrackFormer
The page of TrackFormer 1.4 (released 23 Dec 2026), the current version only. The planet, the maps and the graphs use no library, and all their files lie in this repository:
- **First screen:** the forecast of 15 Oct 2026, 00 UTC, on a globe that can be turned (`assets/js/tf-globe.js`, WebGL 2; the
  packed weather lies in `assets/data/tf-globe/20261015/`). Without WebGL or scripts, with reduced motion or a data saver, the
  same picture stands still.
- **What it forecasts, how it works:** the maps of one run, opened by a tap, and the method step by step on a real forecast.
- **All 526 five-day forecasts of the test on one map**, the good ones and the bad ones (`assets/data/trackformer14/routes526.json`).
- **Every test against NOAA GFS** and Google DeepMind's model: routes, rain, wind, pressure, temperature, with all numbers as tables.
- **Where the pictures and numbers come from:** `scripts/trackformer14_page/` (globe, maps, routes, method) and
  `scripts/trackformer14_figures/` (every graph of the results). Each folder has a README.
- A changed picture needs a new name (also the packed weather, which is stored as pictures): `sw.js` first shows a returning
  visitor the copy it already has.

### 📊 Store Stats
- **App Store** (ManimStudio, EigenDenoise, SidecarBridge, GPS-location-app, WhisperKit):
  - Daily **first-time downloads** (redownloads and updates excluded), impressions and product-page views.
  - An iPhone / iPad / Mac / Apple Watch split, countries, and release marks on the charts.
  - Pulled by `refresh-appstore-stats.yml` from App Store Connect (sales reports, Analytics Reports API, app
    versions). It uses the repo secrets `APPSTORE_ISSUER_ID`, `APPSTORE_KEY_ID`, `APPSTORE_PRIVATE_KEY` and
    `APPSTORE_VENDOR_NUMBER`.
- **Microsoft Store** (ManimStudio, t-SNE Visualization, Generalized Covariance Matrix):
  - The Partner Center funnel — page views → install attempts → successful installs (= downloads) → first launches —
    plus weekly installs for ManimStudio.
  - **Manual** (a personal Microsoft account can't get API access): export the CSVs, then run
    `python3 scripts/build_store_stats_from_csv.py`. App versions are automated.
- The two stores count differently, so the page keeps their wording separate. Charts are hand-drawn SVG
  (`assets/js/stats-core.js`).

### 📦 PyPI Stats
- **Package cards and a "real installs, mirrors removed" panel** — read from same-origin snapshots that
  `refresh-pypi-stats.yml` takes from pypistats.org twice a day.
- **Country / version / Python breakdowns** — queried live from the public ClickPy ClickHouse dataset in the browser.
- Guarded by **Byte**, a canvas robot that watches your cursor.

---

## Apps on stores

| App | Platform | Store | Source |
|-----|----------|-------|--------|
| ManimStudio | iOS / iPadOS | [App Store](https://apps.apple.com/app/manimstudio/id6764472686) | [GitHub (ios)](https://github.com/yu314-coder/manim_app/tree/ios) |
| ManimStudio | Windows 10+ | [Microsoft Store](https://apps.microsoft.com/detail/9NZFT55DVCBS) | [GitHub](https://github.com/yu314-coder/manim_app) |
| WhisperKit | iOS | [App Store](https://apps.apple.com/app/whisperkit/id6764759491) | [GitHub](https://github.com/yu314-coder/WhisperKit) |
| SidecarBridge | iOS / iPadOS / macOS | [App Store](https://apps.apple.com/app/sidecarbridge/id6792298083) | [GitHub](https://github.com/yu314-coder/SidecarBridge) |
| Bootbox | iOS / iPadOS | [App Store](https://apps.apple.com/app/bootbox/id6782149582) | [GitHub](https://github.com/yu314-coder/Bootbox) |
| Blender Local | iOS / iPadOS | [App Store](https://apps.apple.com/app/blender-local/id6806630544) | [GitHub](https://github.com/yu314-coder/blender-local) |
| GPS-location-app | iOS / watchOS | [App Store](https://apps.apple.com/app/gps-location-app/id6764729098) | [GitHub](https://github.com/yu314-coder/GPS-location-app) |
| EigenDenoise | macOS | [Mac App Store](https://apps.apple.com/app/eigendenoise/id6764759636) | [GitHub](https://github.com/yu314-coder/EigenDenoise) |
| Generalized Covariance Matrix | Windows 10+ | [Microsoft Store](https://apps.microsoft.com/detail/9nzj475s7b01) | [GitHub](https://github.com/yu314-coder/random_matrix_ESD) |
| t-SNE Visualization | Windows 10+ | [Microsoft Store](https://apps.microsoft.com/detail/9P969D6N7P6J) | [GitHub](https://github.com/yu314-coder/t-sne) |

Current versions are on the site; the snapshots refresh them hourly.

**Every version number on the site comes from those snapshots.** Don't type one into a page.
- **App Store cards:** a card that links to its App Store page gets a version badge on its own.
- **Anywhere else:** mark the number with one of these attributes, on an element holding nothing but the number.

  | Attribute | What it shows |
  |---|---|
  | `data-msstore="<store id>"` | Microsoft Store version |
  | `data-appver="<app id>"` | App Store version |
  | `data-pypi="<package>"` / `data-pkg` | PyPI version |
  | `data-minos="<app id>"` | Apple's minimum OS |
  | `data-appnext="<app id>" data-after="<version>"` | a "Coming next" label that becomes "New in vX" once the App Store ships past `data-after` |

- **Fallback value:** the number left in the markup stays if the fetch fails. `scripts/sync_version_fallbacks.py` rewrites it nightly from the same snapshots.

## Other projects

| Project | What it is | Links |
|---------|------------|-------|
| CodeBench | Offline developer / scientific / AI workstation for iPad and Mac | [GitHub](https://github.com/yu314-coder/CodeBench) |
| python-ios-lib | Python 3.14 for iOS / iPadOS with native offline libraries, including PyTorch with a Metal bridge | [GitHub](https://github.com/yu314-coder/python-ios-lib) · [torchmetal](https://github.com/yu314-coder/torchmetal) |
| Bootbox | A virtual PC for iPad and iPhone: a Linux desktop or terminal and Android 12 on a 64-bit x86 PC emulated in WebAssembly | [App Store](https://apps.apple.com/app/bootbox/id6782149582) · [GitHub](https://github.com/yu314-coder/Bootbox) |
| Blender Local | A 3D studio for iPhone and iPad built on Blender's own bpy: modeling, sculpting, Grease Pencil, animation and Cycles/EEVEE rendering, offline | [App Store](https://apps.apple.com/app/blender-local/id6806630544) · [GitHub](https://github.com/yu314-coder/blender-local) |
| TyphoonCast | Five-day routes of typhoons, hurricanes and cyclones and global weather maps, computed on the iPhone or iPad by TrackFormer 1.4 | [App Store](https://apps.apple.com/app/typhooncast/id6840481215) |
| Speedlimit | Speed cameras, section-speed corridors and speed limits with spoken warnings and CarPlay (App Store name: Speed-Camera) | [App Store](https://apps.apple.com/app/speed-camera/id6818002243) · [GitHub](https://github.com/yu314-coder/speed-camera) |
| Apple on-device model teardown | Apple Intelligence's on-device language model (`afmplus-v11.2-ifp`) rebuilt from the installed assets and run in llama.cpp, 95.7% next-token agreement with Apple's live model on 100 held-out prompts; also its adapters, draft model, image encoder and 300M model. Code and paper only | [GitHub](https://github.com/yu314-coder/afm-ifp-teardown) |
| py2bin | Stdlib-only Python compiler to ELF / PE / Mach-O | [GitHub](https://github.com/yu314-coder/python_to_binary) · [PyPI](https://pypi.org/project/python-to-binary/) |
| NeonScribe | Creative writing and text processing tool | [GitHub](https://github.com/yu314-coder/NeonScribe) |
| Sound Transfer | TCP audio streaming between devices | [GitHub](https://github.com/yu314-coder/sound_transfer) |
| Google Drive Download | Downloading from Google Drive in Python | [GitHub](https://github.com/yu314-coder/google_drive_download) |

## PyPI packages

| Package | What it is | Links |
|---------|------------|-------|
| rmt-denoise | Image denoising via random matrix theory (MP law + generalized covariance) | [GitHub](https://github.com/yu314-coder/rmt-denoise) · [PyPI](https://pypi.org/project/rmt-denoise/) |
| cairometal | pycairo-compatible 2D graphics on the Apple GPU via Metal (macOS arm64) | [GitHub](https://github.com/yu314-coder/cairometal) · [PyPI](https://pypi.org/project/cairometal/) |
| narrate | Local text-to-speech (Kokoro, Chatterbox) | [GitHub](https://github.com/yu314-coder/narrate) · [PyPI](https://pypi.org/project/narrate/) |
| ollama-installer | Install Ollama from a Python CLI | [GitHub](https://github.com/yu314-coder/python-ollama) · [PyPI](https://pypi.org/project/ollama-installer/) |
| python-to-binary | The py2bin compiler | [GitHub](https://github.com/yu314-coder/python_to_binary) · [PyPI](https://pypi.org/project/python-to-binary/) |

---

## Automation (GitHub Actions)

| Workflow | When | What it does |
|----------|------|--------------|
| `refresh-typhoon-archive.yml` | daily | Rebuilds the recent IBTrACS seasons and bumps the tracker's cache tokens |
| `refresh-typhoon-forecast.yml` | every 20 min (GitHub runs it every few hours in practice) | Runs Trackformer 1.1 on the live JMA storm and commits the fallback forecast |
| `mirror-live-feeds.yml` | every 30 min (about hourly in practice) | Mirrors active storms' JTWC b-decks and CIMSS ADT histories and NCDR's official forecasts, which browsers can't fetch (no CORS), and maps Weather Lab storm ids filed under JMA numbers to IBTrACS ids |
| `backfill-ncdr-official.yml` | manual | Fills in past official forecasts and CWA tracks from NCDR (2016 on), one season per job, and draws tracks through CWA's hourly fixes |
| `build-trackformer11-history.yml` | hourly schedule | Adds Trackformer 1.1 history hindcasts (CFSR/CDAS reanalysis, plus recovered live runs) |
| `backfill-tf11-gfs.yml` | manual | Batch hindcasts from the GFS archive, one commit |
| `refresh-appstore-stats.yml` | hourly, and after the other refreshes | App Store sales and analytics, app versions on both stores, PyPI versions |
| `refresh-pypi-stats.yml` | twice a day | pypistats snapshots for my packages |
| `bootstrap-subset.yml` | on pushes that touch a page, stylesheet or tracker script | Runs `scripts/build_css.sh` (the Bootstrap subset and `style.min.css` the pages link, with a content-hash token) and `scripts/build_tracker.sh` (`assets/typhoon-tracker/app.min.js`, the minified script the explorer loads; edit `app.js`, never the minified file); commits what changed |
| `refresh-data.yml` | every 30 min on weekdays (about hourly in practice) | Refreshes the home page's unlisted watchlist snapshot (`assets/data/sx.txt`); commits only when a quote moved |
| `probe-*.yml` | manual | Read-only probes of the App Store analytics and the NCEI analysis archives |

## Project structure

```
yu314-coder.github.io/
├── index.html · about.html · projects.html · trackformer.html · privacy.html · 404.html
├── typhoon-tracks.html           # wrapper for assets/typhoon-tracker/
├── store-stats.html · pypi-stats.html
├── assets/
│   ├── css/style.css             # also the @font-face rules for assets/fonts; pages link style.min.css (scripts/build_css.sh)
│   ├── js/                       # ui.js (hero spiral, counters), main.js (navbar, visitor panel),
│   │                             #   arcade.js (the hidden arcade, fetched only when opened),
│   │                             #   stats-core.js (store / PyPI charts), film.js (moving pictures),
│   │                             #   lights.js (one light per download)
│   ├── fonts/                    # self-hosted WOFF2 + each family's OFL licence
│   ├── vendor/bootstrap-5.3.3/   # Bootstrap CSS + JS bundle; pages link the used-rules subset
│   ├── typhoon-tracker/          # the explorer (index.html · app.js · styles.css)
│   │   └── model/                #   Trackformer 1.1 live forecast + history hindcasts
│   ├── data/typhoons/            # IBTrACS season shards, index, climatology
│   ├── appstore-tracker/data/    # App Store snapshots
│   ├── store-tracker/            # Microsoft Store snapshots (+ the CSVs they're built from)
│   ├── pypi-tracker/             # PyPI snapshots + the ClickHouse iframe app (Byte lives here)
│   ├── data/tf-globe/            # packed weather of the globe on trackformer.html, one folder per forecast
│   ├── data/trackformer14/       # the 526 five-day forecasts of its test
│   ├── img/                      # app icons, store badges, og-image; trackformer14/ = pictures of trackformer.html
│   ├── video/                    # the films on trackformer.html and about.html
│   ├── afm/                      # Apple on-device model teardown paper
│   └── docs/                     # research paper PDF
├── scripts/                      # the refresh / build scripts the workflows run
├── .github/workflows/
├── sitemap.xml · robots.txt · favicon.svg · favicon.ico
├── .nojekyll                     # Pages serves the files as they are; no Jekyll build
└── README.md
```

## Tech stack

- Static HTML / CSS / JavaScript on **GitHub Pages** — no build step, no framework, no server of my own.
- **Bootstrap 5.3.3**, served from this repository and trimmed to the rules the pages use (31 KB instead of 227 KB;
  `scripts/purgecss.bootstrap.cjs`, rebuilt by a workflow on every push that touches a page). **Plotly 2.35.2** (geo and basic bundles, from its CDN) for the
  typhoon map and the PyPI iframe charts. Hand-drawn SVG for the store and PyPI dashboards.
- **Fonts** — Space Grotesk, Sora, JetBrains Mono, Source Serif 4 (SIL OFL), self-hosted as variable WOFF2; the
  first screen needs nothing from another host. See [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
- **Live sources** — NOAA NCEI IBTrACS (archive and active storms), JTWC b-deck via UCAR/RAL, JMA *bosai* forecasts,
  NCDR WATCH (official forecasts and CWA tracks), Digital Typhoon (NII), UW-CIMSS ADT, NOAA CPC ONI, the Trackformer Weather Lab API, App Store Connect,
  Microsoft Partner Center exports, pypistats.org and ClickPy ClickHouse.

Every figure on the data pages traces to a named source.

---

## License

This project is open source. Feel free to use it as a starting point for your own portfolio.

---

© 2026 Yu, Yao-Hsing 尤耀星. All rights reserved.
