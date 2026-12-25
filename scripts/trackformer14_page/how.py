#!/usr/bin/env python3
"""The six tilted maps of "How it works" on the TrackFormer page, drawn as lit reliefs: height and colour show the air pressure, a storm is a hollow.

Data (read only)   places from where.py. TrackFormer 1.4, issued 15 Oct 2026 00 UTC: RUNS/oct/oct15.npz; land and sea: RUNS/oct/f14.npz; coast: Natural Earth 1:10m
                   0  NOAA analysis at the issue time (surface0)          1  +120 h, left the 2.5 degree pressure (fields, first longitude 40 E), right the 0.5 degree pressure
                   2  the finished map of day five, flat; the page draws the route and its windows  3  day five without (pressure) and with the storm core (pressure_daily)
                   4  day five, wind at 10 m and temperature at 2 m        5  day five, expected rain in six hours and chance of 10 mm or more (rain_chance index 1)
Run                python3 scripts/trackformer14_page/how.py [0 1 2 3 4 5] [steps] [numbers] [wide|phone]      nothing = all pictures, about a minute and a half
Needs              numpy, scipy, contourpy, Pillow; the colour scales come from maps.py in this folder
Writes             assets/img/trackformer14/how-N.webp (1440 px) and how-N-phone.webp (1050 px, a steeper view, for screens under 1200 px);
                   how-3-before.webp (the hollow of map 3 before the core is put back); how-1-steps.webp (the 20 maps of step 1, +6 to +120 h, one below the other)
                   "numbers" prints the positions of the storm, of its route and of the windows as the page draws them, and the lowest pressures of the maps"""
import json, math, os, sys, time
sys.dont_write_bytecode = True
import numpy as np
from contourpy import contour_generator
from PIL import Image, ImageDraw
from scipy.ndimage import gaussian_filter as gf, map_coordinates as mc
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from maps import paint, KEYS, SITE                                                                                       # the colours of the whole page
from where import GEO, RUNS

OUT = os.path.join(os.environ.get('TF_OUT', SITE + 'assets/img/trackformer14'), ''); SS = int(os.environ.get('SS', 3)); PAL = {k: (lambda v, k=k: paint(k, v)) for k in KEYS}
RUN = np.load(RUNS + 'oct/oct15.npz'); LAND = np.load(RUNS + 'oct/f14.npz')['land'].astype('f4'); ENV = 1012.             # hPa: height zero
ROUTES = {r['id']: [(p['lat'], p['lon'], p['pressure_hpa']) for p in r['points']] for r in json.loads(str(RUN['routes_json']))}
CHAMPI, OTHER = ROUTES['2026288N10161'], ROUTES['2026285N16151']; SPLIT = 135.0                                        # the coarse and the fine half meet in the typhoon
_c = {}


def get(k, i=None):
    if (k, i) not in _c: a = RUN[k]; _c[k, i] = np.asarray(a if i is None else a[i], 'f4')
    return _c[k, i]


# ---- camera: level, with a shifted lens. Verticals stay vertical, and every map has the same outline --------------------------------------------------
class Cam:
    def __init__(s, lon, lat, W, H, base, near, xv, q, eye, px, rise): s.lon, s.lat, s.W, s.H, s.base, s.near, s.xv, s.q, s.eye, s.px, s.rise = lon, lat, W, H, base, near, xv, q, eye, px, rise; s.k = int(px * SS); s.deg = near / (lon[1] - lon[0])
    def xy(s, la, lo, z=0.):
        """picture position in CSS pixels of a place, z pixels above the plate"""
        t = (np.asarray(la, 'f8') - s.lat[0]) / (s.lat[1] - s.lat[0]); f = 1 / (1 + s.q * t); return s.xv + ((np.asarray(lo, 'f8') - s.lon[0]) * s.deg - s.xv) * f, s.base - s.eye * (1 - f) - z * f


WIDE = Cam((114, 168), (-3, 41), 720, 268, 229., 640., 1219., .16, 1330., 2, 2.0)
PHONE = Cam((114, 166), (-3, 41), 350, 208, 182., 312., 540., .20, 912., 3, 1.2)


