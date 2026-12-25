# Maps, pictures and the planet of the TrackFormer page

Makes the weather maps, the tilted maps of "How it works", the map of the 526 forecasts and the live planet of
`trackformer.html`. The graphs of its Results section come from `scripts/trackformer14_figures`. Everything is drawn from
forecasts of the released TrackFormer 1.4, from the weather that came and from official storm tracks. That data is not in
this repository: three variables say where it lies, and every script stops with a clear sentence when one is missing.

```
export TF_MODEL=<model folder>          # typhoon-predict, with its output/, data/ and track_build/
export TF_RUNS=<folder with the runs>   # oct/ = the forecast of 15 October 2026, more/ = the five example storms
export TF_GEO=<ne_10m_land.geojson>     # Natural Earth, land, 1:10m

cd scripts/trackformer14_page
TF_KIT=<any folder> python3 maps.py     # the flat maps, about a minute
python3 how.py                          # the tilted maps, about a minute and a half
python3 routes.py                       # the 526 forecasts
python3 globe/pack.py                   # the planet: first its data,
bash globe/build.sh                     #   then its script,
node globe/poster.mjs poster            #   then its first picture
node globe/poster.mjs og                # last, when the page is finished: the picture for shared links
```

| script | makes | from |
|---|---|---|
| `maps.py world` | `world-*.webp`: the whole world three days ahead, 2400 px wide. `-1000` is a drawing of its own with bolder lines, for phones. `world-moist-1600.webp`: the closing picture on phones | `TF_RUNS/oct/oct15.npz` |
| `maps.py strips` | `strip-*.webp`: the same maps closed, only the band that is seen then | the same |
| `maps.py pairs rain limit` | `pair-*.webp` and `limit-*.webp`: 10 September 2026 as forecast and as it came | the release folder in `TF_MODEL`: forecast of 7 September, NOAA analysis of 10 September |
| `maps.py storms scales` | text for the page, in the folder `TF_KIT`: `storms.html`, the five storm cards, and `scales.json`, the colour scales in html and in words. The page adds the classes that let the cards draw themselves | cards: `TF_RUNS/more/data.json`; scales: the colour tables in `maps.py` |
| `how.py` | `how-*.webp` | `TF_RUNS/oct/`, colours from `maps.py` |
| `routes.py` | `routes-map*.webp`, `routes-526*.webp`, `routes-ruler.svg`, `assets/data/trackformer14/routes526.json` | positions and routes of the test in `TF_MODEL`, IBTrACS |
| `globe/pack.py` | `assets/data/tf-globe/20261015/`: six layers, coasts, relief, `globe.json` | `TF_RUNS/oct/`, ETOPO in `TF_MODEL` |
| `globe/build.sh` | `assets/js/tf-globe.js` | `globe/tf-globe.src.js` |
| `globe/poster.mjs` | `poster*.avif` and `poster*.webp` beside the planet's data, `og.jpg` | the finished planet and page, on a local server at port 4173 |

Where no folder is named, it is `assets/img/trackformer14/`. `TF_OUT=<folder>` sends the pictures of `maps.py` and `how.py`
elsewhere, for a trial.

Needed: Python with numpy, scipy, contourpy, Pillow and netCDF4; `cwebp`, `avifenc` and `esbuild`; Node 22 or newer; a Chrome
with WebGL 2. `ESBUILD` and `CHROME` name the place of these two programs when a script does not find them.

- **A changed picture needs a new name.** The service worker (`sw.js`) answers with the copy that is already on the visitor's
  device and fetches the new file behind it. Under its old name a new picture is therefore seen one visit late, beside the
  new text. Leave the old file for some weeks: a stored page still asks for it. Scripts and styles get a new `?v=` instead, and
  the planet's data lies in a folder named by the day of its forecast.
- How far down a closed map its band lies stands twice: `--c` in the page, `CLOSED` in `maps.py`. Change both and run
  `maps.py strips check`. `check` stops when the two differ or when a strip does not lie exactly on its map.
- `maps.py check` and `globe/check.py` read the finished files back and compare them with the forecast. Both write nothing.
- Some numbers in the page belong to these drawings and change with them: `how.py numbers` prints the places of storm, route
  and windows on the tilted maps, `routes.py page` the ruler and the small drawing, `globe/poster.mjs poster` the place of the
  storm's name on the first picture; `_storms` in `scales.json` holds the places of the four storms on the cyclone map.
- The land mask of `maps.py` lies in a folder called `era5_...`, but it was read from a GFS file. No picture here is drawn from
  ERA5 or other Copernicus data.

| source | what it is here | terms |
|---|---|---|
| Natural Earth, 1:10m land | coasts | public domain |
| ETOPO 2022, 60 arc-seconds, ice surface, NOAA National Centers for Environmental Information | height of the ground, for the shading of the planet | free to use and to pass on, not meant for legal use |
| GFS, NOAA | hour-zero analyses: the start of the forecasts and the weather that came. GFS forecasts: the second line of the storm cards | no restrictions |
| IBTrACS v04r01, NOAA National Centers for Environmental Information, doi:10.25921/82ty-9e16 | official tracks, storm names and track numbers | free to use and to pass on, no restrictions |
