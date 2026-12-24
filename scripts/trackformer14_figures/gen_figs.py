"""The Results section of trackformer.html: every graph, table and number in it comes from the model folder's benchmark files.

    TF_MODEL=<model folder> TF_WORK=<work folder> python3 collect.py      # storm by storm -> wp.json
    TF_MODEL=<model folder> TF_WORK=<work folder> python3 gen_figs.py     # writes the section into trackformer.html

It replaces everything between "<!-- Results -->" and "<!-- Use and limits -->".  Statements in the text are asserted against
the data, so the script stops when a new benchmark no longer supports a sentence.  Styles and the hover script are in the page.
Colours checked for colour-blind readers on the page's dark surface: TrackFormer #5a8ff5, GFS #e8753f, DeepMind #a47ce8.
"""
import html, json, math, os
from pathlib import Path

R = os.environ["TF_MODEL"] + "/output/"; B = R + "benchmark-1.4-four-models-20261223/"
rd = lambda p: json.load(open(p))
S = rd(B + "summary.json"); RW = rd(B + "routes_wp.json")["four"]; RO = rd(B + "routes.json"); REG = rd(R + "tab14-three-models-20261222/routes.json")["regions"]
BELT = rd(R + "trackformer-1.4-release-20261223/scores.json")["Six-hour rain, 60°N–60°S"]; WP = rd(os.environ["TF_WORK"] + "/wp.json")
M = ("1.4", "GFS", "DeepMind"); CLS = {"1.4": "14", "GFS": "g", "DeepMind": "m", "obs": "o"}
LONG = {"1.4": "TrackFormer 1.4", "GFS": "NOAA GFS", "DeepMind": "Google DeepMind", "obs": "Observed"}; SHORT = {"1.4": "TrackFormer", "GFS": "GFS", "DeepMind": "DeepMind", "obs": "observed"}
H20 = list(range(6, 121, 6)); D5 = [24, 48, 72, 96, 120]; DAY = [3, 7, 11, 15, 19]; mean = lambda v: sum(v) / len(v); esc = html.escape
LIVE = "https://trackformer-weather-lab.euler-yu.workers.dev"


def num(v, d): return f"{v:,.{d}f}"


def ticks(top, most=5):                                                    # a few clean steps from zero
    e = 10 ** math.floor(math.log10(top))
    for k in (.2, .25, .5, 1, 2, 2.5, 5):
        n = math.ceil(top / (k * e) - 1e-9)
        if n <= most: return [i * k * e for i in range(n + 1)]


def tick(v, step): return f"{v:,.0f}" if step >= 1 and step == int(step) else f"{v:.2f}".rstrip("0").rstrip(".") if step < .1 or abs(step * 10 - round(step * 10)) > 1e-9 else f"{v:.1f}"


def card(title, sub, inner, cls=""): return f'<div class="tfg-card{cls}"><p class="tfg-t">{title}</p><p class="tfg-s">{sub}</p>{inner}</div>'


def key(ms): return '<p class="tfg-key">' + "".join(f'<span><i class="k{CLS[m]}"></i>{LONG[m]}</span>' for m in ms) + "</p>"


