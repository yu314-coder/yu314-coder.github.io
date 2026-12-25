"""The Results section of trackformer.html: every graph, table and number in it comes from the model folder's benchmark files.

    TF_MODEL=<model folder> TF_WORK=<work folder> python3 collect.py                 # writes wp.json, starts.json and heights.json into the work folder
    TF_MODEL=<model folder> TF_WORK=<work folder> python3 gen_figs.py                # writes the section, its styles and its script into trackformer.html
    TF_MODEL=<model folder> TF_WORK=<work folder> python3 gen_figs.py --parts DIR    # writes DIR/results.html, results.css and results.js instead

In trackformer.html it replaces three marked places: the html between "<!-- Results -->" and "<!-- Use and limits -->", the styles between
"/* results.css: start */" and "/* results.css: end */", the script between "/* results.js: start */" and "/* results.js: end */".
Styles and script are results.css and results.js in this folder.  Statements in the text are asserted against the data, so the script stops
when a new benchmark no longer supports a sentence.

How a graph is built: the lines are an SVG that stretches with the page, all words and numbers are HTML on top of it.  So one graph fits every
width and its text never shrinks.  Colours: TrackFormer #5a8ff5, GFS #e8753f, DeepMind #d6a4f3
(a light lilac, because a violet is hard to tell from the blue for red- and green-blind readers).  Every model also has its own mark:
a round dot, a square, a diamond.
"""
import html, json, math, os, re, sys
from pathlib import Path

R = os.environ["TF_MODEL"] + "/output/"; B = R + "benchmark-1.4-four-models-20261223/"
rd = lambda p: json.load(open(p))
S = rd(B + "summary.json"); RW = rd(B + "routes_wp.json")["four"]; RO = rd(B + "routes.json"); REG = rd(R + "tab14-three-models-20261222/routes.json")["regions"]
BELT = rd(R + "trackformer-1.4-release-20261223/scores.json")["Six-hour rain, 60°N–60°S"]; WP = rd(os.environ["TF_WORK"] + "/wp.json"); STARTS = rd(os.environ["TF_WORK"] + "/starts.json"); HIGH = rd(os.environ["TF_WORK"] + "/heights.json"); LEFT = WP["left"]
M = ("1.4", "GFS", "DeepMind"); M2 = ("1.4", "GFS"); CLS = {"1.4": "14", "GFS": "g", "DeepMind": "m", "obs": "o"}
LONG = {"1.4": "TrackFormer 1.4", "GFS": "NOAA GFS", "DeepMind": "Google DeepMind", "obs": "Observed"}; SHORT = {"1.4": "TrackFormer", "GFS": "GFS", "DeepMind": "DeepMind", "obs": "Observed"}
H20 = list(range(6, 121, 6)); D5 = [24, 48, 72, 96, 120]; DAY = [3, 7, 11, 15, 19]; mean = lambda v: sum(v) / len(v); avg = lambda v: {m: mean(v[m]) for m in v if m != "obs"}; esc = html.escape
LIVE = "https://trackformer-weather-lab.euler-yu.workers.dev"; HERE = Path(__file__).resolve().parent


def num(v, d): return f"{v:,.{d}f}"


def ticks(top, most):                                                      # a few clean steps from zero that stay under the top of the graph
    e = 10 ** math.floor(math.log10(top))
    for k in (.2, .3, .25, .5, 1, 2, 2.5, 5):
        n = math.floor(top / (k * e) + 1e-9)
        if n <= most: return [i * k * e for i in range(n + 1)]


def best(v, m, d=0): return ' class="best"' if m in v and num(v[m], d) == num(min(v.values()), d) else ""      # the smallest as shown; two that look the same are both the best


def tick(v, step): return f"{v:,.0f}" if step >= 1 and step == int(step) else f"{v:.2f}".rstrip("0").rstrip(".") if step < .1 or abs(step * 10 - round(step * 10)) > 1e-9 else f"{v:.1f}"


# ---------- the numbers
route = {m: RW["per_storm"][m] for m in M}; per_fc = {m: RW["per_forecast"][m] for m in M}; wpm = WP["model"]; vs = RW["vs"]
assert (WP["forecasts"], WP["storms"]) == (RW["forecasts"], RW["storms"]); NF, NS = RW["forecasts"], RW["storms"]
in_wp = lambda r: r["lat"] > 0 and 100 <= r["lon"] <= 180; PC = {m: [] for m in M}; PN = []
for d in range(1, 6):                                                      # central pressure against the agencies: same rule as the live score page (all four models have it)
    c = [r for r in RO if r["day"] == d and in_wp(r) and r["truth_p"] and all(r.get(m + " p") is not None and r[m + " p"] == r[m + " p"] for m in M + ("1.3",))]; PN.append(len(c))
    for m in M: PC[m].append(mean([abs(r[m + " p"] - r["truth_p"]) for r in c]))
RN = S["rain"]["0.5"]; NR = S["rain"]["dates"][0]; ND = S["dates"][0]; real = {**{m: m for m in M}, "1.4": "1.4 realistic"}      # TrackFormer has two rain maps: "1.4" is the expected rain, smooth; "1.4 realistic" has light and heavy rain as in nature
rmse = {m: RN[m]["rmse"] for m in M}; csi = {t: {m: RN[real[m]]["csi"][t] for m in M} for t in ("1", "5", "10", "25")}; wet = {**{m: RN[real[m]]["mean"] for m in M}, "obs": RN["observed_mean"]}
F = {k: {m: S["fields"][k]["rmse"][m] for m in M} for k in S["fields"] if k.startswith("mid") and "|globe|" in k}; g1 = lambda k: F["mid1|globe|" + k]; g2 = lambda k: F["mid2.5|globe|" + k]
G = REG["Whole globe"]; ocean = {m: mean([G[m][i] for i in DAY]) for m in M2}; al = avg(route); DR = {m: wpm[m]["direction"] for m in M}; SP = {m: wpm[m]["speed"] for m in M}
W10, T2 = g1("wind10"), g1("t2m"); md = {m: wpm[m]["median"][3] for m in M}; far = {m: wpm[m]["far24"] for m in M}; rng = {m: vs["per_storm|" + m]["all leads"] for m in M[1:]}
ON = [("Whole globe", "All oceans"), ("Eastern Pacific", "Eastern Pacific"), ("North Atlantic", "North Atlantic"), ("South Indian", "South Indian Ocean"), ("South Pacific", "South Pacific"), ("North Indian", "North Indian Ocean")]
GM = [("Sea-level pressure", "hPa", g1("slp_low"), 2), ("Wind at 10 m", "m/s", W10, 2), ("Temperature at 2 m", "K", T2, 2), ("Temperature at 2 m, land only", "K", g1("t2m_land"), 2), ("Temperature at 850 hPa", "K", g2("t850"), 2), ("Wind at 850 hPa", "m/s", g2("w850"), 2), ("Wind at 500 hPa", "m/s", g2("w500"), 2), ("Height of 500 hPa", "m", g2("z500"), 1), ("Wind at 200 hPa", "m/s", g2("w200"), 2)]

