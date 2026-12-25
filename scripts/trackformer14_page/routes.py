"""Data and pictures of the map "And this is all of them: 526 forecasts" (trackformer.html).
From: the model's folder (MODEL of where.py): positions.npz = issue time and official positions (IBTrACS best tracks) of every test forecast; route-positions-1455.npy
      = the routes of the released TrackFormer 1.4 for them, as in all route scores of the page; IBTrACS tables for names and track numbers.
      Not route-positions-release.npy of the release folder: that file was written before the first-guess networks were part of the program.
      Coasts: Natural Earth 10 m land (GEO of where.py).
Makes: assets/data/trackformer14/routes526.json and, in assets/img/trackformer14/: routes-map*.webp (coasts only, under the canvas); routes-526*.webp (with all
       routes) and routes-ruler.svg (the marks of the ruler), which stand in for the canvas without JavaScript, without the data and on paper.
Run:  python3 scripts/trackformer14_page/routes.py            everything
      python3 scripts/trackformer14_page/routes.py page       prints what stands in the page itself: the numbers, and the paths of the small drawing (one typical forecast)
The canvas in the page draws the same routes itself; view, curve and line widths here must stay the same as in its script."""
import calendar, collections, csv, gzip, json, os, sys, time
import numpy as np
from PIL import Image, ImageDraw, ImageFilter
from where import MODEL, GEO

SITE = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))) + '/'
IMG = SITE + 'assets/img/trackformer14/'; DATA = SITE + 'assets/data/trackformer14/'
stamp = lambda s: calendar.timegm(time.strptime(s, '%Y-%m-%d %H:%M:%S')); DAY0 = stamp('2025-07-01 00:00:00'); COS = np.cos(np.radians(20))        # UTC; map: degrees keep their true shape at 20 degrees latitude
# lon0, lon1, lat0, lat1. Wide: the page shows 330 degrees of it around 192 E, in low windows up to all 400; the ends lie over Africa and Europe, so no storm is there twice. Phones: the world folded into two rows
VIEWS = {'': [(-8, 392, -54, 65)], '-phone': [(33, 201, -52, 56), (184, 352, 3.5, 64)]}
SEA, LAND, COAST, BLUE, WHITE = (6, 8, 15), (17, 21, 35), (138, 156, 200), (108, 156, 252), (244, 246, 252)

def km(a, b, c, d):
    """Distance on the globe between (lat a, lon b) and (lat c, lon d)"""
    p, q = np.radians(a), np.radians(c); h = np.sin((q - p) / 2) ** 2 + np.cos(p) * np.cos(q) * np.sin(np.radians(d - b) / 2) ** 2; return 12742 * np.arcsin(np.sqrt(np.clip(h, 0, 1)))

