import json, csv, math, re, html, datetime as dt
import os; S = os.environ["TF_WORK"]
E = S + "/ev/"
U = json.load(open(E + "typhoons.json"))["periods"][0]
X = json.load(open(E + "typhoon_measures.json"))
MP = json.load(open(E + "maps.json")); RS = json.load(open(E + "rain.json")); AT = json.load(open(E + "scores.json"))
st = lambda ms: next(t for t in X["sets"] if t["models"] == ms)
CLS = {"1.3": "13", "1.2": "12", "1.1": "11", "GFS": "g", "1.3 map": "m", "obs": "o"}
SHORT = {"1.3": "1.3", "1.2": "1.2", "1.1": "1.1", "GFS": "GFS", "1.3 map": "sampled", "obs": "observed"}
LONG = {"1.3": "TrackFormer 1.3", "1.2": "TrackFormer 1.2", "1.1": "TrackFormer 1.1", "GFS": "NOAA GFS", "1.3 map": "1.3 · one sampled map", "obs": "Observed"}
DASH = {"GFS", "obs"}
def nice(v):
    e = 10 ** math.floor(math.log10(v)); 
    for m in (1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10):
        if m * e >= v: return m * e
def fnum(v):
    return f"{v:,.0f}" if abs(v) >= 100 or v == int(v) else (f"{v:.1f}" if abs(v) >= 10 else f"{v:g}")
def card(title, sub, inner, extra=""):
    return f'<div class="tfg-card{extra}"><p class="tfg-t">{title}</p><p class="tfg-s">{sub}</p>{inner}</div>'
def key(ms):
    return '<p class="tfg-key">' + "".join(f'<span><i class="k{CLS[m]}{" kd" if m in DASH else ""}"></i>{LONG[m]}</span>' for m in ms) + "</p>"

def linechart(vals, xs, xt, fmt, label=True, W=320, H=200, R=None, alt="", sm=True):
    """vals: {model: [..]}, xs numeric x, xt: [(x, label)], fmt: end-label format"""
    R = (92 if label else 10) if R is None else R
    L, T, B = 42, 10, 24; pw, ph = W - L - R, H - T - B
    top = nice(max(max(v) for v in vals.values()) * 1.02); x0, x1 = xs[0], xs[-1]
    Xp = lambda x: L + (x - x0) / (x1 - x0) * pw; Yp = lambda y: T + ph - y / top * ph
    o = [f'<svg{' class="sm"' if sm else ''} viewBox="0 0 {W} {H}" role="img" aria-label="{html.escape(alt)}">']
    for k in range(5):
        y = top * k / 4; o.append(f'<line class="g" x1="{L}" x2="{L+pw}" y1="{Yp(y):.1f}" y2="{Yp(y):.1f}"/><text class="ax" x="{L-5}" y="{Yp(y)+3.5:.1f}" text-anchor="end">{fnum(y)}</text>')
    for x, t in xt: o.append(f'<text class="ax" x="{Xp(x):.1f}" y="{H-6}" text-anchor="middle">{t}</text>')
    ends = []
    for m, v in sorted(vals.items(), key=lambda kv: -kv[1][-1]):
        c = CLS[m]; pts = " ".join(f"{Xp(x):.1f},{Yp(y):.1f}" for x, y in zip(xs, v))
        o.append(f'<polyline class="l l{c}{" ld" if m in DASH else ""}" points="{pts}"/>')
        if len(xs) <= 6 or not sm: o += [f'<circle class="f{c}" cx="{Xp(x):.1f}" cy="{Yp(y):.1f}" r="2.4"/>' for x, y in zip(xs, v)]
        ends.append([Yp(v[-1]), m, v[-1]])
    if label:
        ends.sort(); 
        for i in range(1, len(ends)): ends[i][0] = max(ends[i][0], ends[i-1][0] + 14)
        over = ends[-1][0] - (T + ph)
        if over > 0:
            ends[-1][0] -= over
            for i in range(len(ends) - 2, -1, -1): ends[i][0] = min(ends[i][0], ends[i+1][0] - 14)
        for y, m, v in ends: o.append(f'<text class="e t{CLS[m]}" x="{L+pw+6}" y="{y+3.5:.1f}">{SHORT[m]} {fmt % v}</text>')
    o.append("</svg>"); return "".join(o)

def barchart(ms, v, fmt, hib, alt=""):
    W, H, T, B = 200, 156, 22, 24; n = len(ms); best = (max if hib else min)(range(n), key=lambda j: v[j]); top = max(v) * 1.05
    slot = W / n; bw = min(44, slot * .66); o = [f'<svg class="sm" viewBox="0 0 {W} {H}" role="img" aria-label="{html.escape(alt)}">', f'<line class="g" x1="0" x2="{W}" y1="{H-B}" y2="{H-B}"/>']
    for j, (m, y) in enumerate(zip(ms, v)):
        h = y / top * (H - T - B); x = slot * j + (slot - bw) / 2; c = CLS[m]; b = j == best
        o.append(f'<rect class="f{c}{"" if b else " dim"}" x="{x:.1f}" y="{H-B-h:.1f}" width="{bw:.1f}" height="{h:.1f}" rx="3"/>')
        o.append(f'<text class="{"bv" if b else "ax"}" x="{x+bw/2:.1f}" y="{H-B-h-5:.1f}" text-anchor="middle">{fmt % y}</text>')
        if b and h > 26: o.append(f'<text class="best" x="{x+bw/2:.1f}" y="{H-B-h/2+3.5:.1f}" text-anchor="middle">BEST</text>')
        o.append(f'<text class="e t{c}" x="{x+bw/2:.1f}" y="{H-6}" text-anchor="middle">{SHORT[m]}</text>')
    o.append("</svg>"); return "".join(o)

