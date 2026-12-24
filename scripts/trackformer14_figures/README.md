# Graphs of the TrackFormer page

Writes the whole Results section of `trackformer.html` (everything between `<!-- Results -->` and `<!-- Use and limits -->`)
from the model folder's benchmark files. No number in that section is typed by hand.

```
export TF_MODEL=<model folder>  TF_WORK=<any work folder>
python3 collect.py      # storm by storm and day by day, Western Pacific -> $TF_WORK/wp.json   (needs numpy; only reads the model folder)
python3 gen_figs.py     # -> trackformer.html
```

- `collect.py` runs the benchmark's own route code and stops when its means differ from `routes_wp.json`.
- `gen_figs.py` asserts every statement of the text ("lowest on every day", "ahead from +54 h", ...) against the data, so a
  new benchmark that no longer supports a sentence stops the script instead of leaving a wrong claim on the page.
- Styles and the hover script (crosshair, arrow keys, touch) are in `trackformer.html` itself; colours were checked for
  colour-blind readers on the page's dark surface.
- Typhoon graphs count each storm once, as the score page of the live site does; the caption also gives the per-forecast means.
- There is no test of 1.4 season by season since 1980, so the page has a graph for every ocean instead.