def line(vals, xs, xt, d, unit, heads, alt, W=320, H=204, big="", names=False, top=None):
    """vals {model: values, None at the end where there are too few cases}; heads: what the readout calls each x"""
    L, T, BT, RT = (46, 14, 30, 128 if names else 50) if big else (36, 10, 24, 46); pw, ph = W - L - RT, H - T - BT; gap = 17 if big else 14
    tk = ticks(top or max(v for q in vals.values() for v in q if v is not None) * 1.03, 7 if big else 5); hi = tk[-1]; x0, x1 = xs[0], xs[-1]
    X = lambda x: L + (x - x0) / (x1 - x0) * pw; Y = lambda y: T + ph - y / hi * ph
    o = [f'<svg class="tfl{big}" viewBox="0 0 {W} {H}" role="img" tabindex="0" data-x="{"|".join(heads)}" data-u="{unit}" data-t="{T}" data-b="{T + ph}" aria-label="{esc(alt)}">']
    for y in tk: o.append(f'<line class="g" x1="{L}" x2="{L + pw}" y1="{Y(y):.1f}" y2="{Y(y):.1f}"/><text class="ax" x="{L - 6}" y="{Y(y) + 4:.1f}" text-anchor="end">{tick(y, tk[1])}</text>')
    for x, t in xt: o.append(f'<text class="ax" x="{X(x):.1f}" y="{H - 7}" text-anchor="middle">{t}</text>')
    ends = []
    for m in [k for k in vals if k != "1.4"] + ["1.4"]:                    # TrackFormer is drawn last, on top
        v = vals[m]; n = sum(q is not None for q in v); pts = " ".join(f"{X(x):.1f},{Y(y):.1f}" for x, y in zip(xs, v[:n]))
        o.append(f'<polyline class="l l{CLS[m]}" points="{pts}" data-k="{CLS[m]}" data-n="{LONG[m]}" data-v="{" ".join(num(q, d) if q is not None else "-" for q in v)}"/>')
        ends.append([Y(v[n - 1]), m, v[n - 1], X(xs[n - 1])])
    for y, m, v, x in ends: o.append(f'<circle class="d f{CLS[m]}" cx="{x:.1f}" cy="{y:.1f}" r="4"/>')
    ends.sort(); at = [e[0] for e in ends]
    for i in range(1, len(at)): at[i] = max(at[i], at[i - 1] + gap)
    over = at[-1] - (T + ph)
    if over > 0:
        at[-1] -= over
        for i in range(len(at) - 2, -1, -1): at[i] = min(at[i], at[i + 1] - gap)
    for a, (y, m, v, x) in zip(at, ends):
        if abs(a - y) > 3: o.append(f'<line class="lead l{CLS[m]}" x1="{x + 5:.1f}" y1="{y:.1f}" x2="{x + 11:.1f}" y2="{a:.1f}"/>')
        o.append(f'<text class="e" x="{x + (13 if abs(a - y) > 3 else 9):.1f}" y="{a + 4:.1f}">{num(v, d)}{" " + SHORT[m] if names else ""}</text>')
    return "".join(o) + "</svg>"


def daily(vals, d, unit, alt, xt=None, heads=None, top=None, W=250, H=172):
    return line(vals, D5, xt or [(h, f"+{h}") for h in D5], d, unit, heads or [f"+{h} h" for h in D5], alt + ": " + "; ".join(f"{LONG[m]} {', '.join(num(q, d) for q in v)}" for m, v in vals.items()) + f" {unit} at +24, +48, +72, +96 and +120 hours", W=W, H=H, top=top)


def table(head, rows): return f'<div class="table-responsive text-start"><table class="table table-sm small mb-0 tf-num{" tf-num2" if head[1] == "" else ""}"><thead><tr>' + "".join(f"<th>{h}</th>" for h in head) + "</tr></thead><tbody>" + "".join("<tr>" + "".join(f"<td>{c}</td>" for c in r) + "</tr>" for r in rows) + "</tbody></table></div>"


def numbers(t): return f'<details class="mc-details mt-2"><summary>All numbers of these graphs</summary>{t}</details>'


def fig(name, inner, cap, tab=""): return f'\n      <figure class="mc-figure tf-native" data-fig="{name}">\n        {inner}\n        <figcaption class="mc-cap">{cap}</figcaption>{tab}\n      </figure>'


# ---------- the numbers
route = {m: RW["per_storm"][m] for m in M}; per_fc = {m: RW["per_forecast"][m] for m in M}; wpm = WP["model"]; vs = RW["vs"]
assert (WP["forecasts"], WP["storms"]) == (RW["forecasts"], RW["storms"]); NF, NS = RW["forecasts"], RW["storms"]
in_wp = lambda r: r["lat"] > 0 and 100 <= r["lon"] <= 180; PC = {m: [] for m in M}; PN = []
for d in range(1, 6):                                                      # central pressure against the agencies: same rule as the live score page (all four models have it)
    c = [r for r in RO if r["day"] == d and in_wp(r) and r["truth_p"] and all(r.get(m + " p") is not None and r[m + " p"] == r[m + " p"] for m in M + ("1.3",))]; PN.append(len(c))
    for m in M: PC[m].append(mean([abs(r[m + " p"] - r["truth_p"]) for r in c]))