F = {}
LEAD = list(range(6, 121, 6)); XT = [(h, f"+{h} h") for h in (24, 48, 72, 96, 120)]
S3 = st(["1.3", "1.2", "GFS"]); R3, P3 = S3["route"], S3["pressure"]; R4 = st(["1.3", "1.2", "1.1", "GFS"])["route"]
UR = U["route"]["1.3+1.2+GFS"]; UP = U["pressure"]["1.3+1.2+GFS"]; U4 = U["route"]["1.3+1.2+1.1+GFS"]
T = next(t for t in MP["tables"] if t["truth"] == "gfs" and t["models"] == ["1.3", "GFS"]); g = lambda k, m: T["rmse"][m]["globe"][k][2]
RM = {m: RS["models"][m] for m in ("1.3", "GFS")}   # the release scores one 1.3 rain output, the expected rain (model repo, 6 Dec 2026)
assert R3["forecasts"] == 582 and R3["storms"] == 83 and round(UR["1.3"]["mean"]) == 228 and round(UR["GFS"]["mean"]) == 240

# ---------- bars
rows = [("Route error, all leads", UR["1.3"]["mean"], UR["GFS"]["mean"], UR["1.2"]["mean"], "%.0f km", 0),
        ("Route error at +120 h", R3["1.3"]["err_by_lead"][19], R3["GFS"]["err_by_lead"][19], R3["1.2"]["err_by_lead"][19], "%.0f km", 0),
        ("Direction of motion", R3["1.3"]["head_mean"], R3["GFS"]["head_mean"], R3["1.2"]["head_mean"], "%.1f°", 0),
        ("Speed of motion", R3["1.3"]["speed_abs"], R3["GFS"]["speed_abs"], R3["1.2"]["speed_abs"], "%.1f km/h", 0),
        ("Central pressure", UP["1.3"]["mean"], UP["GFS"]["mean"], UP["1.2"]["mean"], "%.1f hPa", 0),
        ("Rain amount error", RM["1.3"]["rmse"], RM["GFS"]["rmse"], None, "%.2f mm", 0),
        ("Light rain placed right · 1 mm", 100 * RM["1.3"]["csi"]["1"], 100 * RM["GFS"]["csi"]["1"], None, "%.1f", 1),
        ("Heavy rain placed right · 10 mm", 100 * RM["1.3"]["csi"]["10"], 100 * RM["GFS"]["csi"]["10"], None, "%.1f", 1),
        ("10 m wind", g("w10", "1.3"), g("w10", "GFS"), None, "%.2f m/s", 0),
        ("Sea-level pressure", g("slp", "1.3"), g("slp", "GFS"), None, "%.2f hPa", 0)]
X11 = {0: U4["1.1"]["mean"], 1: R4["1.1"]["err_by_lead"][19], 2: R4["1.1"]["head_mean"], 3: R4["1.1"]["speed_abs"]}
grp = {0: "Typhoons", 5: "Rain", 8: "Global maps, +72 h"}; cur = ""; cards = []
for i, (lab, a, b, c, fmt, hib) in enumerate(rows):
    cur = grp.get(i, cur); ms = ["1.3"] + (["1.2"] if c is not None else []) + (["1.1"] if i in X11 else []) + ["GFS"]; v = [a] + ([c] if c is not None else []) + ([X11[i]] if i in X11 else []) + [b]
    cards.append(card(lab, f"{cur} · {'higher' if hib else 'lower'} is better", barchart(ms, v, fmt, hib, f"{lab}: " + ", ".join(f"{LONG[m]} {fmt % y}" for m, y in zip(ms, v)))))
F["unseen_bars"] = '<div class="tfg tfg-grid tfg-grid--5">' + "".join(cards) + "</div>"

# ---------- typhoons, lead by lead + storm by storm
n = f'{R3["forecasts"]} forecasts, {R3["storms"]} storms'
c1 = card("Route error", f"km · {n} · mean of all leads: 1.3 {UR['1.3']['mean']:.0f}, GFS {UR['GFS']['mean']:.0f}, 1.2 {UR['1.2']['mean']:.0f}, 1.1 {U4['1.1']['mean']:.0f} km", linechart({m: R4[m]["err_by_lead"] for m in ("1.3", "1.2", "1.1", "GFS")}, LEAD, [(h, f"+{h} h") for h in range(12, 121, 12)], "%.0f km", W=720, H=360, R=96, alt="Route error by forecast lead", sm=False), " tfg-span")
c2 = card("Central pressure error", f'hPa · {P3["forecasts"]} forecasts', linechart({m: P3[m]["err_by_lead"] for m in ("1.3", "1.2", "GFS")}, LEAD, XT, "%.1f hPa", alt="Central pressure error by forecast lead"))
c3 = card("Direction of motion", "heading error of each 6 h step, degrees", linechart({m: R4[m]["head_by_step"] for m in ("1.3", "1.2", "1.1", "GFS")}, LEAD, XT, "%.0f°", alt="Direction error of motion by forecast lead"))
st_rows = []
for r in csv.DictReader(open(E + "storms.csv")):
    if int(r["year"]) >= 2024 and r["t13"] and r["t12"] and r["tgfs"] and int(r["scored"]) > 0 and "GFS" in r["compared"]:
        st_rows.append((r["name"], int(r["year"]), float(r["t13"]), float(r["t12"]), float(r["tgfs"]), int(r["scored"])))