# ---- fields on a fine grid -------------------------------------------------------------------------------------------------------------------------------
def calm(A, s=1.5):
    """sea-level pressure without the noise that mountains put into it and without the grain of the grid; storms keep their exact values"""
    g = lambda a, q: gf(a, q, mode=('nearest', 'wrap')); w = np.clip(gf(LAND, 2) * 1.6 - .3, 0, 1) * .9; B = A * (1 - w) + g(A, 2.2) * w; deep = g(np.clip((g(B, 9) - B - 2.5) / 2, 0, 1), 1.5); return B * deep + g(B, s) * (1 - deep)


def fine(A, cam, n=8, order=3):
    """the piece of a global 0.5 degree grid under the camera, n times finer: (latitudes from the south, longitudes, values)"""
    la = np.arange(cam.lat[0] - 1, cam.lat[1] + 1.001, .5 / n); lo = np.arange(cam.lon[0] - 1, cam.lon[1] + 1.001, .5 / n); B = np.concatenate([A[:, -6:], A, A[:, :6]], 1).astype('f8')
    return la, lo, mc(B, np.meshgrid((90 - la) / .5, (lo % 360) / .5 + 6, indexing='ij'), order=order, mode='nearest').astype('f4')


def look(G): la, lo, Z = G; return lambda a, b: mc(Z, [(np.asarray(a) - la[0]) / (la[1] - la[0]), (np.asarray(b) - lo[0]) / (lo[1] - lo[0])], order=1, mode='nearest')
def cell(a, b): return np.clip(np.round((90 - np.nan_to_num(a)) / 2.5), 0, 72).astype(int), np.round(((np.nan_to_num(b, nan=120.) - 40) % 360) / 2.5).astype(int) % 144
def nodes(q): n = np.zeros((361, 720), 'f4'); n[61:300] = .25 * (q[:-1] + q[1:] + np.roll(q[:-1], 1, 1) + np.roll(q[1:], 1, 1)); return n   # rain cells (centres at .25) -> grid points


