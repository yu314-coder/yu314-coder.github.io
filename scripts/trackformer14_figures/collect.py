"""Western Pacific typhoons from 1 July 2025: the storm-by-storm and day-by-day numbers the page needs, taken from the model
folder's own benchmark code (only read there).  -> $TF_WORK/wp.json
The forecasts are those of routes_wp.json "four": every model has a position, each storm counts once.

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
                               direction=[round(by_storm(a[:, j]), 1) for j in range(5)], direction_all=round(by_storm(np.nanmean(a, 1)), 1),
                               speed=[round(by_storm(v[:, j]), 2) for j in range(5)], speed_all=round(by_storm(np.nanmean(v, 1)), 2),
                               median=[round(float(np.median(E[m][ok[:, j], j])), 1) for j in range(20)], far24=int((E[m][ok[:, 3], 3] > 300).sum()))      # far24: more than 300 km off after one day, the storm was lost
out["direction_n"] = [int((o5[:, j] & (kt[:, j] > 100)).sum()) for j in range(5)]
ref = json.load(open(B + "routes_wp.json"))["four"]["per_storm"]
assert all(np.allclose(out["model"][m]["route"], ref[m], atol=.051) for m in XY), "does not reproduce routes_wp.json"
json.dump(out, open(os.environ["TF_WORK"] + "/wp.json", "w"), indent=1)
print(out["forecasts"], "forecasts", out["storms"], "storms;", {m: (v["median"][3::4], v["far24"], v["direction_all"], v["speed_all"]) for m, v in out["model"].items()})