print("storm rows", len(st_rows), sum(r[2] < r[4] for r in st_rows), sum(r[2] < r[3] for r in st_rows))
def scatter(bi, b):
    W = H = 300; L, B, T_, R = 50, 40, 8, 8; pw, ph = W - L - R, H - T_ - B; mx = max(max(r[2], r[bi]) for r in st_rows) * 1.05; win = sum(r[2] < r[bi] for r in st_rows)
    Xp = lambda x: L + x / mx * pw; Yp = lambda y: T_ + ph - y / mx * ph; step = 250 if mx > 1000 else 200
    o = [f'<svg class="sm" viewBox="0 0 {W} {H}" role="img" aria-label="One dot per storm: TrackFormer 1.3 route error against {LONG[b]} route error. 1.3 is closer on {win} of {len(st_rows)} storms.">',
         f'<polygon class="f13 tint" points="{Xp(0)},{Yp(0)} {Xp(mx)},{Yp(mx)} {Xp(mx)},{Yp(0)}"/>']
    k = 0
    while k <= mx:
        o.append(f'<line class="g" x1="{Xp(k):.1f}" x2="{Xp(k):.1f}" y1="{T_}" y2="{T_+ph}"/><line class="g" x1="{L}" x2="{L+pw}" y1="{Yp(k):.1f}" y2="{Yp(k):.1f}"/><text class="ax" x="{Xp(k):.1f}" y="{T_+ph+13}" text-anchor="middle">{k}</text><text class="ax" x="{L-5}" y="{Yp(k)+3.5:.1f}" text-anchor="end">{k}</text>'); k += step
    o.append(f'<line class="diag" x1="{Xp(0)}" y1="{Yp(0)}" x2="{Xp(mx)}" y2="{Yp(mx)}"/>')
    for nm, yr, y13, y12, yg, nn in sorted(st_rows, key=lambda r: -r[5]):
        x = (y12, yg)[bi - 3]; c = "13" if y13 < x else CLS[b]
        o.append(f'<circle class="dot f{c}" cx="{Xp(x):.1f}" cy="{Yp(y13):.1f}" r="{.62*math.sqrt((10+9*nn)/math.pi):.1f}"><title>{html.escape(nm.title())} {yr}: 1.3 {y13:.0f} km, {SHORT[b]} {x:.0f} km, {nn} forecasts</title></circle>')
    o.append(f'<text class="e t13" x="{L+pw-6}" y="{T_+ph-8}" text-anchor="end">1.3 closer</text><text class="e t{CLS[b]}" x="{L+8}" y="{T_+14}">{SHORT[b]} closer</text>')
    o.append(f'<text class="ax" x="{L+pw/2}" y="{H-3}" text-anchor="middle">{LONG[b]} route error (km)</text><text class="ax" transform="translate(10 {T_+ph/2}) rotate(-90)" text-anchor="middle">1.3 route error (km)</text></svg>')
    return card(f"Storm by storm: 1.3 against {SHORT[b]}", f"one dot per storm, mean route error · 1.3 closer on {win} of {len(st_rows)}", "".join(o))
tab = [("Speed error of 6 h motion (km/h)", "speed_abs", "%.1f", R3, min), ("Path distance (km)", "frechet", "%.0f", R3, min), ("Motion similarity (1 = same)", "motion_similarity", "%.2f", R3, max),
       ("Pressure curve similarity", "curve_similarity", "%.2f", P3, max), ("24 h pressure change error (hPa)", "change24", "%.1f", P3, min), ("15 hPa / 24 h falls forecast", "deepening_capture", "%.0f%%", P3, max)]
tr = ""
for lab, k, f, src, best in tab:
    v = {m: src[m][k] * (100 if "capture" in k else 1) for m in ("1.3", "1.2", "GFS")}; b = best(v, key=v.get)
    tr += f"<tr><td>{lab}</td>" + "".join(f'<td{" class=tf-best" if m == b else ""}>{f % v[m]}</td>' for m in ("1.3", "1.2", "GFS")) + "</tr>"
c6 = card("Other measures", "same forecasts · bold = best", f'<table class="tfg-tab"><thead><tr><th></th><th class="t13">1.3</th><th class="t12">1.2</th><th class="tg">GFS</th></tr></thead><tbody>{tr}</tbody></table>')
F["unseen_typhoons"] = '<div class="tfg">' + key(["1.3", "1.2", "1.1", "GFS"]) + '<div class="tfg-grid tfg-grid--3">' + c1 + c2 + c3 + scatter(4, "GFS") + scatter(3, "1.2") + c6 + "</div></div>"

# ---------- scorecard
sc = [("Typhoons · %d forecasts, %d storms" % (R3["forecasts"], R3["storms"]), [rows[0][:1] + ("Route error, mean of +6 to +120 h",) + rows[0][1:], rows[1], rows[2], rows[3], rows[4]]),
      ("Rain · %d issue times" % RS["issues"], [rows[5], ("Light rain placed right (1 mm, hit score)",) + rows[6][1:], ("Heavy rain placed right (10 mm, hit score)",) + rows[7][1:]]),
      ("Global maps at +72 h · %d issue times" % T["n"], [rows[8], ("500 hPa wind", g("w500", "1.3"), g("w500", "GFS"), None, "%.2f m/s", 0), rows[9], ("500 hPa height", g("z500", "1.3"), g("z500", "GFS"), None, "%.1f m", 0)])]