RN = S["rain"]["0.5"]; NR = S["rain"]["dates"][0]; ND = S["dates"][0]; exp = {"1.4": "1.4", "GFS": "GFS", "DeepMind": "DeepMind"}; real = {**exp, "1.4": "1.4 realistic"}
rmse = {m: RN[exp[m]]["rmse"] for m in M}; csi = {t: {m: RN[real[m]]["csi"][t] for m in M} for t in ("1", "5", "10", "25")}; wet = {**{m: RN[real[m]]["mean"] for m in M}, "obs": RN["observed_mean"]}
F = {k: {m: S["fields"][k]["rmse"][m] for m in M} for k in S["fields"] if k.startswith("mid") and "|globe|" in k}; g1 = lambda k: F["mid1|globe|" + k]; g2 = lambda k: F["mid2.5|globe|" + k]
G = REG["Whole globe"]; ocean = {m: mean([G[m][i] for i in DAY]) for m in ("1.4", "GFS")}

# ---------- 1. every test at a glance
glance = [("Route, all leads", "typhoons", "km", {m: mean(route[m]) for m in M}, 0, 0), ("Route at +120 h", "typhoons", "km", {m: route[m][-1] for m in M}, 0, 0), ("Direction of motion", "typhoons", "degrees", {m: wpm[m]["direction_all"] for m in M}, 1, 0), ("Speed of motion", "typhoons", "km/h", {m: wpm[m]["speed_all"] for m in M}, 1, 0),
          ("Central pressure", "typhoons", "hPa", {m: mean(PC[m]) for m in M}, 1, 0), ("Route, every ocean", "all cyclones", "km", ocean, 0, 0), ("Rain amount", "Western Pacific", "mm in 6 h", {m: mean(rmse[m]) for m in M}, 2, 0), ("Rain, 1 mm or more", "Western Pacific", "hit score", {m: mean(csi["1"][m]) for m in M}, 1, 1),
          ("Rain, 10 mm or more", "Western Pacific", "hit score", {m: mean(csi["10"][m]) for m in M}, 1, 1), ("Wind at 10 m", "globe", "m/s", {m: mean(g1("wind10")[m]) for m in M}, 2, 0), ("Temperature, 2 m", "globe", "K", {m: mean(g1("t2m")[m]) for m in M}, 2, 0), ("Sea-level pressure", "globe", "hPa", {m: mean(g1("slp_low")[m]) for m in M}, 2, 0)]


def bars(v, d, hib):
    order = sorted(v, key=v.get, reverse=bool(hib)); even = abs(v[order[1]] / v[order[0]] - 1) < .01; tag = {order[0]: "even", order[1]: "even"} if even else {order[0]: "best"}; hi = max(v.values())
    return '<ul class="tfb">' + "".join(f'<li><span>{SHORT[m]}</span>{f"<em>{tag[m]}</em>" if m in tag else ""}<b>{num(q, d)}</b><i class="f{CLS[m]}" style="width:{100 * q / hi:.1f}%"></i></li>' for m, q in v.items()) + "</ul>"


f_glance = '<div class="tfg">' + key(M) + '<div class="tfg-grid tfg-grid--4">' + "".join(card(t, f'{w}, {u}<br>{"higher" if hib else "lower"} is better', bars(v, d, hib)) for t, w, u, v, d, hib in glance) + "</div></div>"

# ---------- 2. typhoon routes: the big graph, storm by storm, pressure, direction
alt = f"Route error of {NF} forecasts of {NS} typhoons at +24, +48, +72, +96 and +120 hours: " + "; ".join(f"{LONG[m]} {', '.join(num(route[m][i], 0) for i in DAY)} km" for m in M)
hd = [f"+{h} h, {n} forecasts" for h, n in zip(H20, RW["points"])]; al = {m: mean(route[m]) for m in M}
big = line(route, H20, [(h, f"+{h} h") for h in range(12, 121, 12)], 0, "km", hd, alt, W=860, H=400, big=" tfw", names=True) + line(route, H20, [(h, f"+{h}") for h in D5], 0, "km", hd, alt, W=360, H=300, big=" tfn")
c_big = card("Route error of typhoons, Western Pacific", f"km from the official track, by hours ahead &middot; {NF} forecasts of {NS} storms &middot; mean of all leads: " + ", ".join(f"{SHORT[m]} {num(al[m], 0)}" for m in M), big, " tfg-span")
c_p = card("Central pressure error", f"hPa &middot; against the agencies &middot; {PN[0]} forecasts at +24&nbsp;h, {PN[4]} at&nbsp;+120&nbsp;h", daily(PC, 1, "hPa", "Central pressure error, Western Pacific", W=380, H=220))
DR = {m: wpm[m]["direction"] for m in M}
c_d = card("Direction of motion", "degrees off, motion of each day &middot; days on which the storm moved over 100 km", daily(DR, 1, "°", "Error in the direction of each day's motion", W=380, H=220))