def cases():
    """All forecasts since 1 July 2025 whose storm has an official position on each of the next five days: name, sid = official track number, day = days after 1 July 2025,
    e = km off on days 1 to 5, real and fc = official and forecast [lat, lon] at 0, 24 ... 120 h"""
    P = np.load(MODEL + 'output/benchmark-14-on-582-typhoon-set-20261214/positions.npz'); R = np.load(MODEL + 'output/trackformer-1.4.55-core-free-start-20261222-v1/route-positions-1455.npy')
    la, lo, t = P['la'], P['lo'], P['t']; e = np.where(P['ok'][:, 1:], km(R[..., 0], R[..., 1], la[:, 1:], lo[:, 1:]), np.nan); use = np.nonzero(np.isfinite(e).all(1) & (t >= DAY0))[0]
    assert (t[use] % 86400 == 0).all(); at = {int(v): {} for v in t[use]}                                                      # all issued at 00 UTC; hour -> all storms of IBTrACS at that hour
    for f in ('ibtracs/ibtracs.ACTIVE.list.v04r01.csv', 'ibtracs_all/ibtracs.since1980.list.v04r01.csv'):
        with open(MODEL + 'data/' + f) as h:
            rows = csv.reader(h); head = next(rows); col = [head.index(k) for k in ('ISO_TIME', 'NAME', 'SID', 'LAT', 'LON')]
            for w in rows:
                hour, name, sid, y, x = (w[k] for k in col)
                if hour[:4] in ('2025', '2026') and stamp(hour) in at: at[stamp(hour)][sid] = name, float(y), float(x) % 360
    pt = lambda y, x: [round(float(y), 2), round(float(x) % 360, 2)]; C = []
    for i in use:
        d, name, sid = min((float(km(la[i, 0], lo[i, 0], y, x)), n, g) for g, (n, y, x) in at[int(t[i])].items()); assert d < 120
        C.append(dict(name=name, sid=sid, day=int(t[i] - DAY0) // 86400, e=e[i].tolist(), real=[pt(*p) for p in zip(la[i], lo[i])], fc=[pt(la[i, 0], lo[i, 0])] + [pt(*p) for p in R[i]]))
    return C

# ---- the numbers of the page, checked against the data
C = cases(); E = np.array([c['e'] for c in C]); MED = np.median(E, 0); FAR = (E > 1000).sum(0).tolist()
assert len(C) == 526 and [f'{v:.1f}' for v in MED] == ['70.8', '117.0', '176.2', '237.1', '349.4'] and FAR == [0, 1, 5, 18, 50]
assert (np.median(E.round(1), 0).round() == MED.round()).all() and (E.round(1) > 1000).sum(0).tolist() == FAR                   # the page gets tenths of a kilometre: enough for the same numbers

# ---- storms: the forecasts of one storm share its official positions, which are stored and drawn once
T = collections.defaultdict(dict); SAME = {'2026204N08267': '2026205N09261'}                                                    # Genevieve 2026 has two track numbers
for c in C:
    c['track'] = SAME.get(c['sid'], c['sid'])
    for k, p in enumerate(c['real']): assert T[c['track']].setdefault(c['day'] + k, p) == p
TR = {}                                                                                                                        # track -> number, name, first day, positions day by day
for g in sorted(T, key=lambda g: (min(T[g]), g)):
    d = sorted(T[g]); assert d == list(range(d[0], d[-1] + 1)); TR[g] = (len(TR), next(c['name'] for c in C if c['track'] == g), d[0], [T[g][i] for i in d])
assert len(TR) == 109

def curve(P, n=16):
    """Smooth line through the daily positions (centripetal Catmull-Rom, n pieces a day). P: [lat, lon]; back: x = lon, y = lat / cos 20"""
    P = np.array([[b, a / COS] for a, b in P]); Q = np.concatenate([[2 * P[0] - P[1]], P, [2 * P[-1] - P[-2]]]); out = []
    for i in range(1, len(Q) - 2):
        p = Q[i - 1:i + 3]; t = np.concatenate([[0], np.cumsum(np.maximum(np.hypot(*(p[1:] - p[:-1]).T) ** .5, 1e-4))])
        for u in np.arange(n) / n:
            s = t[1] + (t[2] - t[1]) * u; L = lambda a, b, ta, tb: ((tb - s) * a + (s - ta) * b) / (tb - ta)
            a = [L(p[j], p[j + 1], t[j], t[j + 1]) for j in range(3)]; b = [L(a[0], a[1], t[0], t[2]), L(a[1], a[2], t[1], t[3])]; out.append(L(b[0], b[1], t[1], t[2]))
    return np.array(out + [P[-1]])

def tenth(v):
    """1/10 km, so that the whole kilometres of the page come out right: 37.4999 must not become 37.5 and then 38"""
    q = int(round(v * 10)); return q - (q % 10 == 5 and v * 10 < q)
assert all(int(tenth(v) / 10 + .5) == int(v + .5) for v in E.ravel())

def data():
    h = lambda v: int(round(v * 100)); S = []
    for _, name, d0, P in TR.values():
        q = [h(v) for p in P for v in p]; S.append([name, d0, q[:2] + [q[i] - q[i - 2] for i in range(2, len(q))]])
    F = [[TR[c['track']][0], c['day'] - TR[c['track']][2]] + [tenth(v) for v in c['e']] + [h(c['fc'][k][j]) - h(c['real'][k][j]) for k in range(1, 6) for j in (0, 1)] for c in C]
    J = dict(about='TrackFormer 1.4: all 526 five-day test forecasts, issued at 00 UTC. storms: name, first day (days after 1 July 2025), official position once a day (lat, lon, then the change; 1/100 degree). '
                   'forecasts: storm, day of issue in that storm, distance from the official position on days 1 to 5 (1/10 km), forecast minus official position on days 1 to 5 (lat, lon; 1/100 degree).', storms=S, forecasts=F)
    os.makedirs(DATA, exist_ok=True); s = json.dumps(J, separators=(',', ':')); open(DATA + 'routes526.json', 'w').write(s); print('routes526.json', len(s) // 1000, 'kB,', len(gzip.compress(s.encode())) // 1000, 'kB gzipped,', len(S), 'tracks')

SS = 3; WORLD = json.load(open(GEO))
def view(v, W):
    """One map in SS-fold size: land, then a thin coast line. Pieces smaller than a few points are left out"""
    k = W * SS / (v[1] - v[0]); H = int(round((v[3] - v[2]) / COS * k / SS)); w, h = W * SS, H * SS; im = Image.new('RGB', (w, h), SEA); d = ImageDraw.Draw(im); ln = Image.new('L', (w, h)); dl = ImageDraw.Draw(ln)
    for f in WORLD['features']:
        g = f['geometry']
        for p in (g['coordinates'] if g['type'] == 'MultiPolygon' else [g['coordinates']]):
            for j, r in enumerate(p):
                a = np.array(r)[:, :2]
                if (np.ptp(a[:, 0]) + np.ptp(a[:, 1])) * k < 9 * SS: continue
                for sh in (0, 360):
                    x = (a[:, 0] + sh - v[0]) * k; y = (v[3] - a[:, 1]) / COS * k
                    if x.max() < 0 or x.min() > w or y.max() < 0 or y.min() > h: continue
                    keep = [0]
                    for i in range(1, len(x)):
                        if abs(x[i] - x[keep[-1]]) + abs(y[i] - y[keep[-1]]) > SS * .6: keep.append(i)
                    q = [(float(x[i]), float(y[i])) for i in keep]
                    if len(q) < 3: continue
                    d.polygon(q, fill=SEA if j else LAND); cut = [0] + [i for i in range(1, len(q)) if abs(a[keep[i], 1]) > 89.5 or abs(a[keep[i], 0]) > 179.99] + [len(q)]
                    for q0, q1 in zip(cut[:-1], cut[1:]):
                        if q1 - q0 > 1: dl.line(q[q0:q1], fill=255, width=SS, joint='curve')
    im.paste(Image.new('RGB', (w, h), COAST), (0, 0), ln.point(lambda q: int(q * .42))); return im, k
def width(k, css): return min(1.9, max(.8, .56 * (k / css) ** .5)) * css                                                       # line width for a scale of k points a degree
def stroke(A, xy, w, col, al, light=False):
    x0, y0 = np.maximum(np.floor(xy.min(0) - w - 2), 0).astype(int); x1, y1 = np.minimum(np.ceil(xy.max(0) + w + 2), (A.shape[1], A.shape[0])).astype(int)
    if x1 <= x0 or y1 <= y0: return
    m = Image.new('L', (x1 - x0, y1 - y0)); ImageDraw.Draw(m).line([(float(a - x0), float(b - y0)) for a, b in xy], fill=255, width=max(1, int(round(w))), joint='curve')
    a = (np.asarray(m, 'f4') * (al / 255))[..., None]; B = A[y0:y1, x0:x1]; B[:] = B + a * np.array(col, 'f4') if light else B * (1 - a) + a * np.array(col, 'f4')
def routes(im, v, k, css):
    """All 526 forecasts in blue, then the official tracks in white. css = points of the big picture for one CSS pixel"""
    A = np.asarray(im, 'f4').copy(); w = width(k, css); X = lambda P: (curve(P) - (v[0], 0)) * (k, -k) + (0, v[3] / COS * k); F = [X(c['fc']) for c in C]; G = np.zeros_like(A)
    for p in F: stroke(G, p, 7 * w, (70, 120, 235), .045, True)
    A += np.asarray(Image.fromarray(G.clip(0, 255).astype('u1')).filter(ImageFilter.GaussianBlur(4 * css)), 'f4')
    for p in F: stroke(A, p, 1.08 * w, BLUE, .8)
    for t in TR.values(): stroke(A, X(t[3]), w, WHITE, .88)
    return Image.fromarray(A.clip(0, 255).astype('u1'))
def fade(im, y, H):
    """The map runs out into the sea colour over the last 18 % of the whole picture (H high, this part begins at y), like the mask in the page; routes are drawn on top, whole"""
    a = 1 - np.clip(((np.arange(im.size[1]) / SS + y) / H - .82) / .18, 0, 1); A = np.asarray(im, 'f4'); return Image.fromarray((np.array(SEA, 'f4') + (A - SEA) * a[:, None, None]).round().astype('u1'))
def save(im, name, q): im.save(IMG + name, quality=q, method=6); print(name, im.size, os.path.getsize(IMG + name) // 1000, 'kB')
def pictures():
    for key, W, css, gap, sizes in (('', 3494, 2, 0, (3494, 1747)), ('-phone', 1170, 3, 24, (1170,))):
        P = [view(v, W) for v in VIEWS[key]]; H = sum(p.size[1] // SS for p, _ in P) + gap * (len(P) - 1); R = []; y = 0
        for (im, k), v in zip(P, VIEWS[key]): R.append(routes(fade(im, y, H), v, k, css * SS)); y += im.size[1] // SS + gap
        P = [im for im, _ in P]
        for part, name, q in ((P, 'routes-map', 86), (R, 'routes-526', 80)):
            o = Image.new('RGB', (W, H), SEA); y = 0
            for p in part: p = p.resize((W, p.size[1] // SS), Image.LANCZOS); o.paste(p, (0, y)); y += p.size[1] + gap
            for s in sizes: save(o if s == W else o.resize((s, round(H * s / W)), Image.LANCZOS), name + key + ('' if s == W else f'-{s}') + '.webp', q)

def page():
    """What stands in the page itself: the numbers with their places on the ruler, and the small drawing with one typical forecast, the middle one of all on day 5"""
    print(len(C), 'forecasts,', len(TR), 'storms; half closer than', MED.round().astype(int).tolist(), 'km, --d', (MED / 1000).round(4).tolist(), '; over 1,000 km on days 1 to 5:', FAR)
    c = sorted(C, key=lambda c: c['e'][4])[len(C) // 2 - 1]; f, r = curve(c['fc'], 6), curve(c['real'], 6); lo, hi = np.concatenate([f, r]).min(0), np.concatenate([f, r]).max(0); s = 104 / (hi[1] - lo[1])
    xy = lambda P: np.round((P - lo) * (s, -s) + (0, (hi - lo)[1] * s), 1).tolist(); path = lambda P: 'M' + 'L'.join(f'{x:g} {y:g}' for x, y in xy(P))
    print('one typical forecast:', c['name'], time.strftime('%d %b %Y', time.gmtime(DAY0 + 86400 * c['day'])), np.round(c['e'], 1).tolist(), 'km, size', ((hi - lo) * s).round(1).tolist()); print('forecast', path(f)); print('official', path(r)); print('days', xy(f)[::6], xy(r)[::6])

def ruler():
    """For readers without JavaScript: one upright line for every forecast that is 1,000 km off or less on day five; blue on a tinted ground = the closer half"""
    e = np.sort(E[:, 4]); m = MED[4]; p = lambda v, c: f'<path vector-effect="non-scaling-stroke" stroke="{c}" d="{"".join(f"M{x:.4g} 4v38" for x in v)}"/>'
    s = f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 46" width="1000" height="46" preserveAspectRatio="none"><path fill="#5a8ff5" fill-opacity=".13" d="M0 0h{m:.4g}v46H0z"/>'
    s += p(e[e <= m], '#7aa6ff" stroke-opacity=".62') + p(e[(e > m) & (e <= 1000)], '#a8adc0" stroke-opacity=".5') + '</svg>'
    open(IMG + 'routes-ruler.svg', 'w').write(s); print('routes-ruler.svg', len(s), 'bytes,', (e <= 1000).sum(), 'marks,', (e <= m).sum(), 'of them blue')

if __name__ == '__main__':
    if 'page' in sys.argv: page()
    else: data(); ruler(); pictures()
