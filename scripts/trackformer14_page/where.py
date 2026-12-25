"""Where the data of the TrackFormer page's pictures lies. Nothing of it is in this repository.
TF_MODEL   the model's folder (typhoon-predict with its output/ and data/)
TF_RUNS    the runs drawn on the page: oct/ (15 October 2026) and more/ (the example storms)
TF_GEO     Natural Earth 1:10m land as GeoJSON, ne_10m_land.geojson (public domain)
Used by maps.py, how.py, routes.py and globe/pack.py:  from where import MODEL, RUNS, GEO"""
import os, sys


def _place(name, what):
    p = os.environ.get(name)
    if not p or not os.path.exists(os.path.expanduser(p)): sys.exit(f'{name} is not set to an existing place. It has to name {what}. See scripts/trackformer14_page/README.md')
    p = os.path.expanduser(p); return p if os.path.isfile(p) else p.rstrip('/') + '/'


MODEL, RUNS, GEO = _place('TF_MODEL', "the model's folder"), _place('TF_RUNS', 'the folder with the runs drawn on the page'), _place('TF_GEO', 'the file ne_10m_land.geojson')