def scatter(b):                                                            # both axes count in doublings: most storms lie between 50 and 500 km, a few far beyond
    j = 4 if b == "GFS" else 5; rows = WP["rows"]; W, H = 380, 340; L, BT, T, RT = 62, 42, 10, 10; pw, ph = W - L - RT, H - T - BT; lo, hi = 40, 1500; win = sum(r[3] < r[j] for r in rows)
    assert all(lo < q < hi for r in rows for q in (r[3], r[j])); f = lambda v: math.log(v / lo) / math.log(hi / lo); X = lambda x: L + f(x) * pw; Y = lambda y: T + ph - f(y) * ph
    o = [f'<svg class="tfs" viewBox="0 0 {W} {H}" role="img" tabindex="0" data-o="{LONG[b]}" aria-label="One dot for each storm: mean route error of TrackFormer 1.4 against {LONG[b]}. TrackFormer is closer on {win} of {len(rows)} storms.">', f'<polygon class="f14 tint" points="{X(lo):.1f},{Y(lo):.1f} {X(hi):.1f},{Y(hi):.1f} {X(hi):.1f},{Y(lo):.1f}"/>']
    for k in (50, 100, 200, 500, 1000): o.append(f'<line class="g" x1="{X(k):.1f}" x2="{X(k):.1f}" y1="{T}" y2="{T + ph}"/><line class="g" x1="{L}" x2="{L + pw}" y1="{Y(k):.1f}" y2="{Y(k):.1f}"/><text class="ax" x="{X(k):.1f}" y="{T + ph + 15}" text-anchor="middle">{k:,.0f}</text><text class="ax" x="{L - 6}" y="{Y(k) + 4:.1f}" text-anchor="end">{k:,.0f}</text>')
    o.append(f'<line class="diag" x1="{X(lo):.1f}" y1="{Y(lo):.1f}" x2="{X(hi):.1f}" y2="{Y(hi):.1f}"/><text class="ax" x="{X(hi) - 6:.1f}" y="{Y(lo) - 9:.1f}" text-anchor="end">TrackFormer closer</text><text class="ax" x="{X(lo) + 8:.1f}" y="{T + 14}">{SHORT[b]} closer</text>')
    for r in sorted(rows, key=lambda r: -r[2]): o.append(f'<circle class="dot f{"14" if r[3] < r[j] else CLS[b]}" cx="{X(r[j]):.1f}" cy="{Y(r[3]):.1f}" r="{3 + .32 * r[2]:.1f}" data-l="{esc(r[0])} {r[1]}" data-n="{r[2]}" data-a="{num(r[3], 0)}" data-b="{num(r[j], 0)}"/>')
    o.append(f'<text class="ax" x="{L + pw / 2:.1f}" y="{H - 6}" text-anchor="middle">{LONG[b]}, km</text><text class="ax" transform="translate(11 {T + ph / 2:.1f}) rotate(-90)" text-anchor="middle">TrackFormer 1.4, km</text></svg>')
    return card(f"Storm by storm, against {SHORT[b]}", f"one dot for each storm, mean route error, logarithmic axes &middot; TrackFormer is closer on {win} of {len(rows)}", "".join(o))