# ---------- what the text says, checked against the numbers
all5 = range(5); low = lambda v, i: v["1.4"][i] < min(v["GFS"][i], v["DeepMind"][i]); behind = lambda v, i: v["1.4"][i] > max(v["GFS"][i], v["DeepMind"][i])
assert md["DeepMind"] < md["GFS"] < md["1.4"] and far["1.4"] < min(far["GFS"], far["DeepMind"])                                                             # typical error farther off, but fewest storms lost
assert all((per_fc["1.4"][i] < per_fc["GFS"][i]) == (H20[i] < 54) for i in range(20))                                                                        # every forecast counts once: GFS ahead from +54 h
assert all(REG[k]["1.4"][3] < REG[k]["GFS"][3] for k, _ in ON) and all(REG[k]["1.4"][i] > REG[k]["GFS"][i] for k in ("Whole globe", "Eastern Pacific", "South Indian", "South Pacific") for i in DAY[1:]) and all(REG[k]["1.4"][i] < REG[k]["GFS"][i] for k in ("North Atlantic", "North Indian") for i in DAY if REG[k]["1.4"][i] is not None)
assert all(low(rmse, i) for i in all5) and all(csi[t]["1.4"][i] > max(csi[t]["GFS"][i], csi[t]["DeepMind"][i]) for t in ("10", "25") for i in all5) and all(csi[t]["1.4"][i] > csi[t]["GFS"][i] for t in csi for i in all5)
assert all(RN["1.4"]["csi"]["10"][i] < csi["10"]["GFS"][i] and RN["1.4 realistic"]["rmse"][i] > rmse["GFS"][i] for i in all5)                                    # "Neither map does both": the smooth map places heavy rain worse than GFS, the realistic map has a larger error than GFS
assert all(behind(v, i) for n, _, v, _ in GM if n in ("Sea-level pressure", "Temperature at 850 hPa", "Wind at 850 hPa", "Wind at 500 hPa", "Height of 500 hPa", "Wind at 200 hPa") for i in all5)
assert [W10["1.4"][i] < W10["GFS"][i] for i in all5] == [False, False, False, True, True] and [T2["1.4"][i] < T2["GFS"][i] for i in all5] == [False] * 4 + [True] and all(v["DeepMind"][i] < v["1.4"][i] for v in (W10, T2) for i in all5)
assert low(route, 3) and all(behind(PC, i) for i in all5) and all(rng[m][1] < 0 < rng[m][2] for m in rng)                                                    # lowest mean one day ahead; behind in depth; the 90 % ranges reach over zero
assert abs(al["1.4"] / al["GFS"] - 1) < .1                                                                                                                  # "close to GFS"


# ---------- drawing
def key(ms, areas=("up", "dn"), cls="", say=""):                            # ph: for phones, whose graphs have no names at the ends of the lines; wd: for wider windows; end: there it stands on the right, on the line of what can be opened; long: only where it fits
    a = "".join(f'<span class="c{CLS[m]}"><i class="ln"></i>{SHORT[m]}</span>' for m in ms); b = "".join(f'<span><i class="ar {a}"></i>{"ahead of" if a == "up" else "behind"} GFS</span>' for a in areas)
    return f'<p class="tfp-r-key{cls}">' + "".join(f"<span>{q}</span>" for q in (say, a, b) if q) + "</p>"


def between(a, b, P, good):                                                # the space between TrackFormer's line a and GFS's line b: one path where TrackFormer is ahead, one where it is behind
    s = [(p - q) * good for p, q in zip(a, b)]; out = {True: [], False: []}; U, V = [P(0, a[0])], [P(0, b[0])]
    for i in range(1, len(a)):
        if s[i - 1] * s[i] < 0:                                            # the lines cross between two points
            t = s[i - 1] / (s[i - 1] - s[i]); c = P(i - 1 + t, a[i - 1] + t * (a[i] - a[i - 1])); out[s[i - 1] > 0].append(U + [c] + V[::-1]); U, V = [c], [c]
        U.append(P(i, a[i])); V.append(P(i, b[i]))
    out[s[-1] > 0].append(U + V[::-1])
    return "".join(f'<path class="{"up" if k else "dn"}" d="{"".join("M" + "L".join(f"{x:.1f} {y:.1f}" for x, y in p) + "Z" for p in v)}"/>' for k, v in out.items() if v)


