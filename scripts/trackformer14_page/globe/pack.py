"""Packs the TrackFormer 1.4 forecast of 15 October 2026, 00 UTC, for the live globe (assets/js/tf-globe.js).    python3 pack.py [layer ...] [coast] [relief] [json]

Every layer is one or two grey WebP pictures with all time steps as tiles. A tile does not hold the values themselves but the weights of a cubic B-spline, fitted to
the forecast by least squares with the very same sampling that the shader uses: smooth everywhere, no seam at 0E, no edge at the poles. Value = a + b*sinh(c*e + d),
e = 0..1 = the grey level: fine steps where the colours need them. `base` = the broad shapes on a coarse grid, lossless, so that no compression block can show in smooth
areas. `fine` = what the base lacks (measured against the packed base), sharper and lossy; for the temperature with one more tile, `still`: the part that is the same
at all hours (mountains, coasts), stored once instead of 21 times. With `steps=2` the fine picture holds hour 0 only (and an empty step after it): the analysis has more detail
than the upper-air fields of the forecast, which the model computes on a 2.5 degree grid. For the wind at 12 km (`even`) hour 0 is brought to that same 2.5 degree resolution instead: no jump of
the detail between +0 h and +6 h. Colours, legend and curves go into globe.json, the coastlines into coast.bin, the height of the ground (only for the shading) into relief.webp.
check.py compares the result with the forecast. Needs numpy, scipy, PIL, netCDF4 and cwebp, and the data: ../where.py says how it is found."""
import numpy as np, json, io, os, sys, subprocess, tempfile
from PIL import Image
from scipy.ndimage import gaussian_filter as gf, map_coordinates as mc
from scipy.interpolate import PchipInterpolator
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, os.path.dirname(HERE)); from where import MODEL, RUNS, GEO
OUT = os.path.normpath(HERE + '/../../../assets/data/tf-globe/20261015') + '/'; SRC = RUNS + 'oct/'; ETOPO = MODEL + 'track_build/etopo_global_0p25.nc'; LA = 90 - np.arange(361) * .5; LO = np.arange(720) * .5; ash = np.arcsinh

# ---------- the B-spline of the shader ----------
def basis(x, n, wrap):                                      # how much each of n tile pixels counts at the places x (in pixels)
    i = np.floor(x).astype(int); f = x - i; w = [(1 - f) ** 3 / 6, (3 * f ** 3 - 6 * f ** 2 + 4) / 6, (-3 * f ** 3 + 3 * f ** 2 + 3 * f + 1) / 6, f ** 3 / 6]; B = np.zeros((len(x), n))
    for k in range(4): j = i - 1 + k; np.add.at(B, (np.arange(len(x)), j % n if wrap else np.clip(j, 0, n - 1)), w[k])
    return B
def bases(D, top=90, la=LA, lo=LO): return basis((top - la) / D, round(2 * top / D) + 1, False), basis(lo / D, round(360 / D), True)
def fit(F, D, top=90, la=LA, lo=LO, calm=1e-3):             # least squares, rows weighted by their area; `calm` keeps badly seen pixels near the poles quiet
    def inv(B, w): d = np.diff(np.eye(B.shape[1]), 2, axis=0); A = B.T * w; return np.linalg.solve(A @ B + calm * d.T @ d, A)
    Y, X = bases(D, top, la, lo); return inv(Y, np.maximum(np.cos(np.radians(la)), .02)) @ F @ inv(X, np.ones(len(lo))).T

# ---------- the curves: value = a + b*sinh(c*e + d) ----------
def curve(lo, hi, mid, b): l, h = ash((lo - mid) / b), ash((hi - mid) / b); return [mid, b, h - l, l]
enc = lambda v, C: (ash((v - C[0]) / C[1]) - C[3]) / C[2]
dec = lambda e, C: C[0] + C[1] * np.sinh(C[2] * e + C[3])