t_route = table(["Route error, km", "Forecasts"] + [LONG[m] for m in M], [[f"+{h} h", n] + [num(route[m][i], 0) for m in M] for i, (h, n) in enumerate(zip(H20, RW["points"]))]) + table(["By day", "", "+24 h", "+48 h", "+72 h", "+96 h", "+120 h"], [[n if k == 0 else "", LONG[m]] + [num(q, 1) for q in v[m]] for n, v in (("Central pressure, hPa", PC), ("Direction, degrees", DR), ("Speed, km/h", {m: wpm[m]["speed"] for m in M})) for k, m in enumerate(M)])
rg = lambda m: f"{vs['per_storm|' + m]['all leads'][1]:.0f}&nbsp;% to {vs['per_storm|' + m]['all leads'][2]:+.0f}&nbsp;%".replace("-", "&minus;"); md = {m: wpm[m]["median"][3] for m in M}; assert md["DeepMind"] < md["GFS"] < md["1.4"] and wpm["1.4"]["far24"] < min(wpm["GFS"]["far24"], wpm["DeepMind"]["far24"])
three = lambda v: " / ".join(num(v[i], 0) for i in (3, 11, 19))
f_route = fig("typhoons", '<div class="tfg">' + key(M) + '<div class="tfg-grid tfg-grid--2">' + c_big + scatter("GFS") + scatter("DeepMind") + c_p + c_d + "</div></div>",
              f"Western Pacific, July&nbsp;2025 to November&nbsp;2026; each storm counts once. TrackFormer&nbsp;1.4 gives a position every 24&nbsp;hours, and the points between are filled in. With {NS} storms the differences are within what chance can do: the 90&nbsp;% range of TrackFormer against GFS is {rg('GFS')}, against DeepMind {rg('DeepMind')}. "
              f"One day ahead {wpm['1.4']['far24']} of the {NF} TrackFormer forecasts are more than 300&nbsp;km off, {wpm['GFS']['far24']} of GFS and {wpm['DeepMind']['far24']} of DeepMind; the typical (median) error there is {num(md['1.4'], 0)}, {num(md['GFS'], 0)} and {num(md['DeepMind'], 0)}&nbsp;km. "
              f"When every forecast counts once, long-lived storms weigh more and GFS is ahead from +54&nbsp;h: {three(per_fc['1.4'])}&nbsp;km for TrackFormer and {three(per_fc['GFS'])}&nbsp;km for GFS at +24 / +72 / +120&nbsp;h. Larger dots are storms with more forecasts.", numbers(t_route))
assert all((per_fc["1.4"][i] < per_fc["GFS"][i]) == (H20[i] < 54) for i in range(20))

# ---------- 3. every ocean
ON = [("Whole globe", "All oceans"), ("Eastern Pacific", "Eastern Pacific"), ("North Atlantic", "North Atlantic"), ("South Indian", "South Indian Ocean"), ("South Pacific", "South Pacific"), ("North Indian", "North Indian Ocean")]; M2 = ("1.4", "GFS"); oc = []
for k, n in ON:
    r = REG[k]; last = max(i for i in DAY if r["1.4"][i] is not None); v = {m: r[m] for m in M2}
    a = f"Route error, {n}, at +24 to +{H20[last]} hours by day: " + "; ".join(f"{LONG[m]} {', '.join(num(v[m][i], 0) for i in DAY if v[m][i] is not None)} km" for m in M2)
    oc.append(card(n, f"km &middot; {r['points'][3]:,} forecasts at +24&nbsp;h, {r['points'][last]} at&nbsp;+{H20[last]}&nbsp;h", line(v, H20, [(h, f"+{h}") for h in D5], 0, "km", [f"+{h} h, {p:,} forecasts" for h, p in zip(H20, r["points"])], a, W=250, H=172, top=700)))
assert all(REG[k]["1.4"][3] < REG[k]["GFS"][3] for k, _ in ON) and all(REG[k]["1.4"][i] > REG[k]["GFS"][i] for k in ("Whole globe", "Eastern Pacific", "South Indian", "South Pacific") for i in DAY[1:]) and all(REG[k]["1.4"][i] < REG[k]["GFS"][i] for k in ("North Atlantic", "North Indian") for i in DAY if REG[k]["1.4"][i] is not None)
f_ocean = fig("oceans", '<div class="tfg">' + key(M2) + '<div class="tfg-grid tfg-grid--3">' + "".join(oc) + "</div></div>",
              "Distance to the official best track from 1&nbsp;July&nbsp;2025, all six graphs on one scale; every forecast counts once. One day ahead TrackFormer is closer on average in every ocean. From two days on GFS is closer, except in the North Atlantic and the North Indian Ocean, where there are few forecasts.",
              numbers(table(["Route error, km", "", "+24 h", "+48 h", "+72 h", "+96 h", "+120 h"], [[n if j == 0 else "", LONG[m]] + [num(REG[k][m][i], 0) if REG[k][m][i] is not None else "&ndash;" for i in DAY] for k, n in ON for j, m in enumerate(M2)])))