def plot(vals, xs, xt, d, unit, heads, alt, H, names=False, top=None, good=-1, also=None):
    """vals {model: values, None at the end where there are too few cases}; xs: hours; xt: (hour, word) under the graph; heads: what the readout calls each point;
    H: the smallest height in px, the end numbers keep their distance at it; good: -1 smaller is better, 1 larger is better, 0 neither (then nothing is filled);
    also: a second way of counting, for the switch"""
    hi = top or float(f"{max(v for q in vals.values() for v in q if v is not None) * 1.05:.3g}"); tk = ticks(hi, 6 if names else 4); x0, x1 = xs[0], xs[-1]; f = lambda v: f"{v:.1f}".rstrip("0").rstrip(".")
    X = lambda x: 1000 * (x - x0) / (x1 - x0); Y = lambda v: 1000 * (1 - v / hi); step = xs[1] - xs[0]; cut = lambda v: [q for q in v if q is not None]
    wide = max(len(num(cut(v)[-1], d)) for v in vals.values()); room = "" if names or wide < 4 else f' style="--mr:{17 + 8 * wide}px"'                                    # room for the numbers at the ends of the lines
    o = [f'<div class="tfp-r-plot" role="img" tabindex="0" data-x="{"|".join(heads)}" data-u="{unit}" data-hi="{hi:g}" data-good="{good}" aria-label="{esc(alt)}"{room}>']
    o += [f'<span class="y" style="top:{f(Y(y) / 10)}%"><b>{tick(y, tk[1])}</b></span>' for y in tk] + [f'<span class="x" style="left:{f(X(x) / 10)}%">{t}</span>' for x, t in xt]
    o.append('<svg viewBox="0 0 1000 1000" preserveAspectRatio="none" aria-hidden="true">')
    if good: o.append(between(cut(vals["1.4"]), cut(vals["GFS"]), lambda i, v: (X(x0 + i * step), Y(v)), good))
    ends = []
    for m in [k for k in vals if k != "1.4"] + ["1.4"]:                    # TrackFormer is drawn last, on top
        v = vals[m]; n = len(cut(v)); more = f' data-w="{" ".join(num(q, d) for q in also[m])}"' if also else ""
        o.append(f'<polyline class="c{CLS[m]}" points="{" ".join(f"{X(x):.0f},{Y(y):.1f}" for x, y in zip(xs, v[:n]))}" data-k="{CLS[m]}" data-n="{LONG[m]}" data-v="{" ".join(num(q, d) if q is not None else "-" for q in v)}"{more}/>')
        ends.append((Y(v[n - 1]), m, v[n - 1], X(xs[n - 1])))
    ends.sort(); at = [e[0] for e in ends]; gap = (19 if names else 14.5) / H * 1000; o.append("</svg>")
    for _ in range(300):                                                   # the numbers at the ends of the lines never cover each other
        for i in range(len(at) - 1):
            q = gap - (at[i + 1] - at[i])
            if q > .01: at[i] -= q / 2; at[i + 1] += q / 2
        at[0] = max(at[0], -20)
    lead = "".join(f'<path class="c{CLS[m]}" d="M0 {y:.0f}L10 {a:.0f}"/>' for a, (y, m, v, x) in zip(at, ends) if abs(a - y) > 3 / H * 1000)
    left = "" if ends[0][3] == 1000 else f"--x:{f(ends[0][3] / 10)}%;"
    if lead: o.append(f'<svg class="ld" viewBox="0 0 10 1000" preserveAspectRatio="none" aria-hidden="true"{f""" style="{left}" """.rstrip() if left else ""}>{lead}</svg>')
    for y, m, v, x in sorted(ends, key=lambda e: e[1] == "1.4"): o.append(f'<i class="m c{CLS[m]}" style="{left}top:{f(y / 10)}%"></i>')
    for a, (y, m, v, x) in zip(at, ends): o.append(f'<b class="e c{CLS[m]}" style="{left}top:{f(a / 10)}%">{num(v, d)}{f"<u>{SHORT[m]}</u>" if names else ""}</b>')
    return "".join(o) + "</div>"


def fig(title, sub, inner, cls="", more=""): return f'<figure class="tfp-r-fig{cls}"{more}><figcaption><b>{title}</b><span>{sub}</span></figcaption>{inner}</figure>'


HX = [(h, f"+{h}{'&nbsp;h' if h == 120 else ''}") for h in D5]; H3 = HX[::2]                                                               # large graphs name five hours, small ones three
HOURS = ("hours ahead", [f"+{h}" for h in D5]); DAYS = ("forecast day", range(1, 6))      # the heads of the number tables


def daily(vals, d, unit, alt, H, xt=None, heads=None, **k):
    return plot(vals, D5, xt or (HX if k.get("names") else H3), d, unit, heads or [f"+{h} h" for h in D5], alt + ": " + "; ".join(f"{LONG[m]} {', '.join(num(q, d) for q in v)}" for m, v in vals.items()) + f" {unit} at +24, +48, +72, +96 and +120 hours", H, **k)


def mark(k, x, y, r, extra):                                               # a round dot, a square, a diamond: all of the same area
    if k == "14": return f'<circle class="c14" cx="{x:.1f}" cy="{y:.1f}" r="{r:.1f}" {extra}/>'
    a = r * math.sqrt(math.pi) / 2
    return f'<rect class="c{k}" x="{x - a:.1f}" y="{y - a:.1f}" width="{2 * a:.1f}" height="{2 * a:.1f}" rx="1" {extra}/>' if k == "g" else f'<path class="c{k}" d="M{x:.1f} {y - 1.41 * a:.1f}l{1.41 * a:.1f} {1.41 * a:.1f}-{1.41 * a:.1f} {1.41 * a:.1f}-{1.41 * a:.1f}-{1.41 * a:.1f}z" {extra}/>'


def scatter(b, say):                                                       # both axes count in doublings: most storms lie between 50 and 500 km, a few far beyond
    j = 4 if b == "GFS" else 5; rows = WP["rows"]; lo, hi = 40, 1500; W = 300; win = sum(r[3] < r[j] for r in rows); f = lambda v: math.log(v / lo) / math.log(hi / lo); X = lambda v: W * f(v); Y = lambda v: W * (1 - f(v))
    assert all(lo < q < hi for r in rows for q in (r[3], r[j])); pc = lambda v: f"{v / W * 100:.1f}%"
    o = [f'<div class="tfp-r-dots" role="img" tabindex="0" data-o="{LONG[b]}" aria-label="One mark for each storm: mean route error of TrackFormer 1.4 against {LONG[b]}. TrackFormer is closer on {win} of {len(rows)} storms.">']
    o += [f'<span class="y" style="top:{pc(Y(k))}"><b>{k:,.0f}</b></span><span class="v" style="left:{pc(X(k))}"><b>{k:,.0f}</b></span>' for k in (50, 100, 200, 500, 1000)]
    o.append(f'<svg viewBox="0 0 {W} {W}" aria-hidden="true"><path class="up" d="M0 {W}L{W} 0V{W}Z"/><path class="diag" d="M0 {W}L{W} 0"/>')
    for i, r in sorted(enumerate(rows), key=lambda t: -t[1][2]): o.append(mark("14" if r[3] < r[j] else CLS[b], X(r[j]), Y(r[3]), 2.6 + .3 * r[2], f'data-i="{i}" data-l="{esc(r[0])} {r[1]}" data-n="{r[2]}" data-a="{num(r[3], 0)}" data-b="{num(r[j], 0)}"'))
    o.append("</svg>" + f'<em class="p">{SHORT[b]} closer</em><em class="q">TrackFormer closer</em>')
    for n, dx, side in say: r = next(r for r in rows if r[0] == n); o.append(f'<strong class="{side}" style="left:{pc(X(r[j]))};top:{pc(Y(r[3]))}">{n}</strong>')
    return fig(f"Each storm against {SHORT[b]}", f"mean route error. TrackFormer is closer on&nbsp;{win}&nbsp;of&nbsp;{len(rows)}&nbsp;storms", "".join(o) + f'<u class="ax">{LONG[b]}, km</u><u class="ay">TrackFormer 1.4, km</u></div>', " tfp-r-fig--dots")