D0, D1 = 50, 190; pc = lambda r: (min(max(r, D0), D1) - D0) / (D1 - D0) * 100
o = ['<div class="tfg tfg-sc"><div class="tfg-sc__head"><span></span><span class="tfg-sc__axis"><b class="t13" style="right:%.1f%%">&larr; 1.3 ahead</b><b class="tg" style="left:%.1f%%">GFS ahead &rarr;</b></span><span></span></div>' % (100 - pc(100) + 1, pc(100) + 1)]
for gname, rr in sc:
    o.append(f'<p class="tfg-sc__g">{gname}</p>')
    for row in rr:
        if len(row) == 7: row = row[1:]
        lab, a, b, c, fmt, hib = row; r = 100 * (b / a if hib else a / b); ahead = r < 100; lo, hi = sorted((pc(100), pc(r)))
        d = f'<i class="dia" style="left:{pc(100*c/b):.1f}%" title="TrackFormer 1.2: {fmt % c}"></i>' if c is not None else ""
        note = (f'<em class="in" style="right:{100 - hi + 1:.1f}%">{abs(r-100):.0f}% behind</em>' if r > 145 else f'<em class="{"t13" if ahead else "tg"}" style="{"right:%.1f%%" % (100 - lo + 1) if ahead else "left:%.1f%%" % (hi + 1)}">{abs(r-100):.0f}% {"ahead" if ahead else "behind"}</em>')
        o.append(f'<div class="tfg-sc__row"><span class="tfg-sc__lab">{lab}</span><span class="tfg-sc__track"><i class="bar {"b13" if ahead else "bg"}" style="left:{lo:.1f}%;width:{hi-lo:.1f}%"></i><i class="mid" style="left:{pc(100):.1f}%"></i>{d}{note}</span><span class="tfg-sc__val">{fmt % a} <small>· GFS {fmt % b}</small></span></div>')
o.append('<p class="tfg-key mt-2"><span><i class="k13"></i>1.3 ahead of GFS</span><span><i class="kg"></i>GFS ahead</span><span><i class="dia dia--k"></i>TrackFormer 1.2, same scale</span></p></div>')
F["unseen_scorecard"] = "".join(o)

# ---------- rain
D5 = [24, 48, 72, 96, 120]; DT = [(d, f"day {i+1}") for i, d in enumerate(D5)]
rc = [card("Rain amount error", "mm per 6 h, lower is better", linechart({m: RM[m]["rmse_by_day"] for m in RM}, D5, DT, "%.2f", alt="Rain amount error by forecast day")),
      card("Mean rain of the box", "mm per 6 h · closer to observed is better", linechart({**{m: RM[m]["mean_by_day"] for m in RM}, "obs": RS["observed_mean_by_day"]}, D5, DT, "%.2f", R=104, alt="Mean rain of the box by forecast day"))]
for th in ("1", "5", "10", "25"):
    rc.append(card(f"Placement of rain of {th} mm or more", "hit score 0–100, higher is better", linechart({m: [100 * v for v in RM[m]["csi_by_day"][th]] for m in RM}, D5, DT, "%.1f", alt=f"Hit score for rain of {th} mm or more by forecast day")))
F["unseen_rain"] = '<div class="tfg">' + key(["1.3", "GFS", "obs"]) + '<div class="tfg-grid tfg-grid--3">' + "".join(rc) + "</div></div>"

# ---------- global maps
keys = ["slp", "w10", "w850", "w700", "w500", "w300", "w200", "z850", "z700", "z500", "z200"]; mc = []
for k in keys:
    nm, unit = re.match(r"(.*) \((.*)\)", MP["names"].get(k, {"w200": "200 hPa wind (m/s)"}.get(k, k))).groups(); v = {m: T["rmse"][m]["globe"][k] for m in ("1.3", "GFS")}
    mc.append(card(nm, f'{unit} · +120 h: 1.3 {v["1.3"][-1]:.2f}, GFS {v["GFS"][-1]:.2f}', linechart(v, D5, [(d, f"+{d}") for d in D5], "%.2f", label=False, W=240, H=150, alt=f"{nm} error by lead")))
F["unseen_maps"] = '<div class="tfg">' + key(["1.3", "GFS"]) + '<div class="tfg-grid tfg-grid--4">' + "".join(mc) + "</div></div>"