# ---- a plate: a relief seen by the camera -------------------------------------------------------------------------------------------------------------------
class Plate:
    def __init__(s, cam, height, south=None):
        """height(lat, lon) in CSS pixels. For every point of the picture the place that one sees there: LAT, LON (nan outside); south = cut everything south of it away"""
        s.cam, s.height, c, k = cam, height, cam, cam.k; s.w, s.h = c.W * k, c.H * k; t0 = 0 if south is None else (south - c.lat[0]) / (c.lat[1] - c.lat[0]); f = np.linspace(1 / (1 + c.q * t0), 1 / (1 + c.q), int(c.eye * (1 / (1 + c.q * t0) - 1 / (1 + c.q)) * k * 2.2)); N = len(f)
        t = (1 / f - 1) / c.q; X = (np.arange(s.w) + .5) / k; Y = np.empty((N, s.w), 'f4'); span = lambda a: c.lat[0] + a * (c.lat[1] - c.lat[0])
        for a in range(0, N, 300):
            g = f[a:a + 300, None]; lon = c.lon[0] + ((X[None] - c.xv) / g + c.xv) / c.deg; z = height(np.broadcast_to(span(t[a:a + 300, None]), lon.shape), lon); Y[a:a + 300] = np.where((lon >= c.lon[0]) & (lon <= c.lon[1]), (c.base - c.eye * (1 - g) - z * g) * k, np.inf)
        M = np.minimum.accumulate(Y, 0); T = np.full((s.h, s.w), np.nan, 'f4'); T0 = T.copy(); s.jump = np.zeros((s.h, s.w), bool); s.edge = np.full(s.w, np.nan, 'f4'); s.edgef = np.ones(s.w, 'f4'); y = np.arange(s.h) + .5
        for x in range(s.w):
            m = M[:, x]
            if not np.isfinite(m[-1]): continue
            i0 = int(np.argmax(np.isfinite(m))); s.edge[x], s.edgef[x] = Y[i0, x], f[i0]; i = np.searchsorted(-m, -y, 'left'); g = (i > i0) & (i < N); j = i[g]; a, b = Y[j - 1, x], Y[j, x]; big = a - b > .55 * k
            T[g, x] = np.where(big, t[j], t[j - 1] + np.clip((a - y[g]) / np.maximum(a - b, 1e-6), 0, 1) * (t[j] - t[j - 1])); T0[g, x] = t[j - 1]; s.jump[g, x] = big
        lon = lambda T: c.lon[0] + ((X[None] - c.xv) * (1 + c.q * T) + c.xv) / c.deg
        s.T, s.LAT, s.LON, s.LAT0, s.LON0, s.ok, s.F = T, span(T), lon(T), span(T0), lon(T0), np.isfinite(T), 1 / (1 + c.q * T)

    def at(s, G, order=1): la, lo, Z = G; o = np.zeros((s.h, s.w), 'f4'); o[s.ok] = mc(Z, [(s.LAT[s.ok] - la[0]) / (la[1] - la[0]), (s.LON[s.ok] - lo[0]) / (lo[1] - lo[0])], order=order, mode='nearest'); return o
    def far(s, la, lo): return np.nan_to_num(np.hypot(s.LAT - la, (s.LON - lo) * math.cos(math.radians(la))), nan=99.)

    def light(s, amount=.85, least=.55, sun=(-.45, .42, .79)):
        """how much light falls on the slope; 1 on level ground"""
        c = s.cam; la, lo = np.arange(c.lat[0] - .5, c.lat[1] + .5, 1 / 16), np.arange(c.lon[0] - .5, c.lon[1] + .5, 1 / 16); Z = s.height(*np.meshgrid(la, lo, indexing='ij')); gy, gx = np.gradient(Z, c.deg / 16); L = np.array(sun) / np.linalg.norm(sun)
        return np.maximum(1 + amount * (s.at((la, lo, ((-gx * L[0] - gy * L[1] + L[2]) / np.sqrt(gx * gx + gy * gy + 1) / L[2]).astype('f4'))) - 1), least)

    def lines(s, P, width=1., hide=True, dash=None):
        """lines on the relief, as a layer of alpha. P: arrays (lat, lon) or (lat, lon, height)"""
        c, k = s.cam, s.cam.k * 2; im = Image.new('L', (s.w * 2, s.h * 2), 0); d = ImageDraw.Draw(im)
        for a in P:
            a = np.asarray(a, 'f8')
            if len(a) < 2: continue
            z = a[:, 2] if a.shape[1] > 2 else s.height(a[:, 0], a[:, 1]); x, y = c.xy(a[:, 0], a[:, 1], z); see = (a[:, 0] >= c.lat[0]) & (a[:, 0] <= c.lat[1]) & (a[:, 1] >= c.lon[0]) & (a[:, 1] <= c.lon[1])
            if hide: T = s.T[np.clip((y * c.k).astype(int), 0, s.h - 1), np.clip((x * c.k).astype(int), 0, s.w - 1)]; see &= np.isnan(T) | (T > (a[:, 0] - c.lat[0]) / (c.lat[1] - c.lat[0]) - .018)
            if dash: see &= (np.r_[0, np.cumsum(np.hypot(np.diff(x), np.diff(y)))] % sum(dash)) < dash[0]
            run = []
            for i in range(len(a)):
                if see[i]: run.append((float(x[i] * k), float(y[i] * k)))
                if not see[i] or i == len(a) - 1:
                    if len(run) > 1: d.line(run, fill=255, width=max(1, int(round(width * k))), joint='curve')
                    run = []
        return np.asarray(im.reduce(2), 'f4') / 255


def over(img, a, colour, strength=1.): a = np.nan_to_num(a * strength)[..., None]; return img * (1 - a) + np.asarray(colour, 'f4') * a


# ---- lines: coast, degrees, isobars ----------------------------------------------------------------------------------------------------------------------------
def rings():
    if 'rings' not in _c:
        _c['rings'] = []
        for g in (f['geometry'] for f in json.load(open(GEO))['features']):
            for p in (g['coordinates'] if g['type'] == 'MultiPolygon' else [g['coordinates']]):
                for n, r in enumerate(p): a = np.array(r, 'f8')[:, 1::-1]; _c['rings'].append((a, abs(float(np.sum(a[:-1, 1] * a[1:, 0] - a[1:, 1] * a[:-1, 0]) / 2)), n > 0))
    return _c['rings']


def coast(cam, least=.12):
    o = []
    for a, size, hole in rings():
        if size < (.6 if hole else least) or a[:, 1].max() < cam.lon[0] or a[:, 1].min() > cam.lon[1] or a[:, 0].max() < cam.lat[0] or a[:, 0].min() > cam.lat[1]: continue
        d = np.r_[0, np.cumsum(np.hypot(*np.diff(a, axis=0).T))]; q = np.linspace(0, d[-1], max(8, int(d[-1] * cam.deg / 1.1))); o.append(gf(np.stack([np.interp(q, d, a[:, 0]), np.interp(q, d, a[:, 1])], 1), (.9, 0), mode='wrap'))
    return o


