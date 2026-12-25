"""Reads the packed forecast (assets/data/tf-globe/20261015/) the way the globe's shader does and compares it with the source, on every point of the source grid and at every time step.    python3 check.py [layer ...]
Errors are weighted by area. "Largest" is one single grid point of all steps; hour 0 is listed on its own, because the analysis holds finer detail than the forecast fields."""
import sys, json, numpy as np
from PIL import Image
import pack as p
J = json.load(open(p.OUT + 'globe.json')); what = [a for a in sys.argv[1:] if a in J['layers']] or list(J['layers'])
def unpack(n):                                              # what the globe shows, on the grid of the source
    L = J['layers'][n]; k = L['n']; out = None
    for q in ('base', 'fine'):
        if q not in L: continue
        A = L[q]; im = np.asarray(Image.open(p.OUT + A['file']).convert('RGB')); assert np.ptp(im.astype(int), axis=2).max() <= 2, 'not grey'; E = p.untile(im[..., 0], A['parts'], A['h'], A['w']) / 255.
        la, lo = (p.RLA, p.RLO) if n == 'rain' else (p.LA, p.LO); Y, X = p.basis((L['top'] - la) / (2 * L['top'] / (A['h'] - 1)), A['h'], False), p.basis(lo / (360 / A['w']), A['w'], True); E = Y @ E @ X.T
        m = A['n']; v = [p.dec(E[i * m:i * m + m], L['wcurve'] if 'wcurve' in L and i else A['curve']) for i in range(A['parts'] // m)]
        if m < k: v = [np.concatenate([a, np.repeat(a[-1:], k - m, 0)]) for a in v] + [np.zeros((k, len(la), 720))] * (len(out) - len(v))
        if 'still' in A: v[0] = v[0] + p.dec(E[-1], A['still'])
        out = v if out is None else [a + b for a, b in zip(out, v)]
    return [np.maximum(out[0], 0)] if n == 'rain' else out
def report(name, e, w, unit, first):
    m = lambda x: float((x * w).sum() / w.sum() / len(x)); f = np.sort(e[first:].reshape(-1)); i = np.unravel_index(e[first:].argmax(), e[first:].shape)
    print(f'{name:34s} mean {m(e[first:]):.3f}  99% under {f[int(len(f) * .99)]:.2f}  largest {f[-1]:.2f} {unit} (at +{(i[0] + first) * 6 + (6 if len(e) == 20 else 0)} h, {90 - i[1] * .5 if e.shape[1] > 300 else 59.75 - i[1] * .5:.1f}, {i[2] * .5:.1f}E)' + (f'   | hour 0: mean {m(e[:1]):.3f}, largest {e[0].max():.2f}' if first else ''))
for n in what:
    S, G = p.source(n), unpack(n); u = J['layers'][n]['unit']; w = np.cos(np.radians(p.RLA if n == 'rain' else p.LA))[:, None] * np.ones(720)
    if n in ('jet', 'wind'): report(n + ', speed', np.abs(np.hypot(*G) - np.hypot(*S)), w, u, 1); report(n + ', wind as a vector', np.hypot(G[0] - S[0], G[1] - S[1]), w, u, 1)
    elif n == 'moist': report('moist, water vapour', np.abs(G[0] - S[0]), w, u, 1); report('moist, wind at 1.5 km (streaks)', np.hypot(G[1] - S[1], G[2] - S[2]), w, 'm/s', 1)
    else: report(n, np.abs(G[0] - S[0]), w, u, 0 if n == 'rain' else 1)
    if n == 'rain': wet = S[0] > 5; print(f'{"  where more than 5 mm fall":34s} mean {np.abs(G[0] - S[0])[wet].mean():.3f}   highest value: source {S[0].max():.1f}, globe {G[0].max():.1f} mm')
    if n == 'slp':                                          # the storms: does the dot stand on the low of the map, and how deep is that low?
        P = np.concatenate([p.S0[:1], p.Z['slp']]); raw = np.abs(G[0] - P)[1:, 20:341]; sea = (p.LM < .01)[20:341]; print(f'{"  against the raw maps, open sea":34s} mean {raw[:, sea].mean():.3f}   largest {raw[:, sea].max():.1f} hPa (the daily maps have deeper cores)')
        for s in J['storms']:
            t = np.array(s['points']); row = []
            for k in range(0, 21, 4):
                if t[0, 0] <= k * 6 <= t[-1, 0]: a, b = np.interp(k * 6, t[:, 0], t[:, 1]), np.interp(k * 6, t[:, 0], t[:, 2]); near = np.where(p.away(a, b) < 2.5, G[0][k], 1e9); i, j = np.unravel_index(near.argmin(), near.shape); src = np.where(p.away(a, b) < 2.5, S[0][k], 1e9).min(); row.append(f'+{k * 6}: {p.away(a, b)[i, j]:.1f} deg, {near.min():.0f} ({src:.0f}) hPa')
            print(f'  {s["name"]:7s} dot to low, depth (source)  ' + ' | '.join(row))
