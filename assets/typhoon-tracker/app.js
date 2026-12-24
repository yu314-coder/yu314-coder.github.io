/* =============================================================================
   Typhoon Tracks — Western Pacific, IBTrACS v04r01, 2000-present.
   Self-contained (embedded via iframe in typhoon-tracks.html), matching the
   pypi-tracker app's pattern: its own HTML/CSS/JS, Plotly for the charts.
   ============================================================================= */
(function () {
  "use strict";

  var DATA_BASE = "../data/typhoons/";
  var DATA_V = "?v=d1c2d7b23";   // bump when the season/index JSON is regenerated (e.g. RMW added)
  // Changing the cold-load storm? index.html pre-sizes the phone map for this
  // one (its framed longitude span) and placeholders its six stat cards.
  var DEFAULT_STORM = { name: "Haiyan", season: 2013 };
  var DEFAULT_GEO = { lon: 150, lat: 20, lonRange: [95, 205], latRange: [-2, 55], scale: 1 };

  // A "natural earth" geo keeps its own aspect: the 110 deg x 57 deg window
  // above is about 1.9:1, so in a tall narrow box Plotly draws a short wide
  // strip and leaves the rest blank. On a 390x726 phone that measured 390x236
  // drawn -- 490px, two thirds of the "map", empty.
  //
  // Cropping that landscape window with zoom was worse: it filled the box but
  // threw away the basin and pushed the storm off to a corner. A portrait
  // screen wants a PORTRAIT window, so pick the window by shape, then let the
  // zoom take up whatever slack is left.
  // Natural earth is not equirectangular: a window of lonSpan x latSpan draws
  // with a pixel aspect of roughly (lonSpan / latSpan) * K. Measured off the
  // real plot -- an 82 x 68 window drew 390 x 371 -- so K is about 0.87. The
  // box-fit below corrects whatever this misses.
  var GEO_PIXEL_K = 0.87;

  // How far the window may be stretched past the region it is framing.
  var MAX_LAT_SPAN = 88, MAX_LON_SPAN = 150;

  // The window is always built to the SHAPE of the box it will be drawn in.
  //
  // A geo subplot preserves its own aspect, so any mismatch becomes dead panel
  // -- and it can be dead panel on either axis. A tall phone box letterboxed
  // vertically; an iPad in landscape, whose box was wider than the portrait
  // window it had been given, letterboxed horizontally and drew the map as a
  // narrow strip with empty panel down both sides.
  //
  // So: take the region of interest (this storm's track, or the basin when
  // there is no single storm), pad it, then grow whichever axis is short until
  // the window matches the box. The region always stays fully visible and the
  // map always fills the box.
  function geoWindow() {
    var el = document.getElementById("tt-map");
    var r = el && el.getBoundingClientRect();
    if (!r || !r.width || !r.height) return DEFAULT_GEO;
    var boxAspect = r.width / r.height;

    var loMin, loMax, laMin, laMax, n = 0, i, pt;
    var pts = viewMode === "season" ? null : (currentStorm && currentStorm.pts);
    if (pts) {
      for (i = 0; i < pts.length; i++) {
        pt = pts[i];
        if (pt.la == null || pt.lo == null) continue;
        if (!n) { loMin = loMax = pt.lo; laMin = laMax = pt.la; }
        else {
          if (pt.lo < loMin) loMin = pt.lo;
          if (pt.lo > loMax) loMax = pt.lo;
          if (pt.la < laMin) laMin = pt.la;
          if (pt.la > laMax) laMax = pt.la;
        }
        n++;
      }
    }
    if (n >= 2) {
      var padLon = Math.max((loMax - loMin) * 0.16, 2.5);
      var padLat = Math.max((laMax - laMin) * 0.16, 2.5);
      loMin -= padLon; loMax += padLon; laMin -= padLat; laMax += padLat;
    } else {
      // Season view, or before a storm has loaded: frame the basin instead.
      loMin = DEFAULT_GEO.lonRange[0]; loMax = DEFAULT_GEO.lonRange[1];
      laMin = DEFAULT_GEO.latRange[0]; laMax = DEFAULT_GEO.latRange[1];
    }

    var lonSpan = loMax - loMin, latSpan = laMax - laMin, grow;
    var wantLon = (boxAspect / GEO_PIXEL_K) * latSpan;
    if (wantLon > lonSpan) {
      grow = Math.min((wantLon - lonSpan) / 2, (MAX_LON_SPAN - lonSpan) / 2);
      if (grow > 0) { loMin -= grow; loMax += grow; }
    } else {
      grow = ((lonSpan * GEO_PIXEL_K / boxAspect) - latSpan) / 2;
      // Capped. Matching a 0.5-aspect phone box to a track 3x wider than it is
      // tall wants ~120 degrees of latitude, which zooms out until Australia is
      // on screen and the storm is a smudge. Better to stop, show the region at
      // a useful scale, and let the box shrink to the map (below) than to fill
      // the screen with ocean nobody asked for.
      grow = Math.min(grow, (MAX_LAT_SPAN - latSpan) / 2);
      if (grow > 0) { laMin -= grow; laMax += grow; }
    }
    laMin = Math.max(laMin, -80); laMax = Math.min(laMax, 84);
    return {
      lon: (loMin + loMax) / 2, lat: (laMin + laMax) / 2,
      lonRange: [loMin, loMax], latRange: [laMin, laMax]
    };
  }

  function baseGeoScale() { return DEFAULT_GEO.scale; }

  var currentGeoScale = DEFAULT_GEO.scale;
  var userZoomed = false;   // set once the reader zooms, so auto-fit stops overriding them

  var indexData = [];
  var seasonCache = {};
  var climatology = null;   // per-year {count, ace, oni, phase, strongest}
  var currentStorm = null;
  var currentSid = null;
  var viewMode = "storm";   // TRACK sub-view: "storm" (one track) | "season" (all)
  var appMode = "track";    // "track" (history) | "predict" (live JMA forecast)
  var currentHour = 0;   // elapsed hours since the storm's first point — the
                          // scrubber's real unit, so equal drag distance always
                          // means equal TIME, regardless of how unevenly the
                          // underlying observations are spaced.
  var playRaf = null;
  var standard = "atlantic";

  var els = {
    season: document.getElementById("season-select"),
    storm: document.getElementById("storm-select"),
    standard: document.getElementById("standard-select"),
    r34: document.getElementById("show-r34"),
    r50: document.getElementById("show-r50"),
    r64: document.getElementById("show-r64"),
    app: document.querySelector(".tt-app"),
    mode: document.getElementById("mode-select"),
    typhoonSelect: document.getElementById("jma-typhoon"),
    predictPanel: document.getElementById("tt-predict-panel"),
    predictHint: document.getElementById("tt-predict-hint"),
    fcPlay: document.getElementById("tt-fc-play"),
    fcReplay: document.getElementById("tt-fc-replay"),
    fcSpeed: document.getElementById("tt-fc-speed"),
    aiBtn: document.getElementById("tt-ai-btn"),
    aiStatus: document.getElementById("tt-ai-status"),
    hindcastBtn: document.getElementById("tt-hindcast-btn"),
    hindcastStatus: document.getElementById("tt-hindcast-status"),
    offBtn: document.getElementById("tt-official-btn"),
    offChips: document.getElementById("tt-official-chips"),
    offStatus: document.getElementById("tt-official-status"),
    fcSlider: document.getElementById("tt-fc-slider"),
    fcTime: document.getElementById("tt-fc-time"),
    viewStorm: document.getElementById("tt-view-storm"),
    viewSeason: document.getElementById("tt-view-season"),
    enso: document.getElementById("tt-enso"),
    clim: document.getElementById("tt-clim"),
    climChart: document.getElementById("tt-clim-chart"),
    stats: document.getElementById("tt-stats"),
    map: document.getElementById("tt-map"),
    zoomIn: document.getElementById("tt-zoom-in"),
    zoomOut: document.getElementById("tt-zoom-out"),
    zoomReset: document.getElementById("tt-zoom-reset"),
    chart: document.getElementById("tt-chart"),
    play: document.getElementById("tt-play"),
    slider: document.getElementById("tt-slider"),
    readout: document.getElementById("tt-time-readout"),
    legend: document.getElementById("tt-legend"),
    controlsPanel: document.getElementById("tt-controls-panel"),
    controlsFab: document.getElementById("tt-controls-fab"),
    modelFab: document.getElementById("tt-model-fab"),
    controlsClose: document.getElementById("tt-controls-close"),
    legendToggle: document.getElementById("tt-legend-toggle"),
    mapLegendBody: document.getElementById("tt-map-legend-body"),
    dName: document.getElementById("td-name"),
    dTime: document.getElementById("td-time"),
    dCat: document.getElementById("td-cat"),
    dWind: document.getElementById("td-wind"),
    dPres: document.getElementById("td-pres"),
    dPos: document.getElementById("td-pos"),
    dDvorak: document.getElementById("td-dvorak"),
    dR34: document.getElementById("td-r34"),
    dR50: document.getElementById("td-r50"),
    dR64: document.getElementById("td-r64")
  };

  var ATLANTIC_LEGEND = [
    ["C5 Super Typhoon", "rgb(240,0,150)"],
    ["C4 Very Strong Typhoon", "rgb(255,63,0)"],
    ["C3 Strong Typhoon", "rgb(255,127,0)"],
    ["C2 Typhoon", "rgb(255,191,0)"],
    ["C1 Typhoon", "rgb(255,255,0)"],
    ["Tropical Storm", "rgb(0,220,220)"],
    ["Tropical Depression", "rgb(150,190,215)"]
  ];
  var TAIWAN_LEGEND = [
    ["Strong Typhoon 強烈颱風", "rgb(255,0,0)"],
    ["Medium Typhoon 中度颱風", "rgb(255,127,0)"],
    ["Mild Typhoon 輕度颱風", "rgb(255,255,0)"],
    ["Tropical Depression", "rgb(150,190,215)"]
  ];

  /* ---------------------------------------------------------------------------
     Geometry: turn 4 quadrant radii (km) into a smooth closed polygon of
     lat/lon points around a center. Flat-earth approximation (fine at the
     ~50-300km scale of wind radii; not for precision navigation).
     ------------------------------------------------------------------------- */
  var EARTH_R_KM = 6371;

  function destPoint(lat0, lon0, bearingDeg, distKm) {
    var bearing = (bearingDeg * Math.PI) / 180;
    var lat0Rad = (lat0 * Math.PI) / 180;
    var dLat = (distKm * Math.cos(bearing)) / EARTH_R_KM;
    var cosLat0 = Math.cos(lat0Rad) || 0.0001;
    var dLon = (distKm * Math.sin(bearing)) / (EARTH_R_KM * cosLat0);
    return {
      lat: lat0 + (dLat * 180) / Math.PI,
      lon: lon0 + (dLon * 180) / Math.PI
    };
  }

  // quads = [NE, SE, SW, NW] at bearings 45/135/225/315. Missing quadrants
  // fall back to the average of whichever quadrants ARE reported.
  function radiusPolygon(lat0, lon0, quads, steps) {
    if (quads.every(function (v) { return v == null; })) return null;
    var avail = quads.filter(function (v) { return v != null; });
    var avg = avail.reduce(function (a, b) { return a + b; }, 0) / avail.length;
    var q = quads.map(function (v) { return v == null ? avg : v; });
    steps = steps || 72;
    var lats = [], lons = [];
    for (var i = 0; i <= steps; i++) {
      var bearing = (i / steps) * 360;
      var r;
      if (bearing <= 45) {
        var t0 = (bearing + 45) / 90;
        r = q[3] + (q[0] - q[3]) * t0;
      } else if (bearing <= 135) {
        r = q[0] + (q[1] - q[0]) * ((bearing - 45) / 90);
      } else if (bearing <= 225) {
        r = q[1] + (q[2] - q[1]) * ((bearing - 135) / 90);
      } else if (bearing <= 315) {
        r = q[2] + (q[3] - q[2]) * ((bearing - 225) / 90);
      } else {
        r = q[3] + (q[0] - q[3]) * ((bearing - 315) / 90);
      }
      var pt = destPoint(lat0, lon0, bearing, r);
      lats.push(pt.lat);
      lons.push(pt.lon);
    }
    return { lat: lats, lon: lons };
  }

  /* ---------------------------------------------------------------------------
     Time-based interpolation. Each stored point has "h" (hours elapsed since
     the storm's first point) and "t" (its own real observation time), but
     observations aren't evenly spaced — some gaps are 1h, some 6h. Querying
     by elapsed hours and lerping between the two bracketing points is what
     makes the scrubber behave like a real video timeline: a fixed drag
     distance always covers a fixed amount of storm-time.
     ------------------------------------------------------------------------- */
  function lerp(a, b, t) { return (a == null || b == null) ? null : a + (b - a) * t; }

  function lerpQuads(qa, qb, t) {
    if (!qa || !qb) return null;
    var out = [];
    for (var i = 0; i < 4; i++) out.push(lerp(qa[i], qb[i], t));
    return out.every(function (v) { return v == null; }) ? null : out;
  }

  function absTimeAt(hour) {
    var t0 = new Date(currentStorm.pts[0].t + "Z");
    return new Date(t0.getTime() + hour * 3600000);
  }

  function formatUTC(date) {
    // ISO "T" form, matching the raw stored point format (and the chart's
    // x-axis values) -- display code applies its own T->" " replace, same
    // as it already does for real (non-interpolated) points.
    return date.toISOString().slice(0, 19);
  }

  // Returns a virtual point at the given elapsed-hours position: numeric
  // fields (position, wind, pressure, radius quadrants) linearly interpolate
  // between the two bracketing real observations; categorical fields
  // (classification label/color) snap to whichever is nearer in time —
  // they can't be blended, and a jarring snap mid-transition would look
  // like a bug, so the snap point is placed at the midpoint between the two
  // real observations rather than always favoring one side.
  function interpAt(hour) {
    var pts = currentStorm.pts;
    var n = pts.length;
    if (hour <= pts[0].h) return pts[0];
    if (hour >= pts[n - 1].h) return pts[n - 1];
    var i = 0;
    while (i < n - 2 && pts[i + 1].h < hour) i++;
    var a = pts[i], b = pts[i + 1];
    var span = b.h - a.h;
    var t = span > 0 ? (hour - a.h) / span : 0;
    var pick = t < 0.5 ? a : b;
    return {
      t: formatUTC(absTimeAt(hour)),
      la: lerp(a.la, b.la, t),
      lo: lerp(a.lo, b.lo, t),
      w: lerp(a.w, b.w, t),
      p: lerp(a.p, b.p, t),
      ca: pick.ca, cc: pick.cc, ta: pick.ta, tc: pick.tc,
      r3: lerpQuads(a.r3, b.r3, t),
      r5: lerpQuads(a.r5, b.r5, t),
      r6: lerpQuads(a.r6, b.r6, t)
    };
  }

  /* ---------------------------------------------------------------------------
     Data loading
     ------------------------------------------------------------------------- */
  // Settles (never rejects) once the index is in, or has failed -- for the
  // forecast side, which may need it before the user ever opens track mode.
  var indexReady = fetch(DATA_BASE + "index.json" + DATA_V)
    .then(function (r) { return r.json(); })
    .then(function (data) {
      indexData = data;
      // index ships only maxWind; derive each storm's peak category/color here
      // (same rule buildStormEntry uses) so the file stays small.
      for (var ii = 0; ii < indexData.length; ii++) {
        var iac = atlanticCat(indexData[ii].maxWind);
        indexData[ii].cat = iac[0] || "Tropical Depression";
        indexData[ii].color = iac[1] || "rgb(150,190,215)";
      }
      populateSeasons();
      var def = indexData.find(function (s) {
        return s.name === DEFAULT_STORM.name && s.season === DEFAULT_STORM.season;
      }) || indexData[0];
      els.season.value = def.season;
      populateStorms(def.season);
      els.storm.value = def.sid;
      loadStorm(def.season, def.sid);
      fetchNoaaActive();   // live NOAA top-up of currently-active storms
    })
    .catch(function () {
      els.map.innerHTML = '<p class="tt-error">Could not load typhoon track data.</p>';
    });

  fetch(DATA_BASE + "climatology.json" + DATA_V)
    .then(function (r) { return r.json(); })
    .then(function (data) {
      climatology = data;
      updateEnsoBadge();
    })
    .catch(function () { /* climatology is optional — the tracker still works */ });

  /* ---------------------------------------------------------------------------
     LIVE top-up straight from NOAA. The baked season shards only know storms
     up to when they were generated — NOAA NCEI's IBTrACS "ACTIVE storms" CSV
     (CORS-open, ~48 KB, refreshed with the provisional working best track
     several times a week) carries every currently-active storm's full track.
     We fetch it in the browser, convert WP storms to the exact shard format,
     and overlay them: new storms appear in the pickers, already-known ones
     get their freshest points. Best-effort — if the fetch fails, the static
     data behaves exactly as before.
     ------------------------------------------------------------------------- */
  var NOAA_ACTIVE = "https://www.ncei.noaa.gov/data/international-best-track-archive-for-climate-stewardship-ibtracs/v04r01/access/csv/ibtracs.ACTIVE.list.v04r01.csv";
  var liveStorms = {};   // sid -> { season, storm } in shard format

  // Category boundaries reproduced from the shard generator (verified against
  // every wind/category pair in the baked data).
  function atlanticCat(w) {
    if (w == null) return [null, null];
    if (w < 34) return ["Tropical Depression", "rgb(150,190,215)"];
    if (w < 64) return ["Tropical Storm", "rgb(0,220,220)"];
    if (w < 83) return ["C1 Typhoon", "rgb(255,255,0)"];
    if (w < 96) return ["C2 Typhoon", "rgb(255,191,0)"];
    if (w < 113) return ["C3 Strong Typhoon", "rgb(255,127,0)"];
    if (w < 137) return ["C4 Very Strong Typhoon", "rgb(255,63,0)"];
    return ["C5 Super Typhoon", "rgb(240,0,150)"];   // magenta — distinct from C4 orange-red
  }
  // CWA (Taiwan) thresholds are defined on 10-MINUTE mean winds: 輕度 17.2,
  // 中度 32.7, 強烈 51.0 m/s. Classifying converted 1-minute winds is only an
  // approximation (agencies' analyses genuinely differ — Doksuri 2023 reads
  // Strong for ~36h that way, while CWA's own calls were mostly Medium), so
  // the shards now carry JMA's REAL 10-minute analysis per point (wj, kt) —
  // the same averaging convention CWA uses — and the Taiwan standard is
  // classified on that. The 0.88-converted 1-min wind is only the fallback
  // for storms with no 10-minute record at all.
  var KT_TO_MS = 0.514444, ONE_MIN_TO_TEN_MIN = 0.88;
  function taiwanCatMs10(ms10) {
    if (ms10 == null) return [null, null];
    if (ms10 < 17.2) return ["Tropical Depression", "rgb(150,190,215)"];
    if (ms10 < 32.7) return ["Mild Typhoon 輕度颱風", "rgb(255,255,0)"];
    if (ms10 < 51.0) return ["Medium Typhoon 中度颱風", "rgb(255,127,0)"];
    return ["Strong Typhoon 強烈颱風", "rgb(255,0,0)"];
  }
  function taiwanCat(w) {   // fallback: converted 1-min wind
    return taiwanCatMs10(w == null ? null : w * ONE_MIN_TO_TEN_MIN * KT_TO_MS);
  }
  // An agency's 10-minute wind (m/s) on the scale picked: Taiwan's own thresholds,
  // or the Saffir-Simpson-style one after the usual 0.88 conversion to 1-minute.
  function catOfMs10(ms10) {
    if (ms10 == null) return [null, null];
    return standard === "taiwan" ? taiwanCatMs10(ms10) : atlanticCat(ms10 / KT_TO_MS / ONE_MIN_TO_TEN_MIN);
  }
  // Reconstruct BOTH classification standards per point (the shards ship only
  // wind — ca/cc/ta/tc are all derived here to keep the files small). Atlantic
  // (ca/cc) comes straight from the 1-min wind; Taiwan (ta/tc) from JMA's 10-min
  // winds — JMA is 6-hourly while the track is 3-hourly, so gaps interpolate
  // linearly on elapsed hours (tails carry the nearest analysis).
  function reclassTaiwanStorm(stm) {
    var pts = stm.pts || [], known = [];
    for (var i = 0; i < pts.length; i++) if (pts[i].wj != null) known.push(i);
    for (var j = 0; j < pts.length; j++) {
      var pt = pts[j], cat;
      var ac = atlanticCat(pt.w);           // Saffir–Simpson-style, from 1-min wind
      pt.ca = ac[0]; pt.cc = ac[1];
      if (!known.length) {
        if (pt.w == null) continue;
        cat = taiwanCat(pt.w);
      } else if (pt.wj != null) {
        cat = taiwanCatMs10(pt.wj * KT_TO_MS);
      } else {
        var lo = -1, hi = -1;
        for (var k = 0; k < known.length; k++) {
          if (known[k] < j) lo = known[k];
          else { hi = known[k]; break; }
        }
        var wjv = lo < 0 ? pts[hi].wj
          : hi < 0 ? pts[lo].wj
          : pts[lo].wj + (pts[hi].wj - pts[lo].wj) * ((pt.h - pts[lo].h) / ((pts[hi].h - pts[lo].h) || 1));
        cat = taiwanCatMs10(wjv * KT_TO_MS);
      }
      pt.ta = cat[0]; pt.tc = cat[1];
    }
  }
  function fixTaiwanCats(shard) {
    Object.keys(shard).forEach(function (sid) { reclassTaiwanStorm(shard[sid]); });
    return shard;
  }
  function csvNum(v) {
    v = (v || "").trim();
    if (!v) return null;
    var n = Number(v);
    return isNaN(n) ? null : n;
  }
  function csvQuadKm(c, col, base) {
    var q = ["_NE", "_SE", "_SW", "_NW"].map(function (s) {
      var nm = csvNum(c[col[base + s]]);
      return nm != null && nm >= 0 ? Math.round(nm * 1.852) : null;
    });
    return q.some(function (v) { return v != null; }) ? q : null;
  }
  function parseActiveCsv(text) {
    var lines = text.split(/\r?\n/);
    if (lines.length < 3) return null;
    var col = {};
    lines[0].split(",").forEach(function (h, i) { col[h.trim()] = i; });
    if (col.SID == null || col.BASIN == null || col.ISO_TIME == null) return null;
    // Keep every row of any storm that spends time in the west Pacific, not just
    // its WP rows -- the same rule the archive build uses. A row filter cut Nolo
    // 2026, born off Mexico, down to its last 25 fixes, and because the live
    // copy replaces the archived one the full 221-fix track vanished with it.
    // The same goes for a storm that crosses from or into the Indian Ocean.
    var inWp = {};
    for (var w0 = 2; w0 < lines.length; w0++) {
      var c0 = lines[w0].split(",");
      if (c0.length >= 40 && (c0[col.BASIN] || "").trim() === "WP") inWp[(c0[col.SID] || "").trim()] = true;
    }
    var storms = {};
    for (var i = 2; i < lines.length; i++) {           // rows 0-1 are headers
      var c = lines[i].split(",");
      if (c.length < 40) continue;
      var sid = (c[col.SID] || "").trim();
      if (!inWp[sid]) continue;
      var t = (c[col.ISO_TIME] || "").trim().replace(" ", "T");
      var la = csvNum(c[col.USA_LAT]); if (la == null) la = csvNum(c[col.LAT]);
      var lo = csvNum(c[col.USA_LON]); if (lo == null) lo = csvNum(c[col.LON]);
      // USA_LON is signed (-108.5 off Mexico); the archive is 0-360 east, so
      // an east Pacific fix would otherwise be drawn across the whole map
      if (lo != null && lo < 0) lo += 360;
      if (!sid || !t || la == null || lo == null) continue;
      if (!storms[sid]) {
        var raw = (c[col.NAME] || "").trim();
        storms[sid] = {
          name: raw && raw !== "NOT_NAMED" ? raw.charAt(0) + raw.slice(1).toLowerCase() : "Unnamed",
          season: csvNum(c[col.SEASON]) || Number(sid.slice(0, 4)),
          // e.g. WP092026 — keys the JTWC b-deck. A crossover keeps the id it
          // was born with (Nolo 2026 is EP152026), and so does its b-deck.
          atcf: (c[col.USA_ATCF_ID] || "").trim(),
          pts: []
        };
      }
      var w = csvNum(c[col.USA_WIND]), p = csvNum(c[col.USA_PRES]);
      var ac = atlanticCat(w), tc = taiwanCat(w);
      var pt = { t: t, h: 0, la: la, lo: lo, w: w, p: p, ca: ac[0], cc: ac[1], ta: tc[0], tc: tc[1] };
      // JMA 10-min analysis when present — drives the Taiwan classification
      var wj = col.TOKYO_WIND != null ? csvNum(c[col.TOKYO_WIND]) : null;
      if (wj != null && wj > 0) pt.wj = wj;
      var r3 = csvQuadKm(c, col, "USA_R34"), r5 = csvQuadKm(c, col, "USA_R50"), r6 = csvQuadKm(c, col, "USA_R64");
      if (r3) pt.r3 = r3;
      if (r5) pt.r5 = r5;
      if (r6) pt.r6 = r6;
      storms[sid].pts.push(pt);
    }
    Object.keys(storms).forEach(function (sid) {
      var pts = storms[sid].pts;
      pts.sort(function (a, b) { return a.t < b.t ? -1 : a.t > b.t ? 1 : 0; });
      var t0 = Date.parse(pts[0].t + "Z");
      pts.forEach(function (pt) { pt.h = (Date.parse(pt.t + "Z") - t0) / 3600000; });
    });
    return storms;
  }
  function liveIndexEntry(sid, st) {
    var maxWind = 0, hasRadius = false;
    st.pts.forEach(function (pt) {
      if (pt.w != null && pt.w > maxWind) maxWind = pt.w;
      if (pt.r3 || pt.r5 || pt.r6) hasRadius = true;
    });
    var ac = atlanticCat(maxWind);
    return {
      sid: sid, name: st.name, season: st.season,
      start: st.pts[0].t, end: st.pts[st.pts.length - 1].t,
      maxWind: maxWind, cat: ac[0] || "Tropical Depression", color: ac[1] || "rgb(150,190,215)",
      hasRadius: hasRadius, ace: Math.round(computeACE(st.pts) * 10) / 10, live: true
    };
  }
  // A storm the archive folded into an earlier record of the same system, as
  // {absorbedSid: keeperSid}. refresh_typhoon_archive.py decides this — it
  // needs the JTWC ATCF id, which only IBTrACS carries — and writes the answer
  // into index.json as "was". Saudel 2026 is the live case: NOAA's ACTIVE feed
  // keeps publishing its second half under 2026243N20110 for weeks after the
  // storm ended, and without this the overlay would put the second Saudel back
  // in the picker and undo the merge in the browser.
  function absorbedInto(sid) {
    for (var i = 0; i < indexData.length; i++) {
      var was = indexData[i].was;
      if (was && was.indexOf(sid) !== -1) return indexData[i].sid;
    }
    return null;
  }

  // Overlay live storms onto a fetched shard (also used when a shard has no
  // static file yet — e.g. the first storm of a brand-new season).
  function applyLiveToShard(season, shard) {
    Object.keys(liveStorms).forEach(function (sid) {
      if (liveStorms[sid].season !== Number(season)) return;
      var keeper = absorbedInto(sid);
      if (keeper) {
        // Same storm: graft any fix the shard has not got onto the keeper
        // rather than adding a second entry for it.
        if (shard[keeper]) mergeLivePts(shard[keeper], liveStorms[sid].storm.pts);
        return;
      }
      shard[sid] = liveStorms[sid].storm;
    });
    return shard;
  }

  // Add points the storm does not already have at that timestamp, then re-time.
  function mergeLivePts(st, pts) {
    var have = {};
    st.pts.forEach(function (p) { have[p.t] = true; });
    var added = 0;
    pts.forEach(function (p) { if (!have[p.t]) { st.pts.push(p); added++; } });
    if (!added) return false;
    st.pts.sort(function (a, b) { return a.t < b.t ? -1 : a.t > b.t ? 1 : 0; });
    var t0 = Date.parse(st.pts[0].t + "Z");
    st.pts.forEach(function (p) { p.h = (Date.parse(p.t + "Z") - t0) / 3600000; });
    return true;
  }
  function mergeLiveStorms(storms) {
    var affected = {};
    Object.keys(storms).forEach(function (sid) {
      var st = storms[sid];
      if (!st.pts.length) return;
      reclassTaiwanStorm(st);   // Taiwan classes from JMA 10-min winds (b-deck
                                // appended points interpolate / carry nearest)
      liveStorms[sid] = { season: st.season, storm: st };
      affected[st.season] = true;
      var keeper = absorbedInto(sid);
      if (keeper) {
        // Half of a storm the archive already rejoined. It gets no index entry
        // and no picker row of its own; its fixes go to the record that owns
        // them, in whichever shard is already loaded.
        var host = seasonCache[st.season] && seasonCache[st.season][keeper];
        if (host) mergeLivePts(host, st.pts);
        return;
      }
      var entry = liveIndexEntry(sid, st);
      var existing = null;
      for (var i = 0; i < indexData.length; i++) { if (indexData[i].sid === sid) { existing = indexData[i]; break; } }
      if (existing) {
        st.nameZh = existing.nameZh;   // keep the baked Chinese name
        ["start", "end", "maxWind", "cat", "color", "hasRadius", "ace"].forEach(function (k) { existing[k] = entry[k]; });
        existing.live = true;
      } else {
        indexData.push(entry);
      }
      if (seasonCache[st.season]) seasonCache[st.season][sid] = st;   // patch already-loaded shards
    });
    // refresh the pickers without yanking the user's current view
    var curSeason = Number(els.season.value), curStorm = els.storm.value;
    var seasonsKnown = {};
    for (var j = 0; j < els.season.options.length; j++) seasonsKnown[els.season.options[j].value] = true;
    var newSeason = Object.keys(affected).some(function (s) { return !seasonsKnown[s]; });
    if (newSeason) { populateSeasons(); els.season.value = curSeason; }
    if (affected[curSeason]) {
      populateStorms(curSeason);
      for (var k = 0; k < els.storm.options.length; k++) {
        if (els.storm.options[k].value === curStorm) { els.storm.value = curStorm; break; }
      }
      if (appMode === "track" && viewMode === "season") ensureSeasonThen(buildSeasonOverview);
    }
  }
  function fetchNoaaActive() {
    fetch(NOAA_ACTIVE)
      .then(function (r) { if (!r.ok) throw new Error("noaa " + r.status); return r.text(); })
      .then(function (text) {
        var storms = parseActiveCsv(text);
        if (storms) { mergeLiveStorms(storms); fetchBdecks(storms); }
      })
      .catch(function () { /* live top-up is best-effort; static data stands */ });
  }

  // Second freshness layer: the ATCF b-deck (JTWC working best track, mirrored
  // openly by UCAR/RAL) updates several times a DAY — usually a day or two
  // ahead of the IBTrACS ACTIVE csv — and is the primary source for the
  // 34/50/64 kt quadrant radii. When JTWC starts publishing R50/R64 for a
  // storm, they appear here first. Best-effort, per storm.
  //
  // UCAR and CIMSS send no CORS header. Both used to come through public CORS
  // proxies until those all stopped answering (corsproxy.io now wants a key),
  // so .github/workflows/mirror-live-feeds.yml copies the active storms' files
  // into one same-origin file instead. It runs about hourly at best (GitHub
  // throttles schedules), which is well inside the b-deck's 6-hour cadence.
  var LIVE_FEEDS_URL = DATA_BASE + "live/feeds.json";
  var liveFeedsP = null, liveFeedsAt = 0;
  function liveFeeds() {
    if (!liveFeedsP || Date.now() - liveFeedsAt > 10 * 60000) {
      liveFeedsAt = Date.now();
      // no-cache = revalidate: a 304 while the mirror hasn't moved, never a stale copy
      liveFeedsP = fetch(LIVE_FEEDS_URL, { cache: "no-cache" })
        .then(function (r) { if (!r.ok) throw new Error("feeds " + r.status); return r.json(); })
        .catch(function () { liveFeedsAt = 0; return null; });
    }
    return liveFeedsP;
  }
  function parseATCFCoord(s) {
    var m = /^(\d+)([NSEW])$/.exec((s || "").trim());
    if (!m) return null;
    var v = Number(m[1]) / 10;
    return (m[2] === "S" || m[2] === "W") ? -v : v;
  }
  function parseBdeck(text) {
    var byTime = {};
    text.split(/\r?\n/).forEach(function (line) {
      var f = line.split(",").map(function (s) { return s.trim(); });
      if (f.length < 17 || f[4] !== "BEST" || !/^\d{10}$/.test(f[2])) return;
      var ts = f[2];
      var t = ts.slice(0, 4) + "-" + ts.slice(4, 6) + "-" + ts.slice(6, 8) + "T" + ts.slice(8, 10) + ":00:00";
      var la = parseATCFCoord(f[6]), lo = parseATCFCoord(f[7]);
      if (la == null || lo == null) return;
      if (lo < 0) lo += 360;            // 0-360 east, like the archive (east Pacific crossovers)
      var pt = byTime[t];
      if (!pt) {
        var w = csvNum(f[8]), p = csvNum(f[9]);
        if (w != null && w <= 0) w = null;
        if (p != null && p <= 0) p = null;
        var ac = atlanticCat(w), tw = taiwanCat(w);
        pt = byTime[t] = { t: t, h: 0, la: la, lo: lo, w: w, p: p, ca: ac[0], cc: ac[1], ta: tw[0], tc: tw[1] };
      }
      // one line per wind-radius threshold: RAD column 34 / 50 / 64
      var key = f[11] === "34" ? "r3" : f[11] === "50" ? "r5" : f[11] === "64" ? "r6" : null;
      if (key) {
        var q = [13, 14, 15, 16].map(function (i) {
          var nm = Number(f[i]);
          return isFinite(nm) && nm > 0 ? Math.round(nm * 1.852) : null;
        });
        if (q.some(function (v) { return v != null; })) pt[key] = q;
      }
    });
    var pts = Object.keys(byTime).sort().map(function (k) { return byTime[k]; });
    if (!pts.length) return null;
    var t0 = Date.parse(pts[0].t + "Z");
    pts.forEach(function (pt) { pt.h = (Date.parse(pt.t + "Z") - t0) / 3600000; });
    return pts;
  }
  // Fold b-deck fixes into an ACTIVE-csv storm. The csv is 3-hourly but lags;
  // the b-deck is 6-hourly but current. So keep the dense csv track, graft the
  // b-deck's (fresher) radii onto matching times, and append the newer fixes
  // the csv doesn't have yet. Returns true if anything changed.
  function mergeBdeckPts(st, bpts) {
    var byT = {};
    bpts.forEach(function (bp) { byT[bp.t] = bp; });
    var changed = false;
    st.pts.forEach(function (pt) {
      var bp = byT[pt.t];
      if (!bp) return;
      ["r3", "r5", "r6"].forEach(function (k) {
        if (bp[k] && JSON.stringify(bp[k]) !== JSON.stringify(pt[k])) { pt[k] = bp[k]; changed = true; }
      });
    });
    var lastT = st.pts.length ? st.pts[st.pts.length - 1].t : "";
    bpts.forEach(function (bp) {
      if (bp.t > lastT) { st.pts.push(bp); changed = true; }
    });
    if (changed) {
      st.pts.sort(function (a, b) { return a.t < b.t ? -1 : a.t > b.t ? 1 : 0; });
      var t0 = Date.parse(st.pts[0].t + "Z");
      st.pts.forEach(function (pt) { pt.h = (Date.parse(pt.t + "Z") - t0) / 3600000; });
    }
    return changed;
  }
  function fetchBdecks(storms) {
    liveFeeds().then(function (feeds) {
      var decks = (feeds && feeds.bdeck) || {};
      Object.keys(storms).forEach(function (sid) {
        var st = storms[sid];
        var deck = st.atcf && decks[st.atcf];   // WP, or a crossover's EP/CP/IO id
        if (!deck) return;
        var bpts = parseBdeck(deck.text);
        if (!bpts || !mergeBdeckPts(st, bpts)) return;
        var single = {}; single[sid] = st;
        mergeLiveStorms(single);   // refresh index entry, shard patch, pickers
        // if that storm is on screen, redraw it with the fresher track --
        // under the id it is filed as, which for an absorbed half is the
        // record that swallowed it, not the id the b-deck came in under.
        var shown = absorbedInto(sid) || sid;
        if (appMode === "track" && viewMode === "storm" && currentSid === shown) loadStorm(st.season, shown);
      });
    });
  }

  /* ---------------------------------------------------------------------------
     ENSO context + season climatology. ONI values are real NOAA CPC ASO
     figures baked into climatology.json; phase uses the standard ±0.5 cut.
     ------------------------------------------------------------------------- */
  var ENSO_LABEL = { nino: "El Niño", nina: "La Niña", neutral: "Neutral" };
  function updateEnsoBadge() {
    if (!els.enso) return;
    var c = climatology && climatology[els.season.value];
    if (!c || !c.phase || c.phase === "unknown") {
      els.enso.textContent = "—";
      els.enso.className = "tt-enso-badge";
      els.enso.removeAttribute("title");
      return;
    }
    var oni = c.oni != null ? (c.oni > 0 ? "+" : "") + c.oni.toFixed(1) : "n/a";
    els.enso.textContent = (ENSO_LABEL[c.phase] || "—") + " · ONI " + oni;
    els.enso.className = "tt-enso-badge tt-enso--" + c.phase;
    els.enso.title = "Autumn (Aug–Oct) ENSO state for this season — NOAA CPC ONI " +
      oni + ". El Niño seasons tend to spawn stronger, more recurving Pacific typhoons.";
  }

  var climBuilt = false;
  function buildClimChart() {
    if (climBuilt || !climatology || !els.climChart || typeof Plotly === "undefined") return;
    var years = Object.keys(climatology).map(Number).sort(function (a, b) { return a - b; });
    var counts = years.map(function (y) { return climatology[y].count; });
    var aces = years.map(function (y) { return climatology[y].ace; });
    var colors = years.map(function (y) {
      var p = climatology[y].phase;
      return p === "nino" ? "rgba(255,99,71,0.85)"
        : p === "nina" ? "rgba(56,152,255,0.85)"
        : "rgba(150,170,200,0.65)";
    });
    var hover = years.map(function (y) {
      var c = climatology[y], s = c.strongest;
      return y + "<br>" + c.count + " storms · ACE " + c.ace +
        "<br>" + (ENSO_LABEL[c.phase] || "—") + (c.oni != null ? " (ONI " + (c.oni > 0 ? "+" : "") + c.oni.toFixed(1) + ")" : "") +
        (s ? "<br>Strongest: " + s.name + " " + Math.round(s.maxWind) + " kt" : "") +
        "<extra></extra>";
    });
    // The plotly-geo bundle carries only scatter/scattergeo/choropleth — no
    // bar type — so storms-per-year is a line with per-year markers colored by
    // ENSO phase, which shows the El Niño/La Niña signal just as clearly.
    var traces = [
      { x: years, y: counts, type: "scatter", mode: "lines+markers", name: "Named storms",
        line: { color: "rgba(120,140,175,0.5)", width: 1.5 },
        marker: { color: colors, size: 9, line: { color: "rgba(10,14,20,0.7)", width: 0.5 } },
        hovertemplate: hover, yaxis: "y" },
      { x: years, y: aces, type: "scatter", mode: "lines", name: "ACE",
        line: { color: "rgba(168,85,247,0.9)", width: 2 }, yaxis: "y2",
        hovertemplate: "%{x}<br>ACE %{y}<extra></extra>" }
    ];
    var layout = {
      margin: { l: 38, r: 44, t: 6, b: 30 },
      paper_bgcolor: "rgba(0,0,0,0)", plot_bgcolor: "rgba(0,0,0,0)",
      font: { color: "#98a2bd", size: 11 },
      xaxis: { gridcolor: "rgba(255,255,255,0.05)" },
      yaxis: { title: "Storms", gridcolor: "rgba(255,255,255,0.06)", zeroline: false },
      yaxis2: { title: "ACE", overlaying: "y", side: "right", showgrid: false, zeroline: false },
      legend: { orientation: "h", y: 1.2, font: { color: "#98a2bd" } },
      height: 250
    };
    Plotly.react(els.climChart, traces, layout, { displayModeBar: false, responsive: true });
    els.climChart.on("plotly_click", function (ev) {
      if (!ev.points || !ev.points.length) return;
      var y = ev.points[0].x;
      if (!climatology[y]) return;
      els.season.value = y;
      populateStorms(y);
      updateEnsoBadge();
      if (viewMode === "season") { ensureSeasonThen(buildSeasonOverview); }
      else if (els.storm.options.length) { els.storm.selectedIndex = 0; loadStorm(y, els.storm.value); }
      if (els.map.scrollIntoView) els.map.scrollIntoView({ behavior: "smooth", block: "center" });
    });
    climBuilt = true;
  }

  function populateSeasons() {
    var seasons = [];
    var seen = {};
    indexData.forEach(function (s) {
      if (!seen[s.season]) { seen[s.season] = true; seasons.push(s.season); }
    });
    seasons.sort(function (a, b) { return b - a; });
    els.season.innerHTML = seasons.map(function (s) {
      return '<option value="' + s + '">' + s + "</option>";
    }).join("");
  }

  // Ordered by formation, the way agencies number a season (JMA's T2601, T2602, …)
  // rather than by peak intensity, so the list reads as the season actually unfolded.
  //
  // The leading number is a position in THIS list, not an official designation, and
  // deliberately so: JMA numbers only systems reaching tropical-storm strength and its
  // count does not track IBTrACS's. Haiyan 2013 is the 29th qualifying storm here but
  // JMA called it T1330, so printing "T1329" would state someone else's identifier
  // wrongly. The bare ordinal gives the same scannability without the false claim.
  function populateStorms(season) {
    var storms = indexData.filter(function (s) { return s.season === Number(season); });
    storms.sort(function (a, b) {
      var d = String(a.start || "").localeCompare(String(b.start || ""));
      return d !== 0 ? d : String(a.sid).localeCompare(String(b.sid));
    });
    var pad = String(storms.length).length;

    // A name can still appear twice in one season, so keep telling colliding
    // names apart by start date. Saudel 2026 used to be such a pair and is no
    // longer one: IBTrACS filed it as two records because JTWC stopped issuing
    // when it dissipated inland over China on 28 Aug and resumed on 31 Aug,
    // but both halves carry ATCF id WP172026 and CMA files the whole thing as
    // 2618 — one storm, so the archive now joins it. What remains are genuine
    // collisions such as the concurrent duplicate tracks IBTrACS keeps for
    // Haitang 2022, where two entries are correct and need distinguishing.
    var nameCount = {};
    storms.forEach(function (s) { nameCount[s.name] = (nameCount[s.name] || 0) + 1; });
    function startedOn(s) {
      var t = String(s.start || "");
      var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(t);
      if (!m) return "";
      var MON = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
      return " (" + (MON[+m[2] - 1] || m[2]) + " " + (+m[3]) + ")";
    }

    els.storm.innerHTML = storms.map(function (s, i) {
      var n = String(i + 1);
      while (n.length < pad) n = "0" + n;
      var dup = nameCount[s.name] > 1 ? startedOn(s) : "";
      return '<option value="' + s.sid + '">' + n + " · " + s.name + dup + (s.nameZh ? " " + s.nameZh : "") +
        " — " + s.cat + " (" + Math.round(s.maxWind || 0) + "kt" +
        (s.ace != null ? " · ACE " + s.ace : "") + ")" +
        (s.live ? " · LIVE" : "") +
        // a storm IBTrACS has no record of yet, drawn from JMA's own analyses (refresh_typhoon_archive.py)
        (s.src === "JMA" ? " · JMA track" : "") +
        (s.hasRadius ? "" : " · no radius data") + "</option>";
    }).join("");
  }

  function seasonShard(season) {
    if (seasonCache[season]) return Promise.resolve(seasonCache[season]);
    return fetch(DATA_BASE + "seasons/" + season + ".json" + DATA_V)
      .then(function (r) { return r.json(); })
      .catch(function () { return {}; })   // a season may exist only via live NOAA storms
      .then(function (d) {
        // a concurrent load may have filled (and live-patched) it meanwhile; keep that one
        if (!seasonCache[season]) seasonCache[season] = applyLiveToShard(season, fixTaiwanCats(d));
        return seasonCache[season];
      });
  }

  function loadStorm(season, sid) {
    stopPlay();
    var p = seasonShard(season);

    p.then(function (seasonStorms) {
      var storm = seasonStorms[sid];
      if (!storm) return;
      currentStorm = storm;
      currentSid = sid;
      updateEnsoBadge();

      var maxH = 0, maxW = -1;
      storm.pts.forEach(function (pt) {
        var w = pt.w || 0;
        if (w > maxW) { maxW = w; maxH = pt.h; }
      });
      currentHour = maxH;
      els.slider.min = 0;
      els.slider.max = storm.pts[storm.pts.length - 1].h;
      els.slider.step = "any";
      els.slider.value = currentHour;

      els.dName.textContent = storm.name + (storm.nameZh ? "  " + storm.nameZh : "");

      buildStats();
      buildChart();
      buildLegend();
      renderMap();
      updateReadout(true);
    }).catch(function () {
      els.map.innerHTML = '<p class="tt-error">Could not load that season’s track data.</p>';
    });
  }

  // Track-mode map: one storm's path, or the whole-season overview. (Forecast
  // mode renders separately, straight from live JMA data.)

  // The map box is sized in vh/svh, but the geo only ever draws at its own
  // aspect inside it, so a box taller than that aspect leaves a dead band --
  // 490px of 726 on a 390px phone, 194px of 648 on a 1440px desktop. Measure
  // what Plotly actually drew and shrink the box to it, so the map ends where
  // the map ends and nothing floats over empty panel.
  var fitPending = false, fitBound = false;
  function fitMapBoxToDrawing() {
    if (!els.map) return;
    // Applied at every width, not just on phones. A 1440px desktop box was
    // 648px tall with 454px drawn -- the same 30% dead band, just less obvious
    // because the floating timeline sat in it.
    // Plotly draws asynchronously, so a measurement taken right after react()
    // finds nothing on a cold load. Bind to its own after-plot event once and
    // let that drive the fit; the rAF below only covers the already-drawn case.
    if (!fitBound && els.map.on) {
      fitBound = true;
      try { els.map.on("plotly_afterplot", fitMapBoxToDrawing); } catch (e) { /* not a gd yet */ }
    }
    bindGeoResolutionSwap();
    if (fitPending) return;
    fitPending = true;
    requestAnimationFrame(function () {
      fitPending = false;
      var bg = els.map.querySelector(".geo .bg");
      if (!bg) return;
      var drawn = Math.round(bg.getBoundingClientRect().height);
      if (!drawn) return;
      var current = Math.round(els.map.getBoundingClientRect().height);
      // Only act on a real gap, or setting the height re-triggers the resize
      // that called us and the two ping-pong.
      if (Math.abs(current - drawn) < 10) return;
      // CSS min-height still wins over this inline height, which is what we
      // want: on desktop the box stays at its 72vh floor and the resize below
      // lets the geo grow into it, while on a phone the floor is low enough
      // that the measured height actually applies and the box shrinks.
      els.map.style.height = drawn + "px";
      // Only where the timeline floats OVER the map (desktop) does the shell
      // need to match it, so the card does not hang in empty panel below. When
      // the host has pinned us the timeline is in flow and the shell must wrap
      // its content, so leave it alone.
      var shell = els.map.parentElement;
      if (shell && shell.classList.contains("tt-map-shell")) {
        // Pinned or not is the wrong question; the right one is whether the
        // timeline floats over the map or sits in flow inside the shell. In
        // the touch layout it is in flow, so the shell has to wrap its
        // content: pinning the shell to the drawn height there (on the
        // standalone page, where nothing pins the frame) left the map, held
        // at its CSS height, painting 358px past the shell and over the
        // stats and chart that follow it.
        var inFlow = false;
        try { inFlow = window.matchMedia(TOUCH_LAYOUT).matches; } catch (e) {}
        shell.style.height = inFlow ? "" : drawn + "px";
      }
      try { Plotly.Plots.resize(els.map); } catch (e) { /* not built yet */ }
    });
  }

  function renderMap() {
    if (viewMode === "season") buildSeasonOverview();
    else buildMap();
  }

  /* ---------------------------------------------------------------------------
     Stats strip
     ------------------------------------------------------------------------- */
  function buildStats() {
    var pts = currentStorm.pts;
    var maxWind = Math.max.apply(null, pts.map(function (p) {
      return p.src ? 0 : (p.w || 0);   // JTWC basis, as with ACE above
    }));
    var pressures = pts.map(function (p) { return p.p; }).filter(function (p) { return p != null; });
    var minPres = pressures.length ? Math.min.apply(null, pressures) : null;
    var start = pts[0].t ? pts[0].t.slice(0, 10) : "?";
    var end = pts[pts.length - 1].t ? pts[pts.length - 1].t.slice(0, 10) : "?";
    var days = (new Date(end) - new Date(start)) / 86400000;

    var ace = computeACE(pts);
    var ri = findRI(pts);

    var cards = [
      statCard("Peak wind", Math.round(maxWind) + " kt"),
      statCard("Min. pressure", minPres != null ? Math.round(minPres) + " mb" : "—"),
      statCard("ACE", ace.toFixed(1),
        "Accumulated Cyclone Energy (×10⁴ kt²) — Σ v² over 6-hourly points at ≥34 kt"),
      statCard("Duration", (days > 0 ? days.toFixed(1) : "?") + " days"),
      statCard("Track points", pts.length)
    ];
    if (ri.occurred) {
      cards.push(statCard("Rapid intensification", "+" + ri.peakRate + " kt/24h",
        "Peak 24-hour intensification — the RI stretch is highlighted in magenta on the track", true));
    }
    els.stats.innerHTML = cards.join("");
  }
  function statCard(label, value, title, hot) {
    return '<div class="tt-stat' + (hot ? " tt-stat--hot" : "") + '"' +
      (title ? ' title="' + title.replace(/"/g, "&quot;") + '"' : "") +
      '><div class="tt-stat-label">' + label +
      '</div><div class="tt-stat-value">' + value + "</div></div>";
  }

  /* ---------------------------------------------------------------------------
     Map
     ------------------------------------------------------------------------- */
  function catFields() {
    return standard === "taiwan" ? { label: "ta", color: "tc" } : { label: "ca", color: "cc" };
  }

  // Dvorak Current Intensity (CI) number -> 1-minute max sustained wind (kt),
  // the standard published table (Dvorak 1984 / operational JTWC use). We
  // only have archived best-track wind here, not satellite cloud imagery, so
  // the "T-number" shown is this table read in reverse and snapped to the
  // real convention's 0.5 steps -- a standard approximation, not an
  // independent analysis.
  // Standard table starts at T1.0 = 25 kt; the [0.0, 0] anchor extends it
  // linearly down to T0.0 so weak/nascent systems read on the full T0.0–8.0
  // scale rather than clamping at T1.0.
  var DVORAK_TABLE = [
    [0.0, 0], [1.0, 25], [1.5, 25], [2.0, 30], [2.5, 35], [3.0, 45], [3.5, 55],
    [4.0, 65], [4.5, 77], [5.0, 90], [5.5, 102], [6.0, 115], [6.5, 127],
    [7.0, 140], [7.5, 155], [8.0, 170]
  ];
  function dvorakTNumber(windKt) {
    if (windKt == null || isNaN(windKt)) return null;
    var lo = DVORAK_TABLE[0], hi = DVORAK_TABLE[DVORAK_TABLE.length - 1];
    if (windKt <= lo[1]) return lo[0];
    if (windKt >= hi[1]) return hi[0];
    for (var i = 0; i < DVORAK_TABLE.length - 1; i++) {
      var a = DVORAK_TABLE[i], b = DVORAK_TABLE[i + 1];
      if (windKt >= a[1] && windKt <= b[1]) {
        var t = (windKt - a[1]) / (b[1] - a[1]);
        return Math.round((a[0] + (b[0] - a[0]) * t) * 2) / 2;
      }
    }
    return null;
  }

  /* ---------------------------------------------------------------------------
     Derived metrics — ACE, rapid intensification, and a persistence forecast.
     All computed from data already loaded; nothing is fetched or fabricated.
     ------------------------------------------------------------------------- */

  // Accumulated Cyclone Energy: 1e-4 · Σ v² over synoptic times (00/06/12/18Z)
  // where v ≥ 34 kt. The standard integrated-intensity metric for a storm.
  function computeACE(pts) {
    var total = 0;
    for (var i = 0; i < pts.length; i++) {
      var w = pts[i].w, t = pts[i].t || "";
      // Gap fixes borrowed from another agency are left out: CMA reports a
      // 2-minute mean and JTWC a 1-minute peak, and this number is meant to be
      // comparable with every other storm in the archive. Matches the value
      // index.json carries, which refresh_typhoon_archive.py computes the same way.
      if (pts[i].src) continue;
      if (w == null || w < 34) continue;
      var hh = t.slice(11, 13);
      if (hh !== "00" && hh !== "06" && hh !== "12" && hh !== "18") continue;
      total += w * w;
    }
    return total * 1e-4;
  }

  // Rapid intensification: a ≥30 kt rise in max wind over any 24 h. Returns the
  // map-overlay geometry (bright segments where RI is underway), whether it
  // happened at all, and the peak 24 h rate for the stat note.
  function findRI(pts) {
    var n = pts.length;
    var active = new Array(n);
    var peakRate = 0;
    for (var i = 0; i < n; i++) {
      active[i] = false;
      if (pts[i].h < 24 || pts[i].w == null) continue;
      var prevW = interpAt(pts[i].h - 24).w;
      if (prevW == null) continue;
      var d = pts[i].w - prevW;
      if (d >= 30) { active[i] = true; if (d > peakRate) peakRate = d; }
    }
    // Draw a line through each run of RI-active points, including the point
    // just before a run so even a single RI point still renders as a segment.
    var lat = [], lon = [], any = false;
    for (var j = 0; j < n; j++) {
      if (active[j]) {
        any = true;
        if ((lat.length === 0 || lat[lat.length - 1] === null) && j > 0) {
          lat.push(pts[j - 1].la); lon.push(pts[j - 1].lo);
        }
        lat.push(pts[j].la); lon.push(pts[j].lo);
      } else if (lat.length && lat[lat.length - 1] !== null) {
        lat.push(null); lon.push(null);
      }
    }
    return { lat: lat, lon: lon, occurred: any, peakRate: Math.round(peakRate) };
  }

  // Great-circle helpers — accurate over the ~1000 km a forecast can span,
  // where the flat-earth radiusPolygon approximation would drift too far.
  function toRad(d) { return d * Math.PI / 180; }
  function toDeg(r) { return r * 180 / Math.PI; }
  function gcDist(a, b) {
    var dLat = toRad(b.la - a.la), dLon = toRad(b.lo - a.lo);
    var la1 = toRad(a.la), la2 = toRad(b.la);
    var h = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
            Math.cos(la1) * Math.cos(la2) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
    return 2 * EARTH_R_KM * Math.asin(Math.min(1, Math.sqrt(h)));
  }
  function gcBearing(a, b) {
    var la1 = toRad(a.la), la2 = toRad(b.la), dLon = toRad(b.lo - a.lo);
    var y = Math.sin(dLon) * Math.cos(la2);
    var x = Math.cos(la1) * Math.sin(la2) - Math.sin(la1) * Math.cos(la2) * Math.cos(dLon);
    return (toDeg(Math.atan2(y, x)) + 360) % 360;
  }
  function gcDest(a, bearingDeg, distKm) {
    var d = distKm / EARTH_R_KM, br = toRad(bearingDeg);
    var la1 = toRad(a.la), lo1 = toRad(a.lo);
    var la2 = Math.asin(Math.sin(la1) * Math.cos(d) + Math.cos(la1) * Math.sin(d) * Math.cos(br));
    var lo2 = lo1 + Math.atan2(Math.sin(br) * Math.sin(d) * Math.cos(la1),
                               Math.cos(d) - Math.sin(la1) * Math.sin(la2));
    return { la: toDeg(la2), lo: ((toDeg(lo2) + 540) % 360) - 180 };
  }

  // A circle polygon of radiusKm around a center — used to draw JMA's forecast
  // "probability circles" and current gale/storm wind areas.
  function circlePolygon(lat, lon, radiusKm) {
    var la = [], lo = [];
    for (var a = 0; a <= 360; a += 15) {
      var p = gcDest({ la: lat, lo: lon }, a, radiusKm);
      la.push(p.la); lo.push(p.lo);
    }
    return { lat: la, lon: lo };
  }

  function buildMap() {
    // a full track rebuild (storm/classification/view change) wipes every trace,
    // so drop any hindcast overlay state that was sitting on the old map.
    hindcastTraceCount = 0; hindcastDrawnKey = null; dyn.hind = null; hindHoverPending = null;
    off.key = null; dyn.offDirty = true;
    chartFc.model = null; chartFc.off = null;
    if (els.hindcastBtn) {
      els.hindcastBtn.setAttribute("aria-pressed", "false"); els.hindcastBtn.classList.remove("is-on");
      if (hindcastOffLabel) els.hindcastBtn.textContent = hindcastOffLabel;
    }
    setModelChip("track", null);
    consensusTraceCount = 0;
    tfRunCache = {};          // forecasts are per-storm
    aiSetHindcastStatus("");
    aiMarkHindcastAvailability();
    currentGeoScale = DEFAULT_GEO.scale;
    var pts = currentStorm.pts;
    var f = catFields();

    var lats = pts.map(function (p) { return p.la; });
    var lons = pts.map(function (p) { return p.lo; });
    var colors = pts.map(function (p) { return p[f.color] || "rgb(150,190,215)"; });
    var hover = pts.map(function (p) {
      return (p.t || "").replace("T", " ") + "<br>" + (p.w != null ? p.w + " kt" : "n/a") +
        (p.p != null ? " · " + p.p + " mb" : "") + "<br>" + (p[f.label] || "") +
        // Say so when a fix came from somewhere other than the JTWC best track
        // the rest of the line is drawn from: CMA reports a 2-minute mean wind
        // where JTWC reports a 1-minute peak, so the kt figure beside it is
        // not measuring quite the same thing as its neighbours.
        (p.src ? "<br><i>" + p.src + " fix</i>" : "") +
        // A storm IBTrACS has no record of yet (2026: Haishen, Kujira, Gaenari) is drawn from JMA's
        // analyses: its kt figure is JMA's 10-minute wind divided by 0.88, not a JTWC 1-minute reading.
        (currentStorm && currentStorm.src === "JMA"
          ? "<br><i>JMA analysis" + (p.wj != null ? " · " + p.wj + " kt 10-min" : "") + "</i>" : "");
    });

    // Draw a stretch nobody fixed as a dashed bridge rather than as track.
    // Between two fixes 24 hours apart the line is an artefact of joining
    // them, not a path anything was observed to take — Saudel 2026 spends a
    // day inland between Guangdong and the Gulf of Tonkin with no agency
    // fixing it, and drawn solid that day reads as a measured route.
    var GAP_H = 9;
    var runLat = [], runLon = [], gapLat = [], gapLon = [];
    for (var gi = 0; gi < pts.length; gi++) {
      runLat.push(pts[gi].la); runLon.push(pts[gi].lo);
      if (gi + 1 < pts.length && pts[gi + 1].h - pts[gi].h > GAP_H) {
        runLat.push(null); runLon.push(null);
        gapLat.push(pts[gi].la, pts[gi + 1].la, null);
        gapLon.push(pts[gi].lo, pts[gi + 1].lo, null);
      }
    }

    var traces = [
      { // connecting line
        type: "scattergeo", mode: "lines", lat: runLat, lon: runLon,
        line: { color: "rgba(255,255,255,0.45)", width: 1.6 },
        connectgaps: false, hoverinfo: "skip", showlegend: false
      },
      { // the bridge; emitted even when empty so trace indices stay fixed
        type: "scattergeo", mode: "lines", lat: gapLat, lon: gapLon,
        line: { color: "rgba(255,255,255,0.28)", width: 1.2, dash: "dot" },
        connectgaps: false, hoverinfo: "skip", showlegend: false
      },
      { // per-point intensity markers
        type: "scattergeo", mode: "markers", lat: lats, lon: lons,
        marker: { size: 6, color: colors, line: { color: "rgba(10,14,20,0.6)", width: 0.5 } },
        text: hover, hoverinfo: "text", showlegend: false
      }
    ];

    traces = traces.concat(dynamicTraces());

    Plotly.react(els.map, traces, geoLayout(), { displayModeBar: false, responsive: true, scrollZoom: true });
    fitMapBoxToDrawing();
    bindMapClick();
    updateDynamic();          // the marker and rings for this storm, on the overlay
    offUpdateTrack();         // and the official forecasts under the playhead
    hindcastAutoSoon();       // and TrackFormer 1.3, unless it was switched off
  }

  // Which Natural Earth coastline set to draw.
  //
  // Plotly's geo renders as SVG and re-projects every vertex on each pan
  // frame, so this single number dominates map responsiveness. Measured on
  // this page: the 50m set is ~41,000 path vertices and costs ~249ms per pan;
  // the 110m set is ~3,700 vertices and costs ~27ms. That is 4fps versus 37fps
  // — the difference between a map that drags and one that stutters.
  //
  // Touch devices pan constantly and have the least CPU headroom, so they get
  // the lighter set. A mouse pointer on a wide screen keeps the fine
  // coastlines, where the detail is both visible and affordable.
  // Two resolutions, chosen by what the map is doing.
  //
  // Measured on this page, warmed up, timing the render Plotly actually runs
  // per drag frame: the 50m set is 48,404 path vertices at ~522ms a frame; the
  // 110m set is 4,465 vertices at ~35ms. That is 2fps against 29fps. The fine
  // coastlines are not merely slow on a tablet, they are unusable for dragging
  // on any machine — the tablet just made an existing problem obvious.
  //
  // So: fine detail while the map sits still, coarse while it moves, swapping
  // once per interaction rather than once per frame. Touch devices stay coarse
  // throughout, since every interaction there is a drag and the swap would be
  // constant.
  var RES_FINE = 50, RES_FAST = 110;

  function mq(q) {
    try { return !!(window.matchMedia && window.matchMedia(q).matches); }
    catch (e) { return false; }
  }

  // Touch-ONLY, which is a different question from "has a touchscreen".
  //
  // This used to return true for anything with maxTouchPoints, which is right
  // for a phone and wrong for an iPad with a Magic Keyboard: that has a
  // trackpad, hovers, and never got the fine coastlines or the hover swap even
  // though it has the pointer and the headroom for both. A touchscreen laptop
  // was miscategorised the same way.
  //
  // A device that can hover with a fine pointer is treated as a pointer
  // device, whatever else it can also do.
  function isTouchDevice() {
    var hasTouch = false;
    try { hasTouch = navigator.maxTouchPoints > 0; } catch (e) {}
    hasTouch = hasTouch || mq("(pointer: coarse)");
    var canHover = mq("(hover: hover)") && mq("(pointer: fine)");
    return hasTouch && !canHover;
  }
  // A hybrid — iPad with a Magic Keyboard, a touchscreen laptop — can be
  // driven by either input at any moment, and the two want opposite things.
  // The fine set is only safe to use if we can swap away from it BEFORE a
  // drag starts, which hover gives us and a finger does not: relayouting
  // under a finger rebuilds the drag layer mid-gesture and kills it.
  //
  // So the fine set is earned, not assumed. A hybrid starts on the fast set
  // and only becomes eligible once a real mouse pointer has entered the map,
  // proving hover works here. A finger-only session never trips it and stays
  // smooth throughout; a trackpad session gets the detail from the first time
  // the cursor crosses the map.
  var sawMousePointer = false;

  function geoResolution() {
    if (movingRes) return RES_FAST;
    if (isTouchDevice()) return RES_FAST;
    var hasTouch = false;
    try { hasTouch = navigator.maxTouchPoints > 0; } catch (e) {}
    if (hasTouch && !sawMousePointer) return RES_FAST;
    try { if (window.innerWidth < 900) return RES_FAST; } catch (e) {}
    return RES_FINE;
  }

  // Swap on HOVER, not on drag.
  //
  // Two things rule out the obvious approaches. Plotly emits no events at all
  // during a geo pan — plotly_relayouting is a cartesian-only signal, verified
  // by listening for every plot event through a full drag and receiving none.
  // And relayouting mid-gesture would be wrong even if it were possible: it
  // rebuilds the drag layer under the pointer and kills the gesture in flight.
  //
  // Hover is the signal that works. A mouse always crosses the map before it
  // presses, so the swap lands while nothing is being dragged, and by the time
  // a drag starts the cheap coastlines are already in place. Touch has no
  // hover, which is fine — those devices never take the fine set at all.
  var movingRes = false, resIdleTimer = null, resBound = false;
  function bindGeoResolutionSwap() {
    if (resBound || !els.map) return;
    resBound = true;
    if (isTouchDevice()) return;          // already permanently on the fast set

    function toFast(ev) {
      // Never relayout under a finger: it rebuilds the drag layer mid-gesture.
      if (ev && ev.pointerType && ev.pointerType !== "mouse") return;
      if (ev) sawMousePointer = true;
      clearTimeout(resIdleTimer);
      if (movingRes) return;
      movingRes = true;
      try { Plotly.relayout(els.map, { "geo.resolution": RES_FAST }); } catch (e) {}
    }
    function toFineSoon() {
      clearTimeout(resIdleTimer);
      // Long enough that crossing the map on the way somewhere else does not
      // cost two relayouts.
      resIdleTimer = setTimeout(function () {
        if (!movingRes) return;
        movingRes = false;
        // geoResolution() decides whether this device has earned the fine set.
        try { Plotly.relayout(els.map, { "geo.resolution": geoResolution() }); } catch (e) {}
      }, 900);
    }
    els.map.addEventListener("pointerenter", toFast);
    els.map.addEventListener("mouseenter", toFast);
    els.map.addEventListener("wheel", toFast, { passive: true });
    els.map.addEventListener("pointerleave", toFineSoon);
    els.map.addEventListener("mouseleave", toFineSoon);
  }

  function geoLayout() {
    return {
      geo: {
        resolution: geoResolution(),
        // Keep the tracked scale in step with what is actually drawn, or the
        // first zoom click jumps from the fitted value back to 1.
        projection: { type: "natural earth", scale: (currentGeoScale = baseGeoScale()) },
        center: { lon: geoWindow().lon, lat: geoWindow().lat },
        lonaxis: { range: geoWindow().lonRange.slice() },
        lataxis: { range: geoWindow().latRange.slice() },
        showland: true, landcolor: "rgb(44,52,70)",
        showocean: true, oceancolor: "rgb(9,12,19)",
        showcountries: true, countrycolor: "rgba(255,255,255,0.13)",
        coastlinecolor: "rgba(150,180,220,0.35)", coastlinewidth: 0.8,
        showlakes: true, lakecolor: "rgb(9,12,19)",
        showframe: false,
        bgcolor: "rgba(0,0,0,0)"
      },
      margin: { l: 0, r: 0, t: 6, b: 0 },
      // No explicit height. It used to be a hardcoded 460, which meant the plot
      // stayed 460px tall inside whatever box it was given -- responsive:true
      // only ever fixed the width. That single number is where every "dead
      // band under the map" came from, at every screen size; the box-fitting
      // and window-shaping around it were all treating the symptom.
      // Omitted, Plotly sizes to the container, and .tt-map always has a
      // height (min-height on desktop, 100% when the host pins the frame).
      paper_bgcolor: "rgba(0,0,0,0)",
      showlegend: false,
      autosize: true
    };
  }

  // Season overview: every track in the selected season at once, each colored
  // by its own peak-intensity category; the open storm is drawn boldest.
  function buildSeasonOverview() {
    var season = Number(els.season.value);
    var shard = seasonCache[season];
    if (!shard) return;
    currentGeoScale = DEFAULT_GEO.scale;
    var entries = indexData.filter(function (s) { return s.season === season; });
    var traces = [];
    entries.forEach(function (s) {
      var st = shard[s.sid];
      if (!st || !st.pts.length) return;
      var isSel = s.sid === currentSid;
      traces.push({
        type: "scattergeo", mode: "lines",
        lat: st.pts.map(function (p) { return p.la; }),
        lon: st.pts.map(function (p) { return p.lo; }),
        line: { color: s.color || "rgb(150,190,215)", width: isSel ? 3.4 : 1.5 },
        opacity: isSel ? 1 : 0.68,
        meta: s.sid,
        hovertemplate: s.name + (s.nameZh ? " " + s.nameZh : "") +
          "<br>" + s.cat + " · " + Math.round(s.maxWind || 0) + " kt<extra></extra>",
        showlegend: false
      });
    });
    if (!traces.length) {
      traces.push({ type: "scattergeo", mode: "lines", lat: [], lon: [], hoverinfo: "skip" });
    }
    Plotly.react(els.map, traces, geoLayout(), { displayModeBar: false, responsive: true, scrollZoom: true });
    fitMapBoxToDrawing();
    bindMapClick();
  }

  var mapClickBound = false;
  function bindMapClick() {
    if (mapClickBound || !els.map.on) return;
    els.map.on("plotly_click", function (ev) {
      if (!ev.points || !ev.points.length) return;
      var p = ev.points[0];
      var sid = p.customdata || (p.data && p.data.meta);
      if (!sid) return;
      if (appMode === "track" && viewMode === "season") openStormBySid(sid);
    });
    mapClickBound = true;
  }
  // Open a storm in the Track view by its id (clicked from the season overview).
  function openStormBySid(sid) {
    var entry = indexData.find(function (s) { return s.sid === sid; });
    if (!entry) return;
    if (els.mode) els.mode.value = "track";
    setAppMode("track");
    setViewMode("storm");
    els.season.value = entry.season;
    populateStorms(entry.season);
    els.storm.value = sid;
    updateEnsoBadge();
    loadStorm(entry.season, sid);
  }

  function emptyGeoTrace() {
    return { type: "scattergeo", mode: "lines", lat: [], lon: [], hoverinfo: "skip", showlegend: false };
  }

  // The four slots after the static traces -- three wind-radius rings, then the
  // current-position marker. They stay EMPTY: what moves is drawn by the overlay
  // below, not by Plotly. They are kept so every trace index after them holds.
  function dynamicTraces() {
    return [emptyGeoTrace(), emptyGeoTrace(), emptyGeoTrace(), emptyGeoTrace()];
  }

  /* ---------------------------------------------------------------------------
     The moving parts -- the current-position marker and its wind rings in track
     mode, the forecast sweep's marker and rings -- are drawn in a thin SVG of
     their own over Plotly's map, not as Plotly traces. Restyling a geo trace
     makes Plotly re-project every coastline and border on the map: 77 ms a frame
     on an M4 at the 1:50m coastline, so playing a track ran at 12-13 fps, and the
     looping forecast sweep kept a core busy for as long as forecast mode was on
     screen (2026-10-11). The overlay projects a marker and three rings with the
     map's own projection (identical pixels: checked against Plotly's drawn
     marker), so a frame costs next to nothing. It follows pans and zooms through
     Plotly's relayouting events, and sits under Plotly's info and hover layers.
     The AI forecast that follows the playhead is drawn here too, in a group under
     the marker (see setHind): as Plotly traces, every new run under the playhead
     redrew the whole map, twice a second during play.
     ------------------------------------------------------------------------- */
  var SVG_NS = "http://www.w3.org/2000/svg";
  var dyn = { owner: null, shapes: null, hind: null, hindDirty: true, off: null, offDirty: true,
              layer: null, bound: false, clipDirty: true };
  function dynLayer() {
    var host = els.map && els.map.querySelector(".svg-container");
    if (!host) return null;
    if (dyn.layer && dyn.layer.svg.parentNode === host) return dyn.layer;
    var svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("class", "tt-dyn");
    svg.setAttribute("aria-hidden", "true");
    var cp = document.createElementNS(SVG_NS, "clipPath");
    cp.setAttribute("id", "tt-dyn-clip");
    var rect = document.createElementNS(SVG_NS, "rect");
    cp.appendChild(rect);
    var defs = document.createElementNS(SVG_NS, "defs");
    defs.appendChild(cp);
    svg.appendChild(defs);
    var clip = document.createElementNS(SVG_NS, "g");
    clip.setAttribute("clip-path", "url(#tt-dyn-clip)");
    clip.setAttribute("stroke-miterlimit", "2");          // Plotly's, for the same corners
    var go = document.createElementNS(SVG_NS, "g"), gh = document.createElementNS(SVG_NS, "g"),
        g = document.createElementNS(SVG_NS, "g");
    // official forecasts under the AI forecast, both under the marker
    clip.appendChild(go); clip.appendChild(gh); clip.appendChild(g);
    svg.appendChild(clip);
    // after Plotly's plot svg, before its info and hover svgs
    var papers = host.querySelectorAll("svg.main-svg");
    host.insertBefore(svg, papers[1] || null);
    dyn.layer = { svg: svg, rect: rect, g: g, gh: gh, go: go };
    dyn.clipDirty = true; dyn.hindDirty = true; dyn.offDirty = true;
    return dyn.layer;
  }
  // A path through lat/lon points, broken at nulls and at points the projection drops.
  // Each leg follows the great circle, as Plotly's geo lines do: drawn straight, the
  // ~1,000 km end of a 120 h cone sat 2-3 px off the one Plotly drew.
  var RAD = Math.PI / 180;
  function dynPathD(proj, lat, lon, close) {
    var d = "", pen = false, pl = null, po = null;
    function put(la, lo) {
      var q = proj([lo, la]);
      if (!q) { pen = false; return; }
      d += (pen ? "L" : "M") + q[0].toFixed(1) + "," + q[1].toFixed(1);
      pen = true;
    }
    function leg(la0, lo0, la1, lo1) {   // points along the arc, every ~0.5 degrees
      var p0 = la0 * RAD, l0 = lo0 * RAD, p1 = la1 * RAD, l1 = lo1 * RAD;
      var ax = Math.cos(p0) * Math.cos(l0), ay = Math.cos(p0) * Math.sin(l0), az = Math.sin(p0);
      var bx = Math.cos(p1) * Math.cos(l1), by = Math.cos(p1) * Math.sin(l1), bz = Math.sin(p1);
      var w = Math.acos(Math.max(-1, Math.min(1, ax * bx + ay * by + az * bz))), n = Math.ceil(w / (0.5 * RAD));
      for (var k = 1; k < n; k++) {
        var t = k / n, f0 = Math.sin((1 - t) * w) / Math.sin(w), f1 = Math.sin(t * w) / Math.sin(w);
        var x = f0 * ax + f1 * bx, y = f0 * ay + f1 * by, z = f0 * az + f1 * bz;
        put(Math.atan2(z, Math.sqrt(x * x + y * y)) / RAD, Math.atan2(y, x) / RAD);
      }
    }
    var first = null;
    for (var i = 0; i < lat.length; i++) {
      if (lat[i] == null || lon[i] == null) { pen = false; pl = null; continue; }
      if (pl != null && pen) leg(pl, po, lat[i], lon[i]);
      put(lat[i], lon[i]);
      if (!pen) { pl = null; continue; }
      if (first == null) first = [lat[i], lon[i]];
      pl = lat[i]; po = lon[i];
    }
    if (d && close && first && pl != null) leg(pl, po, first[0], first[1]);
    return d && close ? d + "Z" : d;
  }
  // The AI forecast in the styles its Plotly traces had (aiDrawHindcast keeps them,
  // invisible, for hover): cone, member routes, 34 kt rings, actual track, then the
  // dashed mean with its category dots.
  var HIND_EMERALD = "rgba(52,211,153,0.28)";
  function hindSvg(proj, h) {
    var d = h.d, out = "";
    function path(lat, lon, close, fill, stroke, w, dash) {
      var pd = lat && lat.length > 1 ? dynPathD(proj, lat, lon, close) : "";
      if (pd) out += '<path d="' + pd + '" fill="' + fill + '" stroke="' + stroke + '" stroke-width="' + w + '"'
        + (dash ? ' stroke-dasharray="' + dash + '"' : "") + "/>";
    }
    path(d.coneLat, d.coneLon, true, "rgba(52,211,153,0.08)", HIND_EMERALD, 1);
    path(h.sp.lat, h.sp.lon, false, "none", "rgba(52,211,153,0.14)", 1);
    d.rings.forEach(function (r) { path(r.lat, r.lon, true, "rgba(52,211,153,0.05)", HIND_EMERALD, 1); });
    path(d.actLat, d.actLon, false, "none", "rgba(255,255,255,0.9)", 2.5);
    path(d.meanLat, d.meanLon, false, "none", "rgb(52,211,153)", 3, "9,9");
    for (var i = 0; i < d.meanLat.length; i++) {
      var q = proj([d.meanLon[i], d.meanLat[i]]);
      if (q) out += '<circle cx="' + q[0].toFixed(1) + '" cy="' + q[1].toFixed(1) + '" r="3.5" fill="'
        + (d.meanColors[i] || "#fff") + '" stroke="rgba(52,211,153,0.95)" stroke-width="1.6"/>';
    }
    return out;
  }
  function drawDyn() {
    var L = dynLayer();
    if (!L) return;
    var fl = els.map._fullLayout, sub = fl && fl.geo && fl.geo._subplot, proj = sub && sub.projection;
    var live = dyn.shapes && proj &&
      ((dyn.owner === "track" && appMode === "track" && viewMode === "storm") ||
       (dyn.owner === "fc" && appMode === "predict"));
    var hindLive = dyn.hind && proj && appMode === "track" && viewMode === "storm";
    var offLive = dyn.off && proj && dyn.off.mode === appMode && (appMode === "predict" || viewMode === "storm");
    if (!hindLive && L.gh.firstChild) L.gh.textContent = "";
    if (!offLive && L.go.firstChild) L.go.textContent = "";
    if (!live && L.g.firstChild) L.g.textContent = "";
    if (!live && !hindLive && !offLive) return;
    if (dyn.clipDirty) {           // size and clip, re-read only after Plotly redraws or moves the map
      // Sized like Plotly's own svgs, in px: their container has no height of its own,
      // so a 100% height came out 0 and clipped the whole layer away.
      L.svg.setAttribute("width", fl.width);
      L.svg.setAttribute("height", fl.height);
      var bg = els.map.querySelector(".geo .bg");
      if (bg) {
        var a = bg.getBoundingClientRect(), h = L.svg.getBoundingClientRect();
        L.rect.setAttribute("x", a.left - h.left); L.rect.setAttribute("y", a.top - h.top);
        L.rect.setAttribute("width", a.width); L.rect.setAttribute("height", a.height);
        dyn.clipDirty = false;
      }
      dyn.hindDirty = true;        // the map moved under it
      dyn.offDirty = true;
    }
    // The forecast only when it or the map changed: during play the marker below
    // redraws every frame, the forecast twice a second at most.
    if (hindLive && dyn.hindDirty) { L.gh.innerHTML = hindSvg(proj, dyn.hind); dyn.hindDirty = false; }
    if (offLive && dyn.offDirty) { L.go.innerHTML = offSvg(proj, dyn.off.list); dyn.offDirty = false; }
    if (!live) return;
    var out = "";
    dyn.shapes.forEach(function (sh) {
      if (sh.r != null) {           // a marker
        var c = proj([sh.lon, sh.lat]);
        if (c) out += '<circle cx="' + c[0].toFixed(1) + '" cy="' + c[1].toFixed(1) + '" r="' + sh.r +
          '" fill="' + sh.fill + '" stroke="' + sh.stroke + '" stroke-width="' + sh.width + '"/>';
        return;
      }
      if (!sh.lat || sh.lat.length < 3) return;
      var d = "";
      for (var i = 0; i < sh.lat.length; i++) {
        var q = proj([sh.lon[i], sh.lat[i]]);
        if (q) d += (d ? "L" : "M") + q[0].toFixed(1) + "," + q[1].toFixed(1);
      }
      if (d) out += '<path d="' + d + 'Z" fill="' + sh.fill + '" stroke="' + sh.stroke + '" stroke-width="' + sh.width + '"/>';
    });
    L.g.innerHTML = out;
  }
  function setDyn(owner, shapes) {
    dyn.owner = owner;
    dyn.shapes = shapes;
    dynBind();
    drawDyn();
  }
  // The AI forecast's drawing (tfHindcastData + member routes), or null to remove it.
  function setHind(d, sp) {
    dyn.hind = d ? { d: d, sp: sp || { lat: [], lon: [] } } : null;
    dyn.hindDirty = true;
    dynBind();
    drawDyn();
  }
  function dynBind() {
    if (!dyn.bound && els.map && els.map.on) {
      dyn.bound = true;
      var moved = function () { dyn.clipDirty = true; drawDyn(); };
      els.map.on("plotly_afterplot", moved);     // any redraw, resize or rebuild
      els.map.on("plotly_relayouting", moved);   // every step of a pan or zoom
      els.map.on("plotly_relayout", moved);
    }
  }

  /* ---------------------------------------------------------------------------
     Official forecasts: CWA (Taiwan), JMA, JTWC, KMA, CMA and the Hong Kong
     Observatory, as NCDR's WATCH map shows them (watch.ncdr.nat.gov.tw/
     watch_tracks_pro). NCDR sends no CORS header, so scripts/ncdr_official.py
     copies them here: live/official.json holds the storms active now (live mode),
     official/<season>/<JMA number>.json every forecast issued for one storm since
     2016 (track mode, where each agency's latest forecast follows the playhead
     beside TrackFormer 1.3). Drawn on the overlay under the AI forecast and
     redrawn only when an issue changes, so play costs nothing extra.
     ------------------------------------------------------------------------- */
  var OFF_AGENCIES = [
    { k: "cwa", name: "CWA", full: "Central Weather Administration, Taiwan", color: "#60a5fa" },
    { k: "jma", name: "JMA", full: "Japan Meteorological Agency", color: "#c4b5fd" },
    { k: "jtwc", name: "JTWC", full: "Joint Typhoon Warning Center, US", color: "#fb923c" },
    { k: "kma", name: "KMA", full: "Korea Meteorological Administration", color: "#a3e635" },
    { k: "cma", name: "CMA", full: "China Meteorological Administration", color: "#f472b6" },
    { k: "hko", name: "HKO", full: "Hong Kong Observatory", color: "#d4a373" }
  ];
  // Each agency's wind as it publishes it (scripts/ncdr_official.py): the factor to
  // a 10-minute m/s for the scales, and how to print it. CMA's 2-minute wind is
  // read as given, since CMA applies the same m/s thresholds to it.
  var OFF_WIND = { cwa: [1, " m/s 10-min"], jma: [KT_TO_MS, " kt 10-min"],
                   jtwc: [KT_TO_MS * ONE_MIN_TO_TEN_MIN, " kt 1-min"], cma: [1, " m/s 2-min"] };
  function offMs10(k, w) { return w == null || !OFF_WIND[k] ? null : w * OFF_WIND[k][0]; }
  var OFF_STALE_H = 12;       // a forecast older than this at the playhead (or now, live) is not shown
  var OFF_LIVE_TTL_MS = 10 * 60 * 1000;
  var OFF_MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  // Every agency starts on, in both modes (user, 2026-10-29: "show all loaded typhoon forecasts of 1.2 and
  // officials"); each mode keeps its own picks once changed. The storage key moved to -2 then, so picks saved
  // under the old CWA + JMA history default do not hide the rest.
  var OFF_PREFS = "tt-official-2";
  var off = { on: true, index: null, files: {}, data: {}, liveP: null, liveTs: 0, key: null,
              enabled: { track: { cwa: true, jma: true, jtwc: true, kma: true, cma: true, hko: true },
                         predict: { cwa: true, jma: true, jtwc: true, kma: true, cma: true, hko: true } } };
  try {
    var offSaved = JSON.parse(window.localStorage.getItem(OFF_PREFS) || "null");
    if (offSaved && typeof offSaved.on === "boolean") off.on = offSaved.on;
    ["track", "predict"].forEach(function (m) {
      var e = offSaved && offSaved.enabled && offSaved.enabled[m];
      if (e) OFF_AGENCIES.forEach(function (a) { if (typeof e[a.k] === "boolean") off.enabled[m][a.k] = e[a.k]; });
    });
  } catch (e) { /* storage blocked: the defaults */ }
  function offEn() { return off.enabled[appMode === "predict" ? "predict" : "track"]; }
  function offSavePrefs() {
    try { window.localStorage.setItem(OFF_PREFS, JSON.stringify({ on: off.on, enabled: off.enabled })); } catch (e) { }
  }
  function offStampMs(s) { return Date.UTC(+s.slice(0, 4), +s.slice(4, 6) - 1, +s.slice(6, 8), +s.slice(8, 10)); }
  function offStampText(s) { return +s.slice(6, 8) + " " + OFF_MON[+s.slice(4, 6) - 1] + " " + s.slice(8, 10) + "Z"; }
  function offGetJson(url) {
    return fetch(url).then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; });
  }
  // Issue times as ms, once, so picking under a moving playhead is a plain scan.
  function offPrep(data) {
    if (!data || data.ms) return data;
    data.ms = {};
    Object.keys(data.fc || {}).forEach(function (k) { data.ms[k] = data.fc[k].map(function (x) { return offStampMs(x[0]); }); });
    return data;
  }
  var OFF_FIRST_SEASON = 2016;   // NCDR's record (CWA only that year)
  function offStorm(sid) {
    if (!off.files[sid] && +String(sid).slice(0, 4) < OFF_FIRST_SEASON) {   // no request for an older storm
      off.data[sid] = null;
      off.files[sid] = Promise.resolve(null);
    }
    if (!off.files[sid]) {
      if (!off.index) off.index = offGetJson(DATA_BASE + "official/index.json");
      off.files[sid] = off.index.then(function (idx) {
        return idx && idx[sid] ? offGetJson(DATA_BASE + "official/" + idx[sid] + ".json") : null;
      }).then(function (d) { off.data[sid] = offPrep(d) || null; return off.data[sid]; });
    }
    return off.files[sid];
  }
  // Each enabled agency's latest forecast issued at or before tMs, unless stale.
  function offPick(data, tMs, skip) {
    var out = [];
    OFF_AGENCIES.forEach(function (a) {
      var list = data.fc && data.fc[a.k], ms = data.ms[a.k];
      if (!offEn()[a.k] || a.k === skip || !list || !list.length) return;
      var i = ms.length - 1;
      while (i >= 0 && ms[i] > tMs) i--;
      if (i < 0 || tMs - ms[i] > OFF_STALE_H * 3600000) return;
      out.push({ a: a, issue: list[i][0], pts: list[i][1] });
    });
    return out;
  }
  // A dashed route with a dot per forecast point and the agency's name at its end:
  // the overlay takes no hover, so the line has to say whose it is.
  function offSvg(proj, list) {
    var out = "", placed = [];
    list.forEach(function (o) {
      var lat = o.pts.map(function (p) { return p[1]; }), lon = o.pts.map(function (p) { return p[2]; });
      var pd = lat.length > 1 ? dynPathD(proj, lat, lon, false) : "", last = null;
      if (pd) out += '<path d="' + pd + '" fill="none" stroke="' + o.a.color + '" stroke-width="' +
        (o.a.k === "cwa" ? 2.6 : 2) + '" stroke-dasharray="7,5" stroke-linecap="round"/>';
      for (var i = 0; i < lat.length; i++) {
        var q = proj([lon[i], lat[i]]);
        if (!q) continue;
        // a point with the agency's wind is filled by category, ringed in its colour
        var cat = catOfMs10(offMs10(o.a.k, o.pts[i][3]))[1];
        out += '<circle cx="' + q[0].toFixed(1) + '" cy="' + q[1].toFixed(1) + '" r="' + (cat ? 3.8 : i ? 3 : 2.4) +
          '" fill="' + (cat || o.a.color) + '" stroke="' + (cat ? o.a.color : "rgba(10,14,28,0.8)") +
          '" stroke-width="' + (cat ? 1.6 : 1) + '"/>';
        last = q;
      }
      if (!last) return;
      // routes that end together would print their names on top of each other: stack them
      var lx = last[0] + 6, ly = last[1] + 4;
      for (var tries = 0; tries < 8 && placed.some(function (q) { return Math.abs(q[0] - lx) < 36 && Math.abs(q[1] - ly) < 12; }); tries++) ly += 12;
      placed.push([lx, ly]);
      out += '<text x="' + lx.toFixed(1) + '" y="' + ly.toFixed(1) + '" fill="' + o.a.color +
        '" font-size="11" font-weight="700" stroke="rgba(10,14,28,0.85)" stroke-width="3" paint-order="stroke"' +
        ' font-family="Sora, system-ui, sans-serif">' + o.a.name + "</text>";
    });
    return out;
  }
  function setOff(list, mode) {
    dyn.off = list && list.length ? { list: list, mode: mode } : null;
    chartSetOff(mode === "track" ? list : null);
    dyn.offDirty = true;
    dynBind();
    drawDyn();
  }
  function offStatus(text) { if (els.offStatus && els.offStatus.textContent !== text) els.offStatus.textContent = text; }
  // An agency's strength where its forecast shows: its wind at issue, in its own
  // units with the class on the scale picked, and the forecast's peak if later.
  function offStrengthNote(o) {
    var u = OFF_WIND[o.a.k], p = o.pts[0], pk = null;
    if (!u) return "";
    o.pts.forEach(function (x) { if (x[3] != null && (!pk || x[3] > pk[3])) pk = x; });
    if (!pk) return "";
    function w(x) { return x[3] + u[1] + " (" + catOfMs10(offMs10(o.a.k, x[3]))[0] + ")"; }
    var txt = p[3] != null ? ": " + w(p) + (p[4] ? ", " + p[4] + " hPa" : "") : "";
    if (pk !== p && pk[3] > (p[3] || 0)) txt += (txt ? ", peak " : ": peak ") + w(pk) + " at +" + pk[0] + " h";
    return txt;
  }
  function offListText(list) {
    var bare = list.filter(function (o) { return !o.pts.some(function (x) { return x[3] != null; }); });
    return list.map(function (o) {
      var end = o.pts.length ? o.pts[o.pts.length - 1][0] : 0;
      return o.a.name + " " + offStampText(o.issue) + offStrengthNote(o) + ", to +" + end + " h";
    }).join(" · ") + (bare.length
      ? ". " + bare.map(function (o) { return o.a.name; }).join(", ") + ": track only, no strength on record."
      : "");
  }
  function offNothingText() {
    return OFF_AGENCIES.some(function (a) { return offEn()[a.k]; })
      ? "None of the agencies picked had a forecast out at this point of the storm."
      : "Pick an agency to show its forecast.";
  }
  // Track mode: called on every playhead move (renderScrub); does work only when
  // the set of issues under the playhead changes.
  function offUpdateTrack() {
    if (appMode !== "track" || viewMode !== "storm" || !currentStorm) return;
    var sid = currentSid;
    if (!off.on) { if (off.key !== "off") { off.key = "off"; setOff(null); offStatus(""); } return; }
    if (off.data[sid] === undefined) offStorm(sid);       // settles at once for a pre-2016 storm
    var data = off.data[sid];
    if (data === undefined) {
      if (off.key !== "load:" + sid) { off.key = "load:" + sid; setOff(null); offStatus("Loading…"); }
      offStorm(sid).then(function () { if (sid === currentSid) { off.key = null; offUpdateTrack(); } });
      return;
    }
    if (!data) {
      if (off.key !== "none:" + sid) {
        off.key = "none:" + sid; setOff(null);
        offStatus(currentStorm.season < OFF_FIRST_SEASON
          ? "NCDR's record of official forecasts starts in 2016."
          : "No official forecasts on record for this storm.");
      }
      return;
    }
    var list = offPick(data, absTimeAt(currentHour).getTime());
    var key = sid + "|" + list.map(function (o) { return o.a.k + o.issue; }).join(",");
    if (key === off.key) return;
    off.key = key;
    setOff(list, "track");
    offStatus(list.length ? offListText(list) : offNothingText());
  }
  // Live mode: each agency's current forecast for the storm on screen, except
  // JMA's, which the map already draws from JMA itself with its probability circles.
  function offLiveLoad() {
    var now = Date.now();
    if (!off.liveP || now - off.liveTs > OFF_LIVE_TTL_MS) {
      off.liveTs = now;
      off.liveP = offGetJson(DATA_BASE + "live/official.json?_=" + Math.floor(now / OFF_LIVE_TTL_MS));
    }
    return off.liveP;
  }
  function offUpdateLive(d) {
    if (appMode !== "predict" || !d) return;
    if (!off.on) { setOff(null); offStatus(""); return; }
    offLiveLoad().then(function (live) {
      if (appMode !== "predict" || !els.typhoonSelect || els.typhoonSelect.value !== d.tcId) return;
      // Found by where it is, not by number: CWA and JMA number storms differently
      // (Champi 2026 is CWA's 202629, JMA's TC2636 / No.2630).
      var a = d.points && d.points[0], st = null, best = 300;
      Object.keys((live && live.storms) || {}).forEach(function (k) {
        var s = live.storms[k];
        if (!a || !s.at) return;
        var km = gcDist({ la: a.lat, lo: a.lon }, { la: s.at[0], lo: s.at[1] });
        if (km < best) { best = km; st = s; }
      });
      if (!st) { setOff(null); offStatus("NCDR shows no other agency's forecast for this storm right now."); return; }
      var data = { fc: {} };
      Object.keys(st.fc || {}).forEach(function (k) { data.fc[k] = [st.fc[k]]; });
      var list = offPick(offPrep(data), Date.now(), "jma");
      setOff(list, "predict");
      offStatus(list.length ? offListText(list) : offNothingText());
    });
  }
  function offSyncUi() {
    if (els.offBtn) {
      els.offBtn.setAttribute("aria-pressed", String(off.on));
      els.offBtn.classList.toggle("is-on", off.on);
      els.offBtn.textContent = off.on ? "Hide official forecasts" : "Show official forecasts";
    }
    if (els.offChips) Array.prototype.forEach.call(els.offChips.querySelectorAll("[data-ag]"), function (b) {
      var k = b.getAttribute("data-ag"), en = offEn();
      b.classList.toggle("is-on", !!en[k]);
      b.setAttribute("aria-pressed", String(!!en[k]));
      b.disabled = !off.on;
      b.hidden = appMode === "predict" && k === "jma";     // live mode draws JMA already
    });
  }
  function offRefresh() {
    off.key = null;
    offSyncUi();
    if (appMode === "predict") {
      var d = els.typhoonSelect && jmaCache[els.typhoonSelect.value];
      if (d) offUpdateLive(d);
    } else {
      offUpdateTrack();
    }
  }

  var STATIC_TRACES = 3; // track line, unfixed-stretch bridge, intensity markers
  // buildMap appends exactly four placeholder traces after the static ones (see
  // dynamicTraces); what they stood for is now the overlay above.
  var RING_STYLE = {
    r3: { fill: "rgba(0,220,220,0.10)", stroke: "rgba(0,220,220,0.55)", width: 1.2 },
    r5: { fill: "rgba(255,180,0,0.14)", stroke: "rgba(255,180,0,0.6)", width: 1.2 },
    r6: { fill: "rgba(255,60,60,0.18)", stroke: "rgba(255,60,60,0.7)", width: 1.2 }
  };
  function ringLatLon(pt, key, show) {
    if (!show || !pt[key]) return { lat: [], lon: [] };
    var poly = radiusPolygon(pt.la, pt.lo, pt[key]);
    return poly ? { lat: poly.lat, lon: poly.lon } : { lat: [], lon: [] };
  }
  function updateDynamic(pt) {
    if (!currentStorm || appMode !== "track" || viewMode !== "storm") return;
    if (!pt) pt = interpAt(currentHour);
    var shapes = [];
    [["r3", els.r34], ["r5", els.r50], ["r6", els.r64]].forEach(function (b) {
      var ring = ringLatLon(pt, b[0], b[1].checked), st = RING_STYLE[b[0]];
      shapes.push({ lat: ring.lat, lon: ring.lon, fill: st.fill, stroke: st.stroke, width: st.width });
    });
    // the open circle Plotly drew as a 15 px "circle-open" marker with a 2.5 px line
    var color = pt[catFields().color] || "#fff";
    shapes.push({ lat: pt.la, lon: pt.lo, r: 7.5, fill: "none", stroke: color, width: 2.5 });
    setDyn("track", shapes);
  }

  /* ---------------------------------------------------------------------------
     Intensity-over-time chart
     ------------------------------------------------------------------------- */
  function buildChart() {
    var pts = currentStorm.pts;
    var f = catFields();
    var times = pts.map(function (p) { return p.t; });
    var winds = pts.map(function (p) { return p.w; });
    var pres = pts.map(function (p) { return p.p; });
    var colors = pts.map(function (p) { return p[f.color] || "rgb(150,190,215)"; });

    var traces = [
      {
        x: times, y: winds, type: "scatter", mode: "lines+markers", name: "Wind (kt)",
        line: { color: "rgba(255,255,255,0.35)", width: 1.5 },
        marker: { color: colors, size: 6 },
        yaxis: "y"
      },
      {
        x: times, y: pres, type: "scatter", mode: "lines", name: "Pressure (mb)",
        line: { color: "rgba(168,85,247,0.85)", width: 1.5, dash: "dot" },
        yaxis: "y2"
      },
      { // time cursor slot, left empty: the cursor is a line laid over the chart
        // (updateChartMarker). The trace stays so the indices around it hold.
        x: [], y: [], yaxis: "y3", type: "scatter", mode: "lines",
        line: { color: "rgba(255,255,255,0.55)", width: 1, dash: "dash" },
        hoverinfo: "skip", showlegend: false
      }
    ];

    var layout = {
      margin: { l: 46, r: 46, t: 10, b: 34 },
      paper_bgcolor: "rgba(0,0,0,0)",
      plot_bgcolor: "rgba(0,0,0,0)",
      font: { color: "#98a2bd", size: 11 },
      // Held to the storm's own span: a forecast drawn on top (chartFcTraces) runs up to five days past
      // its issue, and letting the axis follow it would slide the whole chart at every new issue.
      xaxis: { gridcolor: "rgba(255,255,255,0.06)", showline: false,
               range: [times[0], times[times.length - 1]], autorange: false },
      yaxis: { title: "Wind (kt)", gridcolor: "rgba(255,255,255,0.06)", zeroline: false },
      yaxis2: { title: "Pressure (mb)", overlaying: "y", side: "right", showgrid: false },
      // invisible fixed [0,1] axis that the time cursor spans
      yaxis3: { overlaying: "y", range: [0, 1], visible: false, fixedrange: true },
      legend: { orientation: "h", y: 1.12, font: { color: "#98a2bd" } },
      height: 220
    };

    chartBase = { traces: traces, layout: layout };
    chartFcKey = null;
    chartFcRender();
  }

  /* The forecasts on the map, on the chart too: the AI model's wind and central pressure and each
     agency's, from the issue under the playhead, over the recorded curves. Wind is drawn as one-minute
     knots like the recorded line (an agency's 10-minute or 2-minute wind is converted for the height
     only; the hover gives the figure as published). The model's dots take the same category colour as
     the chips on the map (tfPtCat), so the two always agree. Redrawn only when an issue changes, and
     at most once a second, so playing a track does not replot the chart every frame. */
  var chartBase = null, chartFc = { model: null, off: null }, chartFcKey = null, chartFcTimer = null, chartFcAt = 0;
  function chartIso(ms) { return new Date(ms).toISOString().slice(0, 19); }
  function chartFcTraces() {
    var out = [], fc = chartFc.model, info = fc ? tfModelInfo(fc) : null;
    var run = fc && (fc.tf12 || fc.tf11), t0 = run && Date.parse(run.issue_time_utc);
    if (fc && info && isFinite(t0)) {
      var pts = (fc.points || []).filter(function (p) { return p.lead_hours != null; });
      var wp = pts.filter(function (p) { return p.vmax != null && isFinite(p.vmax); });
      var pp = pts.filter(function (p) { return p.pres != null && isFinite(p.pres); });
      var fromPres = wp.some(function (p) { return p.windFromPres; });
      if (wp.length) out.push({
        x: wp.map(function (p) { return chartIso(t0 + p.lead_hours * 3600000); }), y: wp.map(function (p) { return p.vmax; }),
        type: "scatter", mode: "lines+markers", yaxis: "y", legendgroup: "ai",
        name: info.name + (fromPres ? " (from pressure)" : ""),
        line: { color: "#34d399", width: 2 },
        marker: { color: wp.map(function (p) { return tfPtCat(p)[1]; }), size: 6, line: { color: "#34d399", width: 1 } },
        hoverinfo: "text", text: wp.map(function (p) {
          return "<b>" + info.name + " +" + p.lead_hours + " h</b><br>" + tfPtCat(p)[0] + "<br>" + Math.round(p.vmax) + " kt"
            + (p.windFromPres ? " 1-min" + (p.w10 != null ? " · " + Math.round(p.w10) + " kt 10-min"
              : "") + "<br>wind and category computed from the forecast pressure" : "");
        })
      });
      if (pp.length) out.push({
        x: pp.map(function (p) { return chartIso(t0 + p.lead_hours * 3600000); }), y: pp.map(function (p) { return p.pres; }),
        type: "scatter", mode: "lines", yaxis: "y2", legendgroup: "ai", showlegend: !wp.length,
        name: info.name + " pressure", line: { color: "#34d399", width: 2, dash: "dot" },
        hoverinfo: "text", text: pp.map(function (p) {
          return "<b>" + info.name + " +" + p.lead_hours + " h</b><br>" + Math.round(p.pres) + " mb forecast central pressure";
        })
      });
    }
    (chartFc.off || []).forEach(function (o) {
      var i0 = offStampMs(o.issue), u = OFF_WIND[o.a.k];
      var wp = o.pts.filter(function (x) { return u && x[3] != null; }), pp = o.pts.filter(function (x) { return x[4]; });
      if (wp.length) out.push({
        x: wp.map(function (x) { return chartIso(i0 + x[0] * 3600000); }),
        y: wp.map(function (x) { return offMs10(o.a.k, x[3]) / KT_TO_MS / ONE_MIN_TO_TEN_MIN; }),
        type: "scatter", mode: "lines+markers", yaxis: "y", legendgroup: o.a.k, name: o.a.name,
        line: { color: o.a.color, width: 1.5, dash: "dash" }, marker: { color: o.a.color, size: 4 },
        hoverinfo: "text", text: wp.map(function (x) {
          return "<b>" + o.a.name + " +" + x[0] + " h</b> (issued " + offStampText(o.issue) + ")<br>" + x[3] + u[1]
            + " as published<br>drawn as " + Math.round(offMs10(o.a.k, x[3]) / KT_TO_MS / ONE_MIN_TO_TEN_MIN) + " kt one-minute";
        })
      });
      if (pp.length) out.push({
        x: pp.map(function (x) { return chartIso(i0 + x[0] * 3600000); }), y: pp.map(function (x) { return x[4]; }),
        type: "scatter", mode: "lines", yaxis: "y2", legendgroup: o.a.k, showlegend: !wp.length, name: o.a.name + " pressure",
        line: { color: o.a.color, width: 1.5, dash: "dot" },
        hoverinfo: "text", text: pp.map(function (x) {
          return "<b>" + o.a.name + " +" + x[0] + " h</b> (issued " + offStampText(o.issue) + ")<br>" + x[4] + " hPa forecast central pressure";
        })
      });
    });
    return out;
  }
  function chartFcRender() {
    clearTimeout(chartFcTimer); chartFcTimer = null;
    if (!chartBase || !els.chart || !currentStorm || appMode !== "track" || viewMode !== "storm") return;
    var m = chartFc.model, r = m && (m.tf12 || m.tf11);
    var key = [standard, m ? m.trackSource : "", r ? (r.id || r.issue_time_utc) : "",
               (chartFc.off || []).map(function (o) { return o.a.k + o.issue; }).join(",")].join("|");
    if (key === chartFcKey) return;
    chartFcKey = key; chartFcAt = Date.now();
    var extra = chartFcTraces(), layout = chartBase.layout;
    if (extra.length) {
      // The longer legend gets its own strip above the plot (two rows on a phone) instead of lying over the curves.
      var top = (els.chart.clientWidth || 800) < 600 ? 62 : 34;
      layout = Object.assign({}, layout, {
        margin: Object.assign({}, layout.margin, { t: top }), height: layout.height + top - layout.margin.t,
        legend: Object.assign({}, layout.legend, { y: 1.02, yanchor: "bottom" }) });
    }
    Plotly.react(els.chart, chartBase.traces.concat(extra), layout, { displayModeBar: false, responsive: true });
    updateChartMarker();
  }
  function chartFcSoon() {
    if (chartFcTimer) return;
    chartFcTimer = setTimeout(chartFcRender, Math.max(120, 1000 - (Date.now() - chartFcAt)));
  }
  function chartSetModel(fc) { chartFc.model = fc || null; chartFcSoon(); }
  function chartSetOff(list) { chartFc.off = list && list.length ? list : null; chartFcSoon(); }

  // The time cursor is a 1 px line laid over the chart, not a Plotly trace. As a
  // trace (and before that a layout shape) every frame of play re-ran the chart's
  // whole plot -- defaults, axes, labels -- which was two thirds of a phone's frame
  // once the map stopped costing (2026-10-11). Placed with the chart's own axis,
  // so it sits on exactly the pixel the trace did, and re-placed after any redraw.
  var chartCursor = null, chartCursorBound = false;
  function updateChartMarker() {
    var fl = els.chart && els.chart._fullLayout, xa = fl && fl.xaxis;
    var host = els.chart && els.chart.querySelector(".svg-container");
    if (!xa || !xa.d2p || !host || !currentStorm) return;
    if (!chartCursor || chartCursor.parentNode !== host) {
      chartCursor = document.createElement("div");
      chartCursor.className = "tt-chart-cursor";
      host.insertBefore(chartCursor, host.querySelectorAll("svg.main-svg")[1] || null);
    }
    if (!chartCursorBound && els.chart.on) {
      chartCursorBound = true;
      els.chart.on("plotly_afterplot", updateChartMarker);
    }
    var x = xa._offset + xa.d2p(formatUTC(absTimeAt(currentHour)));
    var inside = isFinite(x) && x >= xa._offset - 1 && x <= xa._offset + xa._length + 1;
    chartCursor.style.display = inside ? "" : "none";
    if (inside) {
      chartCursor.style.left = (x - 0.5).toFixed(1) + "px";     // a 1 px line centred on x
      chartCursor.style.top = fl._size.t + "px";
      chartCursor.style.height = fl._size.h + "px";
    }
  }

  // One scrub/play frame: interpolate the storm state ONCE and feed the same
  // point to the map rings+marker, the intensity-chart cursor, and the readout
  // (each used to re-interpolate independently, doubling the per-frame work).
  function renderScrub() {
    var pt = interpAt(currentHour);
    updateDynamic(pt);
    updateChartMarker();
    updateReadout(false, pt);
    offUpdateTrack();
  }

  /* ---------------------------------------------------------------------------
     Legend + readout
     ------------------------------------------------------------------------- */
  function buildLegend() {
    var list = standard === "taiwan" ? TAIWAN_LEGEND : ATLANTIC_LEGEND;
    els.legend.innerHTML = list.map(function (item) {
      return '<span class="tt-legend-item"><span class="tt-legend-swatch" style="background:' +
        item[1] + '"></span>' + item[0] + "</span>";
    }).join("");
    buildMapLegend(list);
  }

  // The legend under the chart explains the CHART. The map needed its own,
  // because the map also draws wind-radius rings and a track line that the
  // chart legend never mentioned -- a reader had no key for the circles.
  // Reuses the same category list so the two can never disagree.
  function buildMapLegend(list) {
    if (!els.mapLegendBody) return;
    var ramp = '<div class="tt-legend-ramp">' + list.map(function (item) {
      return '<span style="background:' + item[1] + '" title="' + item[0] + '"></span>';
    }).join("") + "</div>";
    var rings = [
      ["r34", "#2dd4bf", "Level 7 &middot; 34kt", "gale"],
      ["r50", "#eab308", "Level 10 &middot; 50kt", "storm"],
      ["r64", "#f87171", "Level 12 &middot; 64kt", "hurricane-force"]
    ].map(function (r) {
      return '<div class="tt-legend-row"><span class="tt-legend-ring" style="border-color:' +
        r[1] + '"></span><span><b>' + r[2] + "</b> &mdash; " + r[3] + "</span></div>";
    }).join("");
    els.mapLegendBody.innerHTML =
      '<div class="tt-legend-sub">Intensity</div>' + ramp +
      '<div class="tt-legend-row" style="margin-top:2px"><span>' +
        (list.length ? list[list.length - 1][0] : "") + " &rarr; " +
        (list.length ? list[0][0] : "") + "</span></div>" +
      '<div class="tt-legend-sub">Wind radius</div>' + rings;
  }

  // animate=true only for a genuine jump (loading a different storm) — see
  // the note above tweenNumber for why continuous scrub/play must NOT animate.
  function updateReadout(animate, pt) {
    if (!pt) pt = interpAt(currentHour);
    var f = catFields();
    els.readout.textContent = (pt.t || "").replace("T", " ") +
      "  ·  " + (pt.w != null ? Math.round(pt.w) + " kt" : "n/a") +
      (pt.p != null ? "  ·  " + Math.round(pt.p) + " mb" : "") +
      "  ·  " + (pt[f.label] || "unclassified");
    updateDetailsPanel(pt, f, !!animate);
  }

  /* ---------------------------------------------------------------------------
     Live details panel. Numbers tween on a genuine jump (picking a different
     storm snaps straight to its peak) but update INSTANTLY during scrubbing
     or playback. That split matters: during continuous scrub/play this is
     called on every slider "input" event or every animation frame, far
     faster than a 320ms tween can finish. Each call was cancelling the
     previous tween before it ever rendered a frame — the field only ever
     showed its very first synchronous write, appearing completely frozen
     until the movement stopped and one call finally survived long enough to
     animate. Since interpAt() already makes the underlying value change
     smoothly as currentHour advances, instant updates during scrub/play
     look exactly as smooth as the motion driving them — no easing needed
     on top. Each field keeps its own token so a new tween for the same key
     still invalidates the last one, for the jump case.
     ------------------------------------------------------------------------- */
  var tweenState = {};
  function tweenNumber(key, el, toVal, decimals, suffix, animate) {
    if (toVal == null || isNaN(toVal)) {
      tweenState[key] = null;
      el.textContent = "—";
      return;
    }
    if (!animate) {
      tweenState[key] = { current: toVal, token: null };
      el.textContent = toVal.toFixed(decimals) + (suffix || "");
      return;
    }
    var prev = tweenState[key];
    var fromVal = prev && prev.current != null ? prev.current : toVal;
    var token = {};
    tweenState[key] = { current: fromVal, token: token };
    var duration = 320;

    // Write the starting frame synchronously — the field must never depend
    // on a rAF callback firing just to show *a* value (a backgrounded tab,
    // or simply the very first paint, would otherwise leave it blank).
    el.textContent = fromVal.toFixed(decimals) + (suffix || "");
    if (fromVal === toVal) return;

    var start = null;
    function step(ts) {
      if (!tweenState[key] || tweenState[key].token !== token) return;
      if (start === null) start = ts;
      var p = Math.min((ts - start) / duration, 1);
      var eased = 1 - Math.pow(1 - p, 3);
      var val = fromVal + (toVal - fromVal) * eased;
      tweenState[key].current = val;
      el.textContent = val.toFixed(decimals) + (suffix || "");
      if (p < 1) {
        requestAnimationFrame(step);
      } else {
        tweenState[key].current = toVal;
        el.textContent = toVal.toFixed(decimals) + (suffix || "");
      }
    }
    requestAnimationFrame(step);
  }

  function avgRadius(quads) {
    if (!quads) return null;
    var avail = quads.filter(function (v) { return v != null; });
    return avail.length ? avail.reduce(function (a, b) { return a + b; }, 0) / avail.length : null;
  }

  function updateDetailsPanel(pt, f, animate) {
    els.dTime.textContent = pt.t ? pt.t.replace("T", " ") : "—";

    var catLabel = pt[f.label] || "Unclassified";
    var catColor = pt[f.color] || "rgb(150,190,215)";
    els.dCat.textContent = catLabel;
    els.dCat.style.color = catColor;
    els.dCat.style.background = catColor.replace("rgb(", "rgba(").replace(")", ",0.16)");

    tweenNumber("wind", els.dWind, pt.w, 0, "", animate);
    tweenNumber("pres", els.dPres, pt.p, 0, "", animate);
    tweenNumber("dvorak", els.dDvorak, dvorakTNumber(pt.w), 1, "", animate);

    els.dPos.textContent =
      (pt.la != null ? Math.abs(pt.la).toFixed(1) + "°" + (pt.la >= 0 ? "N" : "S") : "—") +
      "   " + (pt.lo != null ? fmtLon(pt.lo) : "—");

    tweenNumber("r34", els.dR34, avgRadius(pt.r3), 0, " km", animate);
    tweenNumber("r50", els.dR50, avgRadius(pt.r5), 0, " km", animate);
    tweenNumber("r64", els.dR64, avgRadius(pt.r6), 0, " km", animate);
  }

  /* ---------------------------------------------------------------------------
     FORECAST mode — live official forecasts from the Japan Meteorological
     Agency (JMA). JMA publishes every active Western Pacific tropical cyclone
     as CORS-open JSON: an analysis position plus a 5-day forecast track, each
     forecast point carrying a probability circle of positional uncertainty.
     We fetch it straight from the browser and draw it. This is real forecast
     data, not a homemade approximation — it reissues every few hours.
     ------------------------------------------------------------------------- */
  var JMA_BASE = "https://www.jma.go.jp/bosai/typhoon/data/";
  // Digital Typhoon (NII / Kitamoto lab) archives JMA best-track PER OBSERVATION
  // — including the wind radii JMA's own live JSON omits for past positions.
  // CORS-open, so we can read it from the browser. Its "Detailed Best Track
  // Wind" (k) page is an HTML table we parse. DT id = "20" + JMA number.
  var DT_WIND = "https://agora.ex.nii.ac.jp/digital-typhoon/summary/wnp/k/";
  // The k page has wind + radii but NOT pressure. Digital Typhoon's "Detailed
  // Track Information" (l) page, same per-observation grid, carries central
  // pressure instead — fetched separately and merged in by exact timestamp
  // (fetchJmaTc). Without this, every live-storm history fix except the
  // current one has no pressure, so the model reads 8 of its 9 history steps
  // as "pressure unavailable" instead of a real trend.
  var DT_TRACK = "https://agora.ex.nii.ac.jp/digital-typhoon/summary/wnp/l/";
  var jmaCache = {};   // tcId -> parsed forecast
  var jmaList = [];    // parsed forecasts for all currently-active TCs
  var fcAnim = null;   // requestAnimationFrame id for the forecast sweep
  var fcSweepGaleIdx = -1, fcSweepCircleIdx = -1, fcSweepMarkerIdx = -1; // sweep overlay trace indices

  var CAT_NAME = { TD: "Tropical Depression", TS: "Tropical Storm",
    STS: "Severe Tropical Storm", TY: "Typhoon", L: "Low", LO: "Low" };
  var CAT_COLOR = { TD: "rgb(150,190,215)", TS: "rgb(0,210,210)",
    STS: "rgb(255,170,0)", TY: "rgb(255,70,70)", L: "rgb(150,190,215)", LO: "rgb(150,190,215)" };
  var JMA_INTENSITY = { "猛烈な": "Violent", "非常に強い": "Very strong", "強い": "Strong" };
  var JMA_SCALE = { "超大型": "Very large", "大型": "Large" };
  var JMA_COURSE = {
    "北": "N", "北北東": "NNE", "北東": "NE", "東北東": "ENE", "東": "E",
    "東南東": "ESE", "南東": "SE", "南南東": "SSE", "南": "S", "南南西": "SSW",
    "南西": "SW", "西南西": "WSW", "西": "W", "西北西": "WNW", "北西": "NW", "北北西": "NNW",
    "ほとんど停滞": "nearly stationary", "停滞": "stationary", "不明": "unknown"
  };

  function num(v) { return (v == null || v === "" || isNaN(Number(v))) ? null : Number(v); }

  // JMA reports the storm's location in Japanese (e.g. "沖縄の南東海上").
  // Translate compositionally: a base place + an optional direction, so the
  // English UI reads naturally; fall back to JMA's own string if unknown.
  var LOC_PLACE = {
    "マリアナ諸島": "the Mariana Islands", "沖縄": "Okinawa", "沖縄本島": "Okinawa",
    "硫黄島": "Iwo To", "南大東島": "Minamidaito", "大東島": "the Daito Islands",
    "台湾": "Taiwan", "フィリピン": "the Philippines", "ルソン島": "Luzon",
    "小笠原諸島": "the Ogasawara Islands", "父島": "Chichijima", "母島": "Hahajima",
    "宮古島": "Miyakojima", "石垣島": "Ishigaki", "与那国島": "Yonaguni",
    "奄美大島": "Amami-Oshima", "奄美": "Amami", "種子島": "Tanegashima", "屋久島": "Yakushima",
    "九州": "Kyushu", "四国": "Shikoku", "本州": "Honshu", "北海道": "Hokkaido", "日本": "Japan",
    "朝鮮半島": "the Korean Peninsula", "済州島": "Jeju", "香港": "Hong Kong",
    "海南島": "Hainan", "ベトナム": "Vietnam", "中国": "China",
    "南シナ海": "the South China Sea", "東シナ海": "the East China Sea",
    "黄海": "the Yellow Sea", "日本海": "the Sea of Japan", "太平洋": "the Pacific"
  };
  var LOC_DIR = {
    "南": "south", "北": "north", "東": "east", "西": "west",
    "南東": "southeast", "南西": "southwest", "北東": "northeast", "北西": "northwest",
    "南南東": "south-southeast", "南南西": "south-southwest", "北北東": "north-northeast",
    "北北西": "north-northwest", "東南東": "east-southeast", "西南西": "west-southwest",
    "東北東": "east-northeast", "西北西": "west-northwest"
  };
  function translateLocation(jp) {
    if (!jp) return "";
    if (LOC_PLACE[jp]) return LOC_PLACE[jp];
    var s = jp.replace(/海上$|海域$|付近$/g, function (m) { return m === "付近" ? "near" : ""; });
    var near = s.indexOf("near") !== -1;
    s = s.replace("near", "");
    if (near && LOC_PLACE[s]) return "near " + LOC_PLACE[s];
    if (LOC_PLACE[s]) return LOC_PLACE[s];
    var m = s.match(/^(.+?)の(.+)$/);
    if (m && LOC_PLACE[m[1]] && LOC_DIR[m[2]]) return LOC_DIR[m[2]] + " of " + LOC_PLACE[m[1]];
    return jp; // unknown — show JMA's original rather than guess
  }

  // Merge JMA's specifications.json (intensity/pressure/movement per point)
  // with forecast.json (the observed-track polyline) into one tidy object.
  function parseJma(tcId, spec, fc) {
    if (!spec || !spec.length) return null;
    var title = spec[0] || {};
    function maxRange(arr) {
      if (!arr || !arr.length) return null;
      return arr.reduce(function (m, a) { return (a.range && a.range.km > m) ? a.range.km : m; }, 0) || null;
    }
    var points = spec.slice(1).map(function (o) {
      var mw = o.maximumWind || {}, sus = mw.sustained || {}, gust = mw.gust || {};
      var pos = (o.position && o.position.deg) || [];
      var probKm = o.probabilityCircleRadius ? o.probabilityCircleRadius.km : 0;
      // JMA's "storm warning area" = actual storm-wind radius ⊕ the position
      // probability circle. Subtract the probability circle so the drawn ring
      // is the storm's ACTUAL expected wind radius (matching the past best-track
      // radii), with the uncertainty shown separately as the violet ± circle.
      var swKm = maxRange(o.stormWarning);
      var gwKm = maxRange(o.galeWarning);
      return {
        h: o.advancedHours,
        lat: pos[0], lon: pos[1],
        pressure: num(o.pressure),
        windKt: sus.kt ? num(sus.kt) : null,
        gustKt: gust.kt ? num(gust.kt) : null,
        catEn: o.category ? o.category.en : "",
        intensity: JMA_INTENSITY[o.intensity] || "",
        scale: JMA_SCALE[o.scale] || "",
        circleKm: o.probabilityCircleRadius ? o.probabilityCircleRadius.km : null,
        course: JMA_COURSE[o.course] || o.course || "",
        speedKt: (o.speed && o.speed.kt) ? num(o.speed.kt) : null,
        location: o.location || "",
        valid: o.validtime || null,
        galeKm: gwKm != null ? Math.max(0, Math.round(gwKm - probKm)) : null,
        stormKm: swKm != null ? Math.max(0, Math.round(swKm - probKm)) : null
      };
    }).filter(function (p) { return p.lat != null && p.lon != null; });

    var observed = [];
    var analysis = (fc || []).filter(function (o) { return o.track; })[0];
    if (analysis && analysis.track) {
      observed = (analysis.track.preTyphoon || []).concat(analysis.track.typhoon || []);
    }
    return {
      tcId: tcId,
      name: title.name || { en: tcId, jp: "" },
      number: title.typhoonNumber || "",
      issue: title.issue || null,
      points: points,
      observed: observed
    };
  }

  // Parse Digital Typhoon's "Detailed Best Track Wind" HTML table into past
  // observations with real wind radii. Columns are matched by header text (not
  // fixed index) so it survives layout tweaks; "-" cells become null.
  function parseDTWind(html) {
    var doc = new DOMParser().parseFromString(html, "text/html");
    var trs = Array.prototype.slice.call(doc.querySelectorAll("tr"));
    // Read only DIRECT-child cells: the k-page nests tables, so plain
    // querySelectorAll("td") on a wrapper row would pull in every nested cell.
    function cellsOf(tr) {
      return Array.prototype.map.call(tr.querySelectorAll(":scope > th, :scope > td"),
        function (c) { return c.textContent.trim(); });
    }
    // Map columns from the actual header row (has "Lat." + the radius labels).
    var headerCells = null;
    for (var r = 0; r < trs.length; r++) {
      var cells = cellsOf(trs[r]);
      if (cells.length >= 10 && cells.indexOf("Lat.") !== -1 && cells.join("|").indexOf("Radius of Major Storm Axis") !== -1) {
        headerCells = cells; break;
      }
    }
    if (!headerCells) return null;
    function col(label) { for (var i = 0; i < headerCells.length; i++) { if (headerCells[i].indexOf(label) !== -1) return i; } return -1; }
    var ci = {
      y: col("Year"), mo: col("Month"), d: col("Day"), h: col("Hour"),
      lat: col("Lat"), lon: col("Long"), wind: col("Wind"),
      storm: col("Radius of Major Storm Axis"), gale: col("Radius of Major Gale Axis")
    };
    if (ci.y < 0 || ci.lat < 0) return null;
    function n(v) { return (v && v !== "-" && v !== "—" && !isNaN(Number(v))) ? Number(v) : null; }
    var out = [];
    trs.forEach(function (tr) {
      var c = cellsOf(tr);
      if (c.length < 10 || c.length > 30 || !/^\d{4}$/.test(c[ci.y] || "")) return;
      var lat = n(c[ci.lat]), lon = n(c[ci.lon]);
      if (lat == null || lon == null) return;
      var sr = ci.storm >= 0 ? n(c[ci.storm]) : null;  // 50kt storm radius, nm
      var gr = ci.gale >= 0 ? n(c[ci.gale]) : null;    // 30kt gale radius, nm
      out.push({
        timeMs: Date.UTC(+c[ci.y], (+c[ci.mo] || 1) - 1, +c[ci.d] || 1, +c[ci.h] || 0, 0, 0),
        lat: lat, lon: lon,
        windKt: ci.wind >= 0 ? n(c[ci.wind]) : null,
        stormKm: sr != null ? Math.round(sr * 1.852) : null,
        galeKm: gr != null ? Math.round(gr * 1.852) : null
      });
    });
    return out.length ? out : null;
  }
  // Digital Typhoon's "Detailed Track Information" (l) page — same per-fix
  // grid as parseDTWind's (k) page, but the columns are Year/Month/Day/Hour/
  // Lat./Long./Pressure (hPa)/Wind/Class instead of wind + radii. Only the
  // pressure is pulled out here; wind/position already come from the k page.
  function parseDTPressure(html) {
    var doc = new DOMParser().parseFromString(html, "text/html");
    var trs = Array.prototype.slice.call(doc.querySelectorAll("tr"));
    function cellsOf(tr) {
      return Array.prototype.map.call(tr.querySelectorAll(":scope > th, :scope > td"),
        function (c) { return c.textContent.trim(); });
    }
    var headerCells = null;
    for (var r = 0; r < trs.length; r++) {
      var cells = cellsOf(trs[r]);
      if (cells.length >= 6 && cells.indexOf("Lat.") !== -1 && cells.join("|").indexOf("Pressure") !== -1) {
        headerCells = cells; break;
      }
    }
    if (!headerCells) return null;
    function col(label) { for (var i = 0; i < headerCells.length; i++) { if (headerCells[i].indexOf(label) !== -1) return i; } return -1; }
    var ci = { y: col("Year"), mo: col("Month"), d: col("Day"), h: col("Hour"), pres: col("Pressure") };
    if (ci.y < 0 || ci.pres < 0) return null;
    function n(v) { return (v && v !== "-" && v !== "—" && !isNaN(Number(v))) ? Number(v) : null; }
    var out = [];
    trs.forEach(function (tr) {
      var c = cellsOf(tr);
      if (c.length < 6 || c.length > 20 || !/^\d{4}$/.test(c[ci.y] || "")) return;
      var pres = n(c[ci.pres]);
      if (pres == null) return;
      out.push({ timeMs: Date.UTC(+c[ci.y], (+c[ci.mo] || 1) - 1, +c[ci.d] || 1, +c[ci.h] || 0, 0, 0), pres: pres });
    });
    return out.length ? out : null;
  }
  // The k (wind/radii) and l (pressure) pages are separate fetches for the same
  // storm; both are on the same 6-hourly UTC grid, so merge by exact timestamp.
  function mergeDTPressure(wind, pres) {
    if (!wind || !pres || !pres.length) return wind;
    var byTime = {};
    pres.forEach(function (o) { byTime[o.timeMs] = o.pres; });
    wind.forEach(function (o) { if (Object.prototype.hasOwnProperty.call(byTime, o.timeMs)) o.pres = byTime[o.timeMs]; });
    return wind;
  }

  // Real satellite Dvorak T-numbers from UW-CIMSS ADT (the objective Dvorak
  // technique), from the same mirrored feeds file as the b-deck (best-effort;
  // falls back to wind-derived T). The history gives the CI# every ~30 min for
  // the storm's whole life.
  //
  // CIMSS files a storm under its JTWC number and JMA numbers its own way --
  // JMA 2629 was JTWC 27W -- so match on position, not number: the CIMSS storm
  // whose latest fix is nearest JMA's analysis point, if it is close enough to
  // be the same storm and its history runs up to about now.
  var CIMSS_MATCH_KM = 500;
  function fetchCimss(p, analysisMs) {
    var at = p.points[0];
    if (!at || at.lat == null || at.lon == null) return Promise.resolve(null);
    return liveFeeds().then(function (feeds) {
      var all = (feeds && feeds.cimss) || {}, best = null, bd = CIMSS_MATCH_KM;
      Object.keys(all).forEach(function (id) {
        var c = all[id];
        if (!c || !c.ci || !c.ci.length) return;
        // reject a stale / finished storm: latest CIMSS fix must be near "now"
        if (analysisMs && Math.abs(c.last - analysisMs) > 2 * 86400000) return;
        var dd = gcDist({ la: at.lat, lo: at.lon }, { la: c.lat, lo: c.lon });
        if (dd < bd) { bd = dd; best = c; }
      });
      return best ? best.ci.map(function (r) { return { timeMs: r[0], ci: r[1] }; }) : null;
    });
  }
  // A storm born in another basin -- Nolo 2026 off Mexico, or one out of the
  // Bay of Bengal -- reaches JMA's area days old, and JMA's observed track
  // starts where JMA picked it up (Nolo: at the dateline). The archive, with
  // the live overlay on it, has the whole life; return the part before JMA's
  // first fix so the forecast map draws one connected track. Only for such
  // crossovers: an ordinary storm's JMA track already starts at genesis.
  function priorTrack(p) {
    var first = p.observed && p.observed[0];
    var nm = String((p.name && p.name.en) || "").toUpperCase();
    var yr = Number(String(p.issue || "").slice(0, 4)) || new Date().getUTCFullYear();
    if (!first || first[0] == null || first[1] == null || !nm) return Promise.resolve(null);
    var at = { la: first[0], lo: first[1] < 0 ? first[1] + 360 : first[1] };
    return indexReady.then(function () {
      var hit = indexData.filter(function (e) {
        return (e.season === yr || e.season === yr - 1) && String(e.name || "").toUpperCase() === nm;
      }).sort(function (a, b) { return String(a.end) < String(b.end) ? 1 : -1; })[0];
      if (!hit) return null;
      return seasonShard(hit.season).then(function (shard) {
        var pts = shard && shard[hit.sid] && shard[hit.sid].pts;
        if (!pts || pts.length < 2) return null;
        var bi = -1, bd = 300;              // km: JMA's first fix must be on this track
        for (var i = 0; i < pts.length; i++) {
          if (pts[i].la == null || pts[i].lo == null) continue;
          var dd = gcDist(at, pts[i]);
          if (dd < bd) { bd = dd; bi = i; }
        }
        if (bi < 1) return null;
        var before = pts.slice(0, bi + 1).filter(function (q) { return q.la != null && q.lo != null; })
          .map(function (q) { return [q.la, q.lo]; });
        var crossed = before.some(function (q) { return q[1] > 180 || q[1] < 100; });
        return crossed && before.length > 1 ? before : null;
      });
    }).catch(function () { return null; });
  }
  function cimssNowT(d) { return (d && d.cimss && d.cimss.length) ? d.cimss[d.cimss.length - 1].ci : null; }
  function nearestCimssCi(list, timeMs) {
    var best = null, bd = Infinity;
    for (var i = 0; i < list.length; i++) { var dd = Math.abs(list[i].timeMs - timeMs); if (dd < bd) { bd = dd; best = list[i]; } }
    return (best && bd <= 3 * 3600000) ? best.ci : null;   // within 3h
  }
  // No agency forecasts a Dvorak number, so anchor to CIMSS's current real T
  // and add the JMA forecast intensity change on top (continuous with the real
  // value). Falls back to plain wind-derived T when CIMSS is unavailable.
  function anchoredT(d, windKt) {
    if (windKt == null) return null;
    var dt = dvorakTNumber(windKt); if (dt == null) return null;
    var nowT = cimssNowT(d), nowW = d.points[0] && d.points[0].windKt;
    if (nowT != null && nowW != null && dvorakTNumber(nowW) != null) {
      return Math.max(0, Math.round((nowT + (dt - dvorakTNumber(nowW))) * 10) / 10);
    }
    return dt;
  }
  function pointT(d, windKt, timeMs, isPast) {
    if (isPast && d.cimss && timeMs != null) { var ci = nearestCimssCi(d.cimss, timeMs); if (ci != null) return ci; }
    return anchoredT(d, windKt);
  }
  function fmtT(t) { return t != null ? "T" + t.toFixed(1) : null; }

  function fetchJmaTc(tcId, force) {
    if (!force && jmaCache[tcId]) return Promise.resolve(jmaCache[tcId]);
    var bust = force ? "?_=" + Date.now() : "";   // dodge the browser HTTP cache on a live refresh
    return Promise.all([
      fetch(JMA_BASE + tcId + "/specifications.json" + bust).then(function (r) { return r.json(); }),
      fetch(JMA_BASE + tcId + "/forecast.json" + bust).then(function (r) { return r.json(); })
    ]).then(function (res) {
      var p = parseJma(tcId, res[0], res[1]);
      if (!p) return null;
      // Past wind radii AND pressure from JMA best-track (via Digital Typhoon —
      // two separate pages for the same per-fix grid, merged by timestamp below),
      // and real past Dvorak T-numbers from CIMSS ADT (mirrored feed). All best-effort.
      var dtId = /^\d{4}$/.test(p.number) ? "20" + p.number : null;
      var dtWindPromise = dtId
        ? fetch(DT_WIND + dtId + ".html.en").then(function (r) { return r.text(); })
            .then(function (html) { return parseDTWind(html); }).catch(function () { return null; })
        : Promise.resolve(null);
      var dtPresPromise = dtId
        ? fetch(DT_TRACK + dtId + ".html.en").then(function (r) { return r.text(); })
            .then(function (html) { return parseDTPressure(html); }).catch(function () { return null; })
        : Promise.resolve(null);
      var analysisMs = (p.points[0] && p.points[0].valid) ? Date.parse(p.points[0].valid.UTC) : null;
      return Promise.all([dtWindPromise, dtPresPromise, fetchCimss(p, analysisMs), priorTrack(p)]).then(function (r2) {
        p.past = mergeDTPressure(r2[0], r2[1]);
        p.cimss = r2[2];
        p.before = r2[3];
        jmaCache[tcId] = p;
        return p;
      });
    }).catch(function () { return null; });
  }

  function loadForecastMode() {
    setForecastMessage("Loading live typhoon forecasts from JMA…");
    fetch(JMA_BASE + "targetTc.json")
      .then(function (r) { return r.json(); })
      .then(function (list) {
        if (!list || !list.length) { renderNoActive(); return null; }
        return Promise.all(list.map(function (t) { return fetchJmaTc(t.tropicalCyclone); }))
          .then(function (parsed) {
            jmaList = parsed.filter(Boolean);
            if (!jmaList.length) { renderNoActive(); return; }
            populateTyphoonSelect(jmaList);
            var def = jmaList.slice().sort(function (a, b) {
              return (a.points[0].pressure || 9999) - (b.points[0].pressure || 9999);
            })[0]; // default to the most intense (lowest central pressure)
            els.typhoonSelect.value = def.tcId;
            renderForecast(def);
          });
      })
      .catch(function () {
        cancelForecastAnim();
        fcSweepCircleIdx = -1;
        setForecastMessage("Couldn’t reach JMA’s forecast service. It may be briefly unavailable — switch back to Track, or try Forecast again shortly.");
        if (els.typhoonSelect) els.typhoonSelect.innerHTML = "<option>—</option>";
        Plotly.react(els.map, [], geoLayout(), { displayModeBar: false, responsive: true, scrollZoom: true });
    fitMapBoxToDrawing();
      });
  }

  /* ---------------------------------------------------------------------------
     Live refresh — JMA reissues typhoon forecasts every few hours. While the
     page is open we re-scan the active-storm list AND re-fetch the viewed storm
     on a timer: new storms are added to the picker and dissipated ones removed
     (keeping your current selection when it survives), and ONLY when JMA has
     actually published a newer forecast for the viewed storm do we re-render it
     and re-run the AI model on the fresh track — so the route genuinely updates
     as the storm evolves rather than staying frozen at page-load. Unchanged data
     → no work (no needless recompute, no flicker).
     ------------------------------------------------------------------------- */
  var FC_REFRESH_MS = 30 * 60 * 1000;   // 30 min
  var fcRefreshTimer = null;
  function jmaIssueKey(d) {             // identifies a forecast issuance
    if (!d) return null;
    var a = (d.points && d.points[0] && d.points[0].valid) ? d.points[0].valid.UTC : "";
    return JSON.stringify(d.issue || "") + "|" + a;
  }
  function startForecastRefresh() {
    stopForecastRefresh();
    fcRefreshTimer = setInterval(refreshForecast, FC_REFRESH_MS);
  }
  function stopForecastRefresh() {
    if (fcRefreshTimer) { clearInterval(fcRefreshTimer); fcRefreshTimer = null; }
  }
  function refreshForecast() {
    if (appMode !== "predict") return;
    if (typeof document !== "undefined" && document.hidden) return;   // don't poll a backgrounded tab
    var sel = els.typhoonSelect, curId = sel && sel.value;
    var prevCur = curId ? jmaCache[curId] : null;
    var oldCurKey = prevCur ? jmaIssueKey(prevCur) : null;
    // Re-scan the active-storm LIST (new storms appear, others dissipate)…
    fetch(JMA_BASE + "targetTc.json?_=" + Date.now())
      .then(function (r) { return r.json(); })
      .then(function (list) {
        if (appMode !== "predict") return;
        var ids = (list || []).map(function (t) { return t.tropicalCyclone; }).filter(Boolean);
        if (!ids.length) { jmaList = []; aiLastFc = null; aiClearState(); renderNoActive(); return; }
        var prevIds = jmaList.map(function (d) { return d.tcId; });
        // force-fetch storms new to us + the one being viewed (fresh route); reuse cache for the rest
        return Promise.all(ids.map(function (id) {
          return fetchJmaTc(id, prevIds.indexOf(id) < 0 || id === curId);
        })).then(function (parsed) {
          if (appMode !== "predict") return;
          var fresh = parsed.filter(Boolean);
          if (!fresh.length) { jmaList = []; aiLastFc = null; aiClearState(); renderNoActive(); return; }
          var listChanged = fresh.length !== prevIds.length ||
            fresh.some(function (d) { return prevIds.indexOf(d.tcId) < 0; });
          jmaList = fresh;
          var cur = fresh.filter(function (d) { return d.tcId === curId; })[0];
          if (listChanged) {                     // rebuild the dropdown, keep the current pick if it survived
            populateTyphoonSelect(fresh);
            if (cur) sel.value = curId;
          }
          if (cur) {
            if (!cur.past && prevCur && prevCur.past) cur.past = prevCur.past;         // keep history on a
            if (!cur.cimss && prevCur && prevCur.cimss) cur.cimss = prevCur.cimss;     // transient feed miss
            if (!cur.before && prevCur && prevCur.before) cur.before = prevCur.before;
            if (oldCurKey && jmaIssueKey(cur) === oldCurKey) { offUpdateLive(cur); return; }   // JMA unchanged; the others may not be
            renderForecast(cur);         // aiRestoreOrClear sees the new dataKey and re-runs the AI on it
          } else {                       // the viewed storm dissipated — show the strongest remaining one
            var def = fresh.slice().sort(function (a, b) {
              return (a.points[0].pressure || 9999) - (b.points[0].pressure || 9999);
            })[0];
            sel.value = def.tcId;
            renderForecast(def);         // different tcId → aiRestoreOrClear re-runs for it
          }
        });
      })
      .catch(function () { /* transient network error — try again next tick */ });
  }

  function populateTyphoonSelect(list) {
    if (!els.typhoonSelect) return;
    els.typhoonSelect.innerHTML = list.map(function (d) {
      var a = d.points[0];
      return '<option value="' + d.tcId + '">' + d.name.en +
        " · " + (CAT_NAME[a.catEn] || a.catEn || "TC") +
        (d.number ? " (No." + d.number + ")" : "") + "</option>";
    }).join("");
  }

  function renderForecast(d) {
    if (!d) return;
    updateForecastPanel(d);   // builds #tt-fc-live before the animation starts
    buildForecastMap(d);
    // The precomputed run may not have arrived the first time through. When it
    // does, redraw the panel so a depression's boxes fill in rather than
    // staying dashed for the rest of the session.
    if (!tfLiveAll || tf12Live[d.tcId] === undefined) {
      tf12LiveLoad(d.tcId).then(function () {
        if (tfLive12For(d.tcId, d) && els.typhoonSelect && els.typhoonSelect.value === d.tcId) {
          updateForecastPanel(d);
        }
      });
    }
  }

  function renderNoActive() {
    cancelForecastAnim();
    fcSweepCircleIdx = -1;
    if (els.typhoonSelect) els.typhoonSelect.innerHTML = "<option>None active</option>";
    Plotly.react(els.map, [], geoLayout(), { displayModeBar: false, responsive: true, scrollZoom: true });
    fitMapBoxToDrawing();
    setForecastMessage("No active tropical cyclones. JMA isn’t tracking any storms in the Western Pacific right now — check back during a storm.");
  }

  function setForecastMessage(msg) {
    if (!els.predictPanel) return;
    els.predictPanel.innerHTML = '<div class="tt-pred-head"><span class="tt-details-name">JMA forecast</span></div>' +
      '<div class="tt-pred-foot">' + msg + "</div>";
  }

  function fmtLatLon(lat, lon) {
    return Math.abs(lat).toFixed(1) + "°" + (lat >= 0 ? "N" : "S") + " " + fmtLon(lon);
  }
  // Tracks are stored 0-360 east so a dateline crossing stays continuous, but a
  // fix east of 180 reads in west longitude: Nolo off Hawaii is 160.8°W, not 199.2°E.
  function fmtLon(lon) {
    var e = ((lon % 360) + 540) % 360 - 180;   // -180..180
    return Math.abs(e).toFixed(1) + "°" + (e >= 0 ? "E" : "W");
  }

  // JMA's forecast points by strength: its 10-minute wind on the scale picked.
  var fcJmaTraceIdx = -1;
  function jmaCat(p) { return catOfMs10(p && p.windKt != null ? p.windKt * KT_TO_MS : null); }
  function jmaCatColors(pts) {
    return pts.map(function (p) { return jmaCat(p)[1] || "rgba(196,181,253,0.95)"; });
  }
  function jmaPointText(p, when) {
    var c = jmaCat(p)[0];
    return when + (p.windKt != null ? " · " + p.windKt + " kt (10-min)" : "") + (c ? " · " + c : "");
  }
  function buildForecastMap(d) {
    currentGeoScale = DEFAULT_GEO.scale;
    var pts = d.points, a = pts[0];
    var traces = [];

    // the crossover's life before JMA took it on, joined to JMA's first fix in
    // the same style, so it reads as the one track it is
    if (d.before && d.before.length > 1) {
      var bl = d.before.concat(d.observed.length ? [d.observed[0]] : []);
      traces.push({ type: "scattergeo", mode: "lines",
        lat: bl.map(function (p) { return p[0]; }),
        lon: bl.map(function (p) { return p[1] < 0 ? p[1] + 360 : p[1]; }),
        line: { color: "rgba(255,255,255,0.45)", width: 1.6 }, hoverinfo: "skip", showlegend: false });
    }
    if (d.observed.length) {
      traces.push({ type: "scattergeo", mode: "lines",
        lat: d.observed.map(function (p) { return p[0]; }),
        lon: d.observed.map(function (p) { return p[1]; }),
        line: { color: "rgba(255,255,255,0.45)", width: 1.6 }, hoverinfo: "skip", showlegend: false });
    }
    // JMA 70% position-probability circles: where the CENTRE may be, not a wind
    // field. Drawn as a faint DOTTED ring (barely filled) so a big ±200 km circle
    // reads as "the storm could be anywhere in here", not a huge wind radius.
    pts.slice(1).forEach(function (p) {
      if (!p.circleKm) return;
      var c = circlePolygon(p.lat, p.lon, p.circleKm);
      traces.push({ type: "scattergeo", mode: "lines", lat: c.lat, lon: c.lon,
        fill: "toself", fillcolor: "rgba(124,58,237,0.04)", line: { color: "rgba(167,139,250,0.6)", width: 1, dash: "dot" },
        hoverinfo: "text", text: "+" + p.h + " h · 70% chance the centre is within " + p.circleKm + " km",
        showlegend: false });
    });
    var flat = [a.lat], flon = [a.lon], ftext = [jmaPointText(a, "now")];
    pts.slice(1).forEach(function (p) { flat.push(p.lat); flon.push(p.lon); ftext.push(jmaPointText(p, "+" + p.h + " h")); });
    fcJmaTraceIdx = traces.length;
    traces.push({ type: "scattergeo", mode: "lines+markers", lat: flat, lon: flon,
      line: { color: "rgba(196,181,253,0.95)", width: 2, dash: "dot" },
      // filled by category on the scale picked, ringed in JMA's violet
      marker: { size: 8, color: jmaCatColors(pts), line: { width: 1.6, color: "rgba(196,181,253,0.95)" } },
      text: ftext, hoverinfo: "text", showlegend: false });
    traces.push({ type: "scattergeo", mode: "markers", lat: [a.lat], lon: [a.lon],
      marker: { size: 16, symbol: "circle-open", color: CAT_COLOR[a.catEn] || "#fff",
        line: { width: 3, color: CAT_COLOR[a.catEn] || "#fff" } },
      hoverinfo: "skip", showlegend: false });

    // Sweep overlay (animated): a marker that travels the whole timeline (past
    // observed track → future forecast) carrying the storm's TWO wind-field
    // boundaries — the outer gale ring (30kt, thin yellow) and the inner
    // storm ring (50kt, orange). Added last so their indices are stable for
    // per-frame Plotly.restyle().
    // Empty, NOT a single point. These are placeholders that the sweep restyles
    // into real rings per frame -- but with fill:"toself" a one-vertex polygon is
    // not a degenerate shape to Plotly's geo renderer, it is a crash: its path
    // builder walks the ring and throws on the missing second vertex. The throw
    // aborts the whole draw, so every trace added AFTER these silently never
    // renders -- and the AI overlay is added after, by aiRestoreOrClear. That is
    // why a storm could hold a complete Trackformer1.1 forecast in memory, report
    // 12 traces, and draw 9. An empty trace renders nothing and breaks nothing.
    fcSweepGaleIdx = traces.length;
    traces.push({ type: "scattergeo", mode: "lines", lat: [], lon: [],
      fill: "toself", fillcolor: "rgba(255,205,60,0.06)", line: { color: "rgba(255,210,80,0.65)", width: 1 },
      hoverinfo: "skip", showlegend: false });
    fcSweepCircleIdx = traces.length;
    traces.push({ type: "scattergeo", mode: "lines", lat: [], lon: [],
      fill: "toself", fillcolor: "rgba(255,120,0,0.14)", line: { color: "rgba(255,150,0,0.85)", width: 1.6 },
      hoverinfo: "skip", showlegend: false });
    fcSweepMarkerIdx = traces.length;
    traces.push({ type: "scattergeo", mode: "markers", lat: [], lon: [],   // drawn on the overlay
      marker: { size: 11, color: "#ffd54a", line: { width: 2, color: "rgba(20,26,46,0.9)" } },
      hoverinfo: "skip", showlegend: false });

    Plotly.react(els.map, traces, geoLayout(), { displayModeBar: false, responsive: true, scrollZoom: true });
    fitMapBoxToDrawing();
    aiRestoreOrClear(d);   // re-draw the AI overlay if it was on for this same storm
    offUpdateLive(d);      // the other agencies' forecasts (NCDR), on the overlay
    startForecastAnim(d);
  }

  /* ---------------------------------------------------------------------------
     Experimental AI overlay — Yu's own TrackFormer model, run ENTIRELY IN THE
     BROWSER via onnxruntime-web (no backend). Both this live-forecast overlay and
     the track-mode hindcast use the one track-only model (the runtime + feature
     build live in the TrackFormer block below). On demand it loads the int8 ONNX
     checkpoint and draws the predicted track + intensity + an uncertainty cone
     over the JMA forecast — clearly flagged experimental. Track-only: no ERA5, no
     live atmospheric fetch, so nothing external can make it fail. This section is
     the live-overlay controller (persistence across rebuilds / storm switches /
     play-end); aiRun() below feeds the live JMA track into tfRunModel(). */
  var ORT_VER = "1.20.1";
  var ORT_URL = "https://cdn.jsdelivr.net/npm/onnxruntime-web@" + ORT_VER + "/dist/ort.min.js";
  var ORT_WASM = "https://cdn.jsdelivr.net/npm/onnxruntime-web@" + ORT_VER + "/dist/";
  var aiTraceCount = 0, aiLoading = false;
  // The overlay stays on across a storm switch and redraws itself for the new
  // storm, so by the time you look at it the button is very often already on.
  // With one fixed label that read as an invitation to press -- and pressing it
  // HID a forecast that had just drawn itself, which looks exactly like the
  // forecast never coming. The label says which way it goes now.
  var AI_BTN_OFF = "\u{1F9EA} Overlay my AI model (TrackFormer)";
  var AI_BTN_ON  = "\u{1F9EA} Hide the AI overlay (TrackFormer)";
  // Trackformer 1.2 shows without a click, in both modes (user, 2026-10-29: "auto run and show all loaded
  // typhoon forecasts of 1.2 and officials"). Turning it off with its button is remembered; on again, too.
  // Only runs computed upstream are drawn (no model is downloaded), so this costs a visitor two small requests.
  var AI_AUTO_KEY = "tt-ai-auto", aiAuto = true;
  try { aiAuto = window.localStorage.getItem(AI_AUTO_KEY) !== "0"; } catch (e) { /* blocked: on */ }
  function aiAutoSave(on) {
    aiAuto = on;
    try { window.localStorage.setItem(AI_AUTO_KEY, on ? "1" : "0"); } catch (e) { }
  }
  var aiEnabled = aiAuto; // the user wants the overlay shown — survives rebuilds,
                         // storm switches and the animation ending
  var aiLastFc = null;   // last drawn AI forecast, tagged with .tcId + .dataKey so a
                         // rebuild can tell "same run" (redraw) from "data moved on" (re-run)

  function aiPmod(a, n) { return ((a % n) + n) % n; }     // Python-style positive modulo

  /* --- Which model is on the map ----------------------------------------------
     The overlay is TrackFormer (1.4 live, 1.3 for past storms) where the Weather Lab has a run, and falls back
     to Trackformer 1.1 where it does not -- and the only place that said which was
     a paragraph under the map, hidden altogether on a phone. A badge on the map
     names the model actually drawn, per mode; the buttons and the point hovers use
     the same name. */
  function tfModelInfo(fc) {
    if (!fc) return null;
    if (fc.trackSource === "trackformer12") {
      var r = fc.tf12 || {};
      return { name: tfName(r), cls: "v12", detail: [
        r.members > 1 ? "mean of " + r.members + " members" : "single run",
        r.issue_time_utc ? "issued " + tf12Hhmm(r.issue_time_utc) : null].filter(Boolean).join(" \u00b7 ") };
    }
    if (fc.trackSource === "trackformer11") {
      var q = fc.tf11 || {};
      return { name: "Trackformer 1.1", cls: "v11", detail: [
        "fallback \u2014 no newer run here",
        q.issue_time_utc ? "issued " + tf12Hhmm(q.issue_time_utc) : null].filter(Boolean).join(" \u00b7 ") };
    }
    return { name: "Trackformer 1.0", cls: "v10", detail: "historical model, in your browser" };
  }
  // Forecast intensity at the day marks, on whichever scale is selected: TD / TS /
  // C1-C5, or CWA's 輕度 / 中度 / 強烈. For 1.3 the wind is the one the Lab computes from
  // the forecast central pressure (10-minute), not a separate wind forecast, so the chip titles say so.
  var TF_CAT_LEADS = [24, 48, 72, 96, 120];
  function tfCatShort(name) {
    if (!name) return "";
    if (/Depression/.test(name)) return "TD";
    if (/Tropical Storm/.test(name)) return "TS";
    var m = /^(C[1-5])\b/.exec(name); if (m) return m[1];
    m = /(輕度|中度|強烈)/.exec(name); if (m) return m[1];
    return name.split(" ")[0];
  }
  function tfLeadCats(fc) {
    var pts = (fc && fc.points) || [], out = [], any = false;
    TF_CAT_LEADS.forEach(function (L) {
      var p = null;
      for (var i = 0; i < pts.length; i++) if (pts[i].lead_hours === L) { p = pts[i]; break; }
      var w = p && p.vmax != null && isFinite(p.vmax) ? p.vmax : null;
      var c = w != null ? tfPtCat(p) : null;
      if (w != null) any = true;
      out.push({ lead: L, kt: w, kt10: p && p.windFromPres ? p.w10 : null, fromPres: !!(p && p.windFromPres), name: c ? c[0] : null, color: c ? c[1] : null, short: c ? tfCatShort(c[0]) : "\u2014" });
    });
    return any ? out : null;
  }
  var modelChipState = { track: null, predict: null }, modelChipKey = "";
  function setModelChip(mode, fc) {
    var info = fc ? tfModelInfo(fc) : null;
    if (info) { info.cats = tfLeadCats(fc); info.scale = standard; }
    modelChipState[mode] = info;
    renderModelChip();
  }
  function renderModelChip() {
    var shell = document.querySelector(".tt-map-shell");
    if (!shell) return;
    var chip = document.getElementById("tt-model-chip");
    if (!chip) {
      chip = document.createElement("div");
      chip.id = "tt-model-chip"; chip.className = "tt-model-chip";
      chip.setAttribute("role", "status"); chip.setAttribute("aria-live", "polite");
      shell.appendChild(chip);
    }
    var info = (appMode === "track" && viewMode === "season") ? null : modelChipState[appMode];
    var key = info ? [info.cls, info.name, info.detail, info.scale,
      (info.cats || []).map(function (c) { return c.short + c.kt; }).join(",")].join("|") : "";
    if (key === modelChipKey) return;          // followed every playhead step; touch the DOM only on change
    modelChipKey = key;
    while (chip.firstChild) chip.removeChild(chip.firstChild);
    chip.hidden = !info;
    if (!info) return;
    chip.className = "tt-model-chip tt-model-chip--" + info.cls;
    var top = document.createElement("div"); top.className = "tt-model-chip__top";
    var dot = document.createElement("span"); dot.className = "tt-model-chip__dot"; dot.setAttribute("aria-hidden", "true");
    var k = document.createElement("span"); k.className = "tt-model-chip__k"; k.textContent = "AI model";
    var n = document.createElement("strong"); n.className = "tt-model-chip__n"; n.textContent = info.name;
    top.appendChild(dot); top.appendChild(k); top.appendChild(n);
    if (info.detail) {
      var d = document.createElement("span"); d.className = "tt-model-chip__d"; d.textContent = info.detail;
      top.appendChild(d);
    }
    chip.appendChild(top);
    // forecast intensity at each day, coloured and labelled on the selected scale
    var row = document.createElement("div"); row.className = "tt-model-chip__cats";
    if (info.cats) {
      var lab = document.createElement("span"); lab.className = "tt-model-chip__k";
      lab.textContent = info.scale === "taiwan" ? "Intensity (CWA)" : "Intensity";
      row.appendChild(lab);
      info.cats.forEach(function (c) {
        var cell = document.createElement("span"); cell.className = "tt-cat";
        var h = document.createElement("i"); h.textContent = "+" + c.lead + "h";
        var b = document.createElement("b"); b.textContent = c.short;
        if (c.color) b.style.background = c.color; else b.className = "is-none";
        cell.appendChild(h); cell.appendChild(b);
        cell.title = "+" + c.lead + " h: " + (c.kt != null ? (c.fromPres
            ? c.name + " \u2014 " + Math.round(c.kt) + " kt one-minute"
              + (c.kt10 != null ? ", " + Math.round(c.kt10) + " kt 10-minute" : "")
              + " (computed from the forecast central pressure, not forecast separately)"
            : Math.round(c.kt) + " kt \u2014 " + c.name)
          : "no wind forecast at this lead");
        row.appendChild(cell);
      });
    } else {
      var none = document.createElement("span"); none.className = "tt-model-chip__d";
      none.textContent = "no wind forecast for this run \u2014 track and pressure only";
      row.appendChild(none);
    }
    chip.appendChild(row);
    chip.title = info.name + (info.detail ? " \u2014 " + info.detail : "");
  }
  function aiLoadScript(src) {
    return new Promise(function (res, rej) {
      var s = document.createElement("script");
      s.src = src; s.onload = res; s.onerror = function () { rej(new Error("load " + src)); };
      document.head.appendChild(s);
    });
  }

  function aiSetStatus(msg, cls) {
    if (!els.aiStatus) return;
    els.aiStatus.textContent = msg || "";
    els.aiStatus.className = "tt-ai-status" + (cls ? " tt-ai-status--" + cls : "");
  }
  function aiClearState() {
    aiTraceCount = 0;
    if (els.aiBtn) {
      els.aiBtn.setAttribute("aria-pressed", "false"); els.aiBtn.classList.remove("is-on");
      els.aiBtn.textContent = AI_BTN_OFF;
    }
    setModelChip("predict", null);
    aiSetStatus("");
  }
  function aiRemoveTraces() {
    if (aiTraceCount > 0 && els.map.data && els.map.data.length >= aiTraceCount) {
      var n = els.map.data.length, idx = [];
      for (var i = n - aiTraceCount; i < n; i++) idx.push(i);   // AI traces are the last ones
      Plotly.deleteTraces(els.map, idx);
    }
    aiEnabled = false; // explicit toggle-off: don't restore or re-run on the next rebuild
    aiLastFc = null;
    aiClearState();
  }
  // Called after buildForecastMap's Plotly.react (which drops every trace,
  // including the AI overlay). If the overlay was on for the SAME storm, put it
  // straight back — no need to re-run the model — so it survives the rebuild.
  function aiRestoreOrClear(d) {
    aiTraceCount = 0;   // react() just cleared the map; the old AI traces are gone
    if (aiAuto) aiEnabled = true;   // a storm without a run switched it off; this one may have one
    if (!aiEnabled || !d) { aiClearState(); return; }
    // Same storm AND same JMA issuance → redraw the cached run (no recompute).
    // Storm switched, or JMA reissued → re-run on THAT storm's latest data.
    if (aiLastFc && aiLastFc.tcId === d.tcId && aiLastFc.dataKey === jmaIssueKey(d)) aiDrawForecast(aiLastFc);
    else aiRun(d);
  }
  // Belt-and-suspenders: if the AI overlay should be on for the storm on screen
  // but its emerald traces aren't actually on the map any more, put them back.
  // Cheap (a couple of property reads) and idempotent — a no-op when the overlay
  // is already present or was deliberately toggled off. Called once per play
  // cycle so the AI track can never silently vanish when the animation ends.
  function aiEnsureOverlay() {
    if (appMode !== "predict" || !aiEnabled || !aiLastFc || aiLoading) return;
    var d = els.typhoonSelect ? jmaCache[els.typhoonSelect.value] : null;
    if (!d || d.tcId !== aiLastFc.tcId) return;               // different / no storm on screen
    var data = els.map.data || [], last = data[data.length - 1];
    var present = last && last.line && String(last.line.color).indexOf("52,211,153") >= 0;
    if (!present) aiDrawForecast(aiLastFc);                   // it went missing — redraw it
  }
  function aiDrawForecast(fc) {
    var pts = fc.points || [];
    if (!pts.length) throw new Error("empty forecast");
    var mInfo = tfModelInfo(fc);
    var meanLat = [fc.initial_lat], meanLon = [fc.initial_lon], txt = [mInfo.name + " · start · " + fmtLatLon(fc.initial_lat, fc.initial_lon)];
    pts.forEach(function (p) { meanLat.push(p.lat); meanLon.push(p.lon); txt.push(tfHover(p, mInfo.name)); });
    // spread cone: apex at now, out along the p90 corners, back along the p10 corners
    var rev = pts.slice().reverse();
    var coneLat = [fc.initial_lat].concat(pts.map(function (p) { return p.p90_lat; }))
      .concat(rev.map(function (p) { return p.p10_lat; }));
    var coneLon = [fc.initial_lon].concat(pts.map(function (p) { return p.p90_lon; }))
      .concat(rev.map(function (p) { return p.p10_lon; }));
    var cone = { type: "scattergeo", mode: "lines", lat: coneLat, lon: coneLon,
      fill: "toself", fillcolor: "rgba(52,211,153,0.11)", line: { color: "rgba(52,211,153,0.35)", width: 1 },
      hoverinfo: "skip", showlegend: false };
    // Soft casing under the track: a thin dashed line alone gets lost against the
    // dark map and JMA's violet forecast — this gives the AI route its own presence.
    var halo = { type: "scattergeo", mode: "lines", lat: meanLat, lon: meanLon,
      line: { color: "rgba(52,211,153,0.22)", width: 9 }, hoverinfo: "skip", showlegend: false };
    // "now" modest, mid points even, the +120 h endpoint emphasised
    var sizes = meanLat.map(function (_, i) { return i === 0 ? 7 : (i === meanLat.length - 1 ? 11 : 8); });
    var mean = { type: "scattergeo", mode: "lines+markers", lat: meanLat, lon: meanLon,
      line: { color: "rgb(52,211,153)", width: 3, dash: "dash" },
      marker: { size: sizes, color: tfCatColors(fc), line: { width: 1.6, color: "rgba(52,211,153,0.95)" } },   // dots by predicted category, emerald-ringed = AI
      text: txt, hoverinfo: "text", showlegend: false };
    var allTraces = [cone].concat(tfRadiiTraces(pts), [halo, mean]);   // mean stays LAST (aiEnsureOverlay checks it)
    Plotly.addTraces(els.map, allTraces);   // appended after the sweep — sweep indices unaffected
    aiTraceCount = allTraces.length;
    aiLastFc = fc;   // remember it so a same-storm map rebuild can restore it
    if (els.aiBtn) {
      els.aiBtn.setAttribute("aria-pressed", "true"); els.aiBtn.classList.add("is-on");
      els.aiBtn.textContent = "\u{1F9EA} Hide the AI overlay (" + mInfo.name + ")";
    }
    setModelChip("predict", fc);
    aiSetStatus("🧪 " + (fc.storm || "AI") + " — MODEL: Trackformer1.0 for everything here — track,"
      + " wind, pressure and wind-field size — run in your own browser (5-seed int8 ensemble of the"
      + " historical release). Trackformer1.1 is computed server-side and only for the latest JMA issuance;"
      + " when that precompute is a reissue behind, as now, your device runs Trackformer1.0 instead. Dots are"
      + " coloured by forecast intensity category, hover one for the full state, and the shaded area is"
      + " Trackformer1.0's own 90% cone. Experimental, not an official forecast.", "on");
  }
  // Build TrackFormer's history pts from the live storm's recent track: the
  // Digital Typhoon best-track past leg + the current JMA analysis point, put on
  // a 6-hourly clock with "now" at h=0 — exactly the shape tfBuildFeat wants.
  // Wind radii aren't in the live past leg, so they go in as missing (the model's
  // validity flags handle that, just like a pre-2001 best-track storm).
  function tfLivePts(d) {
    if (!d || !d.points || !d.points.length) return null;
    var a = d.points[0], raw = [];
    var nowMs = (a.valid && a.valid.UTC) ? Date.parse(a.valid.UTC) : Date.now();
    if (d.past && d.past.length) {
      // o.pres comes from mergeDTPressure (fetchJmaTc) joining Digital Typhoon's
      // separate pressure page in by timestamp — without it every past fix here
      // read as pressure-unavailable, only the current point ever had a real one.
      // Digital Typhoon's most recent archived fix and JMA's live "current"
      // analysis are often the SAME synoptic observation reported by two
      // sources — drop the DT one when it's within an hour of "now" so it
      // isn't pushed twice at h=0 (confirmed happening on Dolphin, 2026-07-30:
      // both reported 2026-07-30T00:00Z with identical la/lo/w/p).
      d.past.forEach(function (o) {
        if (o.lat == null || o.lon == null) return;
        if (Math.abs(o.timeMs - nowMs) < 3600000) return;
        raw.push({ ms: o.timeMs, la: o.lat, lo: o.lon, w: o.windKt, p: o.pres });
      });
    }
    raw.push({ ms: nowMs, la: a.lat, lo: a.lon, w: a.windKt, p: a.pressure });
    raw.sort(function (x, y) { return x.ms - y.ms; });
    var pts = raw.map(function (o) {
      return { la: o.la, lo: o.lo, w: (o.w != null ? o.w : null), p: (o.p != null ? o.p : null),
        h: (o.ms - nowMs) / 3600000, t: new Date(o.ms).toISOString() };
    });
    return { pts: pts, nowHour: 0 };
  }
  // Run TrackFormer on storm d's current track and draw the overlay. Shared by
  // the toggle and the live refresh (which re-runs it on freshly-fetched data so
  // the route reflects the new analysis — genuinely recomputed, not redrawn).
  // Precomputed forecast for the CURRENTLY-displayed JMA issuance, from
  // .github/workflows/refresh-typhoon-forecast.yml. Two models, and the file
  // says which produced what:
  //   track     -- Trackformer1.1, a causal western-Pacific route integrated from GFS f000
  //                ANALYSIS only (no forecast field, no official track). Falls
  //                back to Trackformer1.0 when Trackformer1.1 can't run causally, flagged in
  //                `track_source`.
  //   intensity -- always Trackformer1.0's 10-seed fp32 ensemble; Trackformer1.1 has no intensity
  //                decoder at all.
  // Carries no uncertainty cone or wind-radii data, so neither is drawn rather
  // than faked.
  var TF_LIVE_JSON_URL = "model/trackformer-live-forecast.json";
  // The precomputed Trackformer1.1 run, kept so the readout can use it and not only the
  // overlay. JMA publishes no wind, no gusts and no forecast points for a
  // tropical depression, so a storm like Kujira showed "—" in every box while
  // a complete Trackformer1.1 forecast for it sat in this file unused.
  var tfLiveAll = null;
  var tfLivePending = null;
  var tfLiveFetchedAt = 0;
  // The server re-runs this about every twenty minutes, and the storm LIST beside
  // it is re-fetched from JMA on every look. Holding the forecast for the life of
  // the page made those two disagree: a page left open since before a storm formed
  // showed it in the dropdown -- fresh from JMA -- with no forecast behind it,
  // because the payload cached at load predated the storm. Three storms listed,
  // one with a forecast, and nothing to say why. So the payload expires too.
  var TF_LIVE_TTL_MS = 5 * 60 * 1000;
  function tfLiveLoad(force) {
    var fresh = tfLiveAll && !force && (Date.now() - tfLiveFetchedAt) < TF_LIVE_TTL_MS;
    if (fresh) return Promise.resolve(tfLiveAll);
    if (tfLivePending) return tfLivePending;
    tfLivePending = fetch(TF_LIVE_JSON_URL + "?_=" + Date.now())
      .then(function (r) { return r.ok ? r.json() : null; })
      .catch(function () { return null; })
      .then(function (all) {
        // Keep the last good payload if a refresh fails, rather than dropping a
        // forecast that is merely stale in favour of none at all.
        if (all) { tfLiveAll = all; tfLiveFetchedAt = Date.now(); }
        tfLivePending = null;
        return tfLiveAll;
      });
    return tfLivePending;
  }
  // A storm the payload has never heard of is the one case worth one more request:
  // it is exactly what a just-formed storm looks like, and the answer may have been
  // published since the last fetch.
  function tfLiveLoadFor(tcId) {
    return tfLiveLoad().then(function (all) {
      var has = all && all.storms && all.storms[tcId];
      return has ? all : tfLiveLoad(true);
    });
  }
  function tfLiveFor(tcId) {
    return (tfLiveAll && tfLiveAll.storms && tfLiveAll.storms[tcId]) || null;
  }
  /* --- TrackFormer, read straight from the Trackformer Weather Lab -----------------
     Live forecasts are TrackFormer 1.4's, and so are the saved forecasts of storms since
     January 2024 (every ocean, 00 UTC); older storms have 1.3's. Neither runs here. typhoon-predict runs it in GitHub Actions -- the historical
     backfill and a live job every six hours -- and the Weather Lab serves every saved
     forecast through a public, read-only, CORS-enabled API (documented at
     /history-api). The overlay calls that API from your browser, so it always shows
     what the Lab has published right now, with nothing mirrored into this site:

       /api/history/v2/catalog?season=YYYY&model=1.4   1.4's saved issues of a season, storm by storm
       /api/history/v2/storms/{id}      a storm's saved 1.3 issues: id, time, members, kind
       /api/history/v2/forecasts/{id}   one forecast: route, central pressure, and the wind and category computed from it
       /api/history/v2/live            the storms of now in every ocean, with their latest run
       /api/benchmarks/v2/released      the 2024-2026 benchmark, per-lead track error

     Following the API's own contract: a forecast starts at its recorded issue
     location and is never re-anchored to a later fix; route points are matched by
     lead, never by array offset; members, kind and issue time are kept and shown;
     a missing wind is null, never zero. Every file names its model and checkpoint; the
     two must belong together (TF_MODELS), and the forecast is drawn under that name. */
  var TF12_API = "https://trackformer-weather-lab.euler-yu.workers.dev";
  // Served only here: the earlier chatgpt.site host has no /v2/ files, so there is no second host to ask.
  var TF12_CHECKPOINT = "d73b9d82e2fb8eee160e15e4520dd449a54b11749312d069c6090f56e9a6b3b6";
  var TF_MODELS = { "TrackFormer 1.3": TF12_CHECKPOINT,
                    "TrackFormer 1.4": "dbc2fb7d67d32123ff6cf7660657bdf497fe676999cf2020a82b2e6d0480d0ac" };
  function tfIs14(run) { return !!run && run.model === "TrackFormer 1.4"; }
  function tfName(run) { return (run && run.model) || "TrackFormer 1.3"; }
  // The browser's kept copy of a storm belongs to the model that forecast it.
  function tfStoreCk(sid) { return TF_MODELS[Number(String(sid).slice(0, 4)) >= TF14_FROM ? "TrackFormer 1.4" : "TrackFormer 1.3"]; }
  // 1.4's saved issues of a storm, or null: one file a season (~8 KB on the wire), asked for once.
  var TF14_FROM = 2024, tf14Cat = {}, tf14CatAt = {};
  function tf14Issues(sid, ids, fresh) {
    var y = Number(String(sid).slice(0, 4));
    if (!(y >= TF14_FROM)) return Promise.resolve(null);
    if (!tf14Cat[y] || (fresh && Date.now() - tf14CatAt[y] > TF12_STALE_MS)) {
      tf14CatAt[y] = Date.now();
      tf14Cat[y] = tf12Get("/api/history/v2/catalog?season=" + y + "&model=1.4", fresh)
        .catch(function (e) { delete tf14Cat[y]; throw e; });
    }
    return tf14Cat[y].then(function (c) {
      if (!c || c.checkpoint_sha256 !== TF_MODELS["TrackFormer 1.4"]) return null;
      var st = (c.storms || []).filter(function (x) { return x.id === sid || ids.indexOf(x.id) >= 0; })[0];
      return st && st.issues && st.issues.length ? st.issues : null;
    });
  }
  // 1.4's mean track error at each lead: 374 forecasts of 57 western-Pacific storms from July 2025 to
  // November 2026, every forecast counted once (the test shown on trackformer.html).
  var TF14_BENCH = { starts: 374, km: [40.9, 62.1, 78.6, 92.7, 110.7, 134.4, 152.6, 173.1, 197.1, 227.0,
                                       246.3, 276.7, 305.7, 352.7, 379.0, 412.8, 447.9, 504.2, 531.5, 585.4] };
  var TF12_LEADS = [6, 12, 18, 24, 30, 36, 42, 48, 54, 60, 66, 72, 78, 84, 90, 96, 102, 108, 114, 120];
  var tf12Err = null;                       // the last time the service did not answer
  // fresh: a re-check for something that may have changed (a storm's growing issue
  // list, the live list). It goes past the browser's HTTP cache, so a max-age on
  // the Lab can never hide the update it is looking for. A saved forecast never
  // changes, so /forecasts/{id} is always left to the HTTP cache: every request
  // that reaches the Lab counts against its daily allowance.
  function tf12Get(path, fresh) {
    var opt = fresh && path.indexOf("/api/history/v2/forecasts/") !== 0 ? { cache: "no-cache" } : undefined;
    function ask(host) {
      return fetch(host + path, opt).then(function (r) {
        if (r.status === 404) return null;        // a real "no data" answer
        if (!r.ok) {
          var e = new Error("the TrackFormer data service answered " + r.status);
          e.retry = r.status === 429 || r.status >= 500;
          throw e;
        }
        return r.json();
      }, function (e) { e.retry = true; throw e; });
    }
    return ask(TF12_API);
  }
  // A storm's saved issues, or null when the Lab has none for it. A failure is not
  // cached, so the next look asks again.
  // The Lab is still backfilling, so what it has for a storm can grow while this page
  // is open. A cached list older than TF12_STALE_MS is answered from the cache at once
  // and refetched behind it; tf12OnFresh redraws whatever the new data touches.
  var TF12_STALE_MS = 10 * 60 * 1000;
  var tf12Issues = {}, tf12IssuesLoading = {}, tf12IssuesAt = {};
  function tf12EnsureIssues(sid) {
    if (!sid) return Promise.resolve(null);
    if (tf12Issues[sid] === undefined) tf12Hydrate(sid);
    if (tf12Issues[sid] !== undefined) {
      if (Date.now() - (tf12IssuesAt[sid] || 0) > TF12_STALE_MS && !tf12IssuesLoading[sid]) {
        var had = (tf12Issues[sid] || []).length;
        tf12FetchIssues(sid, true).then(function (list) {
          if ((list || []).length !== had) tf12OnFresh(sid, null);
        });
      }
      return Promise.resolve(tf12Issues[sid]);
    }
    return tf12FetchIssues(sid);
  }
  // The Lab files a storm it forecast live under JMA's id (TC2634), not the IBTrACS
  // id this page keys on (2026278N11168), so asking by sid alone heard "no saved
  // forecast" for storms with ~200 runs. The feeds mirror maps the two (feeds.lab:
  // sid -> every Lab id holding its runs, the sid included only when the Lab has it,
  // matched by where the runs start); ask under each and merge. Only recent seasons
  // can have such ids, so older storms don't wait on the file.
  function tf12LabIds(sid) {
    if (!(Number(String(sid).slice(0, 4)) >= new Date().getUTCFullYear() - 1)) return Promise.resolve([sid]);
    return liveFeeds().then(function (f) {
      var ids = f && f.lab && f.lab[sid];
      return ids && ids.length ? ids : [sid];
    });
  }
  function tf12FetchIssues(sid, fresh) {
    if (tf12IssuesLoading[sid]) return tf12IssuesLoading[sid];
    tf12IssuesLoading[sid] = tf12LabIds(sid)
      .then(function (ids) {
        return tf14Issues(sid, ids, fresh).then(function (i14) {      // one storm, one model: 1.3 only where 1.4 has nothing
          return i14 ? [{ issues: i14 }]
            : Promise.all(ids.map(function (id) { return tf12Get("/api/history/v2/storms/" + encodeURIComponent(id), fresh); }));
        });
      })
      .then(function (js) {
        var seen = {}, list = [];
        js.forEach(function (j) {
          (j && j.issues || []).forEach(function (i) {
            if (seen[i.id]) return;
            seen[i.id] = true;
            list.push({ id: i.id, issue_time_utc: i.issue_time_utc, members: i.members || 1,
                        kind: i.kind, src: "trackformer12", model: /^v14-/.test(i.id) ? "TrackFormer 1.4" : "TrackFormer 1.3" });
          });
        });
        list.sort(function (a, b) { return Date.parse(a.issue_time_utc) - Date.parse(b.issue_time_utc); });
        tf12Issues[sid] = list.length ? list : null;
        tf12IssuesAt[sid] = Date.now();
        delete tf12IssuesLoading[sid];
        tf12Save(sid);
        return tf12Issues[sid];
      }, function (e) { tf12Err = e; delete tf12IssuesLoading[sid]; return tf12Issues[sid] || null; });
    return tf12IssuesLoading[sid];
  }
  // One forecast, converted to the run shape the overlay draws. tf12Runs[id] is the
  // run, or false once the Lab has answered and the forecast is unusable.
  var tf12Runs = {}, tf12RunsLoading = {}, tf12RunsAt = {};
  // A wind inside each of the Lab's classes, only to look up that class's name and colour (atlanticCat).
  var TF13_CAT_KT = { TD: 20, TS: 40, C1: 70, C2: 90, C3: 100, C4: 120, C5: 140 };
  // Name and colour for a forecast point. A 1.3 point carries the Lab's category and is shown as that;
  // on the CWA scale, which is defined on 10-minute wind, its 10-minute wind is classed instead.
  function tfPtCat(p) {
    if (p && p.cat && TF13_CAT_KT[p.cat] != null) {
      if (standard !== "taiwan") return atlanticCat(TF13_CAT_KT[p.cat]);
      if (p.w10 != null && isFinite(p.w10)) return taiwanCatMs10(p.w10 * KT_TO_MS);
    }
    return tfCat(p ? p.vmax : null);
  }
  // A live 1.4 file carries pressure only. Its saved files give wind and category with the relation below
  // (wind_availability there), so a live run gets the same numbers its saved copy will have.
  function tf14Wind(p) {
    if (p.pressure_hpa == null || !isFinite(p.pressure_hpa)) return p;
    var w = 2.5214 * Math.pow(Math.max(1020 - p.pressure_hpa, 1), 0.86);
    return { wind_1min_kt: w, wind_kt: 10.6326 * Math.pow(Math.max(1010 - p.pressure_hpa, 1), 0.4911),
             category: w < 34 ? "TD" : w < 64 ? "TS" : w < 83 ? "C1" : w < 96 ? "C2" : w < 113 ? "C3" : w < 137 ? "C4" : "C5" };
  }
  function tf12RunFrom(fc) {
    if (!fc || !TF_MODELS[fc.model] || fc.checkpoint_sha256 !== TF_MODELS[fc.model]) return false;
    var by = {};
    (fc.route || []).forEach(function (p) { if (p && p.lead_hours != null) by[p.lead_hours] = p; });
    var base = by[0], run = { id: fc.id, src: "trackformer12", model: fc.model, kind: fc.kind, members: fc.members || 1,
      issue_time_utc: fc.issue_time_utc, source_note: fc.source_note || "",
      base_lat: base ? base.lat : null, base_lon: base ? base.lon : null,
      lead_hours: TF12_LEADS, lats: [], lons: [], pres_hpa: [], vmax_kt: [], w10_kt: [], cats: [], wind: null };
    var derived = !!(fc.wind_availability && fc.wind_availability.state === "derived_from_pressure");
    var fill = !derived && tfIs14(run);
    run.overlap = !!fc.training_overlap;
    for (var k = 0; k < TF12_LEADS.length; k++) {
      var p = by[TF12_LEADS[k]];
      if (!p || !isFinite(p.lat) || !isFinite(p.lon)) return false;
      run.lats.push(p.lat); run.lons.push(p.lon);
      run.pres_hpa.push(isFinite(p.pressure_hpa) ? p.pressure_hpa : null);
      // TrackFormer forecasts central pressure, not wind. The Lab computes the one-minute wind, its category and
      // the 10-minute wind from that pressure (wind_availability.state "derived_from_pressure"); they are
      // taken only when the file says so. vmax_kt is the one-minute wind, as everywhere else on this page;
      // the category is the Lab's own and is never worked out again here.
      if (fill) p = tf14Wind(p);
      var w = p.wind_1min_kt, ok = (derived || fill) && w != null && isFinite(w) && TF13_CAT_KT[p.category] != null;
      run.vmax_kt.push(ok ? w : null);
      run.cats.push(ok ? p.category : null);
      run.w10_kt.push(ok && p.wind_kt != null && isFinite(p.wind_kt) ? p.wind_kt : null);
      if (ok) run.wind = "pp";
    }
    if (!run.wind) { run.vmax_kt = null; run.w10_kt = null; run.cats = null; }
    if (run.base_lat == null) { run.base_lat = run.lats[0]; run.base_lon = run.lons[0]; }
    return run;
  }
  function tf12EnsureRun(issue) {
    var id = issue && issue.id;
    if (!id) return Promise.resolve(null);
    if (tf12Runs[id] !== undefined) {
      var r0 = tf12Runs[id];
      // A saved run is final: nothing is re-asked.
      return Promise.resolve(r0 || null);
    }
    return tf12FetchRun(id);
  }
  function tf12FetchRun(id, fresh) {
    if (tf12RunsLoading[id]) return tf12RunsLoading[id];
    tf12RunsLoading[id] = tf12Get("/api/history/v2/forecasts/" + encodeURIComponent(id) + "?w=2", fresh)
      .then(function (fc) {
        var run = tf12RunFrom(fc);
        // keep a good copy rather than swap it for an unusable re-read
        if (run || tf12Runs[id] === undefined) tf12Runs[id] = run;
        tf12RunsAt[id] = Date.now();
        delete tf12RunsLoading[id];
        if (run && currentSid && tf12Issues[currentSid]) tf12Save(currentSid);
        return tf12Runs[id] || null;
      }, function (e) {
        tf12Err = e; delete tf12RunsLoading[id];
        if (tf12Runs[id]) { tf12RunsAt[id] = Date.now(); return tf12Runs[id]; }   // keep what we had
        // Skip it for a minute rather than forever: the follow-the-playhead loop
        // would otherwise re-ask on every step while the service is down.
        tf12Runs[id] = false;
        setTimeout(function () { if (tf12Runs[id] === false) delete tf12Runs[id]; }, 60000);
        return null;
      });
    return tf12RunsLoading[id];
  }
  // Kept in this browser between visits: a storm's 1.3 issue list and every forecast
  // fetched for it. A saved run does not change once its wind is in, so a storm seen
  // before draws and plays with no request to the Lab at all; the list, and any run
  // still without wind, are re-checked behind it exactly as in a session
  // (TF12_STALE_MS). The 24 storms opened most recently are kept, ~60 KB for a
  // three-week storm; a full store drops the oldest. Only what the Lab sent is kept,
  // not this page's score of it, so a storm whose best track grows is rescored.
  var TF12_STORE = "tt-tf12:", TF12_STORE_KEEP = 24, tf12SaveTimer = {};
  var TF12_RUN_KEYS = ["id", "src", "model", "kind", "members", "issue_time_utc", "source_note",
                       "base_lat", "base_lon", "lats", "lons", "pres_hpa", "vmax_kt", "w10_kt", "cats", "wind", "overlap"];
  function tf12Store(fn) { try { return fn(window.localStorage); } catch (e) { return null; } }
  function tf12Hydrate(sid) {
    var b = tf12Store(function (ls) { return JSON.parse(ls.getItem(TF12_STORE + sid) || "null"); });
    if (!b || b.ck !== tfStoreCk(sid) || !b.issues || !b.issues.length) return false;
    tf12Issues[sid] = b.issues;
    tf12IssuesAt[sid] = b.at || 0;
    Object.keys(b.runs || {}).forEach(function (id) {
      if (tf12Runs[id] !== undefined) return;
      var r = b.runs[id];
      r.model = r.model || "TrackFormer 1.3";                 // kept before the name was
      if (!r.vmax_kt || !r.cats) return;  // saved before the Lab added wind and category: fetch it again
      r.lead_hours = TF12_LEADS;
      tf12Runs[id] = r;
      tf12RunsAt[id] = (b.runsAt && b.runsAt[id]) || b.at || 0;
    });
    return true;
  }
  function tf12Save(sid) {
    clearTimeout(tf12SaveTimer[sid]);
    tf12SaveTimer[sid] = setTimeout(function () { tf12SaveNow(sid); }, 1500);
  }
  // and at once if the page is closed or hidden before the timer fires
  function tf12SaveAll() {
    Object.keys(tf12SaveTimer).forEach(function (sid) {
      if (tf12SaveTimer[sid]) { clearTimeout(tf12SaveTimer[sid]); tf12SaveNow(sid); }
    });
  }
  window.addEventListener("pagehide", tf12SaveAll);
  document.addEventListener("visibilitychange", function () { if (document.visibilityState === "hidden") tf12SaveAll(); });
  function tf12SaveNow(sid) {
    tf12SaveTimer[sid] = 0;
    var issues = tf12Issues[sid];
    if (!issues) return;
    var runs = {}, runsAt = {};
    issues.forEach(function (i) {
      var r = tf12Runs[i.id];
      if (!r) return;
      var keep = {};
      TF12_RUN_KEYS.forEach(function (k) { keep[k] = r[k]; });
      runs[i.id] = keep; runsAt[i.id] = tf12RunsAt[i.id] || 0;
    });
    var json = JSON.stringify({ ck: tfStoreCk(sid), at: tf12IssuesAt[sid] || 0, issues: issues, runs: runs, runsAt: runsAt });
    tf12Store(function (ls) {
      var idx = JSON.parse(ls.getItem(TF12_STORE + "index") || "[]").filter(function (x) { return x !== sid; });
      idx.unshift(sid);
      while (idx.length > TF12_STORE_KEEP) ls.removeItem(TF12_STORE + idx.pop());
      for (var tries = 0; tries < 8; tries++) {
        try { ls.setItem(TF12_STORE + sid, json); break; }
        catch (e) { if (idx.length <= 1) return; ls.removeItem(TF12_STORE + idx.pop()); }
      }
      ls.setItem(TF12_STORE + "index", JSON.stringify(idx));
    });
  }
  // The published benchmark's mean track error per lead, drawn as a band around the
  // route: how far off 1.3 typically is at that lead, measured, not a spread of the
  // run on screen (the Lab publishes no per-run spread). Fetched once.
  var tf12Bench = null, tf12BenchLoading = null;
  // Its twenty numbers are kept in this browser too and re-read once a day, so the band
  // is there with the first drawing rather than arriving a request later.
  function tf12EnsureBench() {
    if (tf12Bench) return Promise.resolve(tf12Bench);
    if (tf12BenchLoading) return tf12BenchLoading;
    var kept = tf12Store(function (ls) { return JSON.parse(ls.getItem(TF12_STORE + "bench") || "null"); });
    if (kept && kept.ck === TF12_CHECKPOINT && kept.km && kept.km.length === TF12_LEADS.length) {
      tf12Bench = { km: kept.km, starts: kept.starts, storms: kept.storms };
      if (Date.now() - (kept.at || 0) < 24 * 3600000) return Promise.resolve(tf12Bench);
    }
    tf12BenchLoading = tf12Get("/api/benchmarks/v2/released").then(function (j) {
      var km = j && j.per_lead_track && j.per_lead_track["1.3"];
      var c = (j && j.cohort) || {};
      if (km && km.length === TF12_LEADS.length) {
        tf12Bench = { km: km, starts: c.daily_issues, storms: c.storms };
        tf12Store(function (ls) {
          ls.setItem(TF12_STORE + "bench", JSON.stringify({ ck: TF12_CHECKPOINT, at: Date.now(),
            km: km, starts: c.daily_issues, storms: c.storms }));
        });
      }
      tf12BenchLoading = null;
      return tf12Bench;
    }, function () { tf12BenchLoading = null; return tf12Bench; });
    return tf12Bench ? Promise.resolve(tf12Bench) : tf12BenchLoading;
  }
  function tf12Band(fc) {
    var b = tfIs14(fc.tf12) ? TF14_BENCH : tf12Bench;
    if (b && b.km) tfTf11Cone(fc, { cone_km: b.km });
  }
  function tf12Hhmm(iso) { return String(iso).slice(0, 16).replace("T", " ") + "Z"; }

  // Fresh data from a background refetch: redraw only what it touches. A storm's issue
  // list changing re-labels the button and re-picks the run under the playhead; a run
  // gaining its wind re-draws if it is the one on screen.
  function tf12OnFresh(sid, runId) {
    if (sid && sid === currentSid) {
      try { aiMarkHindcastAvailability(); } catch (e) {}
      if (hindcastTraceCount > 0) hindcastFollowTick(true);
    }
    if (runId && hindcastTraceCount > 0 && hindcastLastRunId === runId) {
      hindcastLastRunId = null;            // so the status line is rewritten with the wind
      hindcastFollowTick(true);
    }
  }
  // The history overlay reads its runs from memory as it follows the playhead, so on
  // its own it would never notice the Lab adding runs or wind. Touch the storm's list
  // and the run on screen: both answer from memory and refetch only once stale.
  function tf12Touch() {
    if (!currentSid || hindcastTraceCount === 0 || appMode !== "track") return;
    tf12EnsureIssues(currentSid);
    var pick = tfHindPick(Number(els.slider.value));
    if (pick && pick.src === "trackformer12" && tf12Runs[pick.id]) tf12EnsureRun(pick);
  }
  setInterval(function () { if (document.visibilityState === "visible") tf12Touch(); }, 60 * 1000);
  // While the live overlay is on, look for a newer 1.3 run every ten minutes. JMA's own
  // reissue also re-runs the overlay, but a 1.3 run can land between reissues.
  setInterval(function () {
    if (document.visibilityState !== "visible" || appMode !== "predict" || !aiEnabled || !aiLastFc || aiLoading) return;
    var d = els.typhoonSelect ? jmaCache[els.typhoonSelect.value] : null;
    if (!d || d.tcId !== aiLastFc.tcId) return;
    var shown = aiLastFc.tf12 && aiLastFc.tf12.id;
    tf12LiveLoad(d.tcId).then(function (run) {
      if (run && run.id !== shown && tfLive12For(d.tcId, d)) aiRun(d);
    });
  }, 10 * 60 * 1000);

  // ---- live: the latest 1.3 run for each storm JMA lists -----------------------------
  // 1.3 runs every six hours and JMA every three, so a 1.3 run is normally a cycle
  // behind the map. Past twelve hours it describes a different storm state, and
  // Trackformer1.1's newer run is the better thing to show.
  var TF12_LIVE_MAX_AGE_H = 12;
  var tf12Live = {}, tf12LiveAt = {}, tf12LiveLoading = {}, tf12LiveErr = {};
  // The live list has the American centre's numbers (31W), this page JMA's (TC2639). The same storm is the one with
  // the same id or name; failing that, the nearest one within 500 km whose name is not that of another JMA storm.
  function tfLiveMatch(storms, tcId) {
    var key = function (n) { return String(n || "").toLowerCase().replace(/[^a-z]/g, ""); };
    var d = jmaCache[tcId], a = d && d.points && d.points[0], name = key(d && d.name && d.name.en), best = null, near = 500;
    var others = jmaList.filter(function (o) { return o.tcId !== tcId; }).map(function (o) { return key(o.name && o.name.en); });
    storms = storms.filter(function (s) { return s.forecast_id; });
    var same = storms.filter(function (s) { return s.id === tcId || (name && key(s.name) === name); })[0];
    if (same || !a) return same || null;
    storms.forEach(function (s) {
      if (!s.analysis || others.indexOf(key(s.name)) >= 0) return;
      var m = tfMotionKm(a.lat, a.lon, s.analysis.lat, s.analysis.lon), km = Math.sqrt(m[0] * m[0] + m[1] * m[1]);
      if (km < near) { near = km; best = s; }
    });
    return best;
  }
  function tf12LiveLoad(tcId) {
    if (!tcId) return Promise.resolve(null);
    if (tf12Live[tcId] !== undefined && (Date.now() - (tf12LiveAt[tcId] || 0)) < TF_LIVE_TTL_MS) {
      return Promise.resolve(tf12Live[tcId]);
    }
    if (tf12LiveLoading[tcId]) return tf12LiveLoading[tcId];
    tf12LiveLoading[tcId] = tf12Get("/api/history/v2/live")
      .then(function (live) {
        tf12LiveErr[tcId] = null;
        var s = tfLiveMatch((live && live.storms) || [], tcId);
        return s ? tf12EnsureRun({ id: s.forecast_id }) : null;
      }, function (e) { tf12Err = tf12LiveErr[tcId] = e; return null; })     // the service is down, which is not "no run"
      .then(function (run) {
        tf12Live[tcId] = run || null; tf12LiveAt[tcId] = Date.now(); delete tf12LiveLoading[tcId];
        return tf12Live[tcId];
      }, function () { delete tf12LiveLoading[tcId]; return null; });
    return tf12LiveLoading[tcId];
  }
  function tf12LiveAge(run, d) {
    var nowUTC = d && d.points && d.points[0] && d.points[0].valid && d.points[0].valid.UTC;
    return nowUTC ? (Date.parse(nowUTC) - Date.parse(run.issue_time_utc)) / 3600000 : 0;
  }
  // The 1.3 run for this storm if it is recent enough to stand for the issue on screen.
  function tfLive12For(tcId, d) {
    var run = tf12Live[tcId];
    if (!run) return null;
    var age = tf12LiveAge(run, d);
    return (isFinite(age) && age <= TF12_LIVE_MAX_AGE_H) ? run : null;
  }
  function tfPrecomputed12Fc(run, baseW) {
    var fc = { initial_lat: run.base_lat, initial_lon: run.base_lon, initial_vmax: baseW,
               points: [], trackSource: "trackformer12", tf12: run };
    for (var i = 0; i < run.lats.length; i++) {
      fc.points.push({ lead_hours: run.lead_hours[i], lat: run.lats[i], lon: run.lons[i],
        vmax: run.vmax_kt ? run.vmax_kt[i] : null, pres: run.pres_hpa[i], windFromPres: run.wind === "pp",
        w10: run.w10_kt ? run.w10_kt[i] : null, cat: run.cats ? run.cats[i] : null,
        rmw: null, radiiKm: null,          // 1.3 has no wind-radius output
        p10_lat: run.lats[i], p10_lon: run.lons[i], p90_lat: run.lats[i], p90_lon: run.lons[i] });
    }
    tf12Band(fc);
    return fc;
  }
  function tf12WindNote(run) {
    return !run.vmax_kt ? " No wind for this run, so the dots are grey and the hover gives pressure only."
      : " Wind and category are computed from the forecast central pressure (relations fitted to 1980–2019"
        + " best-track records); they are not forecast separately.";
  }
  function tf12BandNote(run) {
    if (tfIs14(run)) return " The shaded band is 1.4's mean track error at each lead, over the " + TF14_BENCH.starts
      + " forecasts of its test since July 2025 \u2014 how far off it typically is, not a spread of this run.";
    return tf12Bench ? " The shaded band is 1.3's published mean track error at each lead, over the "
      + Number(tf12Bench.starts || 567).toLocaleString() + " forecasts of its 2024–2026 benchmark — how far off it"
      + " typically is, not a spread of this run." : "";
  }
  function tf14Note(run) {
    return " It starts from the weather analyses up to the issue time and the storm's reported position and central"
      + " pressure; no forecast of another model is an input. It gives a position and a pressure every 24 h, and the"
      + " six-hour points between are filled in." + tf12WindNote(run) + " It has no wind-radius output, so no rings are drawn.";
  }
  // Plain text: aiSetStatus assigns to textContent.
  function tfPrecomputed12Status(run, storm, d) {
    var age = Math.round(tf12LiveAge(run, d));
    var when = age > 0 ? " (" + age + " h before the JMA analysis on screen; it runs every six hours)" : "";
    var members = run.members > 1 ? ", the mean of " + run.members + " input-perturbed members" : ", a single run";
    if (tfIs14(run)) return "🧪 " + storm + " — MODEL: TrackFormer 1.4, issued " + tf12Hhmm(run.issue_time_utc) + when + members + "."
      + tf14Note(run) + tf12BandNote(run) + " Read live from the Trackformer Weather Lab. Experimental, not an official forecast.";
    return "🧪 " + storm + " — MODEL: TrackFormer 1.3, issued " + tf12Hhmm(run.issue_time_utc) + when + members
      + ". The model is not given the storm's position or any forecast track: it forecasts the weather maps"
      + " from analyses up to the issue time, and the route follows the low it finds itself." + tf12WindNote(run)
      + " 1.3 has no wind-radius output, so no rings are drawn." + tf12BandNote(run)
      + " Read live from the Trackformer Weather Lab. Experimental, not an official forecast.";
  }
  function tfPrecomputedFc(pre, baseW) {
    var tf11 = pre.trackformer11 || {}, full = pre.intensity_source === "trackformer11";
    var pts = pre.lats.map(function (la, i) {
      return { lead_hours: pre.lead_hours[i], lat: la, lon: pre.lons[i],
        // Guarded like rmw/radiiKm below. A run can carry a track with no
        // intensity at all -- the writer sets intensity_source to null and omits
        // these arrays -- and reading vmax_kt[i] off that threw, killing the whole
        // overlay for a storm whose route was sitting right there. A missing
        // number is a dash; it is not a reason to draw nothing.
        vmax: pre.vmax_kt ? pre.vmax_kt[i] : null,
        pres: pre.pres_hpa ? pre.pres_hpa[i] : null,
        // RMW and the quadrant radii only exist when Trackformer1.1's structure head ran
        rmw: full && pre.rmw_km ? pre.rmw_km[i] : null,
        radiiKm: full && pre.radii_km ? pre.radii_km[i] : null,
        p10_lat: la, p10_lon: pre.lons[i], p90_lat: la, p90_lon: pre.lons[i] };
    });
    var fc = { initial_lat: pre.base_lat, initial_lon: pre.base_lon, initial_vmax: baseW,
               points: pts, trackSource: pre.track_source, tf11: tf11 };
    // Trackformer1.1 ships its own 90% member radius, so the live overlay gets a real cone
    // instead of none. Trackformer1.0-only runs still get none — see tfPrecomputedStatus.
    if (pre.track_source === "trackformer11" && tf11.cone_km) tfTf11Cone(fc, tf11);
    return fc;
  }
  // Name both models explicitly. The drawn path and the hovered numbers come
  // from different models, and saying so is the whole point.
  // Plain text only — aiSetStatus assigns to textContent, so tags and entities
  // would render literally.
  function tfPrecomputedStatus(pre, storm) {
    var tail = " No uncertainty cone or wind-radii rings on a server-computed run — that data isn't"
      + " produced there, so none is shown rather than faked. Experimental, not an official forecast.";
    if (pre.track_source === "trackformer11" && pre.trackformer11) {
      var v = pre.trackformer11, lag = v.analysis_lag_hours, full = pre.intensity_source === "trackformer11";
      var cone = v.member_count ? (" The cone is Trackformer1.1's own " + (v.cone_percentile || 90)
        + "% radius over " + v.member_count + " route members.") : "";
      // A storm younger than 24 h has no observed position at t-12/t-24, so those
      // snapshots are flagged unavailable rather than filled in. Say so.
      var partial = (v.history_available && v.history_available.indexOf(0) !== -1)
        ? " This storm is younger than 24 h, so the t-12/t-24 snapshots have no observed centre and are"
          + " flagged unavailable — the route runs on the current analysis alone rather than on invented history."
        : "";
      // Three states, not two. intensity_source names the model that produced the
      // wind and pressure; when it is null NOTHING did, and saying "falls back to
      // Trackformer1.0" there claims a second model ran when the arrays are simply
      // absent -- which is what the readout shows as dashes.
      var iSrc = pre.intensity_source;
      // A run can have wind and pressure but no wind FIELD: those are re-anchored to
      // the observed intensity downstream, while RMW and the radii need an observed
      // structure to take a residual from and are simply absent without one.
      // Three shapes, because the anchor arrives piecewise: JMA publishes the 50 kt
      // storm area and the 30 kt gale area, which anchor the radii, but never the
      // radius of maximum wind. Whatever has no observed footing is left out.
      var intensityNote =
          iSrc === "trackformer11" && pre.rmw_km && pre.radii_km
            ? " for everything here — track, wind, pressure, RMW and the 34/50/64 kt radii."
        : iSrc === "trackformer11" && pre.radii_km
            ? " for the track, wind, pressure and the 34/50/64 kt radii, the radii anchored on JMA's own"
              + " observed storm and gale areas. No RMW: JMA doesn't report one, so none is drawn."
        : iSrc === "trackformer11"
            ? " for the track, wind and pressure. No RMW or wind-radius forecast: those need the storm's"
              + " observed wind field as a starting point, and JMA publishes a wind area only once the"
              + " storm has one, so none is drawn rather than one that would be wrong."
        : iSrc === "trackformer10" ? " for the track; wind and pressure come from the historical Trackformer1.0"
                                     + " because Trackformer1.1's structure head couldn't run for this storm."
        : " for the track only. Its structure head could not run for this storm, so there is no wind,"
          + " pressure or wind-radius forecast here at all — those read as dashes rather than being"
          + " filled in from somewhere else.";
      return "🧪 " + storm + " — MODEL: Trackformer1.1" + intensityNote
        + " The route and the causal pressure state are integrated from the GFS "
        + v.analysis_cycle.replace("_", " ") + "Z analysis"
        + (lag != null ? " (" + lag + " h before this issuance)" : "")
        + " and earlier cycles only — every input was checked against the issue time before use, so no"
        + " forecast field, no official JMA/JTWC track and no post-issue observation reaches it."
        + cone + partial + " Experimental, not an official forecast.";
    }
    return "🧪 " + storm + " — MODEL: Trackformer1.0 for everything here — track, wind and pressure"
      + " — at full precision (10-seed fp32, computed server-side). Trackformer1.1 runs on storms younger"
      + " than 24 h too, so this only happens when no GFS analysis cycle is posted at all; when that clears,"
      + " Trackformer1.1 takes over again." + tail;
  }
  // Fresh only if it was computed from the exact same JMA analysis currently on
  // screen -- never show a precomputed forecast that's one issuance behind.
  function tfPrecomputedFresh(pre, d) {
    var nowUTC = d.points[0] && d.points[0].valid && d.points[0].valid.UTC;
    if (!pre || !nowUTC) return false;
    var preMs = Date.parse(pre.issue_time + ":00Z"), nowMs = Date.parse(nowUTC);
    return isFinite(preMs) && isFinite(nowMs) && Math.abs(preMs - nowMs) < 60000;
  }
  function aiRun(d) {
    var live = tfLivePts(d);
    if (!live) { aiSetStatus("No storm loaded to run the model on.", "err"); return; }
    aiLoading = true;
    var dataKey = jmaIssueKey(d);
    // Trackformer 1.2 only (user, 2026-10-29: showing 1.1 "should not happen"). Where 1.2 has no run recent
    // enough for the issue on screen, nothing is drawn and the status says why.
    Promise.all([tf12LiveLoad(d.tcId), tf12EnsureBench()])
      .then(function () {
        aiLoading = false;
        var pre12 = tfLive12For(d.tcId, d);
        if (pre12) {
          var fc12 = tfPrecomputed12Fc(pre12, d.points[0].windKt);
          fc12.storm = (d.name && d.name.en) || "storm";
          fc12.tcId = d.tcId; fc12.dataKey = dataKey;
          aiDrawForecast(fc12);
          aiSetStatus(tfPrecomputed12Status(pre12, fc12.storm, d), "on");
          return null;
        }
        var name = (d.name && d.name.en) || "This storm", stale12 = tf12Live[d.tcId];
        aiRemoveTraces();
        aiSetStatus("🧪 " + name + " — " + (stale12
            ? "TrackFormer's latest run is from " + tf12Hhmm(stale12.issue_time_utc) + ", too old for the issue on screen."
            : tf12LiveErr[d.tcId] ? "TrackFormer's data service did not answer ("
              + (tf12LiveErr[d.tcId].message || tf12LiveErr[d.tcId]) + ")."
            : "no TrackFormer run for it yet.")
          + " It runs every six hours upstream, and the next run picks it up. Nothing else is drawn in its place.", "err");
        return null;
      })
      .then(function () {})
      .catch(function (e) {
        aiLoading = false;
        aiSetStatus(((e && e.message) || e), "err");
      });
  }
  function aiToggle() {
    if (appMode !== "predict") return;
    if (aiTraceCount > 0) { aiRemoveTraces(); aiAutoSave(false); return; }   // toggle off, and remember it
    // A click during the fetch used to return in silence, which is the other way
    // this control could look broken. Say it is working.
    if (aiLoading) { aiSetStatus("Still running \u2014 the forecast will appear when it lands.", ""); return; }
    aiEnabled = true;   // keep it on across rebuilds, storm switches and play-end
    aiAutoSave(true);
    aiRun(els.typhoonSelect ? jmaCache[els.typhoonSelect.value] : null);
  }

  /* --- NAMES. typhoon-predict publishes Trackformer1.1 as its current model and
     the Trackformer1.0 family as historical; its model card exposes no v-numbers,
     and neither does anything here any more -- not the UI, not the JSON keys, not
     the file names. What the old internal labels mapped to:

       Trackformer1.1 -> Trackformer1.1  the current release. Server-side causal route plus
                              the structure head. The same model, not just the
                              same name: the 1.1 checkpoints upstream are
                              byte-identical to the v37/v62 weights this pipeline
                              already ran.
       Trackformer1.0 -> Trackformer1.0  a historical release; the field-free 5-seed int8
                              ensemble that runs in the browser. The release notes
                              give it no patch number, so none is invented here.

     Trackformer1.1 ships native PyTorch only -- there is no 1.1 ONNX export -- so
     the in-browser path stays on the 1.0 ensemble.

     --- Trackformer1.0 — powers BOTH the live overlay and the track-mode hindcast.
     A FIELD-FREE deployment of github.com/yu314-coder/typhoon-predict's Trackformer1.0, the best
     model in that project: it sees 48 h of the storm's own best-track history — motion,
     intensity, position — and nothing else. Trackformer1.0's full architecture (chain-of-thought
     steering-flow prediction, conditioned on a t-24h/t-12h/now temporal history of that
     flow) is designed around a real deep-layer-mean steering-wind field (850/500/200 hPa
     u/v), which is what gets it to 434.96 km — but that field can't be fetched live in a
     browser, so here it runs in the project's own documented "IBTrACS-only" mode: the
     steering input and its history are zero-filled with an explicit availability flag
     (never fabricated), exactly like a young storm's missing fields elsewhere in this
     model. Verified on the exact deployed artifacts (int8, 5-seed, batch=1, one window at
     a time): 530.69 km (WP+EP 2020+, all leads pooled) vs the field-free v10 it replaces
     at 549.30 km on the identical test set — an 18.6 km real, honest improvement even
     without the steering data Trackformer1.0 was designed around. Seed noise is ~4-7 km on this
     model, so a single seed cannot be trusted; ships as a genuine 5-of-10-seed ensemble
     (not a statistical proxy), each seed run separately and averaged, matching
     run_v23.py's own reference CLI.
     Same 54-dim triple-stream feature layout as v10 (kinematic/thermodynamic/environment;
     tfBuildFeat is unchanged) plus three always-zero inputs (slp, hist, have — the
     steering field, its 12h/24h history, and their availability flags) required by Trackformer1.0's
     forward pass but inert in this mode. Same curved-persistence-residual baseline and
     vpair=[v0,vp] (last two 6-h velocities) v10 already used. Outputs 20 six-hourly leads
     × 17 dims, first two per-step displacements cumulatively summed so long-horizon error
     doesn't compound. fp32 ONNX is bit-exact to PyTorch to 1e-5; ~15 MB int8 per seed (75
     MB total), lazily loaded. Conv2d layers (the now-inert steering CNN) are kept in fp32
     during quantization — onnxruntime-web has no ConvInteger — only the much larger
     Transformer MatMul layers are quantized. Radii/RMW: IBTrACS is nmile, our JSON km, so
     ÷1.852 in and ×1.852 out. */
  var TF_MODEL_URLS = [0, 1, 2, 3, 4].map(function (s) { return "model/trackformer10-seed" + s + ".int8.onnx"; });
  var TF_META_URL = "model/trackformer10-meta.json?v=20260820tf11m";
  // Probabilistic ensemble, computed from Trackformer1.0's OWN residuals (never reused from v10's):
  // a 40x40 Cholesky L of the model's own per-STEP forecast-error covariance (20 leads x 2
  // axes, <=2019 validation split) + a per-lead 90% cone radius. Sampling L·z gives
  // CROSS-LEAD-CORRELATED noise, so drawn routes are coherent (smooth) rather than jagged.
  // cover90 measured out-of-sample on the >=2020 test split: 0.865 (honestly reported, not
  // assumed 0.90 — v10's own cover90 was likewise an imperfect 0.777).
  var TF_ENS_URL = "model/trackformer10-ensemble.json?v=20260820tf11m";
  // Multi-initialisation CONSENSUS, also computed from Trackformer1.0's own <=2019-validation
  // residuals: at each valid time the members are forecasts from different init times, so
  // they carry different leads. Combine them min-variance, w = C^-1 1 / (1' C^-1 1) over
  // the lead x lead position-error covariance C, then run a constant-velocity Kalman + RTS
  // smoother so the track has physical momentum instead of jumping when the short-lead
  // membership rotates.
  var TF_CONS_URL = "model/trackformer10-consensus.json?v=20260820tf11m";
  // Global coastline points (Natural Earth 110m, ~5,100 points, 64 KB) for a
  // REAL dist2land feature (column 52). Previously this always fed the training
  // mean as an "unavailable" placeholder -- fine for a storm near its climatological
  // average distance from land, but confirmed WRONG by 4-5 standard deviations for
  // a storm sitting in open ocean far from any coast (Typhoon Dolphin, 2026-07-30):
  // that alone was most of why the browser's forecast pointed in nearly the
  // opposite direction from the reference implementation's.
  var TF_COASTLINE_URL = "model/coastline.json?v=20260820tf11m";
  // Published Trackformer1.1 hindcasts, keyed by IBTrACS storm id (scripts/build_trackformer11_hindcasts.py).
  // History mode uses Trackformer1.1 for the track ONLY where a real published run matches the
  // storm and initialisation on screen. Trackformer1.1 integrates a route from actual analysis
  // fields, which do not exist for most past storms -- NOMADS keeps ~9 days of GFS --
  // so everywhere else this stays on Trackformer1.0, which is field-free by design.
  var TF_TF11_HINDCAST_URL = "model/trackformer11-hindcasts.json?v=20260820tf11m";
  var TF_TF11_RUNS_BUST = "?v=20260820tf11m";
  var TF_NM = 1.852;                                    // km per nautical mile
  var TF_ENS_N = 40;                                    // ensemble routes to draw
  var TF_NSEED = 5;                                     // seeds actually shipped (of the 10 published)
  var tfRT = { sessions: null, meta: null, ens: null, cons: null, coastline: null, tf11: null };
  var hindcastTraceCount = 0;
  var hindcastLastSource = null;   // so the status follows the track between TrackFormer 1.3 and 1.1
  var hindcastLastRunId = null;    // and from one 1.3 run to the next
  var hindcastDrawnKey = null;     // what the overlay's traces hold now, to skip no-op redraws
  var consensusTraceCount = 0;
  // Overlay tags. Both overlays can be on at once (the consensus stays visible while the
  // hindcast animates), so traces are located by tag, never by position in els.map.data.
  var TF_HIND = "tf-hind", TF_CONS = "tf-cons", TF_CONS_ACT = "tf-cons-act";
  function tfTraceIdx(tag) {
    var out = [], data = (els.map && els.map.data) || [];
    for (var i = 0; i < data.length; i++) if (data[i].meta === tag) out.push(i);
    return out;
  }
  // Loads the 5 seed sessions ONE AT A TIME, not Promise.all: instantiating 5
  // ~15 MB WASM graphs concurrently spikes peak memory/CPU hard enough to stall
  // the tab on ordinary hardware. Sequential is slower wall-clock but far more
  // reliable — nothing here is latency-sensitive (it's a one-time model load).
  function tfLoadSeedsSequential(urls, i, out) {
    i = i || 0; out = out || [];
    if (i >= urls.length) return Promise.resolve(out);
    return window.ort.InferenceSession.create(urls[i]).then(function (s) {
      out.push(s);
      return tfLoadSeedsSequential(urls, i + 1, out);
    });
  }
  function tfEnsureModel() {
    if (tfRT.sessions) return Promise.resolve();
    return (window.ort ? Promise.resolve() : aiLoadScript(ORT_URL)).then(function () {
      try { window.ort.env.wasm.wasmPaths = ORT_WASM; } catch (e) {}
      return Promise.all([
        fetch(TF_META_URL).then(function (r) { return r.json(); }),
        tfLoadSeedsSequential(TF_MODEL_URLS),
        fetch(TF_ENS_URL).then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; }),
        fetch(TF_CONS_URL).then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; }),
        fetch(TF_COASTLINE_URL).then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; }),
        tfEnsureTf11()
      ]);
    }).then(function (r) { tfRT.meta = r[0]; tfRT.sessions = r[1]; tfRT.ens = r[2]; tfRT.cons = r[3]; tfRT.coastline = r[4]; tfRT.tf11 = r[5]; });
  }
  // Deterministic seeded standard-normals (mulberry32 + Box–Muller) so ensemble
  // routes stay stable across follow-the-playhead redraws (no flicker), yet morph
  // smoothly as the forecast changes.
  function tfRng(seed) {
    return function () {
      seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
      var t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function tfNormals(n, seed) {
    var r = tfRng(seed), out = new Float64Array(n);
    for (var i = 0; i < n; i += 2) {
      var m = Math.sqrt(-2 * Math.log(Math.max(1e-12, r()))), a = 6.283185307179586 * r();
      out[i] = m * Math.cos(a); if (i + 1 < n) out[i + 1] = m * Math.sin(a);
    }
    return out;
  }
  // Sample TF_ENS_N coherent routes from L: eps = L·z (correlated per-step motion
  // error, km), added to the deterministic per-step motion, then cumulatively
  // walked into lat/lon exactly as tfRunModel does. Returns one null-separated
  // {lat,lon} pair for a single Plotly trace (keeps the fixed trace layout intact).
  function tfSpaghetti(fc) {
    var ens = tfRT.ens; if (!ens || !ens.L || !fc.motion) return { lat: [], lon: [] };
    var L = ens.L, mot = fc.motion, la0 = fc.initial_lat, lo0 = fc.initial_lon, lat = [], lon = [];
    for (var m = 0; m < TF_ENS_N; m++) {
      var z = tfNormals(40, 1013 + m * 9161), la = la0, lo = lo0;
      for (var k = 0; k < 20; k++) {
        var eE = 0, eN = 0, rE = (2 * k) * 40, rN = (2 * k + 1) * 40;   // rows of L for this lead's E,N
        for (var j = 0; j <= 2 * k + 1; j++) { if (j <= 2 * k) eE += L[rE + j] * z[j]; eN += L[rN + j] * z[j]; }
        var e = mot[k][0] + eE, n = mot[k][1] + eN;
        var la2 = la + n / 111.2, lo2 = lo + e / (111.2 * Math.cos((la + la2) / 2 * Math.PI / 180));
        lat.push(la2); lon.push(lo2); la = la2; lo = lo2;
      }
      lat.push(null); lon.push(null);   // break between routes
    }
    return { lat: lat, lon: lon };
  }
  // Reproduces run_v23.py's build_window doy EXACTLY, including a real quirk in
  // it: `(np.datetime64(t) - np.datetime64(year+"-01-01")).astype(int)` is
  // computed in MINUTES, not days -- numpy infers that unit from the
  // minute-precision ISO strings the reference CLI's --track JSON uses. That
  // reads like a bug from the variable name, but the model was TRAINED against
  // this exact (deterministic, if oddly-scaled) formula, so it has to be
  // reproduced bit-for-bit here, not "corrected" to real day-of-year. Confirmed
  // by a direct column-by-column diff against build_window's own output on a
  // real storm (Typhoon Dolphin, 2026-07-30): using true day-of-year here was
  // one of two bugs that sent the browser's forecast in nearly the opposite
  // direction from the reference implementation's.
  function tfDoyMinutes(t) {
    var m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(t || "");
    if (!m) return 210 * 1440 + 1;   // fallback: ~day 210 (curve's roughly flat there anyway)
    var thisMs = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
    var yearStartMs = Date.UTC(+m[1], 0, 1, 0, 0);
    return Math.round((thisMs - yearStartMs) / 60000) + 1;
  }
  function tfMonth(t) {   // 1..12, for v9's climatological SST proxy
    var m = /^\d{4}-(\d{2})/.exec(t || "");
    return m ? +m[1] : 8;
  }
  function tfMotionKm(la0, lo0, la1, lo1) {   // storm-relative motion, east/north km
    var dlat = la1 - la0, dlon = aiPmod(lo1 - lo0 + 180, 360) - 180;
    return [dlon * 111.2 * Math.cos((la0 + la1) / 2 * Math.PI / 180), dlat * 111.2];
  }
  // Real dist2land (column 52): nearest-point distance to a global coastline
  // (Natural Earth 110m, ~5,100 points, preloaded into tfRT.coastline by
  // tfEnsureModel). Longitude difference is dateline-wrapped the same way
  // tfMotionKm is. Returns null if the coastline data hasn't loaded yet --
  // callers fall back to the training mean (the existing "unavailable" convention),
  // never a fabricated distance.
  function tfDist2Land(la, lo) {
    var cl = tfRT.coastline;
    if (!cl || !cl.lat || !cl.lat.length) return null;
    var cosLa = Math.cos(la * Math.PI / 180), best = Infinity;
    for (var i = 0; i < cl.lat.length; i++) {
      var dlat = cl.lat[i] - la, dlon = aiPmod(cl.lon[i] - lo + 180, 360) - 180;
      var dE = dlon * 111.2 * cosLa, dN = dlat * 111.2, d2 = dE * dE + dN * dN;
      if (d2 < best) best = d2;
    }
    return Math.sqrt(best);
  }
  function tfNearestIdx(pts, targetH) {       // nearest fix within 1.5 h (build_track_only.py's TOL)
    var best = -1, bd = 1.5 + 1e-9;
    for (var i = 0; i < pts.length; i++) { var d = Math.abs(pts[i].h - targetH); if (d < bd) { bd = d; best = i; } }
    return best;
  }
  function tfRadiiNm(p, key) {                 // km quadrants -> nm, order [ne,se,sw,nw]
    var a = p[key]; if (!a) return [NaN, NaN, NaN, NaN];
    var o = []; for (var q = 0; q < 4; q++) { var v = a[q]; o.push(v != null && isFinite(v) ? v / TF_NM : NaN); }
    return o;
  }
  // Build the normalized [9,48] track-history tensor + current velocity v0, exactly
  // as build_track_v2.py does (TrackFormer's protected dual-stream input). The
  // first 40 features match build_track_only.py; 40:48 are motion-dynamics (step
  // heading sin/cos, speed, turn/recurvature, Δvmax, Δpressure, 2 validity flags).
  function tfBuildFeat(pts, baseHour) {
    var meta = tfRT.meta, mean = meta.track_mean, std = meta.track_std, D = meta.feat_dim || 48;
    pts = pts.filter(function (p) { return p.la != null && p.lo != null; });
    var bi = tfNearestIdx(pts, baseHour);
    if (bi < 0) return { ok: false };
    // NOT a bug fix: dividing minutes-since-Jan-1 by 365.25 (not 365.25*1440) is
    // exactly what build_window does -- see tfDoyMinutes's comment. Replicated
    // as-is because that's what the checkpoints were trained against.
    var base = pts[bi], phase = 2 * Math.PI * tfDoyMinutes(base.t) / 365.25, sp = Math.sin(phase), cp = Math.cos(phase);
    var hidx = []; for (var i = 8; i >= 0; i--) hidx.push(tfNearestIdx(pts, base.h - 6 * i));   // -48 h..0
    if (hidx.indexOf(-1) >= 0) return { ok: false, base: base };
    var feat = new Float32Array(9 * D), prev = -1, prevDir = null, v0 = [0, 0], vp = [0, 0];
    for (var k = 0; k < 9; k++) {
      var p = pts[hidx[k]], off = k * D, raw = new Array(D); for (var z = 0; z < D; z++) raw[z] = 0;
      var en = tfMotionKm(base.la, base.lo, p.la, p.lo); raw[0] = en[0]; raw[1] = en[1];
      var se = 0, sn = 0;
      if (prev >= 0) { var s2 = tfMotionKm(pts[prev].la, pts[prev].lo, p.la, p.lo); se = s2[0]; sn = s2[1]; }
      raw[2] = se; raw[3] = sn;
      var vals = [p.w, p.p, NaN, (p.rm != null ? p.rm / TF_NM : NaN)];   // vmax, pressure, gust(absent), rmw (km->nm)
      for (var j = 0; j < 4; j++) raw[4 + j] = (vals[j] != null && isFinite(vals[j])) ? vals[j] : 0;
      var rad = tfRadiiNm(p, "r3").concat(tfRadiiNm(p, "r5"), tfRadiiNm(p, "r6"));
      for (var jr = 0; jr < 12; jr++) raw[8 + jr] = isFinite(rad[jr]) ? rad[jr] : 0;
      raw[20] = 0; raw[21] = sp; raw[22] = cp; raw[23] = base.h - p.h;
      var fields = vals.concat(rad);
      for (var jf = 0; jf < 4; jf++) raw[24 + jf] = (fields[jf] != null && isFinite(fields[jf])) ? 1 : 0;
      for (var jg = 0; jg < 12; jg++) raw[28 + jg] = isFinite(fields[4 + jg]) ? 1 : 0;
      // motion dynamics (40:48)
      var speed = Math.hypot(se, sn), hsin = 0, hcos = 0;
      if (speed > 1e-3 && prev >= 0) { hsin = se / speed; hcos = sn / speed; }
      raw[40] = hsin; raw[41] = hcos; raw[42] = speed;
      raw[43] = (prevDir && (hsin || hcos) && (prevDir[0] || prevDir[1])) ? (prevDir[0] * hcos - prevDir[1] * hsin) : 0;
      if (prev >= 0) {
        var pv = pts[prev], dvok = (pv.w != null && isFinite(pv.w) && p.w != null && isFinite(p.w));
        var dpok = (pv.p != null && isFinite(pv.p) && p.p != null && isFinite(p.p));
        raw[44] = dvok ? (p.w - pv.w) : 0; raw[45] = dpok ? (p.p - pv.p) : 0;
        raw[46] = dvok ? 1 : 0; raw[47] = dpok ? 1 : 0;
      }
      // environment stream (48:53) — v9's third encoder, all IBTrACS-derivable. Mirrors
      // build_track_v9.py exactly: absolute position (Coriolis/recurvature), plus a
      // lat+month climatological SST proxy. dist2land is real (tfDist2Land, a global
      // coastline lookup) when the coastline data has loaded; falls back to the
      // training mean — which normalises to 0, the existing "unavailable" convention —
      // only if it hasn't. The mean was confirmed WRONG by 4-5 std devs for a storm
      // far from any coast (Dolphin, 2026-07-30), not just a small approximation.
      if (D > 48) {
        var mo = tfMonth(p.t), decl = 23.44 * Math.sin(2 * Math.PI * (mo - 3) / 12);
        var thermal = 0.5 * decl;                                   // thermal-equator shift
        raw[48] = p.la;
        raw[49] = Math.abs(p.la);
        raw[50] = Math.sin(p.lo * Math.PI / 180);
        raw[51] = Math.cos(p.lo * Math.PI / 180);
        var d2l = tfDist2Land(p.la, p.lo);
        raw[52] = (d2l != null && isFinite(d2l)) ? d2l : mean[52];
        raw[53] = Math.max(0, Math.min(31, 30 - 0.30 * Math.pow(Math.abs(p.la - thermal), 1.4)));
      }
      if (hsin || hcos) prevDir = [hsin, hcos];
      if (k === 7) vp = [se, sn];   // previous 6 h velocity — the curved baseline needs the TURN
      if (k === 8) v0 = [se, sn];   // current velocity (raw km/6h) for the persistence-residual head
      for (var c = 0; c < D; c++) { var vv = (raw[c] - mean[c]) / std[c]; feat[off + c] = isFinite(vv) ? vv : 0; }
      prev = hidx[k];
    }
    // vpair = [v0_east, v0_north, vp_east, vp_north]: two velocities let the model
    // extrapolate the current turn rate instead of a straight persistence line.
    // Same convention v10 used and Trackformer1.0 (which inherits the same curved-persistence
    // baseline internally) still needs.
    return { ok: true, feat: feat, base: base, v0: v0, vpair: [v0[0], v0[1], vp[0], vp[1]] };
  }
  // Runs `feed` through each session ONE AT A TIME (see the call site for why
  // concurrent .run() calls across sessions are unsafe here).
  function tfRunSeedsSequential(sessions, feed, i, out) {
    if (i >= sessions.length) return Promise.resolve(out);
    return sessions[i].run(feed).then(function (res) {
      out.push(res);
      return tfRunSeedsSequential(sessions, feed, i + 1, out);
    });
  }
  // Trackformer1.0's ONNX export decomposes torch.atan2 into a formula with a genuine 0/0 at
  // EXACTLY (0,0) (confirmed: PyTorch's native atan2 has no such issue, and a 1e-6
  // nudge reproduces the true-zero PyTorch output exactly) -- 6 of 3,763 real
  // held-out windows hit this (a storm with zero net displacement over one 6h
  // step: genesis/stationary edge cases). Pure numerical safety, not a physics
  // change; harmless no-op for any vector that isn't exactly zero.
  function tfClampVpair(vp) {
    var out = vp.slice();
    for (var c = 0; c <= 2; c += 2) {
      if (Math.abs(out[c]) < 1e-9 && Math.abs(out[c + 1]) < 1e-9) out[c] = 1e-6;
    }
    return out;
  }
  function tfRunModel(pts, baseHour) {
    var built = tfBuildFeat(pts, baseHour);
    if (!built.ok) return Promise.reject(new Error(built.base
      ? "Need about two days of 6-hourly track before this point — scrub a bit later."
      : "No usable track history at this point."));
    var meta = tfRT.meta, TS = meta.target_scale, leads = meta.lead_hours, O = meta.out_dim, D = meta.feat_dim || 48;
    // Trackformer1.0's forward pass takes three more inputs than v10's did -- the steering
    // field, its 12h/24h history, and their availability flags -- all always
    // zero here (see the runtime doc-comment above: no live atmospheric fetch in
    // a browser, so this runs in the project's own "IBTrACS-only" mode).
    var feed = {
      track: new window.ort.Tensor("float32", built.feat, [1, 9, D]),
      vpair: new window.ort.Tensor("float32", new Float32Array(tfClampVpair(built.vpair)), [1, 4]),
      slp: new window.ort.Tensor("float32", new Float32Array(4 * 17 * 17), [1, 4, 17, 17]),
      hist: new window.ort.Tensor("float32", new Float32Array(8 * 17 * 17), [1, 8, 17, 17]),
      have: new window.ort.Tensor("float32", new Float32Array(2), [1, 2])
    };
    // Genuine 5-seed ensemble (not a statistical proxy): every seed sees the
    // identical input and is run separately, matching run_v23.py's own reference
    // CLI (motion = mean of the seeds' raw state output, THEN de-normalised).
    // Sequential, NOT Promise.all: onnxruntime-web's WASM backend hangs the tab
    // when multiple sessions' .run() calls overlap (confirmed directly — 5
    // concurrent runs never returns, 5 sequential runs take ~180ms total). Each
    // run is already ~30ms, so sequential costs nothing perceptible here.
    return tfRunSeedsSequential(tfRT.sessions, feed, 0, []).then(function (results) {
      var state = new Float64Array(leads.length * O);
      results.forEach(function (res) {
        var s = (res.state || res[Object.keys(res)[0]]).data;
        for (var k = 0; k < state.length; k++) state[k] += s[k] / TF_NSEED;
      });
      var base = built.base, la = base.la, lo = base.lo, points = [], motion = [];
      for (var i = 0; i < leads.length; i++) {
        var o = i * O, e = state[o] * TS[0], n = state[o + 1] * TS[1];
        motion.push([e, n]);                                       // per-step motion (km) for the ensemble
        var la2 = la + n / 111.2, lo2 = lo + e / (111.2 * Math.cos((la + la2) / 2 * Math.PI / 180));
        var radiiKm = []; for (var q = 0; q < 12; q++) radiiKm.push(Math.max(0, state[o + 5 + q]) * TS[5 + q] * TF_NM);
        points.push({ lead_hours: leads[i], lat: la2, lon: lo2,
          vmax: Math.max(0, state[o + 2] * TS[2]), pres: state[o + 3] * TS[3], rmw: Math.max(0, state[o + 4] * TS[4]) * TF_NM,
          radiiKm: radiiKm });
        la = la2; lo = lo2;
      }
      // Uncertainty cone. Half-width per lead is the ensemble's data-driven 90%
      // position radius (from Trackformer1.0's own forecast-error covariance, cone_km), laid
      // PERPENDICULAR to the local heading. Falls back to a climatological growth
      // (~3.3 km/h) if the ensemble artifact didn't load. (The model's raw log-scale
      // head is miscalibrated — it saturates and blew the cone to ~40,000 km — so
      // the covariance-derived cone replaces it.)
      var coneKm = (tfRT.ens && tfRT.ens.cone_km) ? tfRT.ens.cone_km : null;
      var prevLat = base.la, prevLon = base.lo;
      for (var k = 0; k < points.length; k++) {
        var p = points[k];
        var cosk = Math.cos(p.lat * Math.PI / 180) || 1e-6;
        var dxE = (aiPmod(p.lon - prevLon + 180, 360) - 180) * cosk, dyN = p.lat - prevLat;
        var mag = Math.hypot(dxE, dyN) || 1e-6, pE = -dyN / mag, pN = dxE / mag;   // unit perpendicular
        var hwDeg = (coneKm ? coneKm[k] : 3.3 * p.lead_hours) / 111.2;              // half-width km -> deg
        var offLat = pN * hwDeg, offLon = (pE * hwDeg) / cosk;
        p.p90_lat = p.lat + offLat; p.p90_lon = p.lon + offLon;   // right edge
        p.p10_lat = p.lat - offLat; p.p10_lon = p.lon - offLon;   // left edge
        prevLat = p.lat; prevLon = p.lon;
      }
      return { initial_lat: base.la, initial_lon: base.lo, initial_vmax: base.w, points: points, motion: motion };
    });
  }
  // The model predicts vmax (1-min); classify it in whichever standard is active so
  // the AI dots read the same intensity scale (TD/TS/C1–C5, or CWA 輕/中/強) as the
  // real track. Taiwan uses the converted-1-min fallback (no predicted 10-min wind).
  function tfCat(vmax) {
    if (vmax == null || !isFinite(vmax)) return ["Tropical Depression", "rgb(150,190,215)"];
    var c = (standard === "taiwan") ? taiwanCat(vmax) : atlanticCat(vmax);
    return [c[0] || "Tropical Depression", c[1] || "rgb(150,190,215)"];
  }
  function tfCatColors(fc) {   // per-marker color array: init + each lead, by predicted category
    var cols = [tfCat(fc.initial_vmax)[1]];
    // No forecast wind is no category -- grey, not the depression blue tfCat
    // would paint it, which would claim an intensity the run never gave.
    (fc.points || []).forEach(function (p) {
      cols.push(p.vmax == null || !isFinite(p.vmax) ? "rgba(170,178,196,0.9)" : tfPtCat(p)[1]);
    });
    return cols;
  }
  // Faint 34-kt wind-field polygons at a few leads, from the model's radii output
  // — shows the storm's forecast SIZE, not just its path. Skips implausible values.
  function tfRadiiTraces(pts) {
    var traces = [], want = { 24: 1, 72: 1, 120: 1 };
    pts.forEach(function (p) {
      if (!want[p.lead_hours] || !p.radiiKm) return;
      var r34 = p.radiiKm.slice(0, 4), avg = avgRadius(r34);
      if (!(avg > 15 && avg < 700)) return;
      var poly = radiusPolygon(p.lat, p.lon, r34);
      if (!poly) return;
      traces.push({ type: "scattergeo", mode: "lines", lat: poly.lat, lon: poly.lon,
        fill: "toself", fillcolor: "rgba(52,211,153,0.05)", line: { color: "rgba(52,211,153,0.28)", width: 1 },
        hoverinfo: "text", text: "AI +" + p.lead_hours + " h · predicted 34 kt wind radius ~" + Math.round(avg) + " km", showlegend: false });
    });
    return traces;
  }
  // Hover text carrying the model's full predicted state at a lead: category, wind,
  // pressure, RMW, and the 34/50/64-kt wind radii.
  function tfHover(p, model) {
    var who = model || "AI";
    var r34 = p.radiiKm ? avgRadius(p.radiiKm.slice(0, 4)) : null,
        r50 = p.radiiKm ? avgRadius(p.radiiKm.slice(4, 8)) : null,
        r64 = p.radiiKm ? avgRadius(p.radiiKm.slice(8, 12)) : null;
    var rads = [];
    if (r34 > 1) rads.push("R34 ~" + Math.round(r34));
    if (r50 > 1) rads.push("R50 ~" + Math.round(r50));
    if (r64 > 1) rads.push("R64 ~" + Math.round(r64));
    // A run can carry a route with no intensity. Math.round(null) is 0, so the
    // hover used to read "0 kt · 0 mb" and tfCat called it a Tropical Depression
    // -- three numbers invented from an absent field. Say the position, say the
    // intensity is missing, and leave it at that.
    var known = p.vmax != null && isFinite(p.vmax);
    // TrackFormer 1.3 always forecasts central pressure; a file from before the Lab added the
    // pressure-derived wind has none. Pressure alone is still a real forecast; say which half is there.
    if (!known && p.pres != null && isFinite(p.pres)) {
      return "<b>" + Math.round(p.pres) + " mb</b><br>" + who + " +" + p.lead_hours + " h · " + fmtLatLon(p.lat, p.lon)
        + "<br>no wind for this run — pressure and track only";
    }
    if (!known) {
      return "<b>Intensity not available</b><br>" + who + " +" + p.lead_hours + " h · " + fmtLatLon(p.lat, p.lon)
        + "<br>route only — the intensity head did not run for this storm";
    }
    return "<b>" + tfPtCat(p)[0] + "</b><br>" + who + " +" + p.lead_hours + " h · " + fmtLatLon(p.lat, p.lon)
      + "<br>" + Math.round(p.vmax) + " kt" + (p.windFromPres ? " 1-min" + (p.w10 != null ? " · " + Math.round(p.w10) + " kt 10-min" : "") : "")
      + " · " + (p.pres != null && isFinite(p.pres) ? Math.round(p.pres) + " mb" : "pressure n/a")
      + (p.rmw ? " · RMW " + Math.round(p.rmw) + " km" : "")
      + (p.windFromPres ? "<br>wind and category computed from the forecast pressure" : "")
      + (rads.length ? "<br>wind radii: " + rads.join(" · ") + " km" : "");
  }
  function aiSetHindcastStatus(msg, cls) {
    if (!els.hindcastStatus) return;
    els.hindcastStatus.textContent = msg || "";
    els.hindcastStatus.className = "tt-ai-status" + (cls ? " tt-ai-status--" + cls : "");
    // This line sits at the very bottom of a page twice the height of the
    // viewport, so a storm with no hindcast used to answer the button press
    // with an explanation nobody could see -- the click read as doing nothing
    // at all. Bring it into view whenever it has something to say.
    if (msg) {
      try {
        var r = els.hindcastStatus.getBoundingClientRect();
        if (r.bottom > window.innerHeight - 4 || r.top < 0) {
          // Not smooth: a smooth scroll is dropped outright under
          // prefers-reduced-motion and in a backgrounded tab, which is how this
          // silently kept doing nothing. Land on it.
          els.hindcastStatus.scrollIntoView({ block: "center" });
        }
      } catch (e) { /* older browsers: the message is still set, just not scrolled */ }
    }
  }
  // Say up front whether this storm has a published run, instead of letting the
  // button promise a model and then explain in a line at the foot of the page.
  // The index is 47 KB and already fetched for the overlay, so this costs
  // nothing; before it arrives the button keeps its neutral label.
  var HINDCAST_LABEL = "🧪 Run my AI model (TrackFormer)";      // with the version once the storm's list is here
  var HINDCAST_LABEL_11 = "🧪 Run my AI model (Trackformer 1.1)";
  var hindcastOffLabel = null;      // what the button says when the overlay is off, for this storm
  // While the overlay is up, the button and the badge name the model actually drawn.
  function hindcastShowModel(fc) {
    var info = tfModelInfo(fc);
    if (els.hindcastBtn && info) els.hindcastBtn.textContent = "🧪 Hide the AI model (" + info.name + ")";
    setModelChip("track", fc);
    chartSetModel(fc);
  }
  function aiMarkHindcastAvailability() {
    var b = els.hindcastBtn;
    if (!b) return;
    var sid = currentSid;
    // One small request: the storm's 1.3 issue list (~5 KB), plus, for a pre-1996 storm
    // only, the 1.1 index, so the label can say which model will answer.
    var old = tfOldStorm();
    Promise.all([tf12EnsureIssues(sid), old ? tfEnsureTf11() : null]).then(function (r) {
      if (!b || sid !== currentSid) return;          // storm changed while loading
      var i12 = r[0], h11 = old && r[1] && r[1].hindcasts && r[1].hindcasts[sid];
      // And the one 1.3 forecast under the playhead (~4 KB), once the page is idle:
      // the Lab can take seconds to answer a first request, and this way the button
      // usually finds it here. Only that one; the rest wait for the button.
      if (i12) setTimeout(function () {
        if (sid !== currentSid || hindcastTraceCount > 0) return;
        var pick = tfHindPick(Number(els.slider.value));
        if (pick && pick.src === "trackformer12") tf12EnsureRun(pick);
      }, 1500);
      var span11 = h11 ? "Trackformer1.1 runs " + String(h11.first_issue_utc).slice(0, 10) + " to "
        + String(h11.last_issue_utc).slice(0, 10) + " (" + h11.runs + " initialisations)" : "";
      b.classList.toggle("tt-ai-btn--none", !i12 && !h11);
      var label = i12 ? HINDCAST_LABEL.replace("TrackFormer", tfName(i12[0])) : (h11 ? HINDCAST_LABEL_11 : HINDCAST_LABEL + " — no run yet");
      hindcastOffLabel = label;
      if (i12) {
        if (hindcastTraceCount === 0) b.textContent = label;
        b.title = tfName(i12[0]) + " runs " + String(i12[0].issue_time_utc).slice(0, 10) + " to "
          + String(i12[i12.length - 1].issue_time_utc).slice(0, 10) + " (" + i12.length + " initialisations)"
          + (h11 ? "; " + span11 + " fill in where it has none (before 1996 only)" : "");
      } else if (h11) {
        if (hindcastTraceCount === 0) b.textContent = label;
        b.title = (tf12Err ? "TrackFormer's data service did not answer. " : "No TrackFormer run for this storm. ")
          + span11;
      } else {
        if (hindcastTraceCount === 0) b.textContent = label;
        b.title = (tf12Err ? "TrackFormer's data service did not answer." : "No TrackFormer run for this storm yet.")
          + " Click for the detail.";
      }
    });
  }

  function aiClearHindcast() {
    var idx = tfTraceIdx(TF_HIND);
    if (idx.length) Plotly.deleteTraces(els.map, idx);
    hindcastTraceCount = 0; hindcastDrawnKey = null;
    hindHoverPending = null; clearTimeout(hindHoverTimer);
    setHind(null);
    chartSetModel(null);
    if (els.hindcastBtn) {
      els.hindcastBtn.setAttribute("aria-pressed", "false"); els.hindcastBtn.classList.remove("is-on");
      els.hindcastBtn.textContent = hindcastOffLabel || HINDCAST_LABEL;
    }
    setModelChip("track", null);
    aiSetHindcastStatus("");
  }
  var hindcastFollowRun = false, hindcastFollowTs = 0;
  var ACT_HOVER = "actual track (what really happened)";
  // Shared trace data for the overlay — used by both the initial draw and the
  // in-place restyle that lets it follow the playhead. Fixed layout: cone, three
  // 34-kt rings (+24/+72/+120 h, empty if implausible), actual track, mean track.
  function tfHindcastData(fc, initHour) {
    var pts = fc.points || [], rev = pts.slice().reverse();
    var mName = tfModelInfo(fc).name;
    var meanLat = [fc.initial_lat], meanLon = [fc.initial_lon], meanTxt = [mName + " · start · " + fmtLatLon(fc.initial_lat, fc.initial_lon)];
    pts.forEach(function (p) { meanLat.push(p.lat); meanLon.push(p.lon); meanTxt.push(tfHover(p, mName)); });
    // The cone is whichever model produced this forecast: Trackformer1.0's error covariance,
    // or Trackformer1.1's own 90% member radius. Both are laid perpendicular the same way.
    var coneLat = [fc.initial_lat].concat(pts.map(function (p) { return p.p90_lat; })).concat(rev.map(function (p) { return p.p10_lat; }));
    var coneLon = [fc.initial_lon].concat(pts.map(function (p) { return p.p90_lon; })).concat(rev.map(function (p) { return p.p10_lon; }));
    // What really happened after the forecast's own start. Cut at the playhead
    // instead, it changed every few storm-hours of play and redrew the whole map.
    var from = fc.initHour != null ? fc.initHour : initHour;
    var actLat = [fc.initial_lat], actLon = [fc.initial_lon];
    currentStorm.pts.forEach(function (p) { if (p.h > from + 0.01 && p.la != null) { actLat.push(p.la); actLon.push(p.lo); } });
    var rings = [24, 72, 120].map(function (L) {
      var p = null, i; for (i = 0; i < pts.length; i++) if (pts[i].lead_hours === L) { p = pts[i]; break; }
      if (p && p.radiiKm) {
        var r34 = p.radiiKm.slice(0, 4), avg = avgRadius(r34);
        if (avg > 15 && avg < 700) { var poly = radiusPolygon(p.lat, p.lon, r34);
          if (poly) return { lat: poly.lat, lon: poly.lon, text: "AI +" + L + " h · predicted 34 kt wind radius ~" + Math.round(avg) + " km" }; }
      }
      return { lat: [], lon: [], text: "" };
    });
    return { coneLat: coneLat, coneLon: coneLon, rings: rings, actLat: actLat, actLon: actLon,
      meanLat: meanLat, meanLon: meanLon, meanTxt: meanTxt, meanColors: tfCatColors(fc) };
  }
  // Real UTC time of the storm's own clock at a scrub position.
  function tfStormTimeAt(hour) {
    var pts = (currentStorm && currentStorm.pts) || [], best = null, bd = Infinity;
    for (var i = 0; i < pts.length; i++) {
      var d = Math.abs(pts[i].h - hour);
      if (d < bd) { bd = d; best = pts[i]; }
    }
    if (!best || !best.t) return null;
    var t = best.t;
    if (!/[Zz]$|[+\-]\d\d:?\d\d$/.test(t)) t += "Z";
    var ms = Date.parse(t);
    return isFinite(ms) ? ms : null;
  }
  // The scrub hour whose storm time is closest to a run's issue time -- the
  // inverse of tfStormTimeAt, used to walk the scrubber onto a run.
  function tfHourForRun(run) {
    var pts = (currentStorm && currentStorm.pts) || [];
    var want = Date.parse(run && run.issue_time_utc);
    if (!isFinite(want) || !pts.length) return null;
    var best = null, bd = Infinity;
    for (var i = 0; i < pts.length; i++) {
      var t = pts[i].t;
      if (!t) continue;
      if (!/[Zz]$|[+\-]\d\d:?\d\d$/.test(t)) t += "Z";
      var d = Math.abs(Date.parse(t) - want);
      if (d < bd) { bd = d; best = pts[i]; }
    }
    return best ? best.h : null;
  }

  // The hindcast table is 47 KB against the model's 75 MB, so fetch it on its
  // own. Where a published Trackformer1.1 run covers the initialisation it carries the
  // whole state, and the in-browser model never has to be downloaded at all.
  var tfTf11Loading = null;
  function tfEnsureTf11() {
    if (tfRT.tf11) return Promise.resolve(tfRT.tf11);
    if (tfTf11Loading) return tfTf11Loading;
    tfTf11Loading = fetch(TF_TF11_HINDCAST_URL)
      .then(function (r) { return r.ok ? r.json() : null; })
      .catch(function () { return null; })
      .then(function (j) { tfRT.tf11 = j || { hindcasts: {} }; return tfRT.tf11; });
    return tfTf11Loading;
  }
  // The index is a few hundred bytes per storm; the runs themselves are ~700 KB
  // for a 20-day storm, so a storm's file is only fetched once you open it.
  var tfTf11Runs = {}, tfTf11RunsLoading = {};
  function tfEnsureTf11Runs(sid) {
    if (!sid) return Promise.resolve(null);
    if (tfTf11Runs[sid] !== undefined) return Promise.resolve(tfTf11Runs[sid]);
    if (tfTf11RunsLoading[sid]) return tfTf11RunsLoading[sid];
    tfTf11RunsLoading[sid] = tfEnsureTf11().then(function (idx) {
      var entry = idx && idx.hindcasts && idx.hindcasts[sid];
      if (!entry || !entry.file) { tfTf11Runs[sid] = null; return null; }
      return fetch("model/" + entry.file + TF_TF11_RUNS_BUST)
        .then(function (r) { return r.ok ? r.json() : null; })
        .catch(function () { return null; })
        .then(function (j) {
          var runs = (j && j.runs) || null;
          if (runs) runs.forEach(function (run) { run.src = "trackformer11"; });
          tfTf11Runs[sid] = runs; return runs;
        });
    });
    return tfTf11RunsLoading[sid];
  }
  // ---- history: TrackFormer 1.3 first, Trackformer1.1 where 1.3 has no run ---------
  // 1.3's issues come from the Weather Lab per storm (see the client above); 1.1's
  // runs are this site's own published files. A 1.3 issue is only metadata until
  // its forecast is fetched, so picking a run and drawing it are separate steps.
  // What turning the overlay on has to wait for: the storm's 1.3 issue list, and
  // Trackformer1.1's runs only where 1.3 has nothing at the playhead (they are its
  // fallback, ~700 KB for a long storm). The published benchmark, which only widens
  // the band, and 1.1 where it is not needed arrive behind the first drawing and
  // redraw it then. Waiting on all three made the first drawing take 8 s.
  function tfEnsureHindRuns(sid, initHour) {
    function redraw() { if (sid === currentSid && hindcastTraceCount > 0) hindcastFollowTick(true); }
    tf12EnsureBench().then(redraw);
    return tf12EnsureIssues(sid).then(function () {
      if (!tfOldStorm()) return null;                      // 1.1 is fetched for a pre-1996 storm only
      var tf11 = tfEnsureTf11Runs(sid);
      if (sid === currentSid && tfHindPick(initHour)) { tf11.then(redraw); return null; }
      return tf11;
    });
  }
  // Start on intent -- the pointer reaching the button, focus, a touch -- so the
  // click finds the forecast under the playhead already here or on its way.
  function tfWarmHind() {
    if (appMode !== "track" || viewMode !== "storm" || !currentSid || hindcastTraceCount > 0 || aiLoading) return;
    var sid = currentSid, h = Number(els.slider.value);
    tf12EnsureBench();
    tf12EnsureIssues(sid).then(function () {
      if (sid !== currentSid) return;
      var pick = tfHindPick(h);
      if (pick) tfHindResolve(pick); else if (tfOldStorm()) tfEnsureTf11Runs(sid);
    });
  }
  // The run that stands for the initialisation at `ms`: within 3 h, an exact match
  // first, then one issued before that moment (it could not have seen what is on
  // screen), then one issued after; at one time, the 50-member mean over a single
  // member. 1.3 issues whose forecast turned out unusable are skipped.
  function tfRunNear(runs, ms) {
    if (!runs || !runs.length || ms == null) return null;
    var best = null, bk = null;
    for (var i = 0; i < runs.length; i++) {
      var r = runs[i];
      if (r.src === "trackformer12" && tf12Runs[r.id] === false) continue;
      var d = Date.parse(r.issue_time_utc) - ms;
      // 1.3 has one issue a day (00 UTC) for many storms, so its latest issue stands until the next one is
      // within reach: up to 21 h back. A six-hourly storm still gets the issue nearest before the playhead.
      if (!isFinite(d) || d > 3 * 3600000 || -d > (r.src === "trackformer12" ? 21 : 3) * 3600000) continue;
      var k = [Math.abs(d) < 60000 ? 0 : (d < 0 ? 1 : 2), Math.abs(d), -(r.members || 1)];
      if (!bk || k[0] < bk[0] || (k[0] === bk[0] && (k[1] < bk[1] || (k[1] === bk[1] && k[2] < bk[2])))) {
        best = r; bk = k;
      }
    }
    return best;
  }
  // Trackformer 1.1 only before 1996 (user, 2026-10-29: "Pre 1996 can use 1.1 but after it should always have
  // 1.2"): the Weather Lab's 1.2 backfill is six-hourly from 1996 and has only each storm's first issue before.
  var TF11_BEFORE = 1996;
  function tfOldStorm() { return !!(currentStorm && currentStorm.season < TF11_BEFORE); }
  function tfHindPick(initHour) {
    if (!currentSid) return null;
    var ms = tfStormTimeAt(initHour);
    return tfRunNear(tf12Issues[currentSid], ms) || (tfOldStorm() ? tfRunNear(tfTf11Runs[currentSid], ms) : null);
  }
  // The drawable run for a pick if it is already here, else undefined (still to
  // fetch) or null (the Lab answered and it is unusable).
  function tfHindReady(pick) {
    if (!pick) return null;
    if (pick.src !== "trackformer12") return pick;
    var r = tf12Runs[pick.id];
    return r === undefined ? undefined : (r || null);
  }
  function tfHindResolve(pick) {
    if (!pick) return Promise.resolve(null);
    return pick.src === "trackformer12" ? tf12EnsureRun(pick) : Promise.resolve(pick);
  }
  function tfHindForecast(run, initHour) {
    if (!run) return null;
    return run.src === "trackformer12" ? tfTf12Forecast(run, initHour) : tfTf11Forecast(run, initHour);
  }
  // Every issue of either model, nearest the scrub point first; 1.3 first on a tie.
  function tfHindNearestList(initHour) {
    var a = (currentSid && tf12Issues[currentSid]) || [], b = (tfOldStorm() && currentSid && tfTf11Runs[currentSid]) || [];
    var out = a.filter(function (r) { return tf12Runs[r.id] !== false; }).concat(b), ms = tfStormTimeAt(initHour);
    if (out.length && ms != null) {
      out.sort(function (x, y) {
        return (Math.abs(Date.parse(x.issue_time_utc) - ms) - Math.abs(Date.parse(y.issue_time_utc) - ms))
          || ((x.src === "trackformer12" ? 0 : 1) - (y.src === "trackformer12" ? 0 : 1))
          || ((y.members || 1) - (x.members || 1));
      });
    }
    return out;
  }
  function tfModelName(run) { return run && run.src === "trackformer12" ? tfName(run) : "Trackformer1.1"; }
  // Fetch the rest of this storm's 1.3 forecasts behind the first one, in the order
  // playback reaches them: forward from the playhead, then from the storm's start,
  // where play begins again. Six at a time over the one connection: a forecast is
  // ~4 KB but the Lab takes 0.2-2 s to answer one, and play crosses a new 6-hourly
  // run about twice a second, so three in nearest-first order fell behind it. Called
  // again when play starts or the scrubber is let go, it re-orders what is left.
  var TF12_LANES = 6;
  var tf12Q = { sid: null, queue: [], active: 0 };
  function tf12Prefetch(sid, fromHour) {
    var issues = tf12Issues[sid];
    if (!issues) return;
    if (tf12Q.sid !== sid) tf12Q = { sid: sid, queue: [], active: 0 };
    function t(i) { return Date.parse(i.issue_time_utc); }
    var todo = issues.filter(function (i) { return tf12Runs[i.id] === undefined && !tf12RunsLoading[i.id]; })
      .sort(function (a, b) { return t(a) - t(b); });
    var ms = tfStormTimeAt(fromHour);
    if (ms != null) {
      var cut = ms - 3 * 3600000;    // the run under the playhead can be issued up to 3 h before it
      todo = todo.filter(function (i) { return t(i) >= cut; }).concat(todo.filter(function (i) { return t(i) < cut; }));
    }
    tf12Q.queue = todo;
    while (tf12Q.active < TF12_LANES && tf12Q.queue.length) tf12Lane(tf12Q);
  }
  function tf12Lane(q) {
    while (q.queue.length) {
      var next = q.queue.shift();
      // the user has left this storm (another storm, or the live forecast): stop here
      if (tf12Q !== q || currentSid !== q.sid || appMode !== "track") { q.queue = []; return; }
      if (tf12Runs[next.id] !== undefined || tf12RunsLoading[next.id]) continue;
      q.active++;
      tf12EnsureRun(next).then(function () { q.active--; if (tf12Q === q) tf12Lane(q); });
      return;
    }
  }
  // Mean distance from the real track over the leads the best track covers, on this
  // site's own fixes. Computed here because the Lab keeps observations separate.
  function tf12Score(run) {
    if (run.track_mae_km !== undefined) return run.track_mae_km;
    var at = {}, pts = (currentStorm && currentStorm.pts) || [];
    pts.forEach(function (p) {
      if (p.la == null || !p.t || p.src) return;      // borrowed gap-fill points are not best track
      var t = String(p.t); if (!/[Zz]$|[+\-]\d\d:?\d\d$/.test(t)) t += "Z";
      at[Date.parse(t)] = p;
    });
    var t0 = Date.parse(run.issue_time_utc), sum = 0, n = 0;
    for (var k = 0; k < run.lead_hours.length; k++) {
      var p = at[t0 + run.lead_hours[k] * 3600000];
      if (!p) continue;
      var la1 = run.lats[k] * Math.PI / 180, la2 = p.la * Math.PI / 180;
      var dl = (p.lo - run.lons[k]) * Math.PI / 180, dp = la2 - la1;
      var h = Math.sin(dp / 2) * Math.sin(dp / 2) + Math.cos(la1) * Math.cos(la2) * Math.sin(dl / 2) * Math.sin(dl / 2);
      sum += 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h))); n++;
    }
    run.track_mae_km = n ? sum / n : null;
    return run.track_mae_km;
  }
  // A complete forecast from a TrackFormer 1.3 run -- no model in the browser. It
  // starts at the run's recorded issue location, as the Lab's contract requires,
  // never re-anchored to a best-track fix.
  function tfTf12Forecast(run, initHour) {
    if (!run || !run.lats) return null;
    var fc = tfPrecomputed12Fc(run, null);
    // the issue-time wind for the first dot's colour, from the best track at that time
    // (and that fix's scrub hour, where the actual track it is judged against starts)
    var spts = (currentStorm && currentStorm.pts) || [], want = Date.parse(run.issue_time_utc), bd = Infinity;
    for (var i = 0; i < spts.length; i++) {
      var t = String(spts[i].t || ""); if (!/[Zz]$|[+\-]\d\d:?\d\d$/.test(t)) t += "Z";
      var d = Math.abs(Date.parse(t) - want);
      if (d < bd) { bd = d; fc.initial_vmax = spts[i].w; fc.initHour = spts[i].h; }
    }
    tf12Score(run);
    return fc;
  }
  // Why neither model has a run here.
  function tfHindUnavailable() {
    var name = (currentStorm && currentStorm.name) || "This storm";
    var i12 = currentSid && tf12Issues[currentSid];
    var h11 = tfOldStorm() && tfRT.tf11 && tfRT.tf11.hindcasts && currentSid && tfRT.tf11.hindcasts[currentSid];
    if (i12 || h11) {
      return "🧪 " + name + " — no AI run covers this point in the storm."
        + (i12 ? " " + tfName(i12[0]) + "'s " + i12.length + " initialisations span " + tf12Hhmm(i12[0].issue_time_utc)
                 + " to " + tf12Hhmm(i12[i12.length - 1].issue_time_utc) + "." : "")
        + (h11 ? " Trackformer1.1's span " + tf12Hhmm(h11.first_issue_utc) + " to " + tf12Hhmm(h11.last_issue_utc) + "." : "")
        + " Scrub inside a window. Nothing else is drawn here rather than substituting a different model.";
    }
    if (tfOldStorm()) {
      return "🧪 " + name + " — " + (tf12Err ? "TrackFormer's data service did not answer. " : "no TrackFormer run for this storm. ")
        + tfTf11Unavailable().replace(/^🧪 [^—]*— /, "");
    }
    return tf12Issues[currentSid] === undefined && tf12Err
      ? "🧪 " + name + " — TrackFormer's data service did not answer (" + (tf12Err.message || tf12Err) + ")."
      : "🧪 " + name + " — no TrackFormer run for this storm: its history covers western-Pacific storms of"
        + " tropical-storm strength or more from 1980. Nothing else is drawn rather than substituting a different model.";
  }
  // Trackformer1.1's own 90% member radius, laid perpendicular to the local heading.
  function tfTf11Cone(fc, run) {
    if (!run.cone_km) return;
    var prevLat = fc.initial_lat, prevLon = fc.initial_lon, pts = fc.points;
    for (var k = 0; k < pts.length; k++) {
      var p = pts[k], half = (run.cone_km[k] != null ? run.cone_km[k] : 0) / 111.2;
      var ck = Math.cos(p.lat * Math.PI / 180) || 1e-6;
      var dxE = (aiPmod(p.lon - prevLon + 180, 360) - 180) * ck, dyN = p.lat - prevLat;
      var mag = Math.hypot(dxE, dyN) || 1e-6;
      var offLat = (dxE / mag) * half, offLon = ((-dyN / mag) * half) / ck;
      p.p90_lat = p.lat + offLat; p.p90_lon = p.lon + offLon;
      p.p10_lat = p.lat - offLat; p.p10_lon = p.lon - offLon;
      prevLat = p.lat; prevLon = p.lon;
    }
  }
  // Why Trackformer1.1 has nothing here. The boundary is the analysis archive, not the model:
  // CFSR covers 1979-01-01 to 2011-03-31 and CDAS (CFSv2) 2011-04-01 onward, and a
  // storm only becomes available once its hindcasts have been generated.
  function tfTf11Unavailable() {
    var name = (currentStorm && currentStorm.name) || "This storm";
    var yr = currentStorm && Number(currentStorm.season);
    var idx = tfRT.tf11 && tfRT.tf11.hindcasts;
    var have = idx && currentSid && idx[currentSid];
    if (have) {
      return "🧪 " + name + " — MODEL: Trackformer1.1. No run covers this point in the storm:"
        + " generated initialisations span " + String(have.first_issue_utc).slice(0, 16).replace("T", " ")
        + "Z to " + String(have.last_issue_utc).slice(0, 16).replace("T", " ") + "Z."
        + " Scrub inside that window. Nothing else is drawn here — this overlay is Trackformer1.1 only.";
    }
    // The builder records WHY it could not run a storm. Where it has, say that
    // instead of guessing: "fewer than 13 synoptic fixes" is a permanent fact
    // about the storm, and telling someone its analyses are merely pending
    // sends them back to wait for something that will never arrive.
    var ledger = tfRT.tf11 && tfRT.tf11.unavailable && currentSid
      && tfRT.tf11.unavailable[currentSid];
    var why = ledger && ledger.reason && String(ledger.reason);
    if (why && why !== "None") {
      return "🧪 " + name + " — MODEL: Trackformer1.1 has no hindcast for this storm, and will"
        + " not get one: " + why + ". Nothing is drawn rather than substituting a different model.";
    }
    // The archive changes product on 2011-04-01, mid-season. Deciding by year
    // put every 2011 storm on the CFSR side, including the ones after the
    // switch -- Tokage is 13 July 2011, which is CDAS.
    var startMs = currentStorm && currentStorm.pts && currentStorm.pts.length
      && Date.parse(String(currentStorm.pts[0].t).replace(/([^Z])$/, "$1Z"));
    var cdas = isFinite(startMs)
      ? startMs >= Date.UTC(2011, 3, 1)
      : (yr && yr >= 2012);
    var src = cdas ? "CDAS/CFSv2 (2011-04-01 onward)" : "CFSR (1979-01-01 to 2011-03-31)";
    return "🧪 " + name + " — MODEL: Trackformer1.1, and it has no hindcast for this storm yet."
      + " Trackformer1.1 integrates a route from real analysis fields, so a past storm needs its " + src
      + " analyses fetched and run first. Nothing is drawn rather than substituting a different model.";
  }
  // A complete forecast built from a published Trackformer1.1 run alone — no Trackformer1.0, no ONNX.
  function tfTf11Forecast(run, initHour) {
    // Start from the fix at the run's own issue time. The playhead only picks the
    // run; anchored to it, the first leg bent every time play crossed a fix.
    var at = tfHourForRun(run);
    if (at == null) at = initHour;
    var base = null, bd = Infinity, spts = (currentStorm && currentStorm.pts) || [];
    for (var i = 0; i < spts.length; i++) {
      var d = Math.abs(spts[i].h - at);
      if (d < bd && spts[i].la != null) { bd = d; base = spts[i]; }
    }
    if (!base || !run.has_intensity) return null;   // without intensity there'd be nothing to hover
    var fc = { initial_lat: base.la, initial_lon: base.lo, initial_vmax: base.w, initHour: base.h,
               points: [], motion: null, trackSource: "trackformer11", tf11: run };
    for (var n = 0; n < run.lead_hours.length; n++) {
      fc.points.push({
        lead_hours: run.lead_hours[n], lat: run.lats[n], lon: run.lons[n],
        // Guarded for the same reason the live path is: a run can carry a track
        // with no intensity, and one with intensity but no wind field.
        vmax: run.vmax_kt ? run.vmax_kt[n] : null,
        pres: run.pres_hpa ? run.pres_hpa[n] : null,
        rmw: run.rmw_km ? run.rmw_km[n] : null,
        radiiKm: run.radii_km ? run.radii_km[n] : null,
        p10_lat: run.lats[n], p10_lon: run.lons[n], p90_lat: run.lats[n], p90_lon: run.lons[n]
      });
    }
    tfTf11Cone(fc, run);
    return fc;
  }
  // Trackformer1.1's drawn routes are real ensemble members, not samples from a covariance.
  // TrackFormer 1.3's members are not published -- a 50-member run arrives as its
  // mean -- so there are no member routes to draw, and none are invented.
  function tfSpaghettiFor(fc) {
    if (fc && fc.trackSource === "trackformer12") return { lat: [], lon: [] };
    return (fc && fc.trackSource === "trackformer11") ? tfTf11Spaghetti(fc) : tfSpaghetti(fc);
  }
  function tfTf11Spaghetti(fc) {
    var run = fc && fc.tf11;
    if (!run || !run.members || !run.members.length) return { lat: [], lon: [] };
    var lat = [], lon = [];
    for (var m = 0; m < run.members.length; m++) {
      lat.push(fc.initial_lat); lon.push(fc.initial_lon);
      for (var k = 0; k < run.members[m].lats.length; k++) {
        lat.push(run.members[m].lats[k]); lon.push(run.members[m].lons[k]);
      }
      lat.push(null); lon.push(null);     // break between members
    }
    return { lat: lat, lon: lon };
  }
  function tfHindcastStatusText(fc) {
    var storm = currentStorm.name || "This storm";
    if (fc && fc.trackSource === "trackformer12") {
      var q = fc.tf12 || {};
      var kindNote = q.members > 1
        ? " This run is the mean of " + q.members + " input-perturbed members"
          + (q.kind === "retrospective-hindcast" ? ", one of the daily starts in 1.3's published benchmark."
             : /^live/.test(q.kind || "") ? ", run live while the storm was happening." : ".")
        : " This is a single deterministic run" + (q.kind === "automatic-historical-hindcast" ? " from the six-hourly backfill." : ".");
      var yr = Number(currentStorm.season);
      var sample = yr >= 2022 ? " This storm comes after the years 1.3 was trained and validated on (1980–2021)."
        : yr >= 1980 ? " This storm falls in the years 1.3 was trained (1980–2019) or validated (2020–21) on, so this is a fit, not a test."
        : " This storm predates the years 1.3 was trained on (1980–2019).";
      var score12 = q.track_mae_km != null
        ? " On this case it lands " + Math.round(q.track_mae_km) + " km mean from the real track." : "";
      if (tfIs14(q)) return "🧪 " + storm + " — MODEL: TrackFormer 1.4, issued " + tf12Hhmm(q.issue_time_utc) + "." + kindNote
        + tf14Note(q) + " White is what actually happened." + score12 + tf12BandNote(q) + (q.overlap
          ? " This date falls in the period 1.4 was trained on (to June 2025), so this is a fit, not a test."
          : " This date comes after everything 1.4 was trained on.") + " Read live from the Trackformer Weather Lab. Experimental, not an official forecast.";
      return "🧪 " + storm + " — MODEL: TrackFormer 1.3, issued " + tf12Hhmm(q.issue_time_utc) + ". The model is"
        + " not given the storm's position: it forecasts the weather maps from analyses up to the issue time only,"
        + " and the route follows the low it finds itself, drawn from the recorded position at the issue time."
        + " Central pressure comes from its pressure-change step, started from the agency's central pressure." + kindNote + tf12WindNote(q)
        + " 1.3 has no wind-radius output, so no rings are drawn. White is what actually happened." + score12
        + tf12BandNote(q) + sample + " Read live from the Trackformer Weather Lab. Experimental, not an official forecast.";
    }
    if (fc && fc.trackSource === "trackformer11") {
      var r = fc.tf11 || {}, score = "";
      if (r.track_mae_km != null) {
        score = " On this case it lands " + Math.round(r.track_mae_km) + " km mean from the real track"
          + (r.persistence_mae_km != null ? ", against persistence's " + Math.round(r.persistence_mae_km) + " km" : "") + ".";
      }
      var members = r.member_count ? (" The cone is Trackformer1.1's own " + (r.cone_percentile || 90)
        + "% radius over " + r.member_count + " route members, and the faint lines are those members — real"
        + " routes, not samples from a covariance.") : "";
      // Only claim the wind field when the run actually carries one. A storm from
      // before quadrant radii were reported has no observed structure to anchor
      // the residual head on, so those runs ship wind and pressure and no radii.
      // Radii can be missing for two quite different reasons, and saying the
      // wrong one is worse than saying nothing: a pre-2001 storm has no observed
      // quadrant reporting to anchor on, whereas a run recovered from the live
      // archive simply never published its radii per initialisation.
      var liveArchive = !!(tfRT.tf11 && tfRT.tf11.hindcasts && tfRT.tf11.hindcasts[currentSid] &&
                           tfRT.tf11.hindcasts[currentSid].origin === "live-archive");
      var noRadiiWhy = liveArchive
        ? " for the track, wind and pressure. No RMW or wind radii: the live forecast archive these"
          + " runs come from published a route and an intensity per initialisation, not a wind field."
        : " for the track, wind and pressure. No RMW or wind radii: this storm predates quadrant"
          + " wind-radius reporting, so there is no observed wind field to anchor them on and none"
          + " is drawn rather than one that would be wrong.";
      var field = (r.radii_km && r.rmw_km)
        ? " for everything here — track, wind, pressure, RMW and the 34/50/64 kt radii."
        : (r.radii_km
            ? " for the track, wind, pressure and the 34/50/64 kt radii, but no RMW."
            : noRadiiWhy);
      // Two kinds of run reach this overlay and they are not the same claim. A
      // reanalysis hindcast was integrated later, from fields reconstructed after
      // the fact. A live-archive run is the forecast this site actually published
      // while the storm was running, off the GFS analysis available at that
      // moment -- a harder test, and worth saying so rather than letting both
      // read as "hindcast".
      var provenance = liveArchive
        ? " This one is not a hindcast: it is the forecast this site published live at that"
          + " initialisation, off the NOAA GFS analysis available at the time, recovered from"
          + " the archive. It never saw anything after its issue time."
        : " The route is integrated from real analysis fields at this initialisation.";
      return "🧪 " + storm + " — MODEL: Trackformer1.1" + field
        + provenance
        + " Intensity comes from its frozen structure head, coupled to"
        + " the same causal pressure map. White is what actually happened." + score + members
        + " TrackFormer 1.3 has no run at this initialisation, which is why this is 1.1; scrub to one it covers"
        + " and the overlay switches to 1.3. Experimental, not an official forecast.";
    }
    var ens = tfRT.ens ? " Faint green lines are an ensemble of possible tracks sampled from Trackformer1.0's own forecast-error covariance; the shaded cone is the 90% area." : "";
    return "🧪 " + storm + " — MODEL: Trackformer1.0 for everything here — track, wind, pressure and"
      + " the 34/50/64 kt radii, from track history alone with no weather fields. Dots are coloured by"
      + " forecast intensity category (hover for the full state; faint rings = predicted gale radius),"
      + " against what actually happened (white)." + ens
      + " Trackformer1.1 would need real analysis fields at this initialisation, and none are published"
      + " for it. Press play and it re-forecasts as the storm moves. Experimental, not an official forecast.";
  }
  function aiDrawHindcast(fc, initHour) {
    aiClearHindcast();
    var d = tfHindcastData(fc, initHour), sp = tfSpaghettiFor(fc);
    hindcastDrawnKey = JSON.stringify([d, sp]);
    // What you see is drawn on the map overlay (setHind), so that a new run under
    // the playhead costs nothing. These traces are only there for hover: opacity 0,
    // in the colours the hover labels take, and the cone and member routes, which
    // never had hover, left empty so a redraw does not carry them.
    function ring(r) { return { type: "scattergeo", mode: "lines", lat: r.lat, lon: r.lon, meta: TF_HIND, opacity: 0,
      line: { color: "rgba(52,211,153,0.28)", width: 1 }, hoverinfo: "text", text: r.text, showlegend: false }; }
    // Fixed 7-trace block so the hover targets can be restyled in place:
    // cone, ensemble routes (one null-separated trace), 3 rings, actual, mean.
    // Every trace is tagged so it can be found by tag rather than by tail position —
    // that lets the consensus overlay coexist with this one during the animation.
    var traces = [
      { type: "scattergeo", mode: "lines", lat: [], lon: [], meta: TF_HIND, hoverinfo: "skip", showlegend: false },
      { type: "scattergeo", mode: "lines", lat: [], lon: [], meta: TF_HIND, hoverinfo: "skip", showlegend: false },
      ring(d.rings[0]), ring(d.rings[1]), ring(d.rings[2]),
      { type: "scattergeo", mode: "lines", lat: d.actLat, lon: d.actLon, meta: TF_HIND, opacity: 0,
        line: { color: "rgba(255,255,255,0.9)", width: 2.5 }, hoverinfo: "text", text: ACT_HOVER, showlegend: false },
      { type: "scattergeo", mode: "markers", lat: d.meanLat, lon: d.meanLon, meta: TF_HIND, opacity: 0,
        marker: { size: 7, color: d.meanColors, line: { width: 1.6, color: "rgba(52,211,153,0.95)" } },
        text: d.meanTxt, hoverinfo: "text", showlegend: false }
    ];
    Plotly.addTraces(els.map, traces);
    hindcastTraceCount = traces.length;   // fixed 7, so a follow-update can restyle in place
    setHind(d, sp);
    if (els.hindcastBtn) { els.hindcastBtn.setAttribute("aria-pressed", "true"); els.hindcastBtn.classList.add("is-on"); }
    hindcastShowModel(fc);
    hindcastLastSource = fc && fc.trackSource;
    hindcastLastRunId = fc && fc.tf12 ? fc.tf12.id : null;
    aiSetHindcastStatus(tfHindcastStatusText(fc), "on");
  }
  // In-place update (restyle) so the overlay follows the playhead smoothly, no
  // flicker from delete+add. Falls back to a full redraw if the layout drifted.
  function aiUpdateHindcast(fc, initHour) {
    var block = tfTraceIdx(TF_HIND);
    if (hindcastTraceCount !== 7 || block.length !== 7) { aiDrawHindcast(fc, initHour); return; }
    var d = tfHindcastData(fc, initHour), sp = tfSpaghettiFor(fc);
    // Only when the drawing changed: during play that is when the playhead reaches
    // the next run, not on every tick. The overlay takes it at once; the hover
    // targets follow once nothing is moving (hindHoverLater).
    var key = JSON.stringify([d, sp]);
    if (key !== hindcastDrawnKey) {
      hindcastDrawnKey = key;
      setHind(d, sp);
      hindHoverLater(d);
    }
    hindcastShowModel(fc);
    if (fc && fc.trackSource !== hindcastLastSource) {
      hindcastLastSource = fc.trackSource;
      aiSetHindcastStatus(tfHindcastStatusText(fc), "on");
    } else if (fc && fc.tf12 && fc.tf12.id !== hindcastLastRunId && els.hindcastStatus) {
      // A new 1.3 run under the playhead: its issue time, members and score change,
      // so the line does too -- set in place, without the scroll-into-view that
      // aiSetHindcastStatus does, which would yank the page on every step of play.
      els.hindcastStatus.textContent = tfHindcastStatusText(fc);
    }
    hindcastLastRunId = fc && fc.tf12 ? fc.tf12.id : null;
  }
  // The hover targets (aiDrawHindcast) catch up with the drawing only when the map is
  // still: a restyle redraws the whole map, basemap included (~80 ms on an M4, ~4x
  // that on a phone), which is the stutter the overlay exists to avoid. So not during
  // play (stopPlay flushes) and not mid-drag of the scrubber (300 ms after it rests).
  var hindHoverPending = null, hindHoverTimer = 0;
  function hindHoverLater(d) {
    hindHoverPending = d;
    clearTimeout(hindHoverTimer);
    if (!playRaf) hindHoverTimer = setTimeout(hindHoverFlush, 300);
  }
  function hindHoverFlush() {
    var d = hindHoverPending, block = tfTraceIdx(TF_HIND);
    hindHoverPending = null;
    if (!d || block.length !== 7 || hindcastTraceCount !== 7) return;
    var i0 = block[0], no;           // undefined leaves that trace's value alone
    Plotly.restyle(els.map, {
      lat: [no, no, d.rings[0].lat, d.rings[1].lat, d.rings[2].lat, d.actLat, d.meanLat],
      lon: [no, no, d.rings[0].lon, d.rings[1].lon, d.rings[2].lon, d.actLon, d.meanLon],
      text: [no, no, d.rings[0].text, d.rings[1].text, d.rings[2].text, ACT_HOVER, d.meanTxt],
      "marker.color": [no, no, no, no, no, no, d.meanColors]
    }, [i0, i0 + 1, i0 + 2, i0 + 3, i0 + 4, i0 + 5, i0 + 6]);
  }
  // While the overlay is on, re-forecast from the current playhead as the animation
  // (or a manual scrub) moves — throttled + in-flight-guarded + updated in place.
  // Keeps the last good forecast if the playhead is too early (<~2 days of history).
  // TrackFormer 1.3 for the storm on screen without a click, at the playhead only: unlike the button, it never
  // moves the scrubber to find a run. Where there is none, the follow draws one as soon as the playhead
  // reaches it. It fetches only the forecast under the playhead -- the rest are fetched when play or
  // a scrub needs them, as with the button -- and the first time, it waits until the page has loaded
  // and gone idle: started at once, its map redraw shared the page's main thread with the first paint
  // and moved it ~1 s later on a throttled phone, and its prefetch sent ~40 requests to the Lab per view.
  var hindAutoWait = false, hindAutoFirst = true;
  function hindcastAutoSoon() {
    if (!aiAuto) return;
    var idle = window.requestIdleCallback || function (fn) { return setTimeout(fn, 300); };
    if (!hindAutoFirst) { idle(hindcastAuto, { timeout: 1500 }); return; }
    hindAutoFirst = false;
    function later() { setTimeout(function () { idle(hindcastAuto, { timeout: 3000 }); }, 1500); }
    if (document.readyState === "complete") later(); else window.addEventListener("load", later, { once: true });
  }
  function hindcastAuto() {
    if (!aiAuto || appMode !== "track" || viewMode !== "storm" || !currentStorm || hindcastTraceCount > 0 || aiLoading) return;
    var sid = currentSid;
    hindAutoWait = true;
    tfEnsureHindRuns(sid, Number(els.slider.value)).then(function () {
      if (sid === currentSid && hindAutoWait && hindcastTraceCount === 0) hindcastFollowTick(true);
    }).catch(function () { /* the Lab did not answer: the button still works */ });
  }
  function hindcastFollowTick(force) {
    if (hindcastTraceCount === 0 && hindAutoWait && currentStorm && !hindcastFollowRun) {
      if (!force && Date.now() - hindcastFollowTs < 250) return;
      hindcastFollowTs = Date.now();
      var hw = Number(els.slider.value), pw = tfHindPick(hw), rw = tfHindReady(pw), sw = currentSid;
      if (rw === undefined) {
        tfHindResolve(pw).then(function () { if (sw === currentSid && hindAutoWait) hindcastFollowTick(true); });
        return;
      }
      var fw = rw ? tfHindForecast(rw, hw) : null;
      if (fw) aiDrawHindcast(fw, hw);     // no prefetch here: play and scrubs fetch ahead as they need
      return;
    }
    if (hindcastTraceCount === 0 || !currentStorm || hindcastFollowRun) return;
    var now = Date.now();
    // Cheap now that the drawing is on the overlay: a run switches within ~1.5 h of
    // storm time of the playhead crossing it, at full play speed.
    if (!force && now - hindcastFollowTs < 120) return;
    var h = Number(els.slider.value);
    hindcastFollowTs = now;
    // TrackFormer 1.3 where it has a run, Trackformer1.1 where only it does. Past both
    // models' initialisations the overlay clears and says why, rather than filling
    // the gap with a different model. A 1.3 forecast not fetched yet is fetched now;
    // the overlay holds the last one until it lands, then catches up.
    var pick = tfHindPick(h), run = tfHindReady(pick);
    if (run === undefined) {
      var sid = currentSid;
      tfHindResolve(pick).then(function () {
        if (sid === currentSid && hindcastTraceCount > 0) hindcastFollowTick(true);
      });
      return;
    }
    var quick = run ? tfHindForecast(run, h) : null;
    if (quick) { aiUpdateHindcast(quick, h); tf12Touch(); return; }
    aiClearHindcast();
    aiSetHindcastStatus(tfHindUnavailable(), "err");
  }
  /* --- Multi-initialisation consensus ------------------------------------------
     Runs the model from EVERY 6-hourly init along the storm, then at each valid time
     combines the forecasts that land on it. Those members carry different lead times
     (one 6 h out, one 120 h out) so an equal mean is wrong: we use the min-variance
     combination w = C^-1 1 / (1' C^-1 1) over the shipped lead x lead position-error
     covariance, clip negative weights, and feed the combination variance
     R = 1/(1' C^-1 1) to a constant-velocity Kalman + RTS smoother — a storm has
     momentum, so the track must not jump when short-lead membership rotates.
     Inference is ~2 ms, so ~40 inits is well under a tenth of a second. ---------- */
  function tfMatInv(A, n) {                 // Gauss-Jordan with partial pivoting; null if singular
    var M = [], i, j, k;
    for (i = 0; i < n; i++) { M[i] = []; for (j = 0; j < n; j++) M[i][j] = A[i * n + j]; for (j = 0; j < n; j++) M[i][n + j] = (i === j) ? 1 : 0; }
    for (i = 0; i < n; i++) {
      var piv = i; for (k = i + 1; k < n; k++) if (Math.abs(M[k][i]) > Math.abs(M[piv][i])) piv = k;
      if (Math.abs(M[piv][i]) < 1e-12) return null;
      var tmp = M[i]; M[i] = M[piv]; M[piv] = tmp;
      var d = M[i][i]; for (j = i; j < 2 * n; j++) M[i][j] /= d;
      for (k = 0; k < n; k++) { if (k === i) continue; var f = M[k][i]; if (!f) continue; for (j = i; j < 2 * n; j++) M[k][j] -= f * M[i][j]; }
    }
    var out = new Float64Array(n * n);
    for (i = 0; i < n; i++) for (j = 0; j < n; j++) out[i * n + j] = M[i][n + j];
    return out;
  }
  // Constant-velocity Kalman filter + RTS smoother on 2-D positions (km).
  function tfRtsSmooth(th, zx, zy, rvar, qA) {
    var n = th.length, i;
    var xs = [], Ps = [], xp = [], Pp = [];
    var x = [zx[0], zy[0], 0, 0];
    var P = [[rvar[0], 0, 0, 0], [0, rvar[0], 0, 0], [0, 0, 2500, 0], [0, 0, 0, 2500]];
    function mul(A, B) { var C = [], r, c, k2; for (r = 0; r < 4; r++) { C[r] = []; for (c = 0; c < 4; c++) { var s = 0; for (k2 = 0; k2 < 4; k2++) s += A[r][k2] * B[k2][c]; C[r][c] = s; } } return C; }
    function T(A) { var C = [], r, c; for (r = 0; r < 4; r++) { C[r] = []; for (c = 0; c < 4; c++) C[r][c] = A[c][r]; } return C; }
    for (i = 0; i < n; i++) {
      if (i > 0) {
        var dt = Math.max(th[i] - th[i - 1], 1e-3);
        var F = [[1, 0, dt, 0], [0, 1, 0, dt], [0, 0, 1, 0], [0, 0, 0, 1]];
        var d4 = dt * dt * dt * dt / 4, d3 = dt * dt * dt / 2, d2 = dt * dt;
        var Q = [[qA * d4, 0, qA * d3, 0], [0, qA * d4, 0, qA * d3], [qA * d3, 0, qA * d2, 0], [0, qA * d3, 0, qA * d2]];
        var nx = [x[0] + dt * x[2], x[1] + dt * x[3], x[2], x[3]];
        P = mul(mul(F, P), T(F));
        for (var a = 0; a < 4; a++) for (var b = 0; b < 4; b++) P[a][b] += Q[a][b];
        x = nx;
      }
      xp[i] = x.slice(); Pp[i] = P.map(function (r) { return r.slice(); });
      var R = Math.max(rvar[i], 1e-3);
      // H picks [x,y]; S = HPH' + R (2x2), K = P H' S^-1 (4x2)
      var S00 = P[0][0] + R, S01 = P[0][1], S10 = P[1][0], S11 = P[1][1] + R;
      var det = S00 * S11 - S01 * S10; if (Math.abs(det) < 1e-12) det = 1e-12;
      var Si = [[S11 / det, -S01 / det], [-S10 / det, S00 / det]];
      var K = [];
      for (var r2 = 0; r2 < 4; r2++) K[r2] = [P[r2][0] * Si[0][0] + P[r2][1] * Si[1][0], P[r2][0] * Si[0][1] + P[r2][1] * Si[1][1]];
      var yx = zx[i] - x[0], yy = zy[i] - x[1];
      for (r2 = 0; r2 < 4; r2++) x[r2] = x[r2] + K[r2][0] * yx + K[r2][1] * yy;
      var Pn = [];
      for (r2 = 0; r2 < 4; r2++) { Pn[r2] = []; for (var c2 = 0; c2 < 4; c2++) Pn[r2][c2] = P[r2][c2] - (K[r2][0] * P[0][c2] + K[r2][1] * P[1][c2]); }
      P = Pn;
      xs[i] = x.slice(); Ps[i] = P.map(function (rr) { return rr.slice(); });
    }
    for (i = n - 2; i >= 0; i--) {                       // RTS backward pass
      var dt2 = Math.max(th[i + 1] - th[i], 1e-3);
      var F2 = [[1, 0, dt2, 0], [0, 1, 0, dt2], [0, 0, 1, 0], [0, 0, 0, 1]];
      var PpInv = tfMatInv(new Float64Array([].concat.apply([], Pp[i + 1])), 4);
      if (!PpInv) continue;
      var PFt = mul(Ps[i], T(F2)), G = [];
      for (var r3 = 0; r3 < 4; r3++) { G[r3] = []; for (var c3 = 0; c3 < 4; c3++) { var s3 = 0; for (var k3 = 0; k3 < 4; k3++) s3 += PFt[r3][k3] * PpInv[k3 * 4 + c3]; G[r3][c3] = s3; } }
      for (r3 = 0; r3 < 4; r3++) { var acc = 0; for (k3 = 0; k3 < 4; k3++) acc += G[r3][k3] * (xs[i + 1][k3] - xp[i + 1][k3]); xs[i][r3] += acc; }
    }
    return { x: xs.map(function (s) { return s[0]; }), y: xs.map(function (s) { return s[1]; }) };
  }
  // Build the consensus track for the whole storm. Returns {lat,lon,n} or null.
  // Forecasts are memoised per initialisation hour. Advancing the playhead by 6 h only
  // brings ONE new initialisation into the window, so following the animation costs a
  // single ~10 ms model run instead of re-running the whole storm every tick.
  var tfRunCache = {};
  // Storm position at an arbitrary hour, interpolated from the observed fixes
  // (dateline-safe). Used to pin the forecast to the storm's current position.
  function tfPosAt(pts, h) {
    var prev = null, i;
    for (i = 0; i < pts.length; i++) {
      var p = pts[i];
      if (p.la == null || p.h == null) continue;
      if (p.h >= h) {
        if (!prev) return { lat: p.la, lon: p.lo, w: p.w, p: p.p };
        var f = (h - prev.h) / ((p.h - prev.h) || 1);
        return { lat: prev.la + (p.la - prev.la) * f,
                 lon: aiPmod(prev.lo + (aiPmod(p.lo - prev.lo + 180, 360) - 180) * f + 180, 360) - 180,
                 w: prev.w, p: prev.p };
      }
      prev = p;
    }
    return prev ? { lat: prev.la, lon: prev.lo, w: prev.w, p: prev.p } : null;
  }
  function tfRunCached(pts, h) {
    var k = Math.round(h * 10) / 10;
    if (Object.prototype.hasOwnProperty.call(tfRunCache, k)) return Promise.resolve(tfRunCache[k]);
    return tfRunModel(pts, h).then(function (fc) { tfRunCache[k] = fc; return fc; },
                                   function () { tfRunCache[k] = null; return null; });
  }
  // Consensus forecast anchored at the playhead: every initialisation UP TO now, projected
  // FORWARD. At each future valid time the members are the forecasts that land on it (a
  // +6 h from the latest init, a +12 h from the one before, …), combined min-variance by
  // lead and Kalman/RTS smoothed. It starts at the storm's current position and advances
  // with the animation — nothing here uses an observation later than `baseHour`.
  function tfConsensus(pts, baseHour) {
    var cons = tfRT.cons; if (!cons || !cons.C) return Promise.resolve(null);
    var C = cons.C, MINM = cons.min_members || 2, qA = cons.q_accel || 3.0;
    var leadsH = tfRT.meta.lead_hours, maxLead = leadsH[leadsH.length - 1];
    // initialisations in the trailing window that can still reach past `baseHour`
    var inits = [];
    for (var i = 0; i < pts.length; i++) {
      var h = pts[i].h;
      if (h != null && h <= baseHour + 0.01 && h >= baseHour - maxLead) inits.push(h);
    }
    if (!inits.length) return Promise.resolve(null);
    var runs = [], chain = Promise.resolve();
    inits.forEach(function (h) {
      chain = chain.then(function () {
        return tfRunCached(pts, h).then(function (fc) { if (fc) runs.push({ h: h, fc: fc }); });
      });
    });
    return chain.then(function () {
      if (runs.length < 1) return null;
      // valid hour -> members. Each member carries the model's FULL predicted state at
      // that time (position, wind, pressure, RMW, the 12 wind radii), so the consensus
      // can report all of it, not just the track.
      var bins = {};
      runs.forEach(function (r) {
        r.fc.points.forEach(function (p, li) {
          var vt = Math.round((r.h + leadsH[li]) / 6) * 6;
          if (vt <= baseHour + 0.01) return;         // FORWARD of the playhead only
          (bins[vt] = bins[vt] || []).push({ L: li, p: p });
        });
      });
      // Only as far as the storm's record runs — beyond that there is nothing to compare
      // the forecast against.
      var lastH = -1e9;
      for (var q2 = 0; q2 < pts.length; q2++) if (pts[q2].h != null && pts[q2].h > lastH) lastH = pts[q2].h;
      var times = Object.keys(bins).map(Number).sort(function (a, b) { return a - b; })
        .filter(function (t) { return bins[t].length >= MINM && t <= lastH; });
      if (times.length < 2) return null;
      var zlat = [], zlon = [], rvar = [], state = [];
      times.forEach(function (t) {
        var mem = bins[t], m = mem.length, i2, j2;
        var sub = new Float64Array(m * m);
        for (i2 = 0; i2 < m; i2++) for (j2 = 0; j2 < m; j2++) sub[i2 * m + j2] = C[mem[i2].L * 20 + mem[j2].L];
        var tr = 0; for (i2 = 0; i2 < m; i2++) tr += sub[i2 * m + i2];
        for (i2 = 0; i2 < m; i2++) sub[i2 * m + i2] += 1e-6 * tr / m;      // ridge
        var inv = tfMatInv(sub, m), w = [], sum = 0, denom = 0;
        if (inv) {
          for (i2 = 0; i2 < m; i2++) { var s4 = 0; for (j2 = 0; j2 < m; j2++) s4 += inv[i2 * m + j2]; w[i2] = Math.max(0, s4); sum += w[i2]; denom += s4; }
        }
        if (!inv || sum <= 0) { for (i2 = 0; i2 < m; i2++) w[i2] = 1 / m; sum = 1; denom = m / Math.max(C[0], 1); }
        // Average longitudes as WRAPPED offsets from a reference member. A plain mean
        // breaks across the dateline (179.5 and -179.8 average to ~0, i.e. Africa) —
        // which sent Tip 1979's consensus to 40 E.
        var la = 0, ref = mem[0].p.lon, dlo = 0;
        // combine the rest of the state with the SAME min-variance weights
        var vmax = 0, pres = 0, rmw = 0, radii = [], rq;
        for (rq = 0; rq < 12; rq++) radii[rq] = 0;
        for (i2 = 0; i2 < m; i2++) {
          var ww = w[i2] / sum, mp = mem[i2].p;
          la += ww * mp.lat;
          dlo += ww * (aiPmod(mp.lon - ref + 180, 360) - 180);
          vmax += ww * (mp.vmax || 0); pres += ww * (mp.pres || 0); rmw += ww * (mp.rmw || 0);
          if (mp.radiiKm) for (rq = 0; rq < 12; rq++) radii[rq] += ww * (mp.radiiKm[rq] || 0);
        }
        var lo = aiPmod(ref + dlo + 180, 360) - 180;
        zlat.push(la); zlon.push(lo); rvar.push(denom > 0 ? Math.max(1 / denom, 1) : 1e4);
        state.push({ hour: t, vmax: vmax, pres: pres, rmw: rmw, radiiKm: radii, members: m });
      });
      // Smooth in a local km frame. UNWRAP the longitudes into a continuous sequence
      // first: a dateline-crossing storm (Tip 1979 ran 150 E -> past 180 -> -173 E)
      // otherwise gets a meaningless mean origin and a 7,700 km jump in the km frame.
      var unwrapped = [zlon[0]], prevU = zlon[0], u;
      for (u = 1; u < zlon.length; u++) {
        prevU = prevU + (aiPmod(zlon[u] - prevU + 180, 360) - 180);
        unwrapped.push(prevU);
      }
      var lat0 = zlat.reduce(function (a, b) { return a + b; }, 0) / zlat.length;
      var lon0 = unwrapped.reduce(function (a, b) { return a + b; }, 0) / unwrapped.length;
      var cos0 = Math.cos(lat0 * Math.PI / 180) || 1e-6;
      var zx = unwrapped.map(function (v) { return (v - lon0) * 111.2 * cos0; });
      var zy = zlat.map(function (v) { return (v - lat0) * 111.2; });
      var sm = tfRtsSmooth(times, zx, zy, rvar, qA);
      var clat = sm.y.map(function (v) { return lat0 + v / 111.2; });
      var clon = sm.x.map(function (v) { return aiPmod(lon0 + v / (111.2 * cos0) + 180, 360) - 180; });
      // attach the smoothed position to each state entry so one array carries everything
      state.forEach(function (st, i) { st.lat = clat[i]; st.lon = clon[i]; });
      // Anchor the line to where the storm actually IS at the playhead, so the forecast
      // visibly emanates from the current position instead of starting adrift.
      var here = tfPosAt(pts, baseHour);
      var anchor = here || { lat: clat[0], lon: clon[0], w: null, p: null };
      state.unshift({ hour: baseHour, lat: anchor.lat, lon: anchor.lon,
                      vmax: anchor.w, pres: anchor.p, rmw: 0, radiiKm: null,
                      members: 0, isAnchor: true });
      return { lat: [anchor.lat].concat(clat), lon: [anchor.lon].concat(clon),
               state: state, anchor: anchor, baseHour: baseHour, n: runs.length, times: times };
    });
  }
  // The consensus is a whole-storm line, so on its own nothing moves while the
  // animation runs. This walks the REAL track out from the storm's start to the
  // playhead, so you watch what actually happened trace itself against the
  // consensus as it plays. Restyled in place on every scrub/play tick.
  var consFollowRun = false, consFollowTs = 0;
  function consensusFollowTick(force) {
    if (consensusTraceCount === 0 || !currentStorm || !tfRT.sessions || consFollowRun) return;
    var now = Date.now();
    if (!force && now - consFollowTs < 240) return;
    consFollowTs = now; consFollowRun = true;
    var h = Number(els.slider.value);
    tfConsensus(currentStorm.pts, h).then(function (c) {
      if (consensusTraceCount > 0) {
        // Near the end of the record there is nothing left to forecast. Blank the line
        // rather than leaving the previous one on screen: a stale forecast anchored to
        // an old position reads as a current one, and it is hundreds of km adrift.
        if (c) aiUpdateConsensus(c, h); else aiBlankConsensus(h);
      }
      consFollowRun = false;
    }, function () { consFollowRun = false; });
  }
  function aiClearConsensus() {
    var idx0 = tfTraceIdx(TF_CONS).concat(tfTraceIdx(TF_CONS_ACT)).sort(function (a, b) { return a - b; });
    if (idx0.length) Plotly.deleteTraces(els.map, idx0);
    consensusTraceCount = 0;
  }
  // Shared trace data for the consensus overlay — used by both the first draw and the
  // in-place restyle that lets it follow the playhead. FIXED layout: 4 gale rings
  // (empty when not applicable), the consensus line, the actual track ahead.
  function tfConsensusData(c, baseHour) {
    var st = c.state || [];
    var cols = st.map(function (p) { return p.isAnchor ? "rgba(255,255,255,0.95)" : tfCat(p.vmax)[1]; });
    var txt = st.map(function (p) {
      if (p.isAnchor) return "now &middot; " + fmtLatLon(p.lat, p.lon) + (p.vmax ? "<br>" + Math.round(p.vmax) + " kt observed" : "");
      var r34 = p.radiiKm ? avgRadius(p.radiiKm.slice(0, 4)) : null,
          r50 = p.radiiKm ? avgRadius(p.radiiKm.slice(4, 8)) : null,
          r64 = p.radiiKm ? avgRadius(p.radiiKm.slice(8, 12)) : null;
      var rads = [];
      if (r34 > 1) rads.push("R34 ~" + Math.round(r34));
      if (r50 > 1) rads.push("R50 ~" + Math.round(r50));
      if (r64 > 1) rads.push("R64 ~" + Math.round(r64));
      return "<b>" + tfCat(p.vmax)[0] + "</b><br>+" + Math.round(p.hour - baseHour) + " h &middot; "
        + fmtLatLon(p.lat, p.lon) + "<br>" + Math.round(p.vmax) + " kt &middot; " + Math.round(p.pres) + " mb"
        + (p.rmw > 1 ? " &middot; RMW " + Math.round(p.rmw) + " km" : "")
        + (rads.length ? "<br>wind radii: " + rads.join(" &middot; ") + " km" : "")
        + "<br><i>" + p.members + " forecast" + (p.members === 1 ? "" : "s") + " combined</i>";
    });
    // four evenly spaced gale rings along the forecast
    var fwd = st.filter(function (p) { return !p.isAnchor; });
    var rings = [], step = Math.max(1, Math.floor(fwd.length / 4)), k;
    for (k = 0; k < 4; k++) {
      var p2 = fwd[Math.min(fwd.length - 1, k * step)], avg = p2 && p2.radiiKm ? avgRadius(p2.radiiKm.slice(0, 4)) : 0;
      var poly = (p2 && avg > 15 && avg < 700) ? radiusPolygon(p2.lat, p2.lon, p2.radiiKm.slice(0, 4)) : null;
      rings.push(poly ? { lat: poly.lat, lon: poly.lon,
        text: "consensus +" + Math.round(p2.hour - baseHour) + " h &middot; predicted 34 kt radius ~" + Math.round(avg) + " km" }
        : { lat: [], lon: [], text: "" });
    }
    // what actually happened FROM the playhead onward — the like-for-like comparison
    var actLat = [], actLon = [];
    (currentStorm.pts || []).forEach(function (p) {
      if (p.la != null && p.h != null && p.h >= baseHour - 0.01) { actLat.push(p.la); actLon.push(p.lo); }
    });
    return { lat: c.lat, lon: c.lon, cols: cols, txt: txt, rings: rings, actLat: actLat, actLon: actLon };
  }
  function aiDrawConsensus(c, baseHour) {
    aiClearConsensus();
    var d = tfConsensusData(c, baseHour);
    function ring(r) { return { type: "scattergeo", mode: "lines", lat: r.lat, lon: r.lon, meta: TF_CONS,
      fill: "toself", fillcolor: "rgba(250,204,21,0.05)", line: { color: "rgba(250,204,21,0.3)", width: 1 },
      hoverinfo: "text", text: r.text, showlegend: false }; }
    Plotly.addTraces(els.map, [
      ring(d.rings[0]), ring(d.rings[1]), ring(d.rings[2]), ring(d.rings[3]),
      { type: "scattergeo", mode: "lines", lat: d.actLat, lon: d.actLon, meta: TF_CONS_ACT,
        line: { color: "rgba(255,255,255,0.95)", width: 3 }, hoverinfo: "text", text: ACT_HOVER, showlegend: false },
      { type: "scattergeo", mode: "lines+markers", lat: d.lat, lon: d.lon, meta: TF_CONS,
        line: { color: "rgb(250,204,21)", width: 3 },
        marker: { size: 7, color: d.cols, line: { width: 1.6, color: "rgba(250,204,21,0.95)" } },
        text: d.txt, hoverinfo: "text", showlegend: false }
    ]);
    consensusTraceCount = 6;
    els.hindcastBtn.setAttribute("aria-pressed", "true"); els.hindcastBtn.classList.add("is-on");
    var yr = currentStorm && Number(currentStorm.season);
    var inSample = yr >= 1980 && yr <= 2015;
    aiSetHindcastStatus("\uD83E\uDDED My AI model on " + (currentStorm.name || "this storm")
      + " \u2014 a consensus forecast from the storm's CURRENT position, combining every initialisation up to "
      + "now (" + c.n + ") by minimum-variance weighting over lead time, Kalman/RTS smoothed. Dots are coloured "
      + "by predicted category; hover for wind, pressure, RMW and the 34/50/64 kt radii, and the faint rings are "
      + "its predicted gale radius. WHITE is what actually happened from here on \u2014 the gap is the model's "
      + "real error. Press play and the forecast re-runs from each new position. "
      + (inSample ? "\u26A0\uFE0F This storm (" + yr + ") is in the model's TRAINING data; try a 2020+ storm or "
          + "Tip 1979 for an honest out-of-sample view. " : "")
      + "Experimental, not an official forecast.", "on");
  }
  // Nothing forecastable from here: clear the forecast and its rings, but keep showing
  // whatever real track remains ahead so the panel doesn't just go blank.
  function aiBlankConsensus(baseHour) {
    var idx = tfTraceIdx(TF_CONS).concat(tfTraceIdx(TF_CONS_ACT)).sort(function (a, b) { return a - b; });
    if (idx.length !== 6) return;
    var actLat = [], actLon = [];
    (currentStorm.pts || []).forEach(function (p) {
      if (p.la != null && p.h != null && p.h >= baseHour - 0.01) { actLat.push(p.la); actLon.push(p.lo); }
    });
    Plotly.restyle(els.map, { lat: [[], [], [], [], actLat, []], lon: [[], [], [], [], actLon, []] },
      [idx[0], idx[1], idx[2], idx[3], idx[4], idx[5]]);
  }
  // In-place restyle so the forecast follows the playhead without flicker.
  function aiUpdateConsensus(c, baseHour) {
    var idx = tfTraceIdx(TF_CONS).concat(tfTraceIdx(TF_CONS_ACT)).sort(function (a, b) { return a - b; });
    if (idx.length !== 6) { aiDrawConsensus(c, baseHour); return; }
    var d = tfConsensusData(c, baseHour), i0 = idx[0];
    Plotly.restyle(els.map, {
      lat: [d.rings[0].lat, d.rings[1].lat, d.rings[2].lat, d.rings[3].lat, d.actLat, d.lat],
      lon: [d.rings[0].lon, d.rings[1].lon, d.rings[2].lon, d.rings[3].lon, d.actLon, d.lon]
    }, [i0, i0 + 1, i0 + 2, i0 + 3, i0 + 4, i0 + 5]);
    Plotly.restyle(els.map, { text: [d.rings[0].text, d.rings[1].text, d.rings[2].text, d.rings[3].text, ACT_HOVER, d.txt] },
      [i0, i0 + 1, i0 + 2, i0 + 3, i0 + 4, i0 + 5]);
    Plotly.restyle(els.map, { "marker.color": [d.cols] }, [i0 + 5]);
  }
  // ONE control: the single mean forecast (cone + ensemble + mean) from the
  // playhead — literally "predict from HERE" — which follows the animation as
  // it plays. NOT the multi-initialisation consensus: that blends in forecasts
  // from many past starting points, which is a different, harder-to-read thing
  // to show under a "predict from here" button. (tfConsensus/aiDrawConsensus
  // are left in place, just unused by this control, in case they're wanted
  // again — see git history "one prediction only" for why this toggled the
  // other way once before.)
  function aiHindcastToggle() {
    if (appMode !== "track" || viewMode !== "storm" || !currentStorm) return;
    if (hindcastTraceCount > 0 || consensusTraceCount > 0) {      // toggle off
      hindAutoWait = false; aiAutoSave(false);
      aiClearHindcast(); aiClearConsensus(); aiSetHindcastStatus(""); return;
    }
    if (aiLoading) return;
    aiAutoSave(true);
    var initHour = Number(els.slider.value);
    aiLoading = true;
    aiSetHindcastStatus("Loading…", "loading");
    // TrackFormer 1.3's issue list for this storm (one ~5 KB request to the Weather
    // Lab) and Trackformer1.1's published runs, then the one forecast that covers
    // this initialisation. Nothing runs in the browser; the rest of the storm's 1.3
    // forecasts are fetched behind it so play does not stall.
    var sid = currentSid;
    tfEnsureHindRuns(sid, initHour)
      .then(function () {
        if (sid !== currentSid) return true;
        return tfHindResolve(tfHindPick(initHour)).then(function (run) {
          var quick = run ? tfHindForecast(run, initHour) : null;
          if (!quick || sid !== currentSid) return false;
          aiLoading = false;
          aiDrawHindcast(quick, initHour);
          tf12Prefetch(sid, initHour);
          return true;
        });
      })
      .then(function (drawn) {
        if (drawn) { aiLoading = false; return null; }
        // The button says the model can run on this storm, so it should run it.
        // A storm's runs often sit in a narrow window -- a pre-1996 storm has only
        // 1.3's first issue -- and refusing because the scrubber happens to sit
        // elsewhere read as a button that does nothing. Walk outwards from the scrub
        // point and draw the first run that actually renders, saying where it went.
        var cands = tfHindNearestList(initHour).slice(0, 8);
        function tryAt(ci) {
          if (ci >= cands.length || sid !== currentSid) return Promise.resolve(false);
          var nearHour = tfHourForRun(cands[ci]);
          if (nearHour == null) return tryAt(ci + 1);
          return tfHindResolve(cands[ci]).then(function (run) {
            var moved = run ? tfHindForecast(run, nearHour) : null;
            if (!moved || sid !== currentSid) return tryAt(ci + 1);
            aiLoading = false;
            if (els.slider) {
              els.slider.value = String(nearHour);
              els.slider.dispatchEvent(new Event("input", { bubbles: true }));
            }
            aiDrawHindcast(moved, nearHour);
            tf12Prefetch(sid, nearHour);
            aiSetHindcastStatus("Moved to the nearest " + tfModelName(cands[ci]) + " initialisation, "
              + tf12Hhmm(cands[ci].issue_time_utc) + ". " + els.hindcastStatus.textContent, "");
            return true;
          });
        }
        return tryAt(0).then(function (ok) {
          if (ok) return;
          // Genuinely nothing to draw: no run on this storm at all.
          aiLoading = false;
          aiClearHindcast();
          aiSetHindcastStatus(tfHindUnavailable(), "err");
        });
      })
      .catch(function (e) { aiLoading = false; aiSetHindcastStatus(((e && e.message) || String(e)), "err"); });
  }

  // One continuous timeline. The PAST leg comes from JMA best-track (via
  // Digital Typhoon) when available — real position, wind, and storm radius per
  // observation — hours measured back from the JMA analysis time. If that isn't
  // available we fall back to JMA's position-only observed track. The forecast
  // leg is the JMA forecast points (radius + expected intensity).
  function buildTimeline(d) {
    var tl = [];
    var baseMs = (d.points[0] && d.points[0].valid) ? Date.parse(d.points[0].valid.UTC) : null;
    if (d.past && d.past.length && baseMs != null) {
      d.past.forEach(function (o) {
        if (o.timeMs >= baseMs - 1800000) return; // strictly before "now"
        tl.push({ h: (o.timeMs - baseMs) / 3600000, lat: o.lat, lon: o.lon,
          stormKm: o.stormKm, galeKm: o.galeKm, windKt: o.windKt,
          tNum: pointT(d, o.windKt, o.timeMs, true) });   // real CIMSS T for the past
      });
    } else {
      var obs = d.observed || [], N = obs.length;
      for (var i = 0; i < N - 1; i++) {
        tl.push({ h: -6 * (N - 1 - i), lat: obs[i][0], lon: obs[i][1], stormKm: null, galeKm: null, windKt: null, tNum: null });
      }
    }
    // JMA forecasts the storm-force area but not a gale radius, so the outer
    // ring would vanish over the forecast leg. Estimate it by keeping the
    // gale−storm gap measured at "now" (analysis, where both are real), so the
    // two-ring wind field stays continuous. Flagged as estimated in the footer.
    var a0 = d.points[0];
    var galeGap = (a0 && a0.galeKm != null && a0.stormKm != null) ? (a0.galeKm - a0.stormKm) : null;
    d.points.forEach(function (p) {
      var gk = p.galeKm;
      if (gk == null && p.h > 0 && p.stormKm != null && galeGap != null) gk = Math.round(p.stormKm + galeGap);
      tl.push({ h: p.h, lat: p.lat, lon: p.lon, stormKm: p.stormKm, galeKm: gk, windKt: p.windKt,
        tNum: anchoredT(d, p.windKt) });   // CIMSS-anchored expected T
    });
    tl.sort(function (a, b) { return a.h - b.h; });
    return tl;
  }
  function lerpMaybe(x, y, f) {
    if (x == null && y == null) return null;
    if (x == null) return y;
    if (y == null) return x;
    return x + (y - x) * f;
  }
  function tlInterp(tl, t) {
    if (t <= tl[0].h) return tl[0];
    var last = tl[tl.length - 1];
    if (t >= last.h) return last;
    for (var i = 0; i < tl.length - 1; i++) {
      var a = tl[i], b = tl[i + 1];
      if (t >= a.h && t <= b.h) {
        var f = (b.h - a.h) > 0 ? (t - a.h) / (b.h - a.h) : 0;
        return {
          h: t,
          lat: a.lat + (b.lat - a.lat) * f,
          lon: a.lon + (b.lon - a.lon) * f,
          stormKm: lerpMaybe(a.stormKm, b.stormKm, f),
          galeKm: lerpMaybe(a.galeKm, b.galeKm, f),
          windKt: lerpMaybe(a.windKt, b.windKt, f),
          tNum: lerpMaybe(a.tNum, b.tNum, f)
        };
      }
    }
    return last;
  }
  // Draw both wind rings (gale outer, storm inner) + the marker at point p.
  // A ring with no radius collapses to NOTHING, not to a point. These traces are
  // fill:"toself", and a one-vertex polygon makes Plotly's geo path builder throw
  // rather than draw a dot: it walks the ring and reads a second vertex that isn't
  // there. The throw aborts the entire redraw, so every trace after these -- the
  // whole AI overlay, which is added last -- silently fails to render.
  //
  // That is not a rare shape. JMA publishes a 50 kt storm ring only once a storm
  // HAS 50 kt winds, so every tropical storm hits it on the inner ring, on every
  // frame and every zoom. It is why a typhoon showed its Trackformer1.1 route and
  // the tropical storms beside it showed none, with a complete forecast sitting in
  // memory for all of them.
  // Drawn on the overlay (see drawDyn), not by restyling the three sweep traces,
  // which stay empty: a restyle re-projected the whole map on every frame of a
  // sweep that loops for as long as forecast mode is open.
  function restyleSweep(p, pulse) {
    if (fcSweepCircleIdx < 0) return;
    var gale = (p.galeKm > 0) ? circlePolygon(p.lat, p.lon, p.galeKm) : { lat: [], lon: [] };
    var storm = (p.stormKm > 0) ? circlePolygon(p.lat, p.lon, p.stormKm) : { lat: [], lon: [] };
    setDyn("fc", [
      { lat: gale.lat, lon: gale.lon, fill: "rgba(255,205,60,0.06)", stroke: "rgba(255,210,80,0.65)", width: 1 },
      { lat: storm.lat, lon: storm.lon, fill: "rgba(255,120,0,0.14)", stroke: "rgba(255,150,0,0.85)", width: 1.6 },
      { lat: p.lat, lon: p.lon, r: (pulse / 2).toFixed(1), fill: "#ffd54a", stroke: "rgba(20,26,46,0.9)", width: 2 }
    ]);
  }
  // Live readout element (updated per frame; not a full innerHTML rebuild).
  function updateSweepLive(p) {
    var el = document.getElementById("tt-fc-live");
    var chip = document.getElementById("tt-fc-tnum");
    if (!el) return;
    if (!p || p.windKt == null) {   // truly no data (pre-classification / no best-track)
      el.innerHTML = '<span class="tt-fc-live-dot tt-fc-live-dot--past"></span><span class="tt-fc-live-past">replaying observed track…</span>';
      if (chip) { chip.textContent = "T—"; chip.className = "tt-fc-tnum"; }
      return;
    }
    var tnum = fmtT(p.tNum);
    var phase = p.h == null || Math.abs(p.h) < 0.5 ? "now" : (p.h < 0 ? "past" : "fcst");
    var when = phase === "now" ? "now" : (p.h < 0 ? "−" + Math.round(-p.h) + " h" : "+" + Math.round(p.h) + " h");
    var rad = "";
    if (p.stormKm != null && p.galeKm != null) rad = " · storm " + Math.round(p.stormKm) + " / gale " + Math.round(p.galeKm) + " km";
    else if (p.stormKm != null) rad = " · storm radius " + Math.round(p.stormKm) + " km";
    el.innerHTML = '<span class="tt-fc-live-dot"></span>' + when +
      " · ~" + Math.round(p.windKt) + " kt" + (tnum ? " · " + tnum : "") + rad;
    // live Dvorak T chip — past / now / expected, changing with the sweep
    if (chip && tnum) {
      chip.textContent = tnum + (phase === "fcst" ? " exp." : phase === "past" ? " past" : "");
      chip.className = "tt-fc-tnum tt-fc-tnum--" + phase;
    }
  }

  // Sweep the marker + wind-radius circle across the whole timeline, then hold
  // and loop. The past portion plays quicker (it's context); the forecast
  // portion — the point of interest — plays slower. dt-based (frame-rate
  // independent); disabled under prefers-reduced-motion (rests at "now").
  // State lives in fcState so the play/pause/replay/speed controls can drive it.
  var FC_PAST_SECONDS = 6, FC_FUTURE_SECONDS = 9, FC_HOLD_SECONDS = 1.6;
  var FC_DRAW_MS = 0;           // every frame: the sweep is drawn on the overlay now, not by a Plotly geo restyle
  var fcState = null;
  var fcMapVisible = true;      // false while the forecast map is scrolled out of view (animation rests)
  function cancelForecastAnim() {
    if (fcAnim) { cancelAnimationFrame(fcAnim); fcAnim = null; }
  }
  function formatSweepTime(t) {
    if (!fcState || fcState.baseMs == null) {
      return Math.abs(t) < 0.5 ? "now" : (t > 0 ? "+" : "−") + Math.round(Math.abs(t)) + "h";
    }
    var d = new Date(fcState.baseMs + t * 3600000);
    var mm = ("0" + (d.getUTCMonth() + 1)).slice(-2), dd = ("0" + d.getUTCDate()).slice(-2);
    var hh = ("0" + d.getUTCHours()).slice(-2);
    var rel = Math.abs(t) < 0.5 ? "now" : (t > 0 ? "+" : "−") + Math.round(Math.abs(t)) + "h";
    return mm + "-" + dd + " " + hh + "Z · " + rel;
  }
  // Render the sweep (marker + wind-radius circle + live readout) at timeline
  // hour t. syncSlider=false while the user is dragging the slider (so we don't
  // fight their input). Shared by the animation loop and the scrubber.
  function sweepTo(t, pulse, syncSlider) {
    if (!fcState) return;
    var p = tlInterp(fcState.tl, t);
    restyleSweep(p, pulse);
    updateSweepLive(p);
    if (els.fcTime) els.fcTime.textContent = formatSweepTime(t);
    if (syncSlider !== false && els.fcSlider) els.fcSlider.value = t;
  }
  function fcFrame(ts) {
    var s = fcState;
    if (!s || appMode !== "predict" || s.paused || !fcMapVisible) { fcAnim = null; return; }
    var dt = s.lastTs == null ? 0 : Math.min((ts - s.lastTs) / 1000, 0.25);
    s.lastTs = ts;
    var holding = s.holdUntil > 0;
    if (holding) {
      if (ts >= s.holdUntil) { s.holdUntil = 0; holding = false; s.t = s.startH; s.lastDrawTs = 0; aiEnsureOverlay(); }
    } else {
      s.t += (s.t < 0 ? s.pastRate : s.futureRate) * s.speed * dt;
      if (s.t >= s.endH) { s.t = s.endH; s.holdUntil = ts + FC_HOLD_SECONDS * 1000; aiEnsureOverlay(); }
    }
    // The position math above runs every rAF (cheap); the redraw is throttled to
    // ~30fps and frozen entirely during the end-of-loop hold — that's the win.
    if (!holding && ts - (s.lastDrawTs || 0) >= FC_DRAW_MS) {
      s.lastDrawTs = ts;
      sweepTo(s.t, 11 + Math.sin(ts / 180) * 2, true);
    }
    fcAnim = requestAnimationFrame(fcFrame);
  }
  function startForecastAnim(d) {
    cancelForecastAnim();
    var tl = buildTimeline(d);
    if (!tl.length) { fcState = null; return; }
    var startH = tl[0].h, endH = tl[tl.length - 1].h;
    var reduced = false;
    try { reduced = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches; } catch (e) {}
    var baseMs = (d.points[0] && d.points[0].valid) ? Date.parse(d.points[0].valid.UTC) : null;
    fcState = {
      tl: tl, startH: startH, endH: endH, baseMs: baseMs,
      pastRate: Math.max(1, -startH) / FC_PAST_SECONDS,
      futureRate: (endH > 0 ? endH : 1) / FC_FUTURE_SECONDS,
      t: startH, holdUntil: 0, lastTs: null, speed: 1,
      paused: reduced || endH <= 0
    };
    if (els.fcSlider) { els.fcSlider.min = startH; els.fcSlider.max = endH; els.fcSlider.value = fcState.t; }
    if (fcState.paused) {
      fcState.t = Math.max(0, endH);
      sweepTo(fcState.t, 11, true);
    } else {
      fcAnim = requestAnimationFrame(fcFrame);
    }
    syncPlayBtn();
    if (els.fcSpeed) els.fcSpeed.textContent = "1×";
  }
  function toggleForecastPlay() {
    if (!fcState) return;
    fcState.paused = !fcState.paused;
    if (!fcState.paused) { fcState.lastTs = null; if (!fcAnim) fcAnim = requestAnimationFrame(fcFrame); }
    else cancelForecastAnim();
    syncPlayBtn();
  }
  function replayForecastAnim() {
    if (!fcState) return;
    fcState.t = fcState.startH; fcState.holdUntil = 0; fcState.lastTs = null; fcState.paused = false;
    if (!fcAnim) fcAnim = requestAnimationFrame(fcFrame);
    syncPlayBtn();
  }
  function cycleForecastSpeed() {
    if (!fcState) return;
    fcState.speed = fcState.speed >= 2 ? 0.5 : (fcState.speed >= 1 ? 2 : 1);
    if (els.fcSpeed) els.fcSpeed.textContent = fcState.speed + "×";
  }
  function syncPlayBtn() {
    if (!els.fcPlay) return;
    var paused = !fcState || fcState.paused;
    els.fcPlay.textContent = paused ? "▶" : "⏸";
    els.fcPlay.setAttribute("aria-label", paused ? "Play forecast animation" : "Pause forecast animation");
  }

  // Intensity color for a JMA 10-min wind (kt), on JMA's own scale — the same
  // TD/TS/STS/TY palette the category badge uses, so the forecast timeline reads
  // in one visual language. Null wind (pre-classification) → muted.
  function fcWindColor(kt) {
    if (kt == null) return "rgba(152,162,189,0.5)";
    if (kt < 34) return CAT_COLOR.TD;
    if (kt < 48) return CAT_COLOR.TS;
    if (kt < 64) return CAT_COLOR.STS;
    return CAT_COLOR.TY;
  }

  function updateForecastPanel(d) {
    if (!els.predictPanel) return;
    var a = d.points[0];
    // JMA reports nothing but a position for a depression -- no wind, no
    // gusts, no forecast points -- so every box read "—" even though the
    // precomputed model run had the whole thing. Fill the gaps from TrackFormer 1.3
    // where JMA is silent and 1.3 has a current run (never 1.1), and label them,
    // because a number with no source on it is worse than a dash.
    var pre12 = tfLive12For(d.tcId, d);
    var pre = pre12;
    var preName = (pre && pre.model) || "TrackFormer", preTag = preName.replace("TrackFormer ", "TF");
    var vm = (pre && (pre.w10_kt || pre.vmax_kt)) || null;   // JMA's boxes are 10-minute wind
    var vp = (pre && pre.pres_hpa) || null;
    var tf11tag = ' <small class="tt-tf11-src">' + preTag + '</small>';
    var tf11wind = ' <small class="tt-tf11-src">' + preTag + ' · from pressure</small>';
    var catFull = CAT_NAME[a.catEn] || a.catEn || "Tropical cyclone";
    var badge = catFull + (a.intensity ? " · " + a.intensity : "") + (a.scale ? " · " + a.scale : "");
    var move = (a.course || "") + (a.speedKt != null ? " " + a.speedKt + " kt" : "");
    var curT = fmtT(anchoredT(d, a.windKt));   // CIMSS current real T
    var rows = d.points.slice(1).map(function (p) {
      var when = p.valid ? p.valid.UTC.slice(5, 16).replace("T", " ") + "Z" : "";
      var ft = fmtT(anchoredT(d, p.windKt));
      return '<div class="tt-fc-row" style="--fc-row:' + fcWindColor(p.windKt) + '"><span class="tt-fc-h">+' + p.h + "h</span>" +
        '<span class="tt-fc-when">' + when + "</span>" +
        '<span class="tt-fc-val">' + (p.pressure != null ? p.pressure + " hPa" : "—") +
        (p.windKt != null ? " · " + p.windKt + " kt" : "") + (ft ? " · " + ft : "") + "</span>" +
        '<span class="tt-fc-circ">±' + (p.circleKm != null ? p.circleKm + " km" : "—") + "</span></div>";
    }).join("");
    var issued = d.issue ? d.issue.JST.replace("T", " ").slice(0, 16) : "";

    els.predictPanel.innerHTML =
      '<div class="tt-pred-head">' +
        '<span class="tt-details-name">' + d.name.en + (d.name.jp ? " " + d.name.jp : "") + "</span>" +
        '<span class="tt-details-time">JMA official forecast' + (d.number ? " · Typhoon No." + d.number : "") + "</span>" +
      "</div>" +
      '<div class="tt-fc-badgerow">' +
        '<span class="tt-fc-badge" style="color:' + (CAT_COLOR[a.catEn] || "#fff") + '">' + badge + "</span>" +
        '<span class="tt-fc-tnum" id="tt-fc-tnum" title="Dvorak T-number at the current animation time — past &amp; expected, from best-track / forecast wind via the standard CI-number/wind table">' + (curT || "T—") + "</span>" +
      "</div>" +
      '<div class="tt-fc-live" id="tt-fc-live" aria-live="off"></div>' +
      '<div class="tt-details-grid">' +
        predItem("Pressure", a.pressure != null ? a.pressure + " hPa"
                 : (vp ? Math.round(vp[0]) + " hPa" + tf11tag : "—")) +
        predItem("Max wind", a.windKt != null ? a.windKt + " kt"
                 : (vm ? Math.round(vm[0]) + " kt" + tf11wind : "—")) +
        predItem("Gusts", a.gustKt != null ? a.gustKt + " kt"
                 : (vm ? "~" + Math.round(vm[0] * 1.4) + " kt" + tf11wind : "—")) +
        predItem("Moving", move || "—") +
      "</div>" +
      '<div class="tt-fc-pos">' + fmtLatLon(a.lat, a.lon) + (a.location ? " · " + translateLocation(a.location) : "") + "</div>" +
      '<div class="tt-fc-subhead">5-day forecast · T = Dvorak (± = 70% circle)</div>' +
      '<div class="tt-fc-rows">' + (rows || '<div class="tt-fc-row">' +
        (pre && pre.lats && pre.lats.length
          ? 'JMA issues no forecast points for a tropical depression. The ' + preName + ' route above still ' +
            'covers ' + ((pre.lead_hours && pre.lead_hours[pre.lead_hours.length - 1]) || 120) +
            ' h &mdash; turn the overlay on to see it.'
          : 'No forecast points issued.') + '</div>') + "</div>" +
      '<div class="tt-pred-foot">Forecast &amp; current: <a href="https://www.jma.go.jp/bosai/map.html#contents=typhoon&lang=en" target="_blank" rel="noopener">JMA</a>' +
        (issued ? ", issued " + issued + " JST" : "") +
        '. Past radii via <a href="https://agora.ex.nii.ac.jp/digital-typhoon/" target="_blank" rel="noopener">Digital Typhoon</a> (NII); past Dvorak <b>T</b>-numbers are real satellite ADT from <a href="https://tropic.ssec.wisc.edu/real-time/adt/adt.html" target="_blank" rel="noopener">UW-CIMSS</a>' + (cimssNowT(d) != null ? "" : " (unavailable — T shown from wind)") + '. Forecast T is anchored to that and carried by JMA\'s intensity trend; the forecast outer (gale) ring is estimated. Reissued every few hours.</div>';
  }

  function predItem(label, value, sub) {
    return '<div class="tt-details-item"><span class="tt-details-label">' + label +
      '</span><span class="tt-details-value tt-details-value--sm">' + value +
      (sub ? " <small>" + sub + "</small>" : "") + "</span></div>";
  }

  /* ---------------------------------------------------------------------------
     Controls
     ------------------------------------------------------------------------- */
  // Load a season's shard (if not cached) then run a callback — used by the
  // season-overview mode, which needs the full shard rather than one storm.
  function ensureSeasonThen(cb) {
    var season = els.season.value;
    if (seasonCache[season]) { cb(); return; }
    fetch(DATA_BASE + "seasons/" + season + ".json" + DATA_V)
      .then(function (r) { return r.json(); })
      .catch(function () { return {}; })   // a season may exist only via live NOAA storms
      .then(function (d) { seasonCache[season] = applyLiveToShard(season, fixTaiwanCats(d)); cb(); });
  }

  function setViewMode(mode) {
    viewMode = mode;
    renderModelChip();
    if (els.app) els.app.classList.toggle("is-season", mode === "season");
    if (els.viewStorm) {
      els.viewStorm.classList.toggle("is-active", mode === "storm");
      els.viewStorm.setAttribute("aria-pressed", String(mode === "storm"));
    }
    if (els.viewSeason) {
      els.viewSeason.classList.toggle("is-active", mode === "season");
      els.viewSeason.setAttribute("aria-pressed", String(mode === "season"));
    }
    if (mode === "season") { stopPlay(); ensureSeasonThen(buildSeasonOverview); }
    else if (currentStorm) { buildMap(); }
  }
  if (els.viewStorm) els.viewStorm.addEventListener("click", function () { setViewMode("storm"); });
  if (els.viewSeason) els.viewSeason.addEventListener("click", function () { setViewMode("season"); });

  /* ---- Track / Forecast mode plumbing ------------------------------------ */
  function setAppMode(mode) {
    appMode = mode;
    renderModelChip();
    off.key = null; offSyncUi();
    els.app.classList.toggle("mode-track", mode === "track");
    els.app.classList.toggle("mode-predict", mode === "predict");
    // the season-view chrome (hint, hidden panels) must only apply inside Track
    els.app.classList.toggle("is-season", mode === "track" && viewMode === "season");
    stopPlay();
    cancelForecastAnim();   // rebuilt/ restarted by loadForecastMode when entering Forecast
    stopForecastRefresh();  // only runs while Forecast mode is active
    if (mode === "predict") { loadForecastMode(); startForecastRefresh(); }
    else if (viewMode === "season") { buildSeasonOverview(); }
    else if (currentStorm) { buildMap(); }
  }

  els.mode.addEventListener("change", function () { setAppMode(els.mode.value); });
  // Coming back to the tab after a while? Pull a fresh forecast right away
  // (no-op unless JMA has actually reissued) instead of waiting for the timer.
  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", function () {
      if (!document.hidden && appMode === "predict") refreshForecast();
    });
  }
  if (els.typhoonSelect) els.typhoonSelect.addEventListener("change", function () {
    var d = jmaCache[els.typhoonSelect.value];
    if (d) renderForecast(d);
  });
  if (els.fcPlay) els.fcPlay.addEventListener("click", toggleForecastPlay);
  if (els.fcReplay) els.fcReplay.addEventListener("click", replayForecastAnim);
  if (els.fcSpeed) els.fcSpeed.addEventListener("click", cycleForecastSpeed);
  if (els.aiBtn) els.aiBtn.addEventListener("click", aiToggle);
  if (els.offBtn) els.offBtn.addEventListener("click", function () {
    off.on = !off.on; offSavePrefs(); offRefresh();
  });
  if (els.offChips) els.offChips.addEventListener("click", function (ev) {
    var b = ev.target.closest && ev.target.closest("[data-ag]");
    if (!b || !off.on) return;
    var k = b.getAttribute("data-ag");
    offEn()[k] = !offEn()[k]; offSavePrefs(); offRefresh();
  });
  offSyncUi();
  if (els.hindcastBtn) {
    els.hindcastBtn.addEventListener("click", aiHindcastToggle);
    ["pointerenter", "focus", "touchstart"].forEach(function (ev) {
      els.hindcastBtn.addEventListener(ev, tfWarmHind, { passive: true });
    });
  }

  // Floating-panel collapse. Plotly sizes itself to its container, so every
  // show/hide has to be followed by a resize or the map keeps the old width
  // and leaves a blank strip.
  function afterPanelChange() {
    if (!(window.Plotly && els.map && els.map.data)) return;
    try {
      Plotly.Plots.resize(els.map);
      // Only re-fit while the user is still at the default zoom. Once they
      // have zoomed or panned deliberately, a rotation must not throw that
      // away and snap them back.
      fitMapBoxToDrawing();
      if (!userZoomed) {
        var w = geoWindow(), fit = baseGeoScale();
        currentGeoScale = fit;
        Plotly.relayout(els.map, {
          "geo.projection.scale": fit,
          "geo.center": { lon: w.lon, lat: w.lat },
          "geo.lonaxis.range": w.lonRange.slice(),
          "geo.lataxis.range": w.latRange.slice()
        });
      }
    } catch (e) { /* map not built yet */ }
  }
  function setControlsHidden(hidden) {
    if (!els.app) return;
    els.app.classList.toggle("controls-hidden", hidden);
    if (els.controlsFab) els.controlsFab.setAttribute("aria-expanded", hidden ? "false" : "true");
    afterPanelChange();
  }
  if (els.controlsClose) els.controlsClose.addEventListener("click", function () { setControlsHidden(true); });
  if (els.controlsFab) els.controlsFab.addEventListener("click", function () { setControlsHidden(false); });

  // The model FAB is a proxy for whichever real overlay button the current mode
  // shows -- "Run my AI model" in Track, "Overlay my AI model" in Forecast --
  // so the model is still one implementation with one status line, and the FAB
  // just mirrors it. Its label and pressed state follow the button it stands
  // for, so a screen reader gets the same thing a wide screen shows.
  function activeModelBtn() {
    var predict = els.app && els.app.classList.contains("mode-predict");
    return predict ? els.aiBtn : els.hindcastBtn;
  }
  function syncModelFab() {
    if (!els.modelFab) return;
    var btn = activeModelBtn();
    if (!btn) return;
    var on = btn.getAttribute("aria-pressed") === "true";
    els.modelFab.setAttribute("aria-pressed", on ? "true" : "false");
    els.modelFab.classList.toggle("is-on", on);
    els.modelFab.setAttribute("aria-label", (btn.textContent || "Run my AI model").trim());
  }
  if (els.modelFab) {
    els.modelFab.addEventListener("click", function () {
      var btn = activeModelBtn();
      if (btn) btn.click();
      // The real button flips aria-pressed synchronously for a toggle-off and
      // asynchronously once a run finishes, so mirror on both edges.
      syncModelFab();
      setTimeout(syncModelFab, 60);
    });
    [els.hindcastBtn, els.aiBtn].forEach(function (b) {
      if (b) b.addEventListener("click", function () { setTimeout(syncModelFab, 60); });
    });
  }

  // On touch the controls are a sheet and the legend a card over the map, so
  // both start closed: opening over the map on load hides the thing you came
  // for. Desktop starts with them out, where they cost the map nothing.
  // Re-evaluated on rotation, since a tablet turned landscape can cross the
  // width test even though the pointer test does not change.
  var TOUCH_LAYOUT = "(max-width: 999px), (hover: none) and (pointer: coarse)";
  var narrow = window.matchMedia(TOUCH_LAYOUT);
  var narrowApplied = null;
  function applyNarrowDefaults(isNarrow) {
    if (narrowApplied === isNarrow) return;
    narrowApplied = isNarrow;
    setControlsHidden(isNarrow);
    syncModelFab();
    if (els.app) els.app.classList.toggle("legend-collapsed", isNarrow);
    if (els.legendToggle) els.legendToggle.setAttribute("aria-expanded", isNarrow ? "false" : "true");
  }
  applyNarrowDefaults(narrow.matches);
  if (narrow.addEventListener) narrow.addEventListener("change", function (e) { applyNarrowDefaults(e.matches); });
  else if (narrow.addListener) narrow.addListener(function (e) { applyNarrowDefaults(e.matches); });

  // Plotly measures its container once and keeps that size. Anything that
  // changes the box afterwards -- a rotation, iOS collapsing its toolbar, the
  // host marking us pinned after we have already drawn -- leaves the canvas at
  // the old size inside a larger div. That is how a 741px box ended up holding
  // a 460px plot with 280px of dead panel under it.
  //
  // So watch the element itself rather than guessing at the moments it might
  // change. The guard compares Plotly's own canvas size with the container and
  // does nothing when they already agree, which is what stops the box-fit below
  // (which sets a height) from bouncing off this and looping.
  var roTimer = null;
  function mapBoxChanged() {
    if (roTimer) clearTimeout(roTimer);
    roTimer = setTimeout(function () {
      if (!(window.Plotly && els.map && els.map._fullLayout)) return;
      var r = els.map.getBoundingClientRect();
      var fl = els.map._fullLayout;
      if (Math.abs(fl.width - r.width) < 2 && Math.abs(fl.height - r.height) < 2) return;
      afterPanelChange();
    }, 120);
  }
  if (window.ResizeObserver && els.map) new ResizeObserver(mapBoxChanged).observe(els.map);
  // A height fitted for the last box must not survive into a new one. After
  // a rotation the map kept its portrait height as an inline style, which
  // beats the stylesheet's height for the new orientation, and the fit then
  // saw a box that already matched its drawing and closed nothing -- a 534px
  // map on a 242px watch face. Clearing it hands the box back to CSS and the
  // observer refits from there.
  //
  // But only when the WIDTH changed. On a phone the height changes constantly
  // without a rotation: Safari's toolbar folds away as you scroll, and inside
  // the host's iframe every re-measure of our content resizes the frame. The
  // first version of this cleared on every resize, so each of those threw the
  // map back to its stylesheet height for a frame, the fit pulled it down
  // again, the content height changed, the host resized the frame, and that
  // fired the next resize -- the page "kept jumping up and down". A rotation
  // is the one case that needs the reset, and a rotation changes the width.
  var lastResizeWidth = window.innerWidth;
  window.addEventListener("resize", function () {
    var w = window.innerWidth;
    if (Math.abs(w - lastResizeWidth) >= 2) {
      lastResizeWidth = w;
      if (els.map) els.map.style.height = "";
      var shell = els.map && els.map.parentElement;
      if (shell && shell.classList.contains("tt-map-shell")) shell.style.height = "";
    }
    mapBoxChanged();
  });

  if (els.legendToggle) {
    els.legendToggle.addEventListener("click", function () {
      var collapsed = els.app.classList.toggle("legend-collapsed");
      els.legendToggle.setAttribute("aria-expanded", collapsed ? "false" : "true");
      els.legendToggle.setAttribute("aria-label", collapsed ? "Expand legend" : "Collapse legend");
    });
  }

  // Rest the forecast sweep when its map isn't on screen: no point spending
  // frames (and Plotly redraws) animating a map the user has scrolled past.
  // rAF already idles on a hidden tab; this covers scrolled-out-of-view.
  if (window.IntersectionObserver && els.map) {
    new IntersectionObserver(function (entries) {
      var vis = entries[entries.length - 1].isIntersecting;
      if (vis === fcMapVisible) return;
      fcMapVisible = vis;
      if (appMode !== "predict" || !fcState) return;
      if (vis && !fcState.paused && !fcAnim) { fcState.lastTs = null; fcAnim = requestAnimationFrame(fcFrame); }
      else if (!vis) cancelForecastAnim();
    }, { threshold: 0.04 }).observe(els.map);
  }
  if (els.fcSlider) els.fcSlider.addEventListener("input", function () {
    if (!fcState) return;
    fcState.paused = true; fcState.holdUntil = 0; fcState.lastTs = null;
    cancelForecastAnim();
    syncPlayBtn();
    fcState.t = Number(els.fcSlider.value);
    sweepTo(fcState.t, 11, false); // false: don't write back to the slider being dragged
  });

  /* ---- Track controls ---------------------------------------------------- */
  els.season.addEventListener("change", function () {
    populateStorms(els.season.value);
    updateEnsoBadge();
    if (appMode === "track" && viewMode === "season") { ensureSeasonThen(buildSeasonOverview); return; }
    if (els.storm.options.length) {
      els.storm.selectedIndex = 0;
      loadStorm(els.season.value, els.storm.value);
    }
  });
  els.storm.addEventListener("change", function () {
    if (appMode === "track" && viewMode === "season") setViewMode("storm");
    loadStorm(els.season.value, els.storm.value);
  });
  els.standard.addEventListener("change", function () {
    standard = els.standard.value;
    // Forecast mode: recolour the AI overlay, JMA's points and the official
    // forecasts on the new scale, keep everything else.
    if (appMode === "predict") {
      aiRedrawLive();
      var d = els.typhoonSelect && jmaCache[els.typhoonSelect.value];
      if (d && fcJmaTraceIdx >= 0 && els.map.data && els.map.data[fcJmaTraceIdx]) {
        Plotly.restyle(els.map, { "marker.color": [jmaCatColors(d.points)],
          text: [d.points.map(function (p, i) { return jmaPointText(p, i ? "+" + p.h + " h" : "now"); })] }, [fcJmaTraceIdx]);
      }
      offRefresh();
      return;
    }
    if (!currentStorm || appMode !== "track" || viewMode !== "storm") return;
    var hindOn = hindcastTraceCount > 0, h = Number(els.slider.value);
    buildMap();
    buildChart();
    buildLegend();
    updateReadout();
    // The rebuild wipes the AI overlay; switching scale should recolour it, not remove it.
    if (hindOn) {
      var run = tfHindReady(tfHindPick(h)), fc = run ? tfHindForecast(run, h) : null;
      if (fc) aiDrawHindcast(fc, h);
    }
  });
  // Redraw the live overlay in place (new colours), keeping its status line.
  function aiRedrawLive() {
    if (!aiLastFc || aiTraceCount === 0 || !els.map.data) return;
    var n = els.map.data.length, idx = [];
    for (var i = n - aiTraceCount; i < n; i++) idx.push(i);
    Plotly.deleteTraces(els.map, idx);
    aiTraceCount = 0;
    var msg = els.aiStatus ? els.aiStatus.textContent : "", cls = els.aiStatus ? els.aiStatus.className : "";
    aiDrawForecast(aiLastFc);
    if (els.aiStatus) { els.aiStatus.textContent = msg; els.aiStatus.className = cls; }
  }
  [els.r34, els.r50, els.r64].forEach(function (cb) {
    cb.addEventListener("change", function () { if (currentStorm) updateDynamic(); });
  });
  els.slider.addEventListener("input", function () {
    stopPlay();
    currentHour = Number(els.slider.value);
    renderScrub();
    hindcastFollowTick();          // estimate follows a manual scrub too (throttled)
    consensusFollowTick();         // actual track walks out to the playhead
  });
  els.slider.addEventListener("change", function () {    // settle on release
    hindcastFollowTick(true); consensusFollowTick(true);
    if (hindcastTraceCount > 0 && currentSid) tf12Prefetch(currentSid, Number(els.slider.value));
  });
  els.play.addEventListener("click", togglePlay);

  // Build the climatology chart the first time its panel is opened (a collapsed
  // <details> has zero width, which would make Plotly lay it out wrong).
  if (els.clim) {
    els.clim.addEventListener("toggle", function () {
      if (els.clim.open) { buildClimChart(); if (typeof Plotly !== "undefined") Plotly.Plots.resize(els.climChart); }
    });
  }

  /* ---------------------------------------------------------------------------
     Map zoom — scroll/pinch already works (scrollZoom is on), these buttons
     make it discoverable and give touch/trackpad users an explicit control.
     ------------------------------------------------------------------------- */
  function zoomBy(factor) {
    userZoomed = true;
    currentGeoScale = Math.max(0.5, Math.min(currentGeoScale * factor, 20));
    Plotly.relayout(els.map, { "geo.projection.scale": currentGeoScale });
  }
  els.zoomIn.addEventListener("click", function () { zoomBy(1.5); });
  els.zoomOut.addEventListener("click", function () { zoomBy(1 / 1.5); });
  els.zoomReset.addEventListener("click", function () {
    userZoomed = false;
    currentGeoScale = baseGeoScale();
    Plotly.relayout(els.map, {
      "geo.projection.scale": currentGeoScale,
      "geo.center": { lon: geoWindow().lon, lat: geoWindow().lat },
      "geo.lonaxis.range": geoWindow().lonRange.slice(),
      "geo.lataxis.range": geoWindow().latRange.slice()
    });
  });

  /* Keyboard control of the map.
     There was none: on an iPad with a Magic Keyboard, or any laptop, the
     arrow keys did nothing over the map and the only way to pan was to drag.
     A pointer device that has a keyboard should be able to use it.

     The map takes focus so the keys have somewhere to land, and the handler
     is scoped to it so arrows still scroll the page everywhere else. */
  (function bindMapKeys() {
    if (!els.map) return;
    els.map.setAttribute("tabindex", "0");
    els.map.setAttribute("role", "application");
    els.map.setAttribute("aria-label",
      "Storm track map. Arrow keys pan, plus and minus zoom, 0 resets, ? lists every key.");

    // Plotly's drag layer preventDefaults the mousedown, and that also cancels
    // the focus a click would have given this element -- so after clicking the
    // map the arrows still went to the page. Take focus ourselves, without
    // scrolling the frame to do it.
    els.map.addEventListener("pointerdown", function () {
      try { els.map.focus({ preventScroll: true }); } catch (e) { els.map.focus(); }
    }, true);

    function pan(dLon, dLat) {
      var g = (els.map._fullLayout && els.map._fullLayout.geo) || null;
      if (!g || !g.center) return;
      // Step with the zoom: a fixed step crawls when zoomed in and leaps
      // across the basin when zoomed out.
      var step = 8 / Math.max(0.35, currentGeoScale);
      userZoomed = true;
      Plotly.relayout(els.map, {
        "geo.center.lon": g.center.lon + dLon * step,
        "geo.center.lat": Math.max(-85, Math.min(85, g.center.lat + dLat * step))
      });
    }

    els.map.addEventListener("keydown", function (ev) {
      // Leave the browser's own shortcuts alone.
      if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
      var k = ev.key, handled = true;
      if (k === "ArrowLeft") pan(-1, 0);
      else if (k === "ArrowRight") pan(1, 0);
      else if (k === "ArrowUp") pan(0, 1);
      else if (k === "ArrowDown") pan(0, -1);
      else if (k === "+" || k === "=") zoomBy(1.5);
      else if (k === "-" || k === "_") zoomBy(1 / 1.5);
      else if (k === "0") { if (els.zoomReset) els.zoomReset.click(); }
      else handled = false;
      if (handled) { ev.preventDefault(); ev.stopPropagation(); }
    });
  })();

  /* Page-wide keys. Everything a pointer does with the play button, the slider
     and the two pickers, a keyboard can do without reaching for it -- an iPad
     with a Magic Keyboard as much as a desktop. Scoped away from form fields
     so a select's own type-ahead and the slider's own arrow handling are never
     hijacked; the one exception is Space on the slider, which there would do
     nothing, so it plays. Buttons keep Space too, or the play button would
     toggle twice. The map's own handler (above) takes the arrows and stops
     propagation, so nothing here fires twice. */
  (function bindGlobalKeys() {
    var help = document.getElementById("tt-kbd-help");
    var helpBtn = document.getElementById("tt-kbd-btn");
    var helpClose = document.getElementById("tt-kbd-close");

    function tagOf(t) { return t && t.tagName ? t.tagName.toLowerCase() : ""; }
    function inField(t) {
      var tag = tagOf(t);
      if (tag === "select" || tag === "textarea" || (t && t.isContentEditable)) return true;
      return tag === "input" && t.type !== "range";
    }
    function showHelp(on) {
      if (!help) return;
      help.hidden = !on;
      if (on && helpClose) helpClose.focus();
    }
    if (helpBtn) helpBtn.addEventListener("click", function () { showHelp(help.hidden); });
    if (helpClose) helpClose.addEventListener("click", function () { showHelp(false); });
    if (help) help.addEventListener("click", function (ev) { if (ev.target === help) showHelp(false); });

    function stepHours(dh) {
      if (!currentStorm) return;
      stopPlay();
      var max = Number(els.slider.max) || 0;
      currentHour = Math.max(0, Math.min(max, currentHour + dh));
      els.slider.value = currentHour;
      renderScrub();
      hindcastFollowTick(true);
      consensusFollowTick(true);
    }
    function pick(sel, dir) {
      if (!sel || !sel.options.length) return;
      var i = sel.selectedIndex + dir;
      if (i < 0 || i >= sel.options.length) return;
      sel.selectedIndex = i;
      sel.dispatchEvent(new Event("change", { bubbles: true }));
    }

    document.addEventListener("keydown", function (ev) {
      if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
      // Any key at all means there is a keyboard: reveal the "?" button.
      if (els.app && !els.app.classList.contains("has-keyboard")) els.app.classList.add("has-keyboard");
      var k = ev.key, tag = tagOf(ev.target);
      if (k === "Escape") {
        if (help && !help.hidden) { showHelp(false); ev.preventDefault(); }
        return;
      }
      if (inField(ev.target)) return;
      if (k === "?") { showHelp(help && help.hidden); ev.preventDefault(); return; }
      if (k === " " && (tag === "button" || tag === "a")) return;   // theirs
      var track = els.app && els.app.classList.contains("mode-track");
      var handled = true;
      if (k === " " || k === "Spacebar") { if (track && viewMode === "storm") togglePlay(); else handled = false; }
      else if (k === "." || k === ">") stepHours(ev.shiftKey ? 24 : 3);
      else if (k === "," || k === "<") stepHours(ev.shiftKey ? -24 : -3);
      else if (k === "Home") stepHours(-1e9);
      else if (k === "End") stepHours(1e9);
      else if (k === "n" || k === "N") pick(ev.shiftKey ? els.season : els.storm, 1);
      else if (k === "p" || k === "P") pick(ev.shiftKey ? els.season : els.storm, -1);
      else if (k === "v" || k === "V") { if (track) setViewMode(viewMode === "season" ? "storm" : "season"); else handled = false; }
      else if (k === "c" || k === "C") setControlsHidden(!(els.app && els.app.classList.contains("controls-hidden")));
      else if (k === "l" || k === "L") { if (els.legendToggle) els.legendToggle.click(); else handled = false; }
      else if (k === "+" || k === "=") zoomBy(1.5);
      else if (k === "-" || k === "_") zoomBy(1 / 1.5);
      else if (k === "0") { if (els.zoomReset) els.zoomReset.click(); }
      else handled = false;
      if (handled) ev.preventDefault();
    });
  })();

  // Every storm plays out in the same real-world duration (~18s) regardless
  // of how many days it actually lasted, so short and long-lived storms
  // both feel like a normal-length clip rather than a rushed or endless one.
  var PLAYBACK_SECONDS = 18;

  function togglePlay() {
    if (playRaf) { stopPlay(); return; }
    if (currentHour >= Number(els.slider.max)) currentHour = 0;
    // the AI forecasts still to fetch, in the order this run of play will reach them
    if (hindcastTraceCount > 0 && currentSid) tf12Prefetch(currentSid, currentHour);
    els.play.textContent = "⏸";
    els.play.setAttribute("aria-label", "Pause track animation");
    var lastTs = null;
    var totalHours = Number(els.slider.max);
    var rate = totalHours / PLAYBACK_SECONDS;
    function tick(ts) {
      var dt = lastTs == null ? 0 : Math.min((ts - lastTs) / 1000, 0.25);
      lastTs = ts;
      currentHour += rate * dt;
      if (currentHour >= totalHours) { currentHour = totalHours; }
      els.slider.value = currentHour;
      renderScrub();
      if (currentHour >= totalHours) { hindcastFollowTick(true); consensusFollowTick(); stopPlay(); return; }
      hindcastFollowTick();         // re-forecast from the moving playhead (throttled, in place)
      consensusFollowTick();        // and the real track keeps drawing itself out
      playRaf = requestAnimationFrame(tick);
    }
    playRaf = requestAnimationFrame(tick);
  }
  function stopPlay() {
    if (playRaf) { cancelAnimationFrame(playRaf); playRaf = null; }
    if (hindHoverPending) { clearTimeout(hindHoverTimer); hindHoverTimer = setTimeout(hindHoverFlush, 150); }
    els.play.textContent = "▶";
    els.play.setAttribute("aria-label", "Play track animation");
  }
})();
