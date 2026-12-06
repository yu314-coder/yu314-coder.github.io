# TrackFormer 1.3 page figures

The charts, maps and diagrams on `trackformer.html` are drawn in the page (SVG and HTML),
not stored as pictures of charts. These scripts made them.

Set `TF_WORK` to a working folder that holds:

- `ev/` with the release's score files from `yu314-coder/typhoon-predict`:
  `evaluation/unseen_2024_2026/{typhoons,typhoon_measures,maps,rain}.json` and
  `evaluation/all_typhoons_1980_2026/{scores.json,storms.csv}`
- `run/forecast.npz` and `run/rain.npz`: the outputs of the release's `predict.py` and
  `predict_rain.py` on its example inputs (5 Dec 2026 00 UTC)

Then:

- `maps.py` writes the four map images to `assets/img/trackformer13/map_*.webp` and
  `map_css.json` (legend colours) to the working folder. Needs `cwebp`.
- `gen_figs.py` writes `frags.json`: one HTML fragment per figure, keyed by the
  `data-fig` name of the `<figure>` it belongs in on the page. Paste each fragment
  inside its figure, above the caption. The styles are in the page's `<style>` block.