def bars(v, d, hib):
    order = sorted(v, key=v.get, reverse=bool(hib)); even = abs(v[order[1]] / v[order[0]] - 1) < .01; tag = {order[0]: "even", order[1]: "even"} if even else {order[0]: "best"}; hi = max(v.values())
    return '<ul class="tfp-r-bars">' + "".join(f'<li class="c{CLS[m]}"><span>{SHORT[m]}</span>{f"<em>{tag[m]}</em>" if m in tag else ""}<b>{num(q, d)}</b><i style="width:{100 * q / hi:.1f}%"></i></li>' for m, q in v.items()) + "</ul>"


def nums(name, unit, heads, v, d, good=-1):                                # the numbers of one graph: a line for each model, the best of each column is bold.  good as in plot, 0: closest to the observed is best
    far = [{m: -good * v[m][i] if good else abs(round(v[m][i], d) - round(v["obs"][i], d)) for m in v if m != "obs" and v[m][i] is not None} for i in range(5)]
    line = lambda m: f'<tr><th scope="row" class="c{CLS[m]}">{SHORT[m]}</th>' + "".join(f"<td{best(far[i], m, d)}>{'&ndash;' if q is None else num(q, d)}</td>" for i, q in enumerate(v[m])) + "</tr>"
    return f'<table class="tfp-r-tab"><caption>{name} <small>{unit}</small></caption><thead><tr><td>{heads[0]}</td>' + "".join(f'<th scope="col">{h}</th>' for h in heads[1]) + "</tr></thead><tbody>" + "".join(map(line, v)) + "</tbody></table>"


def tabs(*t): return f'<div class="tfp-r-tabs">{"".join(t)}</div>'


def fold(name, inner): return f'<details class="tfp-r-fold"><summary>{name}</summary>{inner}</details>'


def how(text, tables): return fold("How it was measured, and all numbers", f"<p>{text} The best value is bold.</p>{tables}")


def swipe(n, inner, cls): return f'<div class="tfp-r-hint"><span>{n}</span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12h15M13 6l6 6-6 6"/></svg></div><div class="tfp-r-set {cls}">{inner}</div>'      # on a phone the graphs stand in a row to swipe; results.js adds the count


# ---------- 1. every test against GFS
glance = [("Route, all steps", "typhoons", "km", al, 0, 0), ("Route at +120 h", "typhoons", "km", {m: route[m][-1] for m in M}, 0, 0), ("Direction of motion", "typhoons", "degrees", avg(DR), 1, 0), ("Speed of motion", "typhoons", "km/h", avg(SP), 1, 0),
          ("Central pressure", "typhoons", "hPa", avg(PC), 1, 0), ("Route, every ocean", "all cyclones", "km", ocean, 0, 0), ("Rain amount", "Western Pacific", "mm&nbsp;in&nbsp;6&nbsp;h", avg(rmse), 2, 0), ("Rain, 1 mm or more", "Western Pacific", "hit&nbsp;score", avg(csi["1"]), 1, 1),
          ("Rain, 10 mm or more", "Western Pacific", "hit&nbsp;score", avg(csi["10"]), 1, 1), ("Wind at 10 m", "globe", "m/s", avg(W10), 2, 0), ("Temperature, 2 m", "globe", "K", avg(T2), 2, 0), ("Sea-level pressure", "globe", "hPa", avg(g1("slp_low")), 2, 0)]
f_glance = "".join(f'<div><h4>{t}</h4><p>{w}, {u}, {"higher" if hib else "lower"}&nbsp;is&nbsp;better</p>{bars(v, d, hib)}</div>' for t, w, u, v, d, hib in glance)
sc = [("Rain", f"Western Pacific, {NR} forecasts", [("Rain amount", avg(rmse), 2, "mm in 6&nbsp;h", 0)] + [(f"Rain of {t} mm or more", avg(csi[t]), 1, "hit score", 1) for t in ("1", "10", "25")]),
      ("Typhoons and cyclones", "from 1 July 2025" + '<span class="wd">; typhoon routes count each storm once, every ocean each forecast once</span>', [("Typhoon route, all steps", al, 0, "km", 0), ("Typhoon route at +120&nbsp;h", {m: route[m][-1] for m in M}, 0, "km", 0), ("Direction of motion", avg(DR), 1, "degrees", 0), ("Speed of motion", avg(SP), 1, "km/h", 0), ("Cyclone route, every ocean", ocean, 0, "km", 0), ("Central pressure", avg(PC), 1, "hPa", 0)]),
      ("Global maps", f"{ND} forecasts", [("Wind at 10 m", avg(W10), 2, "m/s", 0), ("Temperature at 2 m", avg(T2), 2, "K", 0), ("Wind at 850 hPa", avg(g2("w850")), 2, "m/s", 0), ("Wind at 200 hPa", avg(g2("w200")), 2, "m/s", 0), ("Sea-level pressure", avg(g1("slp_low")), 2, "hPa", 0), ("Height of 500 hPa", avg(g2("z500")), 1, "m", 0)])]
who = "".join(f'<td class="n c{CLS[m]}"><span>{SHORT[m]}</span></td>' for m in M); DIA = '<i class="dia"></i>'; o = []; at = 0
for g, what, rows in sc:                                                   # phones show the heads of the columns above each group
    o.append(f'<tbody role="rowgroup"><tr class="grp" role="row"><th colspan="5" scope="rowgroup" role="rowheader">{g}&ensp;<small>{what}</small></th><td class="tk"><span><b class="a">ahead</b><b class="b">behind</b></span></td>{who}</tr>'.replace("<td", '<td aria-hidden="true"'))
    for lab, v, d, u, hib in rows:                                         # per cent of the value of GFS; a higher hit score is better, so there the sign turns
        rel = lambda m: 100 * (v[m] / v["GFS"] - 1) * (-1 if hib else 1); r = rel("1.4"); assert all(-26.5 < rel(m) < 47 for m in v), ("does not fit: --m and --u in results.css", lab, r)
        order = sorted(v, key=v.get, reverse=bool(hib)); top = {m for m in order[:2] if abs(v[m] / v[order[0]] - 1) < .01}; ahead = r < 0; assert ahead == {"Rain": True, "Global maps": False}.get(g, ahead), "the heading says: ahead in rain, behind on the global maps"
        n = lambda m: f'<td class="n c{CLS[m]}{" best" if m in top else ""}" role="cell">{num(v[m], d) if m in v else "&ndash;"}</td>'
        o.append(f'<tr role="row" style="--i:{at};--p:{abs(r):.2f}{f";--q:{rel(M[2]):.2f}" if M[2] in v else ""}"><th scope="row" role="rowheader">{lab}&ensp;<small>{u}</small></th><td class="tk" role="cell"><span><i class="bar {"a" if ahead else "b"}"></i>{DIA if M[2] in v else ""}<em class="{"a" if ahead else "b"}">{abs(r):.0f}&nbsp;% {"ahead" if ahead else "behind"}</em></span></td>{"".join(n(m) for m in M)}</tr>'); at += 1
    o.append("</tbody>")
