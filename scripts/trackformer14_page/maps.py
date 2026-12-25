#!/usr/bin/env python3
"""Weather pictures of the TrackFormer page, drawn from real TrackFormer 1.4 forecasts (all except the globe, the steps and the 526 routes).

Data (read only)   places from where.py. RUNS/oct/oct15.npz: the run of 15 Oct 2026 00 UTC. MODEL/output/trackformer-1.4-release-20261223/: the released forecast of
                   7 Sep 2026 00 UTC and NOAA's analysis of 10 Sep 2026 00 UTC. RUNS/more/data.json: the five example storms. GEO: coast. static.npy: land mask, from a GFS file
Run                python3 scripts/trackformer14_page/maps.py [world] [strips] [pairs] [rain] [limit] [check] [storms] [scales]      nothing = all, about a minute
Needs              numpy, scipy, contourpy, Pillow, cwebp
Writes             assets/img/trackformer14/{world,strip,pair,limit}-*.webp, or into the folder TF_OUT. storms and scales are text for the page and no files of the
                   site: storms.html (the five storm cards) and scales.json (the colour scales) go into the folder TF_KIT"""
import calendar, json, math, os, re, shutil, subprocess, sys, tempfile, time
import numpy as np
from contourpy import contour_generator
from PIL import Image, ImageDraw
from scipy.interpolate import PchipInterpolator
from scipy.ndimage import convolve1d, gaussian_filter as gf, grey_closing, map_coordinates, maximum_filter, spline_filter1d
from scipy.sparse import csr_matrix
from scipy.spatial import cKDTree
sys.dont_write_bytecode = True
from where import GEO, MODEL, RUNS

SITE = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))) + '/'; OUT = os.path.join(os.environ.get('TF_OUT', SITE + 'assets/img/trackformer14'), '')
REL = MODEL + 'output/trackformer-1.4-release-20261223/'; LAND = MODEL + 'data/era5_global_slp_0p5/static.npy'
Q = 4                                                        # lines are drawn four times larger and reduced

# ---- colour scales: value -> colour. Between the given colours the way goes evenly through OKLab; picture and legend use the same table ------------------
KEYS = {
 'jet': ('m/s', [0, 20, 40, 60, 80], [[0, '#070b18'], [12, '#0c2140'], [24, '#124a69'], [34, '#1f8088'], [43, '#58b08d'], [51, '#cdbf70'], [58, '#f2a05c'], [66, '#f66c7a'], [76, '#ee5cab'], [88, '#e79be2']]),
 'wind': ('m/s', [0, 5, 10, 15, 20, 25], [[0, '#070b18'], [4, '#0c2140'], [8, '#124a69'], [12, '#1f8088'], [16, '#58b08d'], [20, '#cdbf70'], [24, '#f2a05c'], [30, '#f66c7a']]),
 'temp': ('°C', [-20, 0, 20, 40], [[-45, '#141036'], [-30, '#1d2461'], [-15, '#1b4580'], [-5, '#15617f'], [3, '#167074'], [10, '#2f7a62'], [15, '#6a7f4e'], [19, '#a08345'], [22, '#bd7c3f'], [25, '#b45639'], [27.5, '#963a3a'], [30, '#75263e'], [34, '#5a1d4b'], [39, '#7a367a'], [46, '#bd7cb8']]),
 'slp': ('hPa', [960, 980, 1000, 1020, 1040], [[954, '#dd97ee'], [970, '#a463e2'], [985, '#6553d2'], [998, '#2f62b2'], [1007, '#154068'], [1013.5, '#0d2437'], [1020, '#173f45'], [1027, '#45614b'], [1033, '#8a7c4a'], [1039, '#c5984f'], [1048, '#f0d294']]),
 'rain': ('mm', [1, 3, 7, 14, 25, 45], [[0, '#0a0d18'], [.3, '#0c172b'], [1, '#12416e'], [3, '#1a88ae'], [7, '#43c8a4'], [14, '#e8d067'], [25, '#f57c50'], [45, '#ef5ba8']]),
 'chance': ('%', [10, 25, 45, 70, 100], [[0, '#0a0d18'], [3, '#0e1b36'], [10, '#273782'], [25, '#5b51cd'], [45, '#a868ea'], [70, '#ef88c3'], [100, '#ffe1c4']]),
 'moist': ('kg/m²', [0, 20, 40, 60], [[0, '#0a0c15'], [8, '#0b1424'], [18, '#0d2e4d'], [28, '#0f5079'], [38, '#13779a'], [48, '#2aa2b1'], [57, '#56c4c6'], [66, '#93ddd6'], [74, '#dcf7f1']]),
}
EVEN = ('rain', 'chance')                                    # legends with equal room between the colours, because the small values matter
M1 = np.array([[.4122214708, .5363325363, .0514459929], [.2119034982, .6806995451, .1073969566], [.0883024619, .2817188376, .6299787005]]); M2 = np.array([[.2104542553, .7936177850, -.0040720468], [1.9779984951, -2.4285922050, .4505937099], [.0259040371, .7827717662, -.8086757660]])


def table(keys, n=2):
    """(values, colours): the given stops and n - 1 more between each two"""
    x = np.array([v for v, _ in keys], 'f8'); c = np.array([[int(h[i:i + 2], 16) for i in (1, 3, 5)] for _, h in keys]) / 255; c = np.where(c <= .04045, c / 12.92, ((c + .055) / 1.055) ** 2.4); i = np.arange(len(x)); t = np.arange(n * (len(x) - 1) + 1) / n
    c = np.clip((PchipInterpolator(i, np.cbrt(c @ M1.T) @ M2.T)(t) @ np.linalg.inv(M2).T) ** 3 @ np.linalg.inv(M1).T, 0, 1); return np.interp(t, i, x), np.round(255 * np.where(c <= .0031308, c * 12.92, 1.055 * c ** (1 / 2.4) - .055))


TAB = {k: table(q[2]) for k, q in KEYS.items()}


def paint(k, q): x, c = TAB[k]; return np.stack([np.interp(q, x, c[:, i]) for i in range(3)], -1).astype('f4')


# ---- the forecasts ---------------------------------------------------------------------------------------------------------------------------------
_c = {}


def get(run, key, i=None):
    q = (run, key, i)
    if q not in _c: a = np.load({'oct': RUNS + 'oct/oct15.npz', 'sep': REL + 'fc-20260907.npz'}[run])[key]; _c[q] = np.asarray(a if i is None else a[i], 'f4')
    return _c[q]