# ---------- 4. everything with GFS set to 100
sc = [(f"Typhoons and cyclones, from 1 July 2025", [("Typhoon route, all leads", {m: mean(route[m]) for m in M}, 0, " km", 0), ("Typhoon route at +120 h", {m: route[m][-1] for m in M}, 0, " km", 0), ("Cyclone route, every ocean", ocean, 0, " km", 0), ("Direction of motion", {m: wpm[m]["direction_all"] for m in M}, 1, "&deg;", 0), ("Speed of motion", {m: wpm[m]["speed_all"] for m in M}, 1, " km/h", 0), ("Central pressure", {m: mean(PC[m]) for m in M}, 1, " hPa", 0)]),
      (f"Rain, Western Pacific, {NR} forecasts", [("Rain amount", {m: mean(rmse[m]) for m in M}, 2, " mm", 0)] + [(f"Rain of {t} mm or more, hit score", {m: mean(csi[t][m]) for m in M}, 1, "", 1) for t in ("1", "10", "25")]),
      (f"Global maps, {ND} forecasts", [("Wind at 10 m", {m: mean(g1("wind10")[m]) for m in M}, 2, " m/s", 0), ("Temperature at 2 m", {m: mean(g1("t2m")[m]) for m in M}, 2, " K", 0), ("Sea-level pressure", {m: mean(g1("slp_low")[m]) for m in M}, 2, " hPa", 0), ("Wind at 850 hPa", {m: mean(g2("w850")[m]) for m in M}, 2, " m/s", 0), ("Wind at 200 hPa", {m: mean(g2("w200")[m]) for m in M}, 2, " m/s", 0), ("Height of 500 hPa", {m: mean(g2("z500")[m]) for m in M}, 1, " m", 0)])]
A0, A1 = 50, 180; pos = lambda r: (min(max(r, A0), A1) - A0) / (A1 - A0) * 100; mid = pos(100)
o = [f'<div class="tfg tfg-sc"><div class="tfg-sc__head"><span></span><span class="tfg-sc__axis"><b style="right:{100 - mid + 1.2:.1f}%">&larr; ahead of GFS</b><b style="left:{mid + 1.2:.1f}%">behind GFS &rarr;</b></span><span></span></div>']
for g, rows in sc:
    o.append(f'<p class="tfg-sc__g">{g}</p>')
    for lab, v, d, u, hib in rows:
        rel = lambda m: 100 * (v["GFS"] / v[m] if hib else v[m] / v["GFS"]); r = rel("1.4"); lo, hi = sorted((mid, pos(r))); ahead = r < 100; assert A0 < r < A1 and all(A0 < rel(m) < A1 for m in v), (lab, r)
        mark = f'<i class="dia" style="left:{pos(rel("DeepMind")):.1f}%" title="Google DeepMind {num(v["DeepMind"], d)}{u}"></i>' if "DeepMind" in v else ""; side = f"right:{100 - lo + 1.2:.1f}%" if ahead else f"left:{hi + 1.2:.1f}%"
        o.append(f'<div class="tfg-sc__row"><span class="tfg-sc__lab">{lab}</span><span class="tfg-sc__track"><i class="bar {"b14" if ahead else "bg-gfs"}" style="left:{lo:.1f}%;width:{hi - lo:.1f}%"></i><i class="mid" style="left:{mid:.1f}%"></i>{mark}<em style="{side}">{abs(r - 100):.0f}&nbsp;% {"ahead" if ahead else "behind"}</em></span><span class="tfg-sc__val">{num(v["1.4"], d)}{u} <small>&middot; GFS {num(v["GFS"], d)}{" &middot; DeepMind " + num(v["DeepMind"], d) if "DeepMind" in v else ""}</small></span></div>')