# ---------- all typhoons 1980-2026
Y = [y for y in AT["by_year"] if y["m13"] is not None]; G = [y for y in AT["by_year"] if y["gfs"] is not None and y["gs"] >= 5]
W, H, L, R, T_, B = 720, 300, 44, 44, 26, 24; pw, ph = W - L - R, H - T_ - B; top = nice(max(max(y["m13"], y["m12"]) for y in Y) * 1.12)
Xp = lambda x: L + (x - 1979.5) / (2026.5 - 1979.5) * pw; Yp = lambda y: T_ + ph - y / top * ph
o = [f'<svg viewBox="0 0 {W} {H}" role="img" aria-label="Mean route error season by season, 1980 to 2026, for TrackFormer 1.3, 1.2 and NOAA GFS">']
for x0, x1, lab, c in ((1979.5, 2019.5, "1.3 trained on these seasons", "seen"), (2019.5, 2021.5, "1.3 validation", "seen"), (2021.5, 2026.5, "not seen by 1.3", "unseen")):
    o.append(f'<rect class="band band--{c}" x="{Xp(x0):.1f}" y="{T_}" width="{Xp(x1)-Xp(x0):.1f}" height="{ph}"/>')
    if "validation" in lab: o.append(f'<text class="ax" x="{(Xp(x0)+Xp(x1))/2:.1f}" y="{T_-14}" text-anchor="middle">1.3</text><text class="ax" x="{(Xp(x0)+Xp(x1))/2:.1f}" y="{T_-3}" text-anchor="middle">validation</text>')
    else: o.append(f'<text class="ax" x="{(Xp(x0)+Xp(x1))/2:.1f}" y="{T_+13 if "not seen" in lab else T_-6}" text-anchor="middle">{lab}</text>')
for k in range(5): y = top * k / 4; o.append(f'<line class="g" x1="{L}" x2="{L+pw}" y1="{Yp(y):.1f}" y2="{Yp(y):.1f}"/><text class="ax" x="{L-5}" y="{Yp(y)+3.5:.1f}" text-anchor="end">{fnum(y)}</text>')
for yr in range(1980, 2027, 5): o.append(f'<text class="ax" x="{Xp(yr):.1f}" y="{H-7}" text-anchor="middle">{yr}</text>')
o.append(f'<line class="l12 fit" x1="{Xp(1999.5):.1f}" x2="{Xp(2021.5):.1f}" y1="{T_+ph-7}" y2="{T_+ph-7}"/><line class="l12 fit fit--v" x1="{Xp(2021.5):.1f}" x2="{Xp(2023.5):.1f}" y1="{T_+ph-7}" y2="{T_+ph-7}"/><text class="ax" x="{Xp(2010.5):.1f}" y="{T_+ph-14}" text-anchor="middle">1.2 fitted on 2000–2021 (validated 2022–23)</text>')
for k, m in (("m12", "1.2"), ("m13", "1.3")):
    o.append(f'<polyline class="l l{CLS[m]}" points="' + " ".join(f'{Xp(y["year"]):.1f},{Yp(y[k]):.1f}' for y in Y) + '"/>' + f'<text class="e t{CLS[m]}" x="{Xp(2026)+7:.1f}" y="{Yp(Y[-1][k])+3.5:.1f}">{m}</text>')
o.append('<polyline class="l lg" points="' + " ".join(f'{Xp(y["year"]):.1f},{Yp(y["gfs"]):.1f}' for y in G) + '"/>' + "".join(f'<circle class="fg" cx="{Xp(y["year"]):.1f}" cy="{Yp(y["gfs"]):.1f}" r="3"/>' for y in G) + f'<text class="e tg" x="{Xp(2026)+7:.1f}" y="{Yp(G[-1]["gfs"])+15:.1f}">GFS</text></svg>')
seasons = card("Season by season", "mean route error, +6 to +120 h (km) · each storm counts once · same forecasts for 1.3 and 1.2", '<div class="tfg-scroll">' + "".join(o) + "</div>")
groups = []; seen = {"training years": "trained on", "fitting years": "fitted on", "validation years": "tuned on", "not seen": "unseen"}
for p in AT["periods"]:
    k = next((q for q in ("1.3+1.2+GFS", "1.3+1.2") if q in p["route"] and (q == "1.3+1.2" or p["route"][q]["cases"] > .8 * p["route"]["1.3+1.2"]["cases"])), None)
    if k: groups.append((p, p["route"][k], k.split("+")))
print("periods", [(p["period"], ms, [round(gq[m]["mean"]) for m in ms]) for p, gq, ms in groups])
W, H, T_, B = 720, 290, 18, 88; ph = H - T_ - B; top = max(gq[m]["mean"] for _, gq, ms in groups for m in ms) * 1.12; nb = sum(len(ms) for *_, ms in groups); gap = 26; bw = (W - 20 - gap * (len(groups) - 1)) / nb
o = [f'<svg viewBox="0 0 {W} {H}" role="img" aria-label="Mean route error by period for TrackFormer 1.3, 1.2 and NOAA GFS">', f'<line class="g" x1="0" x2="{W}" y1="{T_+ph}" y2="{T_+ph}"/>']; x = 10
for p, gq, ms in groups:
    for j, m in enumerate(ms):
        h = gq[m]["mean"] / top * ph; o.append(f'<rect class="f{CLS[m]}" x="{x+j*bw+2:.1f}" y="{T_+ph-h:.1f}" width="{bw-4:.1f}" height="{h:.1f}" rx="3"/><text class="bv" x="{x+j*bw+bw/2:.1f}" y="{T_+ph-h-5:.1f}" text-anchor="middle">{gq[m]["mean"]:.0f}</text>')
    cx = x + len(ms) * bw / 2
    for i, t in enumerate((p["period"], f'{gq["storms"]} storms', f'{gq["cases"]:,} forecasts', f'1.3 {seen[p["seen"]["1.3"]]}', f'1.2 {seen[p["seen"]["1.2"]]}')):
        o.append(f'<text class="{"pl" if i == 0 else "ax"}{" tun" if "unseen" in t else ""}" x="{cx:.1f}" y="{T_+ph+17+i*14}" text-anchor="middle">{t}</text>')
    x += len(ms) * bw + gap