def land(cam, n=20):
    la, lo = cam.lat[0] - 1, cam.lon[0] - 1; im = Image.new('L', (int((cam.lon[1] + 1 - lo) * n), int((cam.lat[1] + 1 - la) * n)), 0); d = ImageDraw.Draw(im)
    for a, size, hole in rings():
        if size >= (.6 if hole else .12): d.polygon([(float((x - lo) * n), float((y - la) * n)) for y, x in a], fill=0 if hole else 255)
    return la + (np.arange(im.height) + .5) / n, lo + (np.arange(im.width) + .5) / n, gf(np.asarray(im, 'f4') / 255, .8)


def degrees(cam, step=10):
    la, lo = np.arange(cam.lat[0], cam.lat[1] + 1e-6, .25), np.arange(cam.lon[0], cam.lon[1] + 1e-6, .25); r = lambda a: range(int(math.ceil(a[0] / step)) * step, int(a[1]) + 1, step)
    return [np.stack([la, np.full(len(la), m)], 1) for m in r(cam.lon)] + [np.stack([np.full(len(lo), p), lo], 1) for p in r(cam.lat)]


def isobars(G, storms, step=4):
    """lines every 4 hPa. Closed lines are left out when they are small or when they go round a storm"""
    la, lo, Z = G; o = []; g = contour_generator(x=lo, y=la, z=Z)
    for level in np.arange(math.ceil(Z.min() / step) * step, Z.max(), step):
        for p in g.lines(float(level)):
            x, y = p[:, 0], p[:, 1]
            if abs(x[0] - x[-1]) + abs(y[0] - y[-1]) < 1e-6:
                inside = lambda a, b: (((y[:-1] > a) != (y[1:] > a)) & (b < (x[1:] - x[:-1]) * (a - y[:-1]) / (y[1:] - y[:-1] + 1e-12) + x[:-1])).sum() % 2
                if abs(np.sum(x[:-1] * y[1:] - x[1:] * y[:-1]) / 2) * 12364 * math.cos(math.radians(y.mean())) < 7e5 or any(inside(q[0], q[1]) for q in storms): continue
            elif np.ptp(x) + np.ptp(y) < 6: continue
            o.append(p[:, ::-1])
    return o