# ---------- the forecast ----------
Z = np.load(SRC + 'f14.npz'); S0 = Z['surface'][0]; LAND = Z['land'].astype('f4'); LM = np.clip(gf(LAND, 2) * 1.6 - .3, 0, 1); _L = {}
def layers(k): _L.update({} if _L else dict(np.load(SRC + 'layers.npz'))); return _L[k].astype('f4')
ROUTES = json.loads(str(np.load(SRC + 'oct15.npz', allow_pickle=True)['routes_json']))
def at(r, h): p = r['points']; H = [q['hour'] for q in p]; return np.interp(h, H, [q['lat'] for q in p]), np.interp(h, H, [q['lon'] for q in p])
def away(a, b): x, y = np.meshgrid(LO, LA); return np.hypot(y - a, ((x - b + 180) % 360 - 180) * np.cos(np.radians(a)))
def pressure():
    """Sea level pressure at +0..+120 h. At +24, +48 .. the daily map with the cyclone cores in place; between two of them the cores move along with their storms, so that nothing jumps."""
    P = np.concatenate([S0[:1], Z['slp']]).astype('f4'); D = Z['daily'].astype('f4'); core = np.zeros((6, 361, 720), 'f4'); core[1:] = D - P[4::4]
    for k in range(1, 21):
        if k % 4 == 0: P[k] = D[k // 4 - 1]; continue
        d0 = k // 4; add = np.zeros((361, 720), 'f4')
        for d, w in ((d0, 1 - k % 4 / 4), (d0 + 1, k % 4 / 4)):
            dist = np.stack([away(*at(r, d * 24)) for r in ROUTES]); near = dist.argmin(0)
            for i, r in enumerate(ROUTES):
                c = np.where((near == i) & (dist[i] < 9), core[d], 0); a0, b0 = at(r, d * 24); a1, b1 = at(r, k * 6); y, x = np.meshgrid(np.arange(361) + (a1 - a0) * 2, np.arange(720) - (b1 - b0) * 2, indexing='ij'); add += w * mc(np.pad(c, ((0, 0), (8, 8)), 'wrap'), (y, x % 720 + 8), order=1, mode='nearest')
        P[k] += add
    return np.stack([q * (1 - LM) + gf(q, 3, mode=('nearest', 'wrap')) * LM for q in P])      # over land calmed as in the maps of the page (sea level lies far below the mountains)

# ---------- the layers: colours, streaks and the marks of the scales ----------
WIND = lambda R, b: curve(-R, R, 0, b)
COAST = [190, 210, 235, .62]
LAYERS = dict(                                              # wind = first part that holds the wind, step of the streaks (degrees for 1 m/s), speed at which they are bright, brightness
    jet=dict(base=dict(D=2.5, curve=WIND(105, 22)), even=1.2, wind=[0, .0085, 36, .46], land=[.22, .35, 0], coast=COAST, unit='m/s', ticks=[0, 20, 40, 60, 80],
             stops=[[0, 8, 12, 28], [6, 14, 40, 78], [12, 22, 98, 130], [20, 60, 170, 150], [30, 214, 206, 110], [42, 255, 140, 80], [60, 255, 90, 150], [80, 255, 200, 240]]),
    wind=dict(base=dict(D=2.5, curve=WIND(55, 22)), fine=dict(D=.75, curve=curve(-28, 28, 0, 9), q=70), wind=[0, .019, 10, .62], land=[.22, .35, 0], coast=COAST, unit='m/s', ticks=[0, 5, 10, 15, 20, 25],
              stops=[[0, 8, 14, 30], [5, 16, 42, 74], [10, 24, 98, 126], [15, 64, 170, 150], [20, 214, 206, 120], [27, 255, 140, 90]]),
    temp=dict(base=dict(D=2.5, curve=curve(-72, 52, 20, 26)), fine=dict(D=.5, curve=curve(-24, 24, 0, 6), still=curve(-60, 60, 0, 6), q=80), land=[0, 0, 0], coast=[24, 26, 40, .62], unit='°C', ticks=[-40, -20, 0, 20, 36],
              stops=[[-50, 60, 20, 110], [-30, 70, 50, 180], [-12, 50, 110, 220], [0, 60, 190, 230], [8, 70, 205, 160], [16, 190, 215, 90], [23, 250, 180, 60], [29, 245, 100, 50], [36, 200, 30, 60]]),
    slp=dict(base=dict(D=2.5, curve=curve(928, 1072, 1012, 12)), fine=dict(D=.75, curve=curve(-30, 30, 0, 3), q=78), iso=4, land=[0, .15, 0], coast=[205, 220, 240, .5], unit='hPa', ticks=[960, 1000, 1040],
             stops=[[955, 150, 60, 230], [980, 90, 70, 210], [998, 30, 80, 150], [1010, 14, 44, 74], [1018, 22, 60, 72], [1028, 80, 110, 60], [1042, 200, 150, 60]]),
    rain=dict(base=dict(D=.75, curve=[0, .6, ash(75 / .6) / .94, -ash(75 / .6) / .94 * .06], q=92), top=60, first=1, land=[0, .6, 6], coast=COAST, unit='mm', ticks=[1, 7, 14, 25, 45],
              stops=[[0, 9, 13, 26], [.3, 12, 24, 44], [1, 18, 70, 120], [3, 26, 150, 190], [7, 60, 215, 170], [14, 240, 215, 90], [25, 255, 120, 70], [45, 255, 90, 190]]),
    moist=dict(base=dict(D=2.5, curve=curve(-14, 90, 0, 1000)), fine=dict(D=1, curve=curve(-90, 90, 0, 6), q=86, steps=2), wind=[1, .0125, 13, .8], wcurve=WIND(75, 20), land=[.12, .3, 0], coast=COAST, unit='kg/m²', ticks=[0, 20, 40, 60],
               stops=[[0, 34, 24, 18], [12, 26, 26, 34], [25, 12, 60, 96], [38, 16, 120, 160], [50, 70, 200, 205], [62, 200, 240, 225], [70, 250, 252, 245]]))
RLA, RLO = 59.75 - np.arange(240) * .5, .25 + np.arange(720) * .5
def source(n):                                              # what a layer shows, in its unit: list of parts, each (steps, rows, columns); check.py uses it too
    if n == 'jet': return [layers('W')[5, :, 0], layers('W')[5, :, 1]]
    if n == 'wind': return [np.concatenate([S0[1 + i][None], Z['wind'][:, i]]).astype('f4') for i in (0, 1)]
    if n == 'temp': return [np.concatenate([S0[3:4], Z['t2']]).astype('f4') - 273.15]
    if n == 'slp': return [pressure()]
    if n == 'rain': return [Z['rain'].astype('f4')]
    if n == 'moist': return [layers('Q'), layers('W')[1, :, 0], layers('W')[1, :, 1]]
def tiles(A):                                               # (n, h, w) to one picture, at most 4096 px wide
    n, h, w = A.shape; c = min(n, 4096 // w); o = np.full((-(-n // c) * h, c * w), 128, 'u1')
    for k in range(n): o[k // c * h:k // c * h + h, k % c * w:k % c * w + w] = A[k]
    return o
def untile(o, n, h, w): c = min(n, o.shape[1] // w); return np.stack([o[k // c * h:k // c * h + h, k % c * w:k % c * w + w] for k in range(n)])
def bits(E): return np.clip(np.round(E * 255), 0, 255).astype('u1')
def save(name, q, quality=None):                            # one picture; lossless without a quality. Returns what a browser will read
    with tempfile.NamedTemporaryFile(suffix='.png') as t: Image.fromarray(tiles(q)).convert('RGB').save(t.name); subprocess.run(['cwebp', '-quiet', '-m', '6', *(['-lossless', '-q', '100'] if quality is None else ['-q', str(quality), '-sns', '0']), t.name, '-o', OUT + name], check=True)
    return read(name, q.shape)
def read(name, shape): return untile(np.asarray(Image.open(OUT + name).convert('RGB'))[..., 0], *shape) / 255.
def of(n, k): L = LAYERS[n]; return bases(L[k]['D'], L.get('top', 90), *((RLA, RLO) if n == 'rain' else (LA, LO)))
def broad(F, s):                                            # hour 0 smoothed by s degrees, the same distance in both directions
    F = F.copy(); q = gf(F[:, 0], (0, s * 2, 0), mode='nearest')
    for i in range(361): F[:, 0, i] = gf(q[:, i], (0, min(s * 2 / max(np.cos(np.radians(LA[i])), .01), 180)), mode='wrap')
    return F
def pack(n):
    L = LAYERS[n]; F = np.stack(source(n)); F = broad(F, L['even']) if 'even' in L else F; kw = dict(top=L.get('top', 90), **(dict(la=RLA, lo=RLO) if n == 'rain' else {})); B, S = L['base'], L.get('fine'); cv = lambda i: L['wcurve'] if 'wcurve' in L and i else B['curve']
    E = np.concatenate([fit(enc(f, cv(i)), B['D'], **kw) for i, f in enumerate(F)]); q = bits(E); out = [((E < 0) | (E > 1)).sum()]
    if n == 'moist': q[21:] = np.clip(np.round(q[21:] / 4.) * 4, 0, 252)                       # the wind here only moves the streaks: 6 bits
    r = save(f'{n}.webp', q, B.get('q'))
    if S:                                                   # the rest, against the base as it comes out of its file
        Y, X = of(n, 'base'); R = F - np.stack([dec(Y @ e @ X.T, cv(i)) for i, e in enumerate(r.reshape(len(F), -1, *q.shape[1:]))]); parts = []
        if 'steps' in S: R = R[:1 if n == 'moist' else 2, :2].copy(); R[:, 1] = 0
        if 'still' in S: m = R[0].mean(0); parts = [fit(enc(m, S['still']), S['D'], calm=1e-4)[None]]; R = R - m
        E = np.concatenate([fit(enc(x, S['curve']), S['D'], calm=1e-4 if S['D'] == .5 else 1e-3) for x in R] + parts); out.append(((E < 0) | (E > 1)).sum()); save(f'{n}2.webp', bits(E), S['q'])
    print(f'{n:6s}', ' + '.join(f'{os.path.getsize(OUT + f) / 1000:.0f} kB' for f in files(n)), '  beyond the curve:', *out)
def files(n): return [f'{n}.webp'] + ([f'{n}2.webp'] if 'fine' in LAYERS[n] else [])

# ---------- storms ----------
def storms():
    """Dots and routes, a point every 3 h: only the routes that the forecast itself gives (a point a day), as long as its central pressure stays at 1005 hPa or lower. A storm that formed after the issue time has none.
    Names: cases.json (TRUDY, CHAMPI on this day; SIMON of 10 and 11 October, whose track reaches 19.2N 251.5E on the 15th). The fourth system of the list has no name and no low in the forecast: left out."""
    N = {'2026278N12269': 'Storm Simon', '2026284N08272': 'Storm Trudy', '2026288N10161': 'Typhoon Champi'}; out = []      # Champi: a typhoon by its later strength (128 kt on 18 October in the official track)
    for r in ROUTES:
        if r['id'] not in N: continue
        p = r['points']; H = [q['hour'] for q in p]; hp = np.interp(np.arange(121), H, [q['pressure_hpa'] for q in p]); end = int(np.argmax(hp > 1005)) if (hp > 1005).any() else 120; t = sorted({*range(0, end, 3), end}); la, lo = (PchipInterpolator(H, [q[k] for q in p])(t) for k in ('lat', 'lon'))
        out.append(dict(name=N[r['id']], points=[[int(h), round(float(a), 2), round(float(b), 2)] for h, a, b in zip(t, la, lo)]))
    return out

# ---------- coastlines: Natural Earth 1:10m (public domain), simplified to what the globe can show ----------
def simplify(P, tol):                                       # Douglas-Peucker on the sphere
    keep = np.zeros(len(P), bool); keep[[0, -1]] = True; st = [(0, len(P) - 1)]
    while st:
        i, j = st.pop()
        if j - i < 2: continue
        a, b, q = P[i], P[j], P[i + 1:j]; d = b - a; l = d @ d; t = np.clip((q - a) @ d / l, 0, 1) if l > 0 else np.zeros(len(q)); e = ((q - a - t[:, None] * d) ** 2).sum(1); k = int(e.argmax())
        if e[k] > tol * tol: k += i + 1; keep[k] = True; st += [(i, k), (k, j)]
    return keep
def coast(tol=.075, small=.42, unit=50):
    """coast.bin: signed bytes. Steps (dx, dy) in 1/50 degree; -128 starts a new ring, then its first point as two 16-bit numbers (x, y)."""
    G = json.load(open(GEO)); rings = []
    for ft in G['features']:
        g = ft['geometry']
        for p in (g['coordinates'] if g['type'] == 'MultiPolygon' else [g['coordinates']]): rings += p
    b = bytearray(); n = m = 0
    for r in rings:
        r = np.array(r)[:, :2]; y, x = np.radians(r[:, 1]), np.radians(r[:, 0]); size = np.hypot(np.ptp(r[:, 0]) * np.cos(y.mean()), np.ptp(r[:, 1]))
        if size < (1.3 if abs(r[:, 1].mean()) > 66 else small): continue       # the many small islands of the Arctic would only blur into a grey patch
        P = np.stack([np.cos(y) * np.cos(x), np.cos(y) * np.sin(x), np.sin(y)], 1); far = int(((P - P[0]) ** 2).sum(1).argmax()); k = np.zeros(len(P), bool); stop = sorted({0, far, len(P) - 1, *np.nonzero((np.abs(r[:, 0]) > 179.97) | (r[:, 1] < -89.5))[0].tolist()})      # points on the edge of the map stay: the land is filled along them
        for i, j in zip(stop[:-1], stop[1:]): k[i:j + 1] |= simplify(P[i:j + 1], np.radians(tol))
        q = np.round(r[k] * unit).astype(int); q = q[np.r_[True, np.any(np.diff(q, axis=0) != 0, axis=1)]]
        if len(q) < 4: continue
        b += b'\x80' + np.array(q[0], '<i2').tobytes(); m += 1; c = q[0].copy(); n += 1
        for t in q[1:]:
            s = int(np.ceil(np.abs(t - c).max() / 127)); a = c.copy()
            for u in range(1, s + 1): v = np.round(a + (t - a) * u / s).astype(int); b += np.array(v - c, 'i1').tobytes(); c = v; n += 1
    open(OUT + 'coast.bin', 'wb').write(b); print(f'coast  {m} rings, {n} points, {len(b) / 1000:.0f} kB')
def relief(m=400, q=72, soft=.17):
    """Height of the ground and depth of the sea, ETOPO 2022 of NOAA, a point every 0.25 degrees, smoothed by `soft` degrees (the same distance in both directions); fine steps near sea level. The globe shades its slopes with it."""
    import netCDF4
    d = netCDF4.Dataset(ETOPO); z = np.ma.filled(d['z'][:], 0).astype('f4'); lo = np.asarray(d['longitude'][:]); k = int(np.searchsorted(lo, 180)); z = np.concatenate([z[::-1, k:], z[::-1, :k]], 1); z = gf(z, (soft * 4, 0), mode='nearest')
    for i in range(720): z[i] = gf(z[i], min(soft * 4 / np.cos(np.radians(89.875 - i * .25)), 200), mode='wrap')
    o = bits(.5 + .5 * ash(z / m) / ash(8500 / m))
    with tempfile.NamedTemporaryFile(suffix='.png') as t: Image.fromarray(o).save(t.name); subprocess.run(['cwebp', '-quiet', '-m', '6', '-q', str(q), '-sns', '0', t.name, '-o', OUT + 'relief.webp'], check=True)
    print('relief', round(os.path.getsize(OUT + 'relief.webp') / 1000), 'kB')
def table():
    C = lambda v: [round(float(x), 5) for x in v]; J = dict(issued='2026-10-15T00:00:00Z', step=6, layers={})
    for n, L in LAYERS.items():
        top, k = L.get('top', 90), 20 if n == 'rain' else 21; o = J['layers'][n] = {**{q: L[q] for q in ('unit', 'ticks', 'stops', 'land', 'coast', 'wind', 'iso', 'first') if q in L}, 'top': top, 'n': k}
        for q in ('base', 'fine'):
            if q in L: S = L[q]; o[q] = dict(file=files(n)[q == 'fine'], w=round(360 / S['D']), h=round(2 * top / S['D']) + 1, n=S.get('steps', k), parts=S.get('steps', k) * (1 if q == 'fine' and n == 'moist' else dict(jet=2, wind=2, moist=3).get(n, 1)) + ('still' in S), curve=C(S['curve']), **({'still': C(S['still'])} if 'still' in S else {}))
        if 'wcurve' in L: o['wcurve'] = C(L['wcurve'])
    J['storms'] = storms(); open(OUT + 'globe.json', 'w').write(json.dumps(J, separators=(',', ':'), ensure_ascii=False)); print('json  ', os.path.getsize(OUT + 'globe.json'), 'bytes; storms', [(s['name'], s['points'][0], s['points'][-1]) for s in J['storms']])
if __name__ == '__main__':
    os.makedirs(OUT, exist_ok=True); what = sys.argv[1:] or [*LAYERS, 'coast', 'relief', 'json']
    for w in what: dict(coast=coast, relief=relief, json=table).get(w, lambda: pack(w))()
    print('all layers', round(sum(os.path.getsize(OUT + f) for n in LAYERS for f in files(n) if os.path.exists(OUT + f)) / 1000), 'kB')