def surface(run, lead=72):
    """pressure (hPa, with the cyclone cores), u, v (m/s), temperature (C) of a forecast; 'came' = NOAA analysis of 10 Sep 2026 00 UTC"""
    if run == 'came': t = np.load(REL + 'truth-20260910.npy'); return t[0], t[1], t[2], t[3] - 273.15
    k = lead // 6 - 1; w = get(run, 'wind', k); return get(run, 'pressure_daily', lead // 24 - 1), w[0], w[1], get(run, 'temperature', k) - 273.15


# ---- a window on the world, in plain degrees ---------------------------------------------------------------------------------------------------------
class View:
    def __init__(s, l0, l1, b0, b1, W):
        s.l0, s.l1, s.b0, s.b1, s.W = l0, l1, b0, b1, W; s.k = W / (l1 - l0); s.H = int(round((b1 - b0) * s.k)); s.lon = l0 + (np.arange(W) + .5) / s.k; s.lat = b1 - (np.arange(s.H) + .5) / s.k; s.cos = np.cos(np.radians(s.lat))
    def xy(s, lat, lon): m = (s.l0 + s.l1) / 2; lon = (np.asarray(lon, 'f8') - m + 180) % 360 - 180 + m; return (lon - s.l0) * s.k, (s.b1 - np.asarray(lat, 'f8')) * s.k


def weights(p, n, wrap):
    i = np.floor(p).astype(int); t = p - i; m = np.stack([(1 - t) ** 3 / 6, (3 * t ** 3 - 6 * t ** 2 + 4) / 6, (-3 * t ** 3 + 3 * t ** 2 + 3 * t + 1) / 6, t ** 3 / 6]); c = np.stack([i - 1, i, i + 1, i + 2]); c = c % n if wrap else np.clip(c, 0, n - 1)
    return csr_matrix((m.ravel(), (np.tile(np.arange(len(p)), 4), c.ravel())), shape=(len(p), n))


def sample(v, A, top=90., first=0., dg=.5, soft=0.):
    """cubic B-spline picture of a global grid (north to south); soft=0 passes through every grid value, soft=1 is the calmest"""
    A = np.asarray(A, 'f8'); C = A if soft >= 1 else spline_filter1d(spline_filter1d(A, 3, axis=0, mode='mirror'), 3, axis=1, mode='grid-wrap')
    if 0 < soft < 1: C = soft * A + (1 - soft) * C
    return (weights((top - v.lat) / dg, A.shape[0], False) @ C @ weights(((v.lon - first) % 360) / dg, A.shape[1], True).T).astype('f4')