o.append("</svg>")
periods = card("By period", "mean route error (km) · a clean comparison needs “unseen” for every model in the group", '<div class="tfg-scroll">' + "".join(o) + "</div>")
F["all_typhoons"] = '<div class="tfg">' + key(["1.3", "1.2", "GFS"]) + seasons + periods + "</div>"

# ---------- products: four maps
MC = json.load(open(S + "/map_css.json"))
def mp(name, title, grad, ticks, unit, w, h, alt):
    lg = f'<span class="tfm-bar" style="background:{grad}"></span>' if isinstance(grad, str) else '<span class="tfm-bar tfm-bar--steps">' + "".join(f'<i style="background:{c}"></i>' for c in grad) + "</span>"
    return f'<div class="tfg-card tfm"><p class="tfg-t">{title}</p><img src="assets/img/trackformer13/{name}.webp" width="{w}" height="{h}" loading="lazy" decoding="async" alt="{alt}">{lg}<p class="tfm-ticks">' + "".join(f"<span>{t}</span>" for t in ticks) + f'</p><p class="tfg-s mb-0">{unit}</p></div>'
F["products"] = '<div class="tfg tfg-grid tfg-grid--2">' + mp("map_slp", "Sea-level pressure, whole globe (2.5°)", MC["slp"], ["972", "990", "1008", "1026", "1044"], "hPa · 40°E at the left edge", 1200, 600, "Forecast sea-level pressure over the whole globe") \
    + mp("map_wind", "10 m wind speed, whole globe (1°)", MC["wind"], ["0", "5", "10", "15", "20"], "m/s · 40°E at the left edge", 1200, 600, "Forecast 10 m wind speed over the whole globe") \
    + mp("map_t2m", "2 m temperature, West Pacific box (0.25°)", MC["t2m"], ["−32", "−16", "0", "16", "32"], "°C · 0–60°N, 100–180°E", 960, 720, "Forecast 2 m temperature over the West Pacific box") \
    + mp("map_rain", "Expected rain, +24 to +48 h (0.5°)", MC["rain"], ["1", "2", "5", "10", "20", "40", "80"], "mm in 24 h · 0–60°N, 100–180°E", 960, 720, "Forecast expected rain over the West Pacific box") + "</div>"

# ---------- data diagram
def sq(on, cls="on"): return "".join(f'<i class="{cls if k in on else ""}"></i>' for k in range(9))
HRS = ["48", "42", "36", "30", "24", "18", "12", "6", "T"]
data = [("predict.py · analyses.npz — weather maps, ground wind and temperature", [
          ("upper_1deg", "3 × 20 × 181 × 360", {6, 7, 8}, "20 fields on the 1° globe: sea-level pressure; temperature near the ground and at 850, 700, 500 hPa; height at 850, 700, 500, 200 hPa; wind at 850, 700, 500, 300, 200 hPa; column water vapour", "Maps network"),
          ("ground_1deg", "4 × 3 × 181 × 360", {5, 6, 7, 8}, "10 m wind (u, v) and 2 m temperature on the 1° globe", "Ground part"),
          ("soil_1deg, snow_1deg", "181 × 360", {8}, "Soil water of the top layer and snow, 1° globe", "Ground part"),
          ("fine_t2m_c", "4 × 241 × 321", {5, 6, 7, 8}, "2 m temperature on the 0.25° box (0–60°N, 100–180°E)", "Fine temperature step"),
          ("fine_soil, fine_snow", "241 × 321", {8}, "Soil water and snow on the 0.25° box", "Fine temperature step")]),
        ("predict_rain.py · rain_inputs.npz — rain", [
          ("slp, t2m, d2m, tcwv, u10, v10, cape", "7 × 241 × 321", {8}, "Sea-level pressure, 2 m temperature and dew point, column water vapour, 10 m wind, CAPE on the 0.25° box", "Rain part (with the forecast from predict.py)")]),
        ("predict_storm.py · storm_inputs.npz + fixes.json — typhoon route and central pressure", [
          ("route_1deg", "9 × 14 × 181 × 360", set(range(9)), "14 fields on the 1° globe: sea-level pressure, temperature near the ground and at 850 hPa, 500 hPa height, wind at 850, 700, 500, 300, 200 hPa", "Finding the lows and their past motion; storm heads"),
          ("fine_slp_pa, fine_u10, fine_v10", "241 × 321 each", {8}, "Sea-level pressure and 10 m wind on the 0.25° box", "Storm heads: start position"),
          ("steering_uv", "6 × 61 × 81", {8}, "Wind at 850, 500, 200 hPa on the 1° box", "Central-pressure step"),
          ("sst_c", "241 × 321", {8}, "Surface temperature of the sea, 0.25° box", "Central-pressure step"),
          ("fixes.json", "one entry per storm", {6, 8}, "From the agency bulletin, not from GFS: storm name, position, analysed central pressure at T and 12 h earlier", "Position: only names the nearest model low within 300 km. Pressure: starts the central-pressure step")])]