f_score = "".join(o); f_heads = "".join(f'<th scope="col" class="n c{CLS[m]}" role="columnheader"><span>{SHORT[m]}</span></th>' for m in M)

# ---------- 2. rain
DT = [(h, f"day {i + 1}") for i, h in enumerate(D5)]; DS = DT[::2]; DH = [f"day {i + 1}" for i in range(5)]; avr = avg(rmse)
r_big = fig("Rain error", "expected rain, mm in 6&nbsp;h, lower&nbsp;is&nbsp;better", daily(rmse, 2, "mm", "Rain error", 180, DT, DH, names=True), " tfp-r-fig--big")
r_set = "".join(fig(f"Rain of {t} mm or more", "hit score, higher&nbsp;is&nbsp;better", daily(csi[t], 1, "points", f"Hit score for six-hour rain of {t} mm or more", 104, DS, DH, good=1)) for t in csi) + fig("Mean rain, mm in 6&nbsp;h", "closest to observed is best", daily(wet, 2, "mm", "Mean rain", 104, DS, DH, good=0))
r_tab = tabs(nums("Rain error", "mm in 6&nbsp;h", DAYS, rmse, 2), *(nums(f"Rain of {t} mm or more", "hit score", DAYS, csi[t], 1, 1) for t in csi), nums("Mean rain", "mm in 6&nbsp;h, closest to observed is best", DAYS, wet, 2, 0))

# ---------- 3. typhoon routes
COUNT = '<div class="tfp-seg tfp-r-count" role="group" aria-label="Mean route error" hidden><button type="button" aria-pressed="true">by storm</button><button type="button" aria-pressed="false">by forecast</button></div>'    # shown by the script
alt = f"Route error of {NF} forecasts of {NS} typhoons at +24, +48, +72, +96 and +120 hours: " + "; ".join(f"{LONG[m]} {', '.join(num(route[m][i], 0) for i in DAY)} km" for m in M)
t_big = fig("Route error of typhoons, Western Pacific", f"km from the official track, lower&nbsp;is&nbsp;better. {NF}&nbsp;forecasts of&nbsp;{NS}&nbsp;storms", plot(route, H20, HX, 0, "km", [f"+{h} h, {n} forecasts" for h, n in zip(H20, RW["points"])], alt, 240, names=True, also=per_fc) + COUNT, " tfp-r-fig--big tfp-r-fig--sw")
pct = lambda v: f"{v:+.0f}&nbsp;%".replace("-", "&minus;"); three = lambda v: [num(v[i], 0) for i in (3, 11, 19)]
lost = "".join(f'<li class="c{CLS[m]}"><span>{SHORT[m]}</span><i class="tally" style="--n:{far[m]}"></i><b{best(far, m)}>{far[m]}</b></li>' for m in M)
typ = "".join(f'<li class="c{CLS[m]}"><span>{SHORT[m]}</span><i class="bar" style="--w:{md[m] / max(md.values()):.3f}"></i><b{best(md, m)}>{num(md[m], 0)}</b></li>' for m in M)
chance = "".join(f'<li class="c{CLS[m]}"><span>against {SHORT[m]}</span><i class="rng" style="--a:{rng[m][1]:.1f};--b:{rng[m][2]:.1f}"><b>{pct(rng[m][1])}</b><b>{pct(rng[m][2])}</b></i></li>' for m in rng)
once = '<table><thead><tr><th scope="col"><span class="visually-hidden">Mean route error, km</span></th><th scope="col"><span>+24</span><span>&nbsp;h</span></th><th scope="col"><span>+72</span><span>&nbsp;h</span></th><th scope="col"><span>+120</span><span>&nbsp;h</span></th></tr></thead><tbody>' + "".join(f'<tr class="c{CLS[m]}"><th scope="row">{SHORT[m]}</th>' + "".join(f'<td{best({k: per_fc[k][i] for k in M2}, m)}>{num(per_fc[m][i], 0)}</td>' for i in (3, 11, 19)) + "</tr>" for m in M2) + "</tbody></table>"
SAY = {"GFS": [("Nari", 0, "l"), ("Halong", 0, "u"), ("Peilou", 0, "u")], "DeepMind": [("Halong", 0, "u"), ("Peilou", 0, "d")]}
t_set = scatter("GFS", SAY["GFS"]) + scatter("DeepMind", SAY["DeepMind"]) + fig("Central pressure error", f"hPa off the reported value, lower&nbsp;is&nbsp;better. {PN[0]}&nbsp;forecasts at +24&nbsp;h, {PN[4]}&nbsp;at&nbsp;+120&nbsp;h", daily(PC, 1, "hPa", "Central pressure error, Western Pacific", 190), " tfp-r-fig--tall") + fig("Direction of motion", "degrees off the true heading, lower&nbsp;is&nbsp;better. Days with more than 100&nbsp;km of&nbsp;movement", daily(DR, 1, "°", "Error in the direction of each day's motion", 190), " tfp-r-fig--tall")
hour = lambda i: f'<tr><th scope="row">+{H20[i]}&nbsp;h</th><td>{RW["points"][i]}</td>' + "".join(f"<td{best({k: v[k][i] for k in M}, m)}>{num(v[m][i], 0)}</td>" for v in (route, per_fc) for m in M) + "</tr>"
t_hours = '<table class="tfp-r-tab tfp-r-tab--h"><caption>Route error, every six hours <small>km</small>' + key(M, (), " ph") + '</caption><colgroup><col><col><col class="g"><col span="2"><col class="g"><col span="2"></colgroup><thead><tr><td colspan="2"></td><th colspan="3" scope="colgroup"><span>each storm counts once</span></th><th colspan="3" scope="colgroup"><span>every forecast counts once</span></th></tr><tr><td></td><th scope="col"><span>forecasts</span></th>' + "".join(f'<th scope="col" class="c{CLS[m]}"><span>{SHORT[m]}</span></th>' for m in M) * 2 + "</tr></thead>" + "".join("<tbody>" + "".join(map(hour, range(k, k + 4))) + "</tbody>" for k in range(0, 20, 4)) + "</table>"      # four steps to a day
t_tab = f'<div class="tfp-r-hours"><div>{t_hours}</div>{tabs(nums("Central pressure", "hPa", HOURS, PC, 1), nums("Direction of motion", "degrees", HOURS, DR, 1), nums("Speed of motion", "km/h", HOURS, SP, 1))}</div>'
facts = "".join(f"<div><h4>{h}</h4><p>{p}</p>{q}</div>" for h, p, q in (
    ("Storms lost, one day ahead", f"forecasts more than 300&nbsp;km off, of {NF}", f"<ul>{lost}</ul>"), ("Typical forecast, one day ahead", f"median error of the {NF}&nbsp;forecasts, km", f"<ul>{typ}</ul>"),
    ("Is the difference real?", "90&nbsp;% range, left of 0: TrackFormer closer", f'<ul class="tfp-r-rng">{chance}</ul>'), ("Every forecast counted once", "km, GFS is ahead from +54&nbsp;h", once)))