# ---- finish: the edge of the plate, light that falls out of it, transparent ground -----------------------------------------------------------------------------
def finish(P, img, name, thick=9., glow=0., quality=84):
    c, k, h, w = P.cam, P.cam.k, P.h, P.w; thick *= c.W / 720 * (1 if c.W > 500 else 1.5); img = np.where(P.ok[..., None], np.clip(img * (1 - .2 * np.nan_to_num(P.T))[..., None], 0, 255), 0); y = np.arange(h)[:, None] + .5
    none = np.isnan(P.edge); e = np.where(none, 1e9, P.edge); d = thick * k * P.edgef; i = np.clip(np.nan_to_num(P.edge).astype(int) - int(2 * k), 0, h - 1); near = gf(np.nan_to_num(P.base)[i, np.arange(w)], (5 * k, 0)); d = np.where((P.ok.sum(0) < 4 * k) & (np.arange(w) > c.near * k), 1e-3, d); r = np.clip((y - e) / d, 0, 1); side = (y > e - .5) & (y < e + d) & ~P.ok & (d > 1)
    face = (near * .66 + np.array([28, 36, 62]))[None] * (1 - .74 * r[..., None]) + 255 * (.46 * np.exp(-r * d / k))[..., None]; face = np.where((np.arange(w) / k > c.near)[None, :, None], face * .6, face); img = np.where(side[..., None], np.clip(face, 0, 255), img); al = np.where(side, 1 - .25 * r, P.ok)
    WW, HH = int(c.W * c.px), int(c.H * c.px); small = lambda a: a.reshape(HH, SS, WW, SS, -1).mean((1, 3)); pm, a = small(img * al[..., None]), small(al.astype('f4')[..., None])[..., 0]
    q = lambda v: v.reshape(WW, SS, -1).mean(1); low = q(np.where(none, 0, e + d))[:, 0] / k; x = (np.arange(WW) + .5) / c.px; yy = (np.arange(HH)[:, None] + .5) / c.px; fall = np.exp(-np.maximum(yy - low, 0) / 9.) * (yy > low - 1) * np.clip(x / 40, 0, 1) * np.clip((c.near + 24 - x) / 60, 0, 1) * (low > 1) * .42
    fall = gf(fall, c.px) * (1 - a); pm = pm + (gf(q(near), (12 * c.px, 0)) * 1.5 + 18)[None] * fall[..., None]; a = a + fall
    if glow: b = gf(np.clip(pm - 110, 0, 255), (6 * c.px, 6 * c.px, 0)) * glow; pm = pm + b; a = np.maximum(a, np.clip(b.max(-1) / 255, 0, 1))
    o = np.dstack([np.clip(pm / np.maximum(a, 1e-3)[..., None], 0, 255), np.clip(a, 0, 1) * 255]).round().astype('u1'); o[o[..., 3] < 2] = 0
    if name is None: return o
    f = f'{OUT}{name}{"" if c.W > 500 else "-phone"}.webp'; Image.fromarray(o, 'RGBA').save(f, quality=quality, method=6, alpha_quality=82); print(os.path.basename(f), o.shape[1], 'x', o.shape[0], os.path.getsize(f) // 1000, 'kB', flush=True)


# ---- the six maps --------------------------------------------------------------------------------------------------------------------------------------------------
GAIN = 1.62
def lit(c, g): return c * np.minimum(g, 246 / np.maximum(c.max(-1), 1))[..., None]                                         # more light, but never another hue: the colour scale stays true
def deep(v): return 1 + .5 * np.clip((1004 - v) / 24, 0, 1) ** .7                                                          # a little more light in the hollow of a storm
def spot(P, la, lo): return 1 + .16 * np.exp(-(P.far(la, lo) / 14) ** 2)                                                   # and around the typhoon
def dress(P, img, tone=.62, colour=(208, 224, 250)): P.base = img; return over(over(img, P.lines(degrees(P.cam), .6), (200, 215, 245), .10), P.lines(coast(P.cam), .8), colour, tone)
def pressure(P, v, L, at): return lit(PAL['slp'](v), P.light() * deep(v) * spot(P, *at[:2]) * GAIN) + L[..., None] * np.array([15, 19, 28])
def meridian(P, lon, width=1.4): s = np.arange(P.cam.lat[0], P.cam.lat[1], .04); return P.lines([np.stack([s, np.full(len(s), lon)], 1)], width)


def plain(cam, A, name, at, others):
    G = fine(calm(A), cam); P = Plate(cam, look((G[0], G[1], (G[2] - ENV) * cam.rise))); v = P.at(G); img = pressure(P, v, P.at(land(cam)), at); finish(P, over(dress(P, img), P.lines(isobars(G, [at] + others), 1.), (150, 205, 245), .5), name)


def halves(cam, k, name, at):
    """step 1: the 2.5 degree cells west of the split, the 0.5 degree map east of it"""
    C = get('fields', k)[0]; G = fine(calm(get('pressure', k)), cam); fh = look((G[0], G[1], (G[2] - ENV) * cam.rise)); P = Plate(cam, lambda a, b: np.where(b < SPLIT, (C[cell(a, b)] - ENV) * cam.rise, fh(a, b)))
    west = P.ok & (P.LON < SPLIT); i, j = cell(P.LAT, P.LON); i0, _ = cell(P.LAT0, P.LON0); v = np.where(west, C[i, j], P.at(G)); cut = P.jump & west & (P.LON0 >= SPLIT); wall = P.jump & west; sh = np.where(west, 1., P.light()); sh = np.where(wall, np.where(i0 != i, .60, .42), sh); sh = np.where(cut, 1.15, sh)
    img = lit(PAL['slp'](v), sh * deep(v) * spot(P, *at) * GAIN) + P.at(land(cam))[..., None] * np.array([15, 19, 28]); rim = lambda q: .5 - np.abs(q - np.round(q)); c = cam; dx = rim((P.LON - 40) / 2.5) * 2.5 * c.deg * P.F; dy = rim((90 - P.LAT) / 2.5) * 2.5 * c.eye * c.q * P.F ** 2 / (c.lat[1] - c.lat[0])
    img = over(img, np.clip(.9 - np.minimum(dx, dy) * 1.6, 0, 1) * (west & ~wall), (200, 222, 255), .26); img = dress(P, img); iso = [p[p[:, 1] > SPLIT] for p in isobars(G, [CHAMPI[-1], OTHER[-1], at])]; img = over(img, P.lines(iso, 1.), (150, 205, 245), .5)
    return finish(P, over(img, meridian(P, SPLIT + .04), (240, 245, 255), .92), name)


def steps(cam):
    """the 20 maps of step 1, +6 ... +120 h, one below the other: how-1-steps.webp"""
    global SS; keep, SS = SS, 2                                       # twice as fine is enough for pictures in motion
    c = Cam(cam.lon, cam.lat, cam.W, cam.H, cam.base, cam.near, cam.xv, cam.q, cam.eye, 1 if cam.W > 500 else 1.5, cam.rise); way = [np.interp((k + 1) / 4, range(6), [q[i] for q in CHAMPI]) for k in range(20) for i in (0, 1)]; film = np.concatenate([halves(c, k, None, (way[2 * k], way[2 * k + 1])) for k in range(20)])
    f = f'{OUT}how-1-steps{"" if cam.W > 500 else "-phone"}.webp'; Image.fromarray(film, 'RGBA').save(f, quality=56, method=6, alpha_quality=80); print(os.path.basename(f), film.shape[1], 'x', film.shape[0], os.path.getsize(f) // 1000, 'kB'); SS = keep


def step0(cam): plain(cam, get('surface0', 0), 'how-0', CHAMPI[0], [OTHER[0]])
def step1(cam): halves(cam, 19, 'how-1', CHAMPI[5][:2])


def step2(cam):
    G = fine(calm(get('pressure_daily', 4)), cam); P = Plate(cam, lambda a, b: np.zeros(np.shape(b))); v = P.at(G); img = lit(PAL['slp'](v), deep(v) * GAIN) + P.at(land(cam))[..., None] * np.array([18, 23, 33]); finish(P, over(dress(P, img, .7), P.lines(isobars(G, [CHAMPI[5], OTHER[5]]), 1.), (150, 205, 245), .45), 'how-2')


def funnel(cam, finished=True):
    """day five, cut open through the typhoon: the ground in front of the hollow is glass, so that one sees it to the bottom. White line: pressure along 16 N"""
    after, before = fine(calm(get('pressure_daily', 4)), cam), fine(calm(get('pressure', 19)), cam); G = after if finished else before; h = look((G[0], G[1], (G[2] - ENV) * cam.rise)); la, lo = 16., 135.; P = Plate(cam, h); v = P.at(G); img = pressure(P, v, P.at(land(cam)), (la, lo))
    d = P.far(la, lo); img = over(dress(P, img), P.lines(isobars(after, [CHAMPI[5], OTHER[5]]), 1.) * np.clip((d - 12) / 4, 0, 1), (150, 205, 245), .5); R = 10.; s, q = np.arange(-R, R + .01, .08), np.arange(-R, R + .01, 1.25)
    net = [np.stack([la + s, np.full(len(s), lo + a)], 1) for a in q] + [np.stack([np.full(len(s), la + a), lo + s], 1) for a in q]; img = over(img, P.lines(net, .75) * np.clip(1 - d / R, 0, 1) ** .9, (214, 208, 255), .62)
    H = Plate(cam, h, south=la); hid = H.ok & P.ok & (P.LAT < la); hv = H.at(G); glass = np.clip((1010.5 - hv) / 9, 0, 1) * hid * .86; far = [np.stack([la + s[s >= 0], np.full((s >= 0).sum(), lo + a)], 1) for a in q] + [np.stack([np.full(len(s), la + a), lo + s], 1) for a in q if a > 0]
    wall = over(lit(PAL['slp'](hv), H.light(.6, .75) * deep(hv) * GAIN), H.lines(far, .75), (225, 215, 255), .5); img = img * (1 - glass[..., None]) + wall * glass[..., None]
    b = np.arange(lo - 8.5, lo + 8.5, .03); near = b[np.abs(b - lo) < 1.7]; cut = lambda A, x: np.stack([np.full(len(x), la), x, (look(A)(np.full(len(x), la), x) - ENV) * cam.rise], 1)
    if finished:                                                      # the piece that is put back: between the two curves
        X, Y = np.arange(P.w) / cam.k, (np.arange(P.h)[:, None] + .5) / cam.k; u, w = [cam.xy(*cut(A, near).T) for A in (before, after)]; piece = (Y > np.interp(X, *u)) & (Y < np.interp(X, *w)) & (X > u[0][0]) & (X < u[0][-1]); img = over(img, piece.astype('f4'), (236, 214, 255), .82)
    img = over(img, P.lines([cut(G, b)], 1.7, hide=False), (255, 255, 255), .95)
    if finished: img = over(img, P.lines([cut(before, near)], 1.5, hide=False, dash=(3.4, 2.4)), (255, 214, 120), .98)
    return P, img


CUT = {720: (268, 160, 358, 232), 350: (132, 112, 190, 162)}                                                                # the part of map 3 that changes, in units
def step3(cam):
    finish(*funnel(cam), 'how-3', glow=.12); o = finish(*funnel(cam, False), None, glow=.12); x0, y0, x1, y1 = [q * cam.px for q in CUT[cam.W]]; o = o[y0:y1, x0:x1].astype('f4'); h, w = o.shape[:2]; e = np.minimum(np.minimum(np.arange(w), np.arange(w)[::-1])[None], np.minimum(np.arange(h), 99)[:, None]) / (7. * cam.px); o[..., 3] *= np.clip(e, 0, 1)
    f = f'{OUT}how-3-before{"" if cam.W > 500 else "-phone"}.webp'; Image.fromarray(o.astype('u1'), 'RGBA').save(f, quality=84, method=6); print(os.path.basename(f), w, 'x', h, os.path.getsize(f) // 1000, 'kB')


def streaks(P, U, V, n=24000, steps=230, seed=4):
    """fine lines along the wind, brighter at the head and where it blows harder; faded close to the centre of the storm"""
    c, q = P.cam, 22; a0, b0 = c.lat[0], c.lon[0]; H, W = int((c.lat[1] - a0) * q), int((c.lon[1] - b0) * q); lay = np.zeros((H, W), 'f4'); r = np.random.default_rng(seed); x, y = r.uniform(b0, c.lon[1], n), r.uniform(a0, c.lat[1], n); u_, v_ = look(fine(U, c, 4, 1)), look(fine(V, c, 4, 1))
    for i in range(steps):
        u, v = u_(y, x), v_(y, x); o = (x > b0) & (x < c.lon[1] - 1e-3) & (y > a0) & (y < c.lat[1] - 1e-3); np.add.at(lay, (((y - a0) * q).astype(int)[o], ((x - b0) * q).astype(int)[o]), (np.clip(np.hypot(u, v) / 14, .1, 1.3) * ((i + 1) / steps) ** 1.6 * .078)[o]); x, y = x + u * .0032 / np.cos(np.radians(y)), y + v * .0032
    return P.at((a0 + (np.arange(H) + .5) / q, b0 + (np.arange(W) + .5) / q, gf(np.minimum(lay, 1.2), .55))) * (1 - .85 * np.exp(-(P.far(16.1, 135.2) / 1.7) ** 2))


def relief(cam, part=1.): G = fine(calm(get('pressure_daily', 4)), cam); return Plate(cam, look((G[0], G[1], (G[2] - ENV) * cam.rise * part)))


WARM = float(os.environ.get('WARM', 27.))
def step4(cam):
    P = relief(cam, .45); U, V = get('wind', 19); T = get('temperature', 19) - 273.15; sp = np.hypot(P.at(fine(U, cam, order=1)), P.at(fine(V, cam, order=1))); L = P.at(land(cam))[..., None]; wind = PAL['wind'](sp) * 1.22; wind = wind * (1 - .2 * L) + np.array([13, 16, 23]) * L + (streaks(P, U, V) * .64)[..., None] * np.array([190, 215, 235])
    north = P.LAT >= WARM; img = np.where(north[..., None], PAL['temp'](P.at(fine(gf(T, .6), cam))) * 1.08, wind) * P.light(.8, .8)[..., None]; s = np.arange(cam.lon[0], cam.lon[1], .05); img = dress(P, img); finish(P, over(img, P.lines([np.stack([np.full(len(s), WARM), s], 1)], 1.4), (240, 245, 255), .92), 'how-4', glow=.08)


RSPLIT = float(os.environ.get('RSPLIT', 136.9))
def step5(cam):
    P = relief(cam, .18); R, C = P.at(fine(nodes(get('rain_expected', 19)), cam)), P.at(fine(nodes(get('rain_chance', 19)[1]) * 100, cam)); L = P.at(land(cam))[..., None]; g = lambda k, v, full: PAL[k](np.maximum(v, 0)) + L * np.array([24, 29, 42]) * np.clip(1 - v / full, 0, 1)[..., None] + np.array([5, 8, 16])
    img = np.where((P.LON < RSPLIT)[..., None], g('rain', R, 5), g('chance', C, 20)) * P.light(.8, .8)[..., None] * 1.08; finish(P, over(dress(P, img, .5), meridian(P, RSPLIT), (240, 245, 255), .92), 'how-5', glow=.22)


def low(A, la, lo, r=2.2):
    """the lowest pressure near a place, between the grid points: (hPa, lat, lon)"""
    a, b = np.arange(la - r, la + r, .05), np.arange(lo - r, lo + r, .05); Z = mc(A.astype('f8'), np.meshgrid((90 - a) * 2, b * 2, indexing='ij'), order=3); i, j = np.unravel_index(Z.argmin(), Z.shape); return float(Z[i, j]), float(a[i]), float(b[j])


def numbers(cam):
    """positions for the page, in the units of its drawings (picture = 720 x 268 or 350 x 208)"""
    f = lambda p: f'{float(p[0]):.1f},{float(p[1]):.1f}'; relief_ = lambda A, part=1.: (lambda G: (lambda h: lambda a, b: h(np.atleast_1d(a), np.atleast_1d(b)).reshape(np.shape(a)))(look((G[0], G[1], (G[2] - ENV) * cam.rise * part))))(fine(calm(A), cam)); h0, h1, h3 = relief_(get('surface0', 0)), relief_(get('pressure', 19)), relief_(get('pressure_daily', 4))
    print('---', cam.W, 'x', cam.H); a, b, p = CHAMPI[0]; print('now, map 0   ', f(cam.xy(a, b, h0(a, b))), ' flat', f(cam.xy(a, b)))
    way = [low(get('pressure', k), np.interp((k + 1) / 4, range(6), [q[0] for q in CHAMPI]), np.interp((k + 1) / 4, range(6), [q[1] for q in CHAMPI])) for k in range(20)]; print('low of the maps, +6 ... +120 h:', ' '.join(f(cam.xy(q[1], q[2])) for q in way), '| hPa', [round(q[0], 1) for q in way])
    print('route, map 2 ', ' '.join(f(cam.xy(q[0], q[1])) for q in CHAMPI)); m = low(get('pressure_daily', 4), 16.3, 135.4); n = way[-1]; print('low day five ', m, 'without the core', n, '| x', round(float(cam.xy(m[1], m[2])[0]), 1), '| tip of map 3', f(cam.xy(m[1], m[2], h3(m[1], m[2]))), '| without', f(cam.xy(n[1], n[2], h1(n[1], n[2]))), '| level', f(cam.xy(m[1], m[2])))
    w = 64 / 4                                                        # the route network looks at 64 x 64 degrees around the storm; that is wider than the map, so the page draws the window at half size
    for k, (la, lo, _) in enumerate(CHAMPI[:5]): print(f'window of day {k + 1}', ' '.join(f(cam.xy(x, y)) for x, y in ((la - w, lo - w), (la - w, lo + w), (la + w, lo + w), (la + w, lo - w))))
    for name, H in (('1', lambda a, b: np.where(b < SPLIT, (get('fields', 19)[0][cell(a, b)] - ENV) * cam.rise, h1(a, b))), ('3', h3), ('4', relief_(get('pressure_daily', 4), .45)), ('5', relief_(get('pressure_daily', 4), .18))):
        P = Plate(cam, H); x = int(float(cam.xy(m[1], m[2])[0]) * cam.k); g = P.LAT[:, x]; y = np.where(g < m[1])[0]; print('map', name, 'rim', round(y[0] / cam.k, 1), 'front edge', round(float(P.edge[x]) / cam.k, 1), 'top', round(np.where(P.ok[:, x])[0][0] / cam.k, 1))


if __name__ == '__main__':
    a = sys.argv[1:]; cams = [c for n, c in (('wide', WIDE), ('phone', PHONE)) if n in a or not {'wide', 'phone'} & set(a)]; what = [x for x in a if x not in ('wide', 'phone')] or [*'012345', 'steps']; t = time.time()
    for x in what:
        for c in cams: globals()[f'step{x}' if x.isdigit() else x](c)
    print(round(time.time() - t), 's')