o = ['<div class="tfg tfd"><div class="table-responsive"><table class="table table-sm small mb-0 tfd-tab"><thead><tr><th>Array in the input file</th><th>GFS hour-zero files, hours before T<span class="tfd-h">' + "".join(f"<b>{h}</b>" for h in HRS) + '</span></th><th>Content</th><th>Read by</th></tr></thead><tbody>']
for gname, rr in data:
    o.append(f'<tr class="tfd-g"><th colspan="4">{gname}</th></tr>')
    for a, shp, on, content, by in rr:
        ag = a == "fixes.json"; o.append(f'<tr{" class=tfd-ag" if ag else ""}><td><code>{a}</code><br><span class="tfg-s">{shp}</span></td><td><span class="tfd-sq">{sq(on, "ag" if ag else "on")}</span></td><td>{content}</td><td>{by}</td></tr>')
o.append('</tbody></table></div><p class="tfg-key mt-2"><span><i class="tfd-k on"></i>GFS hour-zero file is read</span><span><i class="tfd-k ag"></i>agency analysis at T and T−12 h (not a GFS file)</span></p><p class="tf-note mb-0"><strong>Input rule.</strong> Only analyses valid at or before T. No forecast hour of GFS or of any other model is read. The agency position is never given to a network. Fixed fields (land, terrain, normalisation, rain climatology) come with the release in <code>constants/constants.npz</code>.</p></div>')
F["diagram_data"] = "".join(o)

# ---------- forecast flow
def step(num, name, body, ins=(), out="", cls="part"):
    i = "".join(f'<li class="{"ag" if n.startswith("fixes") else ""}"><code>{n}</code>{" — " + d if d else ""}</li>' for n, d in ins)
    return f'<div class="tff-step tff-step--{cls}"><p class="tff-n">{("<b>%s</b> " % num) if num else ""}{name}</p>' + (f'<ul class="tff-in">{i}</ul>' if i else "") + f"<p>{body}</p>" + (f'<p class="tff-out">{out}</p>' if out else "") + "</div>"
arrow = lambda t="": f'<p class="tff-arrow" aria-hidden="true">&darr;{" <span>" + t + "</span>" if t else ""}</p>'
wx = '<div class="tff-col"><p class="tff-h">Weather · <code>predict.py</code>, <code>predict_rain.py</code></p>' \
   + step("", "Prepare (<code>inputs.py</code>)", "Regrid 1° to 2.5° (73 × 144, first longitude 40°E), normalise, add land, height, latitude and calendar.", [("upper_1deg", "20 fields, 1° globe, at T, T−6 h, T−12 h")], cls="rule") + arrow() \
   + '<div class="tff-loop">' + step("1", "Maps network", "Convolutional network, 10 dilated blocks, width 160, wraps around in longitude. Reads the last three states (68 channels) and writes the 6-hour change of all 20 fields. The new state is fed back in.", out="Global maps, 2.5°: 20 fields × 20 leads") + arrow("map features") \
   + step("2", "Ground part", "Raises the map features to 1° and adds the recent ground wind and temperature, soil water, snow, land, height and local solar time.", [("ground_1deg, soil, snow", "10 m wind and 2 m temperature at T … T−18 h; soil water and snow at T")], "10 m wind and 2 m temperature, globe, 1°") + arrow("ground temperature") \
   + step("3", "Fine temperature step", "Corrects the ground temperature on the 0.25° box using the recent fine temperature, fine soil water and snow, terrain, height difference, local time and lead.", [("fine_t2m_c, fine_soil, fine_snow", "0.25° box: temperature at T … T−18 h; soil water and snow at T")], "2 m temperature, 0–60°N 100–180°E, 0.25°") + '<p class="tff-rep">Repeated 20 times: +6 h … +120 h</p></div>' + arrow("forecast maps and ground fields of the box, every lead") \
   + step("4", "Rain", "Reads the forecast maps and ground fields of the box at every lead and seven fine fields at T. No observed rain is given.", [("rain_inputs.npz", "pressure, temperature, dew point, water vapour, 10 m wind, CAPE at T, 0.25° box")], "Expected 6-hour rain (0.5°); chance of 1, 5, 10, 25, 50, 100 mm; 8 sampled maps (0.25°)") + "</div>"
ty = '<div class="tff-col"><p class="tff-h">Typhoons · <code>predict_storm.py</code></p>' \
   + step("", "Find the lows (fixed rule, no network)", "Pressure minus its 5-cell mean; every local minimum below −0.3 is a low. Each low is followed back through the past maps to get its past motion.", [("route_1deg", "14 fields, 1° globe, nine analyses from T−48 h to T")], cls="rule") + arrow("lows + past motion") \
   + step("5", "Storm heads", "Two sets of heads, averaged. A start map places the centre on the fine pressure and wind patch. A route step then moves each low with the forecast wind of the maps (part 1, every lead); the issue-time fine wind fades out by about +36 h.", [("fine_slp_pa, fine_u10, fine_v10", "at T, plus 1° wind at 5 levels")], "Every low: position each 6 h, storm and existence probability") + arrow("routes of all lows") \
   + step("", "Name the storm", "The agency position picks the nearest model low within 300 km. It is used for nothing else.", [("fixes.json", "position")], cls="rule") + arrow("named route") \
   + step("6", "Central-pressure step", "Five small recurrent networks, averaged. Starts from the analysed central pressure and reads, at each route point: sea temperature, land, wind shear, 200 hPa outflow, 850 hPa spin, forward speed, room to deepen.", [("fixes.json", "pressure at T and T−12 h"), ("sst_c, steering_uv", "at T")], "Central pressure every 6 h") + "</div>"