o.append('<p class="tfg-key mt-2"><span><i class="k14"></i>TrackFormer 1.4 ahead of GFS</span><span><i class="kg"></i>TrackFormer 1.4 behind GFS</span><span><i class="dia dia--k"></i>Google DeepMind, same scale</span></p></div>')
f_score = fig("scorecard", "".join(o), "The same tests with NOAA GFS set to 100, as means over the five forecast days. A bar to the left means a smaller error than GFS, or a better hit score.")

# ---------- 5. rain
DT = [(h, f"day {i + 1}") for i, h in enumerate(D5)]; DH = [f"day {i + 1}" for i in range(5)]
rc = [card("Rain error", "mm in 6 h &middot; lower is better", daily(rmse, 2, "mm", "Rain error", DT, DH))]
rc += [card(f"Rain of {t} mm or more", "hit score, 0 to 100 &middot; higher is better", daily(csi[t], 1, "points", f"Hit score for six-hour rain of {t} mm or more", DT, DH)) for t in ("1", "5", "10", "25")]
rc.append(card("Mean rain", "mm in 6 h &middot; closest to observed is best", daily(wet, 2, "mm", "Mean rain", DT, DH)))
assert all(rmse["1.4"][i] < min(rmse["GFS"][i], rmse["DeepMind"][i]) for i in range(5)) and all(csi[t]["1.4"][i] > max(csi[t]["GFS"][i], csi[t]["DeepMind"][i]) for t in ("10", "25") for i in range(5)) and all(csi[t]["1.4"][i] > csi[t]["GFS"][i] for t in csi for i in range(5))
f_rain = fig("rain", '<div class="tfg">' + key(M + ("obs",)) + '<div class="tfg-grid tfg-grid--3">' + "".join(rc) + "</div></div>",
             f"Western Pacific, 0&ndash;60&deg;N and 100&ndash;180&deg;E, {NR} forecasts, six-hour rain on 0.5&deg; cells against NOAA CMORPH satellite rain. TrackFormer learned from that satellite rain, which favours it. The error is that of its expected rain; the other graphs use its realistic rain map. Hit score: cells where that much rain was forecast and also fell, as a share of all cells where it was forecast or fell. "
             f"Over the whole belt from 60&deg;N to 60&deg;S (40 forecasts) the error is {BELT['1.4'][0]:.2f} to {BELT['1.4'][-1]:.2f}&nbsp;mm, against {BELT['GFS'][0]:.2f} to {BELT['GFS'][-1]:.2f}&nbsp;mm for GFS.",
             numbers(table(["Six-hour rain", ""] + DH, [[n if j == 0 else "", LONG[m]] + [num(q, d) for q in v[m]] for n, v, d in [("Error, mm", rmse, 2)] + [(f"Hit score, {t} mm or more", csi[t], 1) for t in csi] + [("Mean rain, mm", wet, 2)] for j, m in enumerate(v)])))

# ---------- 6. global maps
GM = [("Sea-level pressure", "hPa", g1("slp_low"), 2), ("Wind at 10 m", "m/s", g1("wind10"), 2), ("Temperature at 2 m", "K", g1("t2m"), 2), ("Temperature at 2 m, land only", "K", g1("t2m_land"), 2), ("Temperature at 850 hPa", "K", g2("t850"), 2), ("Wind at 850 hPa", "m/s", g2("w850"), 2), ("Wind at 500 hPa", "m/s", g2("w500"), 2), ("Height of 500 hPa", "m", g2("z500"), 1), ("Wind at 200 hPa", "m/s", g2("w200"), 2)]
assert all(v["GFS"][i] < v["1.4"][i] and v["DeepMind"][i] < v["1.4"][i] for n, _, v, _ in GM if n in ("Sea-level pressure", "Temperature at 850 hPa", "Wind at 850 hPa", "Wind at 500 hPa", "Height of 500 hPa", "Wind at 200 hPa") for i in range(5))
W10, T2 = g1("wind10"), g1("t2m"); assert [W10["1.4"][i] < W10["GFS"][i] for i in range(5)] == [False, False, False, True, True] and [T2["1.4"][i] < T2["GFS"][i] for i in range(5)] == [False] * 4 + [True] and all(v["DeepMind"][i] < v["1.4"][i] for v in (W10, T2) for i in range(5))
f_maps = fig("maps", '<div class="tfg">' + key(M) + '<div class="tfg-grid tfg-grid--3">' + "".join(card(n, f"{u} &middot; lower is better", daily(v, d, u, n + ", globe")) for n, u, v, d in GM) + "</div></div>",
             f"Root-mean-square error over the globe by hours ahead, {ND} forecasts. The truth is halfway between the NOAA analysis, from which TrackFormer and GFS start, and ERA5, from which DeepMind starts, so that no side is favoured. Near the ground at 1&deg;, upper air at 2.5&deg;; pressure without ground above 1,000&nbsp;m.",
             numbers(table(["Global error", "", "+24 h", "+48 h", "+72 h", "+96 h", "+120 h"], [[f"{n}, {u}" if j == 0 else "", LONG[m]] + [num(q, d) for q in v[m]] for n, u, v, d in GM for j, m in enumerate(M)])))