rg = lambda m: f"{rng[m][1]:.0f}&nbsp;% to {rng[m][2]:+.0f}&nbsp;%".replace("-", "&minus;"); sl = lambda v: "&nbsp;/&nbsp;".join(three(v))

# ---------- 4. every ocean
oc = []
for k, n in ON:
    r = REG[k]; last = max(i for i in DAY if r["1.4"][i] is not None); v = {m: r[m] for m in M2}
    a = f"Route error, {n}, at +24 to +{H20[last]} hours by day: " + "; ".join(f"{LONG[m]} {', '.join(num(v[m][i], 0) for i in DAY if v[m][i] is not None)} km" for m in M2)
    oc.append(fig(n, f"{r['points'][3]:,} forecasts, {r['points'][last]}&nbsp;at&nbsp;+{H20[last]}&nbsp;h", plot(v, H20, H3, 0, "km", [f"+{h} h, {p:,} forecasts" for h, p in zip(H20, r["points"])], a, 104, top=700), more=f' data-sea="{k}"'))
assert all(len(STARTS[k]) == REG[k]["points"][3] for k in STARTS if k in REG) and sum(map(len, STARTS.values())) == G["points"][3]
assert LEFT["ended"] + LEFT["no_gfs"] == G["points"][3] - G["points"][19] < 2 * LEFT["ended"]                                                              # "most other storms had ended"


def specks(q):                                                             # one dot for each start position, on whole degrees; longitude runs from 20 to 380
    out, x, y = "", 0, 0
    for u, v in sorted({(round((lo - 20) % 360 + 20), -round(la)) for la, lo in q}): out += f"m{u - x}{'' if v < y else ' '}{v - y}h0"; x, y = u, v
    return out


WORLD = "M-57 37l-8 4-3 11-5 1-3-6 3-2 3-25-11-14 3-14-25-10-11-14 2 7-12-15 1-9-11-10-14-2-4 2 2-2-13 6 6-4-5 0-4-3 5-3-7-1 8 0-7-2 11-3 60 4 3-2-3-3 8 5 7-2-10 3 4 1-7 1 3 1-4 4 13 4 1 4 4-5 0-7 7 2 1 3 5-2 7 5-3 2 4 0-18 7 8-3 5 4-6 0-10 6 1 3-5 5 1 6-4-5-10 0-4 3 0 4 4 5 7-3-2 5 6 1 1 6 5 1 5-4 0 3 2-3 8 1 11 7-2 6 18 3-6 17-8 3-5 10-4-3zM44 20l5-8-2 13-3 0zM134 32l-18 3-3-9 1-4 12-8 10-2 4 6 3-7 11 18-8 10zM40 11l-10 20-12 3-6-16 2-7-5-10 1-5-6-3-12 3-10-11 2-9 10-12 16-1 0 3 9 4 3-3 12 2 2-6-9 0-1-3 15-1-4-4 2-2-5 3-2-3-3 6-6 1 0 4-9-10 5 6-3 2-7-6-15 8-3-1 0-6 7 0-3-6 15-5-1-3 6 3 15-6-9-1 4-4-2-1-6 4 2 2-3 4-3 1-2-5-5 1 2-2-3-1 10-6 13-3 13 3-9 1 5 3 7-2-1-3 25 1-1-3 5-2 2 5-5 1 3 1 7-2-5-1 1-4 8 3-2-4 23-4 10 2-9 3 71 3 4 1 0 4-6 0 5 3-15 2-7 9-1-6 9-6-22 4-8 4 6 2-1 5-12 8 1 5-2 1-3-6-6 1 5 2-4 2 3 6-6 6-9 2 2 10-4 2-5-4 4 12-6-7 0-9-4 1-3-8-11 8-2 8-5-14-2 1-5-5-18-4 3 6 6-2 3 4-16 9-11-17 10 18 8 0-12 17zM139 7l-8-6 13 3 7 7zM101-2l5 5-3 2-8-10zM119-5l-3 9-5-1-2-5 8-5zM133-34l9-6-2 5zM-3-56l5 4-8 2 3-4-3-3 3-2zM-180-69l10 3-10 1zM-101-70l-12 2-4-2 5 0-7-2 12-1zM-73-67l-6-4-10 0 2-3 0 3 5-3 19 7-6 1 4 2-4 0 3 2-12-2zM-41-83l30 2-10 0 5 1-7 3 4 3-9 1 7 2-8 1 7 0-10 1-13 8-7-3 2-3-4 0 4-3-6-5-17-3zM-61-82l-17 3 3 1-7 1 4 1-7-2 4-1-6-1 10-1-15-1z"                       # coast lines of Natural Earth, simplified to an icon: longitude and -latitude
SEAS = [("Western Pacific", 128, -53), ("Eastern Pacific", 242, -45), ("North Atlantic", 326, 1), ("North Indian", 70, -36), ("South Indian", 84, 50), ("South Pacific", 192, 47)]     # name and its place on the map, longitude and -latitude
VX, VY, VW, VH = 20, -66, 360, 126
o_map = f'<figure class="tfp-r-map"><div role="img" aria-label="World map with the start of each of the {G["points"][3]:,} forecasts: {", ".join(f"{n} {len(STARTS[n])}" for n, _, _ in SEAS)}"><svg viewBox="{VX} {VY} {VW} {VH}" aria-hidden="true"><path id="tfp-r-land" d="{WORLD}"/><use href="#tfp-r-land" x="360"/>' + "".join(f'<path class="s" data-sea="{n}" d="{specks(STARTS[n])}"/>' for n, _, _ in SEAS) + "</svg>" + "".join(f'<span data-sea="{n}" style="left:{100 * (x - VX) / VW:.1f}%;top:{100 * (y - VY) / VH:.1f}%">{n}</span>' for n, x, y in SEAS) + f'</div><figcaption>The {G["points"][3]:,} forecasts, each a dot where it starts. On day five {G["points"][19]} are left: most other storms had ended.</figcaption></figure>'
o_tab = tabs(*(nums(n, "km", HOURS, {m: [REG[k][m][i] for i in DAY] for m in M2}, 0) for k, n in ON))