F["diagram_forecast"] = '<div class="tfg tff"><p class="tfg-key"><span><i class="tff-k in"></i>input (analysis at or before T)</span><span><i class="tff-k part"></i>model part</span><span><i class="tff-k out"></i>output</span><span><i class="tff-k ag"></i>agency analysis</span></p><div class="tff-cols">' + wx + ty + '</div><p class="tf-note mt-3 mb-0">One run, no ensemble, about 20 seconds on a laptop CPU. The pressure map is 2.5°, far coarser than a typhoon core, so central pressure comes from part 6, not from the map.</p></div>'

# ---------- training
tr_rows = [("1", "Maps network", "", "ERA5 reanalysis, 2.5° globe, 20 fields every 6 h (from WeatherBench2). Input: three past states. Label: the following states.", "Years 1980–2019. Started as a half-globe, 10-field network, then 8,000 updates on the globe with 20 fields and 12,000 more, batch 2. The network first runs 0–12 of its own steps, then 8 more steps are scored. Loss: squared error of each 6-hour step, weighted by cos(latitude).", "On 933 validation issue times: typhoon route at +72 and +120 h with fixed storm heads, and 500 hPa wind error."),
 ("2", "Ground part", "reads the frozen maps network (1)", "ERA5 1° globe: 10 m wind, 2 m temperature, soil water, snow. Input: frozen map features + past ground fields. Label: later ground wind and temperature.", "Years 2000–2019. 6,000 updates, batch 2, peak rate 2e-4. Only the ground part learns. Loss: error of wind and temperature, plus a term that keeps the 6 h and 24 h temperature change over land as large as the real one.", "Wind and temperature error rules on the same 933 issue times."),
 ("3", "Fine temperature step", "reads the frozen forecast of parts 1–2", "ERA5 0.25° box: 2 m temperature, soil water, snow; terrain. Input: the forecast of parts 1–2 + past fine temperature. Label: later fine temperature.", "Years to 2019. Three epochs planned, stopped after epoch 2; 6 issue times × 3 leads per batch, peak rate 3e-4. Learns a correction to the ground temperature. Loss: Huber error with land weighted double, plus the 6 h and 24 h change in size and place.", "Land temperature rules at +24, +72, +120 h. Two were missed by 0.01–0.05 K."),
 ("4", "Rain", "reads the frozen forecast of parts 1–2", "CMORPH satellite rain, 0.25° (labels). ERA5 0.25° fields at issue time. Input: the forecast of parts 1–2 + fine fields at T. Label: observed 6-hour rain.", "7,716 training starts, 2 epochs, 2 starts × 4 leads per batch, rate 1e-4. Starts from an earlier rain network; twelve new forecast inputs enter through a branch that starts at zero. Loss: chance of each threshold, expected amount, and a two-member score for the sampled maps.", "Rain error, heavy-rain chance skill and sampled-map score on the 2020–21 starts."),
 ("5", "Storm heads", "runs on the maps network (1), not retrained on it", "IBTrACS best tracks, Western Pacific (labels). ERA5 maps, 0.25° pressure and 10 m wind, 1° wind at five levels. Input: lows found by the fixed rule + fine patches. Label: best-track position.", "Training years to 2019. Set A: 3 epochs. Set B: the same heads, 1 more epoch reading the true later maps of the training years. The two sets are averaged and run on the maps of part 1 without retraining.", "Route error at +24, +72, +120 h on validation storms; then all storms 2022–26."),
 ("6", "Central-pressure step", "independent of parts 1–4", "IBTrACS best-track central pressure (label, and stand-in for the present pressure). ERA5 sea temperature and wind at issue time. Input: present pressure + conditions along the route.", "Years 1980–2019. Five seeds × 40 epochs, on the CPU. The route given in training is the true route and two noisy copies. Loss: the pressure level and its 6 h and 24 h change, with large changes weighted more.", "Pressure error and curve similarity on storms after 2019; then 885 forecasts of 2022–26.")]
o = ['<div class="tfg tft"><div class="tft-time"><span class="tr">Training 1980–2019 (ground part: 2000–2019)</span><span class="va">Validation 2020–21 (933 issue times)</span><span class="un">Unseen tests 2022 on (benchmark table: 2024 on)</span></div><p class="tfg-s">Time axis not to scale</p>']
for i, (n, name, dep, d, a, c) in enumerate(tr_rows):
    if i in (1, 2): o.append('<p class="tff-arrow" aria-hidden="true">&darr; <span>frozen</span></p>')
    o.append(f'<div class="tft-row"><div class="tft-part"><p class="tff-n"><b>{n}</b> {name}</p>' + (f"<p><em>{dep}</em></p>" if dep else "") + f'</div><div><p class="tft-l">Data: input &rarr; label</p><p>{d}</p></div><div><p class="tft-l">Amount of training and loss</p><p>{a}</p></div><div><p class="tft-l">Preset check</p><p>{c}</p></div></div>')
o.append('<div class="tft-foot"><div class="tff-step tff-step--outb"><p class="tff-n">Release 1.3: three weight files</p><p>Full model: parts 1, 2, 5, 6<br>Fine temperature: part 3<br>Rain: part 4</p></div></div></div>')
F["diagram_training"] = "".join(o)
json.dump(F, open(S + "/frags.json", "w")); print({k: len(v) for k, v in F.items()})