assert route["1.4"][3] < min(route["GFS"][3], route["DeepMind"][3]) and all(PC["1.4"][i] > max(PC["GFS"][i], PC["DeepMind"][i]) for i in range(5)) and vs["per_storm|GFS"]["all leads"][1] < 0 < vs["per_storm|GFS"]["all leads"][2] and vs["per_storm|DeepMind"]["all leads"][1] < 0 < vs["per_storm|DeepMind"]["all leads"][2]
sec = f'''<!-- Results -->
    <div class="mb-4">
      <h2 class="mc-h2" id="results">Results</h2>
      <p class="small mb-3">Every result is from 1&nbsp;July&nbsp;2025 or later, after the training period of every model shown: one forecast a day at 00&nbsp;UTC, and all lines of a graph use the same forecasts. NOAA GFS is the operational American forecast. Google DeepMind is WeatherNext Cyclones Mini, one member, trained through 2023. Both are shown for comparison only and are never an input. The <a href="{LIVE}/benchmark" target="_blank" rel="noopener noreferrer">score page of the live site</a> has more graphs.</p>{fig("glance", f_glance, "Every test at a glance, as means over the five forecast days; &ldquo;even&rdquo; is a difference under 1&nbsp;%. The hit score counts the cells where that much rain was forecast and also fell, as a share of all cells where it was forecast or fell. Point at a graph below, or use the arrow keys, to read its values.")}
      <ul class="mc-steps mb-3">
        <li><strong>Rain is TrackFormer&rsquo;s strength.</strong> Its rain error is the lowest of the three on every forecast day, and it places heavy rain, 10&nbsp;mm or more in six hours, best on every day</li>
        <li><strong>Typhoon routes are close to GFS.</strong> {num(al["1.4"], 0)}&nbsp;km over all leads, against {num(al["GFS"], 0)} for GFS and {num(al["DeepMind"], 0)} for DeepMind. One day ahead TrackFormer has the lowest mean of the three, because it loses a storm less often</li>
        <li><strong>Near the ground</strong> its wind is ahead of GFS from +96&nbsp;h and its temperature at +120&nbsp;h; DeepMind is ahead of both</li>
        <li><strong>GFS and DeepMind are better</strong> at the depth of cyclones, at global pressure and in the upper air, at every lead</li>
      </ul>

      <h3 class="tf-h3" id="typhoon-routes">Typhoon routes</h3>{f_route}

      <h3 class="tf-h3" id="every-ocean">Every ocean</h3>{f_ocean}

      <h3 class="tf-h3" id="against-gfs">Every test against GFS</h3>{f_score}

      <h3 class="tf-h3" id="rain-scores">Rain</h3>{f_rain}

      <h3 class="tf-h3" id="map-scores">Global weather maps</h3>{f_maps}
    </div>

    '''
import re
assert not re.search(r"\bnan\b|\bNone\b", sec), "a number is missing"
P = Path(__file__).resolve().parents[2] / "trackformer.html"; t = P.read_text(); a, b = "<!-- Results -->", "<!-- Use and limits -->"; assert t.count(a) == t.count(b) == 1
i, j = t.index(a), t.index(b); P.write_text(t[:i] + sec + t[j:])
print("section", len(sec), "bytes, was", j - i); print({m: round(al[m], 1) for m in M}, {k: [round(x, 2) for x in v] for k, v in PC.items()}, PN); [print(f"  {t:32s}", {m: round(q, d) for m, q in v.items()}) for t, _, _, v, d, _ in glance]
