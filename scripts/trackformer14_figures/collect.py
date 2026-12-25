"""Western Pacific typhoons from 1 July 2025: the storm-by-storm and day-by-day numbers the page needs, taken from the model
folder's own benchmark code (only read there).  -> $TF_WORK/wp.json
The forecasts are those of routes_wp.json "four": every model has a position, each storm counts once.
Also the start positions of the forecasts in the graphs "every ocean", for the small map  -> $TF_WORK/starts.json
and how high the pressure levels of the upper air are  -> $TF_WORK/heights.json

    TF_MODEL=<model folder> TF_WORK=<work folder> python3 collect.py
"""
import json, os, sys
import numpy as np

sys.dont_write_bytecode = True
B = os.environ["TF_MODEL"] + "/output/benchmark-1.4-four-models-20261223/"
src = open(B + "routes_wp.py").read().split("def table(ms):")[0]          # loads the best tracks and every model's routes; writes nothing
exec(compile(src, "routes_wp", "exec"))

MS = ["1.4", "1.3", "GFS", "DeepMind"]                                     # the list of forecasts is the one all four share, as on the live score page
ok = np.all([np.isfinite(E[m]) for m in MS], 0)
name = {c["sid"]: c["name"] for c in KEY}
XY = {"1.4": np.array([fill(c["la"], c["lo"], c["p"]) for c in KEY]), "GFS": np.array([c["X"]["GFS"] for c in KEY]), "DeepMind": np.array([dm(c["sid"], c["t"]) for c in KEY])}
TR = np.array([c["tr"] for c in KEY]); P0 = np.array([[c["la"], c["lo"]] for c in KEY]); D5 = [3, 7, 11, 15, 19]


def by_storm(v):                                                           # mean of the storms' means
    z = [np.nanmean(v[sid == s]) for s in sorted(set(sid)) if np.isfinite(v[sid == s]).any()]
    return float(np.mean(z))


def motion(p):                                                             # bearing and length of each day's motion
    q = np.concatenate([P0[:, None], p[:, D5]], 1); la, lo = np.radians(q[..., 0]), np.radians(q[..., 1]); d = lo[:, 1:] - lo[:, :-1]
    y = np.sin(d) * np.cos(la[:, 1:]); x = np.cos(la[:, :-1]) * np.sin(la[:, 1:]) - np.sin(la[:, :-1]) * np.cos(la[:, 1:]) * np.cos(d)
    return np.degrees(np.arctan2(y, x)), km(q[:, :-1, 0], q[:, :-1, 1], q[:, 1:, 0], q[:, 1:, 1])


ht, kt = motion(TR); o5 = ok[:, D5] & np.concatenate([np.ones((len(ok), 1), bool), ok[:, D5[:-1]]], 1)
out = dict(forecasts=int(ok.any(1).sum()), storms=len(set(sid[ok.any(1)])), rows=[], model={})
for s in sorted(set(sid[ok.any(1)])):
    q = sid == s; o = ok & q[:, None]
    out["rows"].append([name[s], int(s[:4]), int((q & ok.any(1)).sum())] + [round(float(E[m][o].mean()), 1) for m in ("1.4", "GFS", "DeepMind")])
for m in XY:
    h, k = motion(XY[m]); a = np.where(o5 & (kt > 100), np.abs((h - ht + 180) % 360 - 180), np.nan); v = np.where(o5, np.abs(k - kt) / 24, np.nan)
    with np.errstate(all="ignore"):
        import warnings; warnings.simplefilter("ignore")
        out["model"][m] = dict(route=[round(by_storm(np.where(ok[:, j], E[m][:, j], np.nan)), 1) for j in range(20)],
                               direction=[round(by_storm(a[:, j]), 4) for j in range(5)], speed=[round(by_storm(v[:, j]), 4) for j in range(5)],      # four decimals: the page takes means of them and rounds only once
                               median=[round(float(np.median(E[m][ok[:, j], j])), 1) for j in range(20)], far24=int((E[m][ok[:, 3], 3] > 300).sum()))      # far24: more than 300 km off after one day, the storm was lost
out["direction_n"] = [int((o5[:, j] & (kt[:, j] > 100)).sum()) for j in range(5)]
ref = json.load(open(B + "routes_wp.json"))["four"]["per_storm"]
assert all(np.allclose(out["model"][m]["route"], ref[m], atol=.051) for m in XY), "does not reproduce routes_wp.json"
print(out["forecasts"], "forecasts", out["storms"], "storms;", {m: (v["median"][3::4], v["far24"], v["direction"], v["speed"]) for m, v in out["model"].items()})

# ---------- where the forecasts of the graphs "every ocean" start: the same forecasts as in tab14-three-models-20261222/routes.json, checked by their number at every lead
src = open(os.environ["TF_MODEL"] + "/research/tab14_20261222/routes.py").read().split("BN = [('Whole globe'")[0]; o = {}      # loads the tracks and both models' routes; writes nothing
exec(compile(src, "routes", "exec"), o)
g = np.all([np.isfinite(v) for v in o["E6"].values()], 0); reg = json.load(open(os.environ["TF_MODEL"] + "/output/tab14-three-models-20261222/routes.json"))["regions"]; starts = {}
for n, c in (("Western Pacific", 6), ("Eastern Pacific", 0), ("North Atlantic", 1), ("North Indian", 2), ("South Indian", 4), ("South Pacific", 5)):
    k = o["bas"] == c; assert n not in reg or g[k].sum(0).tolist() == reg[n]["points"], n; k = k & g[:, 3]
    starts[n] = [[round(float(a), 1), round(float(b) % 360, 1)] for a, b in zip(o["LA0"][k], o["LO0"][k])]
assert sum(map(len, starts.values())) == reg["Whole globe"]["points"][3], "a forecast has no ocean"
gone = g[:, 3] & ~g[:, 19]; ended = ~np.isfinite(o["TRU"][:, 19, 0]); assert not np.isfinite(o["GF"][gone & ~ended, 19, 0]).any()                # why fewer are left on day five
out["left"] = dict(ended=int((gone & ended).sum()), no_gfs=int((gone & ~ended).sum())); print({n: len(v) for n, v in starts.items()}, out["left"])
json.dump(starts, open(os.environ["TF_WORK"] + "/starts.json", "w")); json.dump(out, open(os.environ["TF_WORK"] + "/wp.json", "w"), indent=1)

# ---------- how high the pressure levels of the upper air are: mean over the globe and the five days of the released forecast of 7 September 2026, in metres
fc = np.load(os.environ["TF_MODEL"] + "/output/trackformer-1.4-release-20261223/fc-20260907.npz"); names = [str(q) for q in fc["field_names"]]; w = np.cos(np.radians(np.linspace(-90, 90, 73)))
high = {n[1:]: round(float((fc["fields"][:, names.index(n)].mean((0, 2)) * w).sum() / w.sum())) for n in ("z850", "z500", "z200")}
json.dump(high, open(os.environ["TF_WORK"] + "/heights.json", "w")); print(high)