# ---------- 5. global maps
up = lambda level: f"{round(HIGH[level] / 500) / 2:g}"                       # how high a pressure level is, to the half kilometre
gm = [fig(*(("Temperature, land only", "K, at 2&nbsp;m") if n.endswith("land only") else (n, u)), daily(v, d, u, n + ", globe", 104), " tfp-r-fig--wide" if n == "Sea-level pressure" else "") for n, u, v, d in GM]
g_tab = tabs(*(nums(n, u, HOURS, v, d) for n, u, v, d in GM))

HIT = '<svg class="tfp-r-hit" viewBox="0 0 56 32" aria-hidden="true"><path class="f" d="M0 8h8V0h24v8h8v16H8v-8H0z"/><path class="r" d="M16 16h8V8h24v8h8v16H24v-8h-8z"/><path class="b" d="M16 16h8V8h16v16H16z"/><path class="n" d="M8 0v24M16 0v24M24 0v32M32 0v32M40 8v24M48 8v24M0 8h48M0 16h56M8 24h48"/></svg>'
KM = "Route error in km, lower is better"

sec = f'''<!-- Results -->
    <section class="tfp-sec tfp-r" id="results">
      <div class="container">
        <div class="tfp-r-top">
          <p class="eyebrow eyebrow--rule reveal">Results</p>
          <h2 class="reveal"><span>Ahead in rain.</span> <span>Close to GFS in typhoon&nbsp;routes.</span> <span>Behind in the depth of cyclones, in&nbsp;global pressure and in the upper&nbsp;air.</span></h2>
          <div class="tfp-r-how reveal">
            <p>One forecast a day at 00&nbsp;UTC, from 1&nbsp;July&nbsp;2025 or later: after the training period of every model shown. All lines of a graph use the same forecasts.</p>
            <p>GFS and DeepMind are shown for comparison only and are never an input.</p>
            <p class="wd tfp-js">Point at a graph, touch it or use the arrow keys to read its values.</p>
            <p class="ph tfp-js">Touch a graph to read its values.</p>
          </div>
        </div>
        <dl class="tfp-r-who reveal">
          <div class="c14"><dt>TrackFormer&nbsp;1.4</dt><dd>The model of this page</dd></div>
          <div class="cg"><dt>NOAA GFS</dt><dd>The forecast that the American weather service runs every&nbsp;day</dd></div>
          <div class="cm"><dt>Google DeepMind</dt><dd>WeatherNext Cyclones Mini, one member (a&nbsp;single&nbsp;run), trained through&nbsp;2023</dd></div>
        </dl>

        <div class="tfp-r-score" id="against-gfs">
          <h3 class="reveal">Every test against GFS: ahead in rain, behind on the global&nbsp;maps</h3>
          <p class="reveal">The orange line is GFS. Blue to the left: TrackFormer is ahead, with a smaller error or a better hit score. Grey to the right: behind.<span class="ph"> Typhoon routes count each storm once; the route in every ocean counts each forecast once.</span></p>
          <table role="table">
            <caption class="visually-hidden">TrackFormer 1.4 against NOAA GFS and Google DeepMind, means over the five forecast days</caption>
            <thead role="rowgroup"><tr role="row"><th scope="col" role="columnheader"><span class="visually-hidden">Test and unit.</span> Means over the five forecast days</th><th scope="col" class="tk" role="columnheader"><span><b class="a">ahead<span> of GFS</span></b><b class="b">behind</b></span></th>{f_heads}</tr></thead>
            {f_score}
          </table>
          <ul class="tfp-r-notes">
            <li><i class="dia"></i><span>Google DeepMind on the same scale</span></li>
            <li><i class="dot"></i><span>Best of the three. Under 1&nbsp;% apart counts as even</span></li>
            <li>{HIT}<span>Hit score, 0 to 100 (critical success index): cells where that much rain was forecast and also fell, as a share of all cells where it was forecast or fell</span></li>
          </ul>
          {fold("Twelve of these tests side by side", f'<div class="tfp-r-cards">{f_glance}</div><p>Means over the five forecast days. Typhoon routes count each storm once, the route in every ocean counts each forecast once. &ldquo;Even&rdquo; is a difference under 1&nbsp;%.</p>')}
        </div>
      </div>

      <figure class="tfp-r-band" id="rain-scores">
        <img src="assets/img/trackformer14/world-rain.webp" srcset="assets/img/trackformer14/world-rain-1000.webp 1000w, assets/img/trackformer14/world-rain.webp 2400w" sizes="(max-width:767px) 1200px, (max-width:991px) 1410px, (max-width:1230px) 1110px, 100vw" width="2400" height="800" loading="lazy" decoding="async" alt="World map of the expected rain in a real TrackFormer 1.4 forecast, issued 15 October 2026, 00 UTC, three days ahead">
        <figcaption class="container">
          <h3>Rain</h3>
          <dl>{"".join(f'<div class="c{CLS[m]}"><dt>{SHORT[m]}</dt><dd>{num(avr[m], 2)}<small>mm</small></dd></div>' for m in M)}</dl>
          <p>Root-mean-square error of the expected rain in six hours, Western Pacific, mean of the five days; lower is better.<span>Picture: expected rain in six hours, a real TrackFormer&nbsp;1.4 forecast issued 15&nbsp;Oct&nbsp;2026, 00&nbsp;UTC, three days ahead</span></p>
        </figcaption>
      </figure>

      <div class="container">
        <div class="tfp-r-topic tfp-r-topic--rain">
          <div class="tfp-r-row">
            <div class="tfp-r-txt">
              <h4 class="tfp-r-h">Lowest error on&nbsp;every day</h4>
              <p>Rain is TrackFormer&rsquo;s strength. Its smooth map of expected rain has the lowest error of the three on every forecast day. Its second map, with a realistic spread of light and heavy rain, places heavy rain, 10&nbsp;mm or more in six hours, best on every day. Neither map does both.</p>
              <p>Checked against satellite rain. TrackFormer also learned from that rain, which favours it.</p>
              {key(M + ("obs",), ("up",), " ph")}
            </div>
            {r_big}
          </div>
          {swipe("5 more rain graphs", r_set, "n5")}
          {key(("obs",), ("up",), " wd end")}
          {how(f'Western Pacific, 0&ndash;60&deg;N and 100&ndash;180&deg;E, {NR}&nbsp;forecasts, six-hour rain on 0.5&deg; cells against NOAA CMORPH satellite rain. The error is that of TrackFormer&rsquo;s expected rain; the other graphs use its realistic rain map. Over the whole belt from 60&deg;N to 60&deg;S (40&nbsp;forecasts) the error is {BELT["1.4"][0]:.2f} to {BELT["1.4"][-1]:.2f}&nbsp;mm, against {BELT["GFS"][0]:.2f} to {BELT["GFS"][-1]:.2f}&nbsp;mm for GFS.', r_tab)}
        </div>

        <div class="tfp-r-topic" id="typhoon-routes">
          <div class="tfp-r-row">
            <div class="tfp-r-txt">
              <h3 class="tfp-r-h">Typhoon routes <span>Close to GFS</span></h3>
              <p>Over all steps to +120&nbsp;h the mean error is {num(al["1.4"], 0)}&nbsp;km, against {num(al["GFS"], 0)} for GFS and {num(al["DeepMind"], 0)} for DeepMind. With {NS}&nbsp;storms the differences are within what chance can do.</p>
              <p>One day ahead TrackFormer has the lowest mean of the three, because it loses a storm less often.</p>
              <p>Each storm counts once. When every forecast counts once, GFS is ahead from +54&nbsp;h.</p>
              {key(M, cls=" ph")}{key((), cls=" wd")}
            </div>
            {t_big}
          </div>
          {swipe("4 small drawings", facts, "n4 tfp-r-facts")}
          {swipe("4 more typhoon graphs", t_set, "n4")}
          {how(f'Western Pacific, July&nbsp;2025 to November&nbsp;2026; each storm counts once. TrackFormer&nbsp;1.4 gives a position every 24&nbsp;hours, and the points between are filled in. The 90&nbsp;% range of TrackFormer against GFS is {rg("GFS")}, against DeepMind {rg("DeepMind")}. When every forecast counts once, long-lived storms weigh more and GFS is ahead from +54&nbsp;h: {sl(per_fc["1.4"])}&nbsp;km for TrackFormer and {sl(per_fc["GFS"])}&nbsp;km for GFS at +24&nbsp;/&nbsp;+72&nbsp;/&nbsp;+120&nbsp;h. In the two graphs with one mark for each storm both axes are logarithmic, and larger marks are storms with more forecasts.', t_tab)}
        </div>

        <div class="tfp-r-topic" id="every-ocean">
          <div class="tfp-r-row">
            <div class="tfp-r-txt">
              <h3 class="tfp-r-h">Every ocean <span>Ahead on day one, mostly behind after</span></h3>
              <p>Here every forecast counts once, so long-lived storms weigh more. One day ahead TrackFormer is closer on average in every ocean. From about two days on GFS is closer, except in the North Atlantic and the North Indian Ocean, where there are few forecasts.</p>
              {key(M2, cls=" ph", say=KM)}
              {o_map}
            </div>
            <div>{swipe("6 graphs, all on one scale", "".join(oc), "n3")}</div>
          </div>
          {key(M2, cls=" wd end long", say=KM)}
          {how(f"Distance to the official best track from 1&nbsp;July&nbsp;2025; every forecast counts once. On day five {G['points'][19]} of the {G['points'][3]:,} forecasts are left: for {LEFT['ended']} the official track had ended, for {LEFT['no_gfs']} GFS had no position.", o_tab)}
        </div>

        <div class="tfp-r-topic" id="map-scores">
          <div class="tfp-r-row tfp-r-row--maps">
            <h3 class="tfp-r-h">Global weather maps <span>Behind in pressure and in the upper&nbsp;air</span></h3>
            <div class="tfp-r-txt">
              <p>GFS and DeepMind are better at global pressure and in the upper air, on all five days. Error over the whole globe, lower is better.</p>
              {key(M)}
            </div>
          </div>
          <p class="tfp-r-sub"><b>Near the ground</b> TrackFormer&rsquo;s wind is ahead of GFS from +96&nbsp;h and its temperature at&nbsp;+120&nbsp;h; at those hours DeepMind is ahead of both</p>
          {swipe("4 graphs", "".join(gm[:4]), "n5")}
          <p class="tfp-r-sub"><b>Upper air</b> 850&nbsp;hPa is about {up("850")}&nbsp;km up, 500&nbsp;hPa about {up("500")}&nbsp;km, 200&nbsp;hPa about {up("200")}&nbsp;km</p>
          {swipe("5 graphs", "".join(gm[4:]), "n5")}
          {how(f'Root-mean-square error over the globe by hours ahead, {ND} forecasts. The truth is halfway between the NOAA analysis, from which TrackFormer and GFS start, and ERA5, from which DeepMind starts, so that no side is favoured. Near the ground at 1&deg;, upper air at 2.5&deg;; pressure without ground above 1,000&nbsp;m.', g_tab)}
          <p class="tfp-r-more">The <a href="{LIVE}/benchmark" target="_blank" rel="noopener noreferrer">score page of the live site</a> has more graphs.</p>
        </div>
      </div>
    </section>

    '''