def coarse(v, run, lead, i): return sample(v, get(run, 'fields', lead // 6 - 1)[i], 90, 40, 2.5)      # the 2.5 degree fields begin at 40 E


# ---- coast ---------------------------------------------------------------------------------------------------------------------------------------------
_rings, _coast = [], {}


def rings():
    if not _rings:
        for f in json.load(open(GEO))['features']:
            g = f['geometry']
            for p in (g['coordinates'] if g['type'] == 'MultiPolygon' else [g['coordinates']]):
                for n, r in enumerate(p): a = np.array(r, 'f8')[:, :2]; x, y = a[:, 0], a[:, 1]; _rings.append((a, abs(float(np.sum(x[:-1] * y[1:] - x[1:] * y[:-1]) / 2)), n > 0))
    return _rings


def coast(v, keep=.2):
    """generalised land for this window: (soft land mask, coast lines in picture units). Drawn from a mask three times finer; fjords, lakes and tiny islands near land leave no clutter"""
    q = (v.l0, v.l1, v.b0, v.b1, v.W); calm = float(np.clip(.1 * v.k, .85, 1.5))
    if q in _coast: return _coast[q]
    R = 3; W, H = v.W, v.H; pad = 8; size = ((W + 2 * pad) * R, (H + 2 * pad) * R); im = Image.new('L', size, 0); d = ImageDraw.Draw(im); isles = []; far = Image.new('L', size, 0); df = ImageDraw.Draw(far)
    for a, ar, hole in rings():
        if ar < .05: continue
        for sh in (-360, 0, 360):
            x = (a[:, 0] + sh - v.l0) * v.k; y = (v.b1 - a[:, 1]) * v.k
            if x.max() < -pad or x.min() > W + pad or y.max() < -pad or y.min() > H + pad: continue
            P = np.stack([x, y], 1); P = P[np.r_[True, np.abs(np.diff(np.round(P * R), axis=0)).sum(1) > 0]]
            if len(P) < 3: continue
            if ar >= keep:
                t = [(float(p), float(q)) for p, q in (P + pad) * R]; d.polygon(t, fill=0 if hole else 255)
                if ar >= 3: df.polygon(t, fill=255)
            elif not hole: isles.append(P)
    f = gf(np.asarray(im, 'f4') / 255, calm * R); near = gf(np.asarray(far.resize((W + 2 * pad, H + 2 * pad), Image.BOX), 'f4') / 255, max(1., .55 * v.k)); lines = []
    alone = lambda P: near[int(np.clip(P[:, 1].mean() + pad, 0, H + 2 * pad - 1)), int(np.clip(P[:, 0].mean() + pad, 0, W + 2 * pad - 1))] < .04
    for l in contour_generator(z=f).lines(.5):
        P = (l + .5) / R - pad; big = np.ptp(P[:, 0]) + np.ptp(P[:, 1])
        if big < 5 or (np.abs(l[0] - l[-1]).sum() < 1e-6 and big < max(14, 2.2 * v.k) and not alone(P)): continue
        lines.append(np.r_[P[:-1:2], P[-1:]])
    lines += [np.r_[P, P[:1]] for P in isles if alone(P) and np.ptp(P[:, 0]) + np.ptp(P[:, 1]) > 3.2]      # small islands only where they stand alone in the sea
    m = np.asarray(Image.fromarray(f).resize((W + 2 * pad, H + 2 * pad), Image.BOX))[pad:-pad, pad:-pad]; _coast[q] = m, lines; return _coast[q]


# ---- lines ---------------------------------------------------------------------------------------------------------------------------------------------
class Lines:
    def __init__(s, v): s.v = v; s.im = Image.new('L', (v.W * Q, v.H * Q), 0); s.d = ImageDraw.Draw(s.im)
    def add(s, P, width=1.1, tone=1.):
        if len(P) > 1: s.d.line([(float(x) * Q, float(y) * Q) for x, y in P], fill=int(255 * tone), width=max(1, int(round(width * Q))), joint='curve')
    def dot(s, x, y, r, tone=1.): s.d.ellipse([(x - r) * Q, (y - r) * Q, (x + r) * Q, (y + r) * Q], fill=int(255 * tone))
    def alpha(s): return np.asarray(s.im.resize((s.v.W, s.v.H), Image.BOX), 'f4') / 255


def over(img, a, colour, strength=1.): a = (a * strength)[..., None]; return img * (1 - a) + np.array(colour, 'f4') * a


def coastline(img, v, colour, strength, width):
    L = Lines(v)
    for P in coast(v)[1]:
        if np.abs(P[0] - P[-1]).sum() < 1e-6 and np.ptp(P[:, 0]) + np.ptp(P[:, 1]) < 9: L.d.polygon([(float(x) * Q, float(y) * Q) for x, y in P], fill=235)      # the smallest islands are filled, so that they do not look like little rings
        L.add(P, width)
    return over(img, L.alpha(), colour, strength)


def isobars(v, A, step=4, km2=9e5):
    """lines of equal pressure; closed lines around less than km2 are left out (small rings around storms, islands and noise)"""
    g = contour_generator(z=A); out = []
    for lv in np.arange(math.ceil(A.min() / step) * step, A.max(), step):
        for P in g.lines(float(lv)):
            x, y = P[:, 0], P[:, 1]
            if np.abs(P[0] - P[-1]).sum() < 1e-6:
                if abs(np.sum(x[:-1] * y[1:] - x[1:] * y[:-1]) / 2) / v.k ** 2 * 12364 * v.cos[np.clip(y.astype(int), 0, v.H - 1)].mean() < km2: continue
            elif np.ptp(x) + np.ptp(y) < 60: continue
            out.append((float(lv), P + .5))
    return out


def step(x, a, b): t = np.clip((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t)


def flow(v, U, V, sep, longest, full, seed=3, tight=(7.5, 3.6)):
    """evenly spaced wind lines: a new line stops before it comes near another one and after a turn of about 80 degrees; where the wind turns in a narrow circle (a storm centre) they fade away, so that nothing looks like a ring"""
    W, H = v.W, v.H; sp = np.hypot(U, V); ux = U / np.maximum(v.cos[:, None], .25); n = np.hypot(ux, V) + 1e-6; ux, uy = ux / n, -V / n
    cx = ux * np.gradient(ux, axis=1) + uy * np.gradient(ux, axis=0); cy = ux * np.gradient(uy, axis=1) + uy * np.gradient(uy, axis=0); bend = gf(np.hypot(cx, cy), .35 * v.k) * v.k; keep = 1 - step(bend, 1 / tight[0], 1 / tight[1])      # radius of the turn, in degrees
    r = int(round(sep)); yy, xx = np.mgrid[-r:r + 1, -r:r + 1]; disc = (yy ** 2 + xx ** 2) <= sep * sep; busy = np.zeros((H + 2 * r + 2, W + 2 * r + 2), bool)
    rng = np.random.default_rng(seed); gx, gy = np.meshgrid(np.arange(sep / 2, W, sep), np.arange(sep / 2, H, sep)); S = np.stack([gx.ravel(), gy.ravel()], 1); S += rng.uniform(-.5, .5, S.shape) * sep; S = S[rng.permutation(len(S))]; out = []; st = 2.
    for x0, y0 in S:
        if not (0 <= x0 < W and 0 <= y0 < H) or busy[int(y0) + r, int(x0) + r] or keep[int(y0), int(x0)] < .05: continue
        s0 = sp[int(y0), int(x0)]; half = .5 * longest * min(1., .2 + .8 * s0 / full); P = [(x0, y0)]
        for sg in (-1, 1):
            x, y = x0, y0; run = turn = 0.
            while run < half and turn < .7:
                i, j = int(y), int(x); x += ux[i, j] * sg * st; y += uy[i, j] * sg * st; run += st; turn += bend[i, j] * st / v.k
                if not (0 <= x < W and 0 <= y < H) or busy[int(y) + r, int(x) + r] or keep[int(y), int(x)] < .02: break
                P.append((x, y)) if sg > 0 else P.insert(0, (x, y))
        if len(P) < 5: continue
        for x, y in P[::2]: i, j = int(y), int(x); busy[i:i + 2 * r + 1, j:j + 2 * r + 1] |= disc
        P = np.array(P); i, j = P[:, 1].astype(int), P[:, 0].astype(int); t = np.linspace(0, 1, len(P)); out.append((P, np.minimum(t / .75, 1) ** 1.4 * np.minimum((1 - t) / .06, 1) * np.minimum(1, sp[i, j] / full) ** .8 * keep[i, j]))
    return out


def draw_flow(img, v, F, colour=(214, 230, 246), strength=.6, width=1.4, floor=.2):
    L = Lines(v)
    for P, t in F:
        for i in range(0, len(P) - 1, 2): L.add(P[i:i + 3], width, float((floor + (1 - floor) * t[i:i + 3].mean()) * min(1., t[i:i + 3].mean() * 4)))
    return over(img, L.alpha(), colour, strength)


# ---- one map -------------------------------------------------------------------------------------------------------------------------------------------
def calm_pressure(A, soft):
    """exact in and around storms, elsewhere without the grain of the grid; over land the noise that mountains put into sea-level pressure is evened out"""
    g = lambda a, s: gf(a, s, mode=('nearest', 'wrap')); w = np.clip(gf(np.load(LAND)[1].astype('f4'), 2) * 1.6 - .3, 0, 1) * .9; B = A * (1 - w) + g(A, 2.2) * w; deep = g(np.clip((g(B, 9) - B - 2.5) / 2, 0, 1), 1.5); return B * deep + g(B, soft) * (1 - deep)


def rain_values(v, run, lead, key, i=None): a = get(run, key, lead // 6 - 1); return np.maximum(sample(v, a if i is None else a[i] * 100, 59.75, .25, soft=.6), 0)


def lift(img, land, room): return img + (land * np.clip(room, 0, 1))[..., None] * np.array([13, 15, 21], 'f4')      # land a shade lighter where nothing else is drawn


def still_eye(U, V):
    """wind speed for the small world maps: the calm eye of a tropical storm (a few cells of the grid) gets the speed of the wind around it, so that no ring stands around it"""
    S = np.hypot(U, V); g = lambda a, c: gf(a, c, mode=('nearest', 'wrap')); lat = 90 - .5 * np.arange(S.shape[0])[:, None]; turn = np.abs((np.roll(V, -1, 1) - np.roll(V, 1, 1)) / np.maximum(np.cos(np.radians(lat)), .2) + np.roll(U, -1, 0) - np.roll(U, 1, 0))
    core = maximum_filter((turn > 17) & (np.abs(lat) < 40), 7, mode=('nearest', 'wrap')); T = np.concatenate([S[:, -8:], S, S[:, :8]], 1); F = grey_closing(T, footprint=np.hypot(*np.mgrid[-3:4, -3:4]) <= 3.3)[:, 8:-8]; w = np.clip(4 * g((core & (F - S > 1)).astype('f4'), 1.2), 0, 1)
    e = [.25, .5, .25]
    return convolve1d(convolve1d(S, e, axis=0, mode='nearest'), e, axis=1, mode='wrap') * (1 - w) + g(F, 1.3) * w      # 1-2-1 takes out the zigzag from cell to cell


def draw(kind, v, run, lead=72, s=1., cst=.6, eye=True, fl={}):
    """returns (picture, values). s = size of lines and gaps: larger for small screens; fl = other numbers for the wind lines, or the finished lines"""
    land = coast(v)[0]; pale = (212, 224, 244)
    if kind == 'slp':
        A = surface(run, lead)[0]; q = sample(v, calm_pressure(A, .9)); img = paint('slp', q); L = Lines(v)
        for _, P in isobars(v, sample(v, gf(A, 1.8, mode=('nearest', 'wrap')))): L.add(P, 1.2 * s)
        return coastline(over(img, L.alpha(), (180, 212, 244), .42), v, (236, 240, 250), cst, 1.15 * s), q
    if kind == 'temp': q = sample(v, surface(run, lead)[3], soft=1.); return coastline(paint('temp', q), v, (7, 8, 18), .66, 1.25 * s), q
    if kind in ('rain', 'chance'):
        q = rain_values(v, run, lead, 'rain_expected') if kind == 'rain' else rain_values(v, run, lead, 'rain_chance', 1); lo, hi = (.2, 1.) if kind == 'rain' else (2., 8.); a = step(q, lo, hi)[..., None]
        return coastline(lift(np.full(q.shape + (3,), (9, 12, 23), 'f4'), land, 1.25) * (1 - a) + paint(kind, q) * a, v, pale, cst, 1.15 * s), q
    if kind == 'moist': q = np.maximum(coarse(v, run, lead, 19), 0); u, w = coarse(v, run, lead, 4), coarse(v, run, lead, 5); full, calm = 18., 26.
    elif kind == 'jet': u, w = coarse(v, run, lead, 8), coarse(v, run, lead, 9); q = np.hypot(u, w); full, calm = 45., 30.
    else: _, U, V, _ = surface(run, lead); u, w = sample(v, U, soft=.8), sample(v, V, soft=.8); q = np.hypot(u, w) if eye else np.maximum(sample(v, still_eye(U, V)), 0); full, calm = 14., 9.
    img = lift(paint(kind, q), land, 1 - q / calm); F = fl if isinstance(fl, list) else flow(v, u, w, **{**dict(sep=9 * s, longest=115 * s, full=full), **fl})
    return coastline(draw_flow(img, v, F, width=1.15 * s, strength=.58 if kind != 'moist' else .34), v, pale, cst, 1.15 * s), q


def save(img, name, q=86):
    """8 bit with a trace of noise against steps in the dark; cwebp keeps thin light lines sharper (-sharp_yuv), Pillow is the fallback"""
    im = Image.fromarray(np.clip(img + np.random.default_rng(1).uniform(-.5, .5, img.shape[:2])[..., None], 0, 255).round().astype('u1')); p = OUT + name + '.webp'
    if shutil.which('cwebp'):
        with tempfile.TemporaryDirectory() as t: im.save(t + '/a.png', compress_level=1); subprocess.run(['cwebp', '-quiet', '-q', str(q), '-m', '6', '-sharp_yuv', t + '/a.png', '-o', p], check=True)
    else: im.save(p, 'WEBP', quality=q, method=6)
    print(f'   {name}.webp', im.size, os.path.getsize(p) // 1000, 'kB', flush=True)


# ---- pictures ------------------------------------------------------------------------------------------------------------------------------------------
WORLD = dict(l0=20, l1=380, b0=-80, b1=85); BELT = dict(l0=20, l1=380, b0=-60, b1=60); PAIR = dict(l0=100, l1=260, b0=0, b1=65); PHONE = dict(l0=148, l1=208, b0=5, b1=65); RAIN = dict(l0=100, l1=260, b0=0, b1=60); RAINPHONE = dict(l0=140, l1=230, b0=0, b1=60)
LOWELL = (29.1, 195.6)                                       # official position on 10 September 2026, 00 UTC
WIDE, SMALL = (2400, 1.25, {}), (1000, 1.4, dict(sep=9, longest=62))      # width, size of the lines, wind lines
CLOSED = dict(rain=.33, wind=.40, temp=.30, slp=.30, cyclones=.40)      # the maps that stand closed on the page, and how far down the band lies that is seen then: --c in the page


def planet(k, W, s, fl):
    """one map of the world: 15 October 2026, three days ahead"""
    v = View(**(BELT if k == 'rain' else WORLD), W=W); return cyclones(v, s, fl) if k == 'cyclones' else draw(k, v, 'oct', 72, s, eye=False, fl=fl)[0]


def smaller(img, W): H = round(len(img) * W / img.shape[1]); return np.stack([np.asarray(Image.fromarray(img[..., i].astype('f4')).resize((W, H), Image.LANCZOS)) for i in range(3)], -1)


def world():
    for o, tag in ((WIDE, ''), (SMALL, '-1000')):
        for k in ('jet', 'rain', 'wind', 'temp', 'slp', 'moist', 'cyclones'):
            img = planet(k, *o); save(img, f'world-{k}{tag}', dict(jet=84, wind=84, slp=84, cyclones=86).get(k, 88))
            if k == 'moist' and not tag: save(smaller(img, 1600), 'world-moist-1600', 88)      # the closing picture for phones


def strips():
    """the closed maps: only the band that is seen, a tenth of the weight. First row = --c x (height of the map - height of the band), so that with object-fit:cover and the same object-position the band lies exactly on its map.
    Computers: cut from the wide map. Phones: the small map with its bolder lines, drawn at 1200 px with the same wind lines; only the cyclones, twice as wide as the screen there, show the wide map and its band"""
    W, s, fl = SMALL; z = 1200 / W; v = View(**WORLD, W=W); _, U, V, _ = surface('oct'); F = [(P * z, t) for P, t in flow(v, sample(v, U, soft=.8), sample(v, V, soft=.8), full=14., **fl)]
    for k, c in CLOSED.items():
        for o, h, tag in [(WIDE, 244, '')] + [((1200, s * z, F), 240, '-phone')] * (k != 'cyclones'): img = planet(k, *o); y = round(c * (len(img) - h)); save(img[y:y + h], f'strip-{k}{tag}', 72)


def curve(p, n=24):
    """smooth line that passes through every point (Catmull-Rom)"""
    p = np.array(p, 'f8'); p = np.vstack([2 * p[0] - p[1], p, 2 * p[-1] - p[-2]]); o = []
    for i in range(1, len(p) - 2):
        for t in np.linspace(0, 1, n, endpoint=False): o.append(.5 * (2 * p[i] + (p[i + 1] - p[i - 1]) * t + (2 * p[i - 1] - 5 * p[i] + 4 * p[i + 1] - p[i + 2]) * t * t + (3 * p[i] - p[i - 1] - 3 * p[i + 1] + p[i + 2]) * t ** 3))
    return np.array(o + [p[-2]])


def routes(): return json.loads(str(np.load(RUNS + 'oct/oct15.npz')['routes_json']))


def cyclones(v, s, fl):
    """the four storms of the run over its wind map in one dark blue: a small square at the issue time, a dot for each day"""
    _, U, V, _ = surface('oct'); q = np.maximum(sample(v, still_eye(U, V)), 0); u, w = sample(v, U, soft=.8), sample(v, V, soft=.8); land, x = coast(v)[0], [0, 6, 11, 16, 21, 28]; c = np.array([[8, 10, 20], [10, 18, 36], [15, 35, 64], [25, 58, 98], [46, 90, 138], [86, 132, 184]], 'f4')
    img = lift(np.stack([np.interp(q, x, c[:, i]) for i in range(3)], -1).astype('f4'), land, 1 - q / 12); img = draw_flow(img, v, flow(v, u, w, **{**dict(sep=9 * s, longest=115 * s, full=14.), **fl}), (150, 184, 232), .42, 1.1 * s); img = coastline(img, v, (160, 176, 212), .55, 1.1 * s)
    P = [np.stack(v.xy([p['lat'] for p in r['points']], [p['lon'] for p in r['points']]), 1) for r in routes()]; A, B, D = Lines(v), Lines(v), Lines(v)
    size = [float(np.clip(.34 * np.median(np.hypot(*np.diff(p, axis=0).T)), 1.25 * s, 3.6 * s)) for p in P]      # dots follow the room between two days
    for p, r in zip(P, size):
        C = curve(p); n = len(C) - 1; A.add(C, 5 * s)
        for i in range(n): B.add(C[i:i + 2], min(3 * s, 1.1 * r), .7 + .3 * i / n)
    for x, y, r, i in sorted([(x, y, r if i else max(r, 2.2 * s), i) for p, r in zip(P, size) for i, (x, y) in enumerate(p)], key=lambda m: m[3] == 0):      # the start squares last, on top; a narrow dark gap keeps neighbours apart
        for L, h, on in ((B, r + min(s, .4 * r), 0), (D, r + min(s, .4 * r), 0), (D, r, 255)): (L.d.ellipse if i else L.d.rectangle)([(x - h) * Q, (y - h) * Q, (x + h) * Q, (y + h) * Q], fill=on)
    a = A.alpha(); img = over(img, np.clip(gf(a, 12 * s) * 2.4, 0, 1), (62, 110, 232), .66); img = over(img, np.clip(gf(a, 1.6 * s) * 1.7, 0, 1), (7, 10, 22), .75); return over(over(img, B.alpha(), (139, 180, 255)), D.alpha(), (246, 249, 255))


def pairs():
    for box, W, tag, s, fl in ((PAIR, 2400, '', 1.4, {}), (PHONE, 900, '-phone', 1.7, dict(sep=14, longest=110))):
        for k in ('slp', 'wind', 'temp'):
            for run, end in (('sep', 'fc'), ('came', 'true')): save(draw(k, View(**box, W=W), run, 72, s, fl=fl)[0], f'pair-{k}-{end}{tag}', 86 if k == 'wind' else 88)


def rain():
    for box, W, tag, s in ((RAIN, 1600, '', 1.3), (RAINPHONE, 900, '-phone', 1.6)):
        for k in ('rain', 'chance'): save(draw(k, View(**box, W=W), 'sep', 72, s)[0], f'pair-{k}{tag}', 88)


def limit():
    """one storm, the same hour, the same colours: the wind of the forecast and of the analysis"""
    v = View(LOWELL[1] - 9, LOWELL[1] + 9, LOWELL[0] - 9 + .5, LOWELL[0] + 9 + .5, 600)
    for run, end in (('sep', 'fc'), ('came', 'true')): save(draw('wind', v, run, 72, 1.6, fl=dict(sep=17, longest=120, tight=(7., 3.2)))[0], f'limit-{end}', 88)


# ---- the five example storms as small drawings (SVG) with their numbers ----------------------------------------------------------------------------------
CARD = 200, 250                                              # units of the drawing; type of 13 units is still 11 px on a card of 170 px
#       group    name      middle (lat, lon)  height  bar km  label day 3 and day 5 (dx, dy, anchor)   places: word, lat, lon     words of the page
STORMS = [('nov25', 'DITWAH', 9.6, 80.6, 15, 500, (-9, 4, 'end'), (-9, 2, 'end'), [('India', 14.9, 77.35, 'middle'), ('Sri Lanka', 4.75, 80.6, 'middle')], '27 Nov 2025', 'over Sri Lanka'),
          ('nov25', 'KOTO', 13.3, 110.6, 11, 200, (-7, -9, 'end'), (-10, 14, 'end'), [('Vietnam', 13.7, 107.55, 'middle')], '27 Nov 2025', 'off Vietnam'),
          ('narda', 'NARDA', 21.0, 243.0, 30, 500, (0, 21, 'middle'), (17, -1, 'start'), [('Mexico', 30.4, 251.3, 'middle')], '24 Sep 2025', 'west of Mexico'),
          ('saudel', 'SAUDEL', 26.0, 131.6, 30, 500, (8, -7, 'start'), (0, -11, 'middle'), [('Japan', 31.4, 139.3, 'middle'), ('Taiwan', 22.9, 122.9, 'start')], '23 Aug 2026', 'heading for China'),
          ('saudel', 'LALA', 35.2, 183.8, 13, 200, (10, 5, 'start'), (10, 5, 'start'), [('Pacific Ocean', 30.6, 182.1, 'middle')], '23 Aug 2026', 'far out in the Pacific')]


def km(a, b, c, d): p, q = math.radians(a), math.radians(c); return 12742 * math.asin(math.sqrt(math.sin((q - p) / 2) ** 2 + math.cos(p) * math.cos(q) * math.sin(math.radians(d - b) / 2) ** 2))


def simple(P, eps):
    P = np.array(P); keep = np.zeros(len(P), bool); keep[[0, -1]] = 1; st = [(0, len(P) - 1)]
    while st:
        a, b = st.pop()
        if b - a < 2: continue
        d = P[b] - P[a]; q = P[a + 1:b] - P[a]; n = math.hypot(*d); h = np.abs(d[0] * q[:, 1] - d[1] * q[:, 0]) / n if n > 1e-9 else np.hypot(q[:, 0], q[:, 1]); i = int(h.argmax())
        if h[i] > eps: i += a + 1; keep[i] = 1; st += [(a, i), (i, b)]
    return P[keep]


def num(x): s = f'{x:.1f}'.rstrip('0').rstrip('.'); s = '0' if s in ('-0', '') else s; return s.replace('0.', '.', 1) if s.startswith('0.') else s.replace('-0.', '-.', 1) if s.startswith('-0.') else s


def path(P):
    P = np.round(np.array(P), 1); o = f'M{num(P[0][0])} {num(P[0][1])}l'; q = P[0]; s = ''
    for p in P[1:]:
        a, b = num(p[0] - q[0]), num(p[1] - q[1]); q = p
        if (a, b) != ('0', '0'): s += ('' if not s or a.startswith('-') else ' ') + a + ('' if b.startswith('-') else ' ') + b
    return o + s + 'z'


def bezier(P):
    """smooth line that passes exactly through every point"""
    P = [np.array(p) for p in P]; q = [2 * P[0] - P[1]] + P + [2 * P[-1] - P[-2]]; t = []
    for a, b, c, d in zip(q[:-3], q[1:-2], q[2:-1], q[3:]): t += [b + (c - a) / 6, c - (d - b) / 6, c]
    return f'M{num(P[0][0])} {num(P[0][1])}C' + ' '.join(f'{num(x)} {num(y)}' for x, y in t)


def off(name, issued):
    """km off on days 1 to 5 as on the map of all 526 forecasts (routes526.json, from routes.py): one forecast has one number on the whole page. The routes drawn here are rounded to 1/100 degree, which can move a distance by up to 0.7 km"""
    J = json.load(open(SITE + 'assets/data/trackformer14/routes526.json')); day = (calendar.timegm(time.strptime(issued, '%d %b %Y')) - calendar.timegm((2025, 7, 1, 0, 0, 0))) // 86400
    e, = [f[2:7] for f in J['forecasts'] if J['storms'][f[0]][0] == name and J['storms'][f[0]][1] + f[1] == day]; return [int(v / 10 + .5) for v in e]


def storm(grp, name, lat, lon, high, bar, l3, l5, places, issued, where):
    W, H = CARD; k = H / high; c = math.cos(math.radians(lat)); X = lambda la, lo: (W / 2 + (lo - lon) * c * k, H / 2 - (la - lat) * k); S = json.load(open(RUNS + 'more/data.json'))[grp][name]; nice = name.title()
    real = {q[0]: q[1:] for q in S['real']}; d = {h: km(la, lo, *real[h]) for h, la, lo, _ in S['route'] if h}; assert [round(d[h]) for h in (24, 48, 72, 96, 120)] == [S['apart'][str(h)] for h in (24, 48, 72, 96, 120)], name
    e = off(name, issued); assert all(abs(d[24 * n + 24] - v) < 1.2 for n, v in enumerate(e)), name; row = [e[2], e[4], S['gfs'][2], S['gfs'][4]]
    R, pad = 4, 12; im = Image.new('L', ((W + 2 * pad) * R, (H + 2 * pad) * R), 0); D = ImageDraw.Draw(im); land = ''
    for a, ar, hole in rings():
        for sh in (0, 360):
            x, y = X(a[:, 1], a[:, 0] + sh)
            if ar > .02 and x.max() > -pad and x.min() < W + pad and y.max() > -pad and y.min() < H + pad: D.polygon([(float((p + pad) * R), float((q + pad) * R)) for p, q in zip(x, y)], fill=0 if hole else 255)
    f = gf(np.asarray(im, 'f4') / 255, .75 * R); f[[0, -1]] = 0; f[:, [0, -1]] = 0
    for P in contour_generator(z=f).lines(.5):
        P = (P + .5) / R - pad
        if np.ptp(P[:, 0]) + np.ptp(P[:, 1]) < 7: continue
        h = len(P) // 2; land += path(np.concatenate([simple(P[:h + 1], .22), simple(P[h:], .22)[1:]])[:-1])
    F = [X(q[1], q[2]) for q in S['route']]; T = [X(*real[h]) for h in range(0, 121, 6)]; r = T[::4]; w = bar / 111.2 * k; t = lambda x, y, s, col, an='middle', wt=400, z=13: f'<text x="{num(x)}" y="{num(y)}" fill="{col}" font-size="{z}" font-weight="{wt}" text-anchor="{an}">{s}</text>'
    g = 5 if high < 20 else 10; grid = ''.join(f'M0 {num(X(a, lon)[1])}H{W}' for a in range(-10, 60, g) if 0 < X(a, lon)[1] < H) + ''.join(f'M{num(X(lat, a)[0])} 0V{H}' for a in range(0, 361, g) if 0 < X(lat, a)[0] < W)
    o = [f'<svg viewBox="0 0 {W} {H}" width="{W}" height="{H}" role="img" aria-label="Map: forecast route and official track of {nice}, five days. {e[2]} km apart on day 3, {e[4]} km on day 5" font-family="Sora,system-ui,sans-serif">',
         f'<path d="{grid}" fill="none" stroke="#fff" stroke-opacity=".06"/><path d="{land}" fill="#1a2034" stroke="#5a668a" stroke-width=".8" stroke-linejoin="round"/>']
    o += [t(*X(la, lo), n, '#9ba5c4', an) for n, la, lo, an in places]
    o.append(f'<g fill="none" stroke-linejoin="round" stroke-linecap="round"><path d="{bezier(T)}" stroke="#0a0d18" stroke-width="4.6"/><path d="{bezier(T)}" stroke="#fff" stroke-width="1.8"/><path d="{bezier(F)}" stroke="#0a0d18" stroke-width="5"/><path d="{bezier(F)}" stroke="#5a8ff5" stroke-width="2.4"/></g>')
    o.append('<g stroke="#0a0d18" stroke-width="1.1"><g fill="#fff">' + ''.join(f'<circle cx="{num(x)}" cy="{num(y)}" r="2.9"/>' for x, y in r[1:]) + '</g><g fill="#8bb4ff">' + ''.join(f'<circle cx="{num(x)}" cy="{num(y)}" r="3.3"/>' for x, y in F[1:]) + f'</g><path d="M{num(F[0][0] - 3.6)} {num(F[0][1] - 3.6)}h7.2v7.2h-7.2z" fill="#fff"/></g>')
    o.append('<g stroke="#0a0d18" stroke-width="3" paint-order="stroke" stroke-linejoin="round">' + ''.join(t(F[n][0] + a, F[n][1] + b, f'day {n}', '#b3ccff', an, 600) for n, (a, b, an) in ((3, l3), (5, l5))) + '</g>')
    o.append(f'<path d="M{num(W - 12 - w)} {H - 16}v5h{num(w)}v-5" fill="none" stroke="#a8adc0" stroke-width="1.1"/>' + t(W - 12, H - 20.5, f'{bar} km', '#a8adc0', 'end') + '</svg>'); s = ''.join(o)
    none = '<span aria-hidden="true">&ndash;</span><span class="visually-hidden">no position</span>'; cells = lambda *q: ''.join(f'<td>{none if a is None else a}</td>' for a in q)
    return (f'<li class="tfp-storm">{s}<h4>{nice}</h4><p>{where}<br>issued {issued.replace(" ", "&nbsp;")}</p><table><thead><tr><th scope="col">km off</th><th scope="col">day 3</th><th scope="col">day 5</th></tr></thead>'
               f'<tbody><tr class="t14"><th scope="row">TrackFormer</th>{cells(*row[:2])}</tr><tr class="tg"><th scope="row">GFS</th>{cells(*row[2:])}</tr></tbody></table></li>')


def kit(name, text):
    d = os.environ.get('TF_KIT') or sys.exit(f'TF_KIT is not set. It has to name a folder for {name}, which is text for the page and no file of the site. See scripts/trackformer14_page/README.md')
    os.makedirs(d, exist_ok=True); open(os.path.join(d, name), 'w', encoding='utf8').write(text); print('  ', os.path.join(d, name), len(text.encode()) // 1000, 'kB')


def storms():
    """the five cards; the distances are measured again in the finished drawings"""
    cards = [storm(*q) for q in STORMS]; kit('storms.html', '\n'.join(cards) + '\n')
    for q, li in zip(STORMS, cards):
        k = CARD[1] / q[4]; back = lambda x, y: (q[2] - (y - CARD[1] / 2) / k, q[3] + (x - CARD[0] / 2) / k / math.cos(math.radians(q[2]))); G = [[back(float(a), float(b)) for a, b in re.findall(r'cx="([\d.]+)" cy="([\d.]+)"', g)] for g in re.findall(r'<g fill="#(?:fff|8bb4ff)">(.*?)</g>', li)]; T = [int(a) for a in re.findall(r'<td>(\d+)</td>', li)[:2]]
        print(f'   {q[1].title()}: km off on day 3 and day 5, in the table {T}, measured in the drawing', [round(km(*G[1][d], *G[0][d])) for d in (2, 4)])


#       what the map shows, and the scale in words for screen readers
WORDS = {'jet': ('wind at 200 hPa, about 12 km up', 'in metres per second: dark blue 0 to 18, teal 34, green 43, yellow 51, orange 58, red 66, pink 76 and above'),
         'wind': ('wind at 10 m', 'in metres per second: dark blue 0 to 6, teal 12, green 16, yellow 20, orange 24, red 30'),
         'temp': ('temperature at 2 m', 'in degrees Celsius: dark violet \u221240, blue \u221215, teal 0, green 10, ochre 19, orange 22, red 27, dark red 30, violet 36 and above'),
         'slp': ('pressure at sea level', 'in hectopascals: pink 955, violet 980, blue 998, dark blue 1013, green 1025, gold 1039'),
         'rain': ('expected rain in six hours', 'in millimetres: dark 0, blue 1, light blue 3, green 7, yellow 14, orange 25, pink 45'),
         'chance': ('chance of 10 mm or more in six hours', 'in per cent: dark 0, blue 10, violet 25 to 45, pink 70, cream 100'),
         'moist': ('water vapour in the air', 'in kilograms per square metre: dark 0 to 10, blue 28, turquoise 48, pale turquoise 66 and above')}


def near(run, n=10):
    i, j = int((90 - LOWELL[0]) / .5), int(LOWELL[1] / .5); p, u, w, _ = [a[i - n:i + n + 1, j - n:j + n + 1] for a in surface(run)]; return dict(wind_ms=round(float(np.hypot(u, w).max()), 1), pressure_hpa=round(float(p.min()), 1))


def scales():
    """the scales as numbers, the legend as HTML in the form of .tfp-scale, and where the storms stand in the world pictures"""
    o = {'_about': 'css, ticks and html belong together. at = per cent from the left. The pictures use exactly these colours; where nothing falls (rain, chance) and where the air is almost calm or dry, land is a shade lighter (at most 27 of 255). rain and chance: equal room between the colours, not equal steps of the value.'}
    for k, (unit, ticks, keys) in KEYS.items():
        x, c = TAB[k]; at = (lambda q: round(float(np.interp(q, x, np.linspace(0, 100, len(x)))), 1)) if k in EVEN else lambda q: round(100 * float(q - x[0]) / float(x[-1] - x[0]), 1); hexa = ['#%02x%02x%02x' % tuple(int(i) for i in j) for j in c]
        css = 'linear-gradient(90deg,' + ','.join(f'{h} {at(q):g}%' for q, h in zip(x, hexa)) + ')'; what, words = WORDS[k]; T = [dict(value=t, at=at(t), text=str(t).replace('-', '\u2212')) for t in ticks]
        o[k] = dict(what=what, unit=unit, min=float(x[0]), max=float(x[-1]), stops=[dict(value=round(float(q), 2), colour=h, at=at(q)) for q, h in zip(x, hexa)], ticks=T, css=css, words=f'Colour scale {words}.',
                    html=f'<span class="tfp-scale" aria-hidden="true"><i style="background:{css}"></i>' + ''.join(f'<b style="left:{t["at"]:g}%">{t["text"]}</b>' for t in T) + f'<u>{unit}</u></span>')
    v = View(**WORLD, W=2400); names = {'2026278N12269': 'Simon', '2026284N08272': 'Trudy', '2026288N10161': 'Champi'}; o['_storms'] = []
    for r in routes():
        q = r['points']; x, y = v.xy([p['lat'] for p in q], [p['lon'] for p in q]); o['_storms'].append(dict(id=r['id'], name=names.get(r['id']), hours=[p['hour'] for p in q], lat=[p['lat'] for p in q], lon=[p['lon'] for p in q], pressure_hpa=[p['pressure_hpa'] for p in q], left=[round(100 * float(a) / v.W, 2) for a in x], top=[round(100 * float(a) / v.H, 2) for a in y]))
    o['_limit'] = {'about': 'the storm of limit-fc and limit-true (Lowell, 10 September 2026, 00 UTC): strongest 10 m wind and lowest pressure of the 0.5 degree grids within 5 degrees of its official position', **{n: near(r) for n, r in (('forecast', 'sep'), ('analysis', 'came'))}}
    kit('scales.json', json.dumps(o, indent=1, ensure_ascii=False))


def read_back(name, box, kind, A, top=90., first=0., dg=.5, above=None):
    """values read out of a finished picture through its colour scale, against the grid of the forecast (plain linear interpolation, not the code that drew it)"""
    im = np.asarray(Image.open(OUT + name + '.webp').convert('RGB'), 'f4'); H, W = im.shape[:2]; v = View(**box, W=W); assert v.H == H, (name, H, v.H); x, c = TAB[kind]; t = np.linspace(x[0], x[-1], 3000); tree = cKDTree(paint(kind, t)); n = max(2, W // 480)
    I, J = [q.ravel() for q in np.mgrid[n:H - n:n, n:W - n:n]]; B = np.concatenate([A, A[:, :3]], 1); src = lambda dx=0., dy=0.: map_coordinates(B, [(top - v.lat[I] + dy / v.k) / dg, ((v.lon[J] + dx / v.k - first) % 360) / dg], order=1, mode='nearest')
    d, q = tree.query(im[I, J]); val = t[q]; s = src(); ok = (d < 7) & (coast(v)[0][I, J] < .02 if kind not in ('temp', 'slp') else True) & (s > x[0]) & (s < x[-1])
    if above is not None: ok &= s > above
    e = np.abs(val - s)[ok]; f = lambda dx, dy: float(np.mean(np.minimum(np.abs(val - src(dx, dy))[ok], 3 * np.median(e) + .1))); shift = []
    for ax in (0, 1):
        g = [f(*(k, 0) if ax == 0 else (0, k)) for k in (-3, 0, 3)]; shift.append(round(1.5 * (g[0] - g[2]) / (g[0] - 2 * g[1] + g[2]), 2))      # the shift that would fit best, in pixels
    return dict(size=[W, H], kB=round(os.path.getsize(OUT + name + '.webp') / 1000), unit=KEYS[kind][0], points=int(ok.sum()), median_off=round(float(np.median(e)), 2), off_95=round(float(np.percentile(e, 95)), 2), best_shift_px=shift)


def band(name, W, h, c):
    """what the page shows of a picture that fills a box of W x h pixels: object-fit:cover, object-position 50% c"""
    im = Image.open(OUT + name + '.webp').convert('L'); z = im.width / W; y = c * (im.height - h * z); return np.asarray(im.resize((W, h), Image.LANCZOS, (0, y, im.width, y + h * z)), 'f4')


def check():
    """reads the finished pictures back: values, place on the map, the points of the routes, and whether each strip lies on its map"""
    o = {}; F = lambda run, i: get(run, 'fields', 11)[i]; R = lambda key, i=None: (lambda a: a if i is None else a[i] * 100)(get('sep', key, 11)); wind = lambda r: np.hypot(*surface(r)[1:3]); jet = np.hypot(F('oct', 8), F('oct', 9))
    for tag in ('', '-1000'):
        for n, k, A, kw in (('jet', 'jet', jet, dict(first=40, dg=2.5)), ('wind', 'wind', wind('oct'), {}), ('temp', 'temp', surface('oct')[3], {}), ('slp', 'slp', surface('oct')[0], {}), ('moist', 'moist', F('oct', 19), dict(first=40, dg=2.5))): o[f'world-{n}{tag}'] = read_back(f'world-{n}{tag}', WORLD, k, A, **kw)
        o['world-rain' + tag] = read_back('world-rain' + tag, BELT, 'rain', get('oct', 'rain_expected', 11), 59.75, .25, above=1.)
    for tag, box, wet in (('', PAIR, RAIN), ('-phone', PHONE, RAINPHONE)):
        for run, end in (('sep', 'fc'), ('came', 'true')):
            for n, A in (('slp', surface(run)[0]), ('wind', wind(run)), ('temp', surface(run)[3])): o[f'pair-{n}-{end}{tag}'] = read_back(f'pair-{n}-{end}{tag}', box, n, A)
        o['pair-rain' + tag] = read_back('pair-rain' + tag, wet, 'rain', R('rain_expected'), 59.75, .25, above=1.); o['pair-chance' + tag] = read_back('pair-chance' + tag, wet, 'chance', R('rain_chance', 1), 59.75, .25, above=10.)
    L = dict(l0=LOWELL[1] - 9, l1=LOWELL[1] + 9, b0=LOWELL[0] - 8.5, b1=LOWELL[0] + 9.5)
    for run, end in (('sep', 'fc'), ('came', 'true')): o['limit-' + end] = {**read_back('limit-' + end, L, 'wind', wind(run)), **near(run)}
    for tag, W in (('', 2400), ('-1000', 1000)):                                    # the white markers stand where the forecast says
        im = np.asarray(Image.open(OUT + f'world-cyclones{tag}.webp').convert('RGB'), 'f4').min(-1); v = View(**WORLD, W=W); off = []
        for r in routes():
            for q in r['points']: x, y = [float(z) - .5 for z in v.xy(q['lat'], q['lon'])]; off.append(float(map_coordinates(im, [[y], [x]], order=1)[0]))
        o['world-cyclones' + tag] = dict(size=[im.shape[1], im.shape[0]], kB=round(os.path.getsize(OUT + f'world-cyclones{tag}.webp') / 1000), markers=len(off), white_at_their_place=sum(q > 200 for q in off))      # one lies under the start square of another storm
    page = {k: float(c) for c, k in re.findall(r'--c:([\d.]+)%[^>]*>\s*<img [^>]*data-map="world-(\w+)"', open(SITE + 'trackformer.html', encoding='utf8').read())}
    for k, c in CLOSED.items():                                                     # strip and map as the page shows them, on a computer and on a phone, where the cyclones are twice as wide as the screen
        assert page.get(k, round(100 * c)) == round(100 * c), f'{k}: --c is {page[k]:g}% in the page and {c} in CLOSED'
        for on, W, h, a, b in (('computer', 1440, 77, '', ''), ('phone', 780, 64, '', '') if k == 'cyclones' else ('phone', 390, 64, '-phone', '-1000')):
            A, B = band(f'strip-{k}{a}', W, h, c), band(f'world-{k}{b}', W, h, c); e = {(x, y): float(np.abs(A - np.roll(B, (y, x), (0, 1)))[1:-1, 1:-1].mean()) for x in (-1, 0, 1) for y in (-1, 0, 1)}
            assert min(e, key=e.get) == (0, 0), (k, on, e); o[f'strip-{k}, {on}'] = f'lies on its map, mean difference {e[0, 0]:.1f} of 255'
    print('\n'.join(f'   {k}: {v}' for k, v in o.items()))


if __name__ == '__main__':
    os.makedirs(OUT, exist_ok=True)
    for f in sys.argv[1:] or ['world', 'strips', 'pairs', 'rain', 'limit', 'check', 'storms', 'scales']: t = time.time(); print('==', f, flush=True); globals()[f](); print('   ', round(time.time() - t, 1), 's', flush=True)