assert not re.search(r"\bnan\b|\bNone\b", sec), "a number is missing"

# ---------- output
css, js = ((HERE / f"results.{k}").read_text(encoding="utf8").strip("\n") for k in ("css", "js"))
for k, s in (("css", css), ("js", js)): assert s.lstrip().startswith(f"/* results.{k}: start */") and s.endswith(f"/* results.{k}: end */"), f"results.{k} lost its marks"
if "--parts" in sys.argv:
    D = Path(sys.argv[sys.argv.index("--parts") + 1]); D.mkdir(parents=True, exist_ok=True); [(D / f"results.{k}").write_text(s, encoding="utf8") for k, s in (("html", sec), ("css", css + "\n"), ("js", js + "\n"))]; print("written", D)
else:
    P = HERE.parents[1] / "trackformer.html"; t = P.read_text(encoding="utf8")
    for a, b, s, keep in (("<!-- Results -->", "<!-- Use and limits -->", sec, 0), ("/* results.css: start */", "/* results.css: end */", css.lstrip(), 1), ("/* results.js: start */", "/* results.js: end */", js.lstrip(), 1)):
        assert t.count(a) == t.count(b) == 1, f"{a} or {b} is not in the page exactly once"; i, j = t.index(a), t.index(b) + (len(b) if keep else 0); t = t[:i] + s + t[j:]
    P.write_text(t, encoding="utf8"); print("written", P)
print("html", len(sec.encode()), "css", len(css), "js", len(js), "bytes"); print({m: round(al[m], 1) for m in M}, {k: [round(x, 2) for x in v] for k, v in PC.items()}, PN); [print(f"  {t:32s}", {m: round(q, d) for m, q in v.items()}) for t, _, _, v, d, _ in glance]
