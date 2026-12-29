/* lights.js: the opening of Store Stats and PyPI Stats. One light is one real download, placed in time order on a
   sunflower spiral: the oldest in the middle, the newest at the edge. It reads the same files as the page below it
   (window.ssGet hands out one request per file) and counts the same way: Microsoft installs, Apple first-time
   downloads, PyPI installs without mirrors. With reduced motion the finished picture is there at once. */
(function () {
  "use strict";
  var cv = document.querySelector("canvas[data-lights]"); if (!cv) return;
  var COLORS = ["#4da3ff", "#3ddc97", "#ff7ab6", "#ffb02e", "#b980ff", "#35e0e8", "#ff5f5f", "#d6e04a", "#ff8a3d", "#1fb5a0", "#c9d1e6", "#e254d8", "#8fa3ff"];
  var get = window.ssGet || function (u) { return fetch(u).then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; }); };
  var store = cv.getAttribute("data-lights") === "store";
  var $ = function (s) { return document.querySelector(s); }, fmt = function (n) { return n.toLocaleString("en-US"); };

  function load() {
    if (!store) return Promise.all(["rmt-denoise", "python-to-binary", "narrate", "ollama-installer", "cairometal"].map(function (n) {
      return get("assets/pypi-tracker/data/" + n + ".json").then(function (d) {
        return d && { name: d.package, rows: d.rows.map(function (r) { return [r.date, r.without_mirrors || 0]; }) };
      });
    }));
    return Promise.all(["assets/store-tracker/data/", "assets/appstore-tracker/data/"].map(function (b, apple) {
      return get(b + "index.json").then(function (list) {
        return Promise.all((list || []).map(function (a) { return get(b + a.id + ".json").then(function (d) {
          if (!d) return null;
          var rows = (apple ? d.rows : d.daily_rows) || [];
          if (apple && rows.some(function (r) { return r.dl_first_time != null; })) rows = rows.filter(function (r) { return r.dl_first_time != null; });
          return { name: a.name + (apple ? "" : / \(Windows\)$/.test(a.name) ? "" : " (Windows)"), rows: rows.map(function (r) { return [r.date, (apple && r.dl_first_time != null ? r.dl_first_time : r.installs) || 0]; }) };
        }); }));
      });
    })).then(function (x) { return x[0].concat(x[1]); });
  }

  load().then(function (apps) {
    var missing = apps.some(function (a) { return !a; });
    apps = apps.filter(Boolean);
    apps.forEach(function (a) { a.n = a.rows.reduce(function (t, r) { return t + r[1]; }, 0); });
    apps = apps.filter(function (a) { return a.n > 0; }).sort(function (a, b) { return b.n - a.n; });
    if (!apps.length) return;
    // days in order; inside one day the apps are mixed evenly
    var days = {}, who = [], when = [];
    apps.forEach(function (a, i) { a.rows.forEach(function (r) { for (var k = 0; k < r[1]; k++) (days[r[0]] = days[r[0]] || []).push([(k + .5) / r[1], i]); }); });
    Object.keys(days).sort().forEach(function (d) { days[d].sort(function (x, y) { return x[0] - y[0] || x[1] - y[1]; }).forEach(function (x) { who.push(x[1]); when.push(d); }); });
    var N = who.length, key = $("[data-lights-key]"), num = $("[data-lights-n]"), say = $("[data-lights-say]");
    apps.slice(0, 6).forEach(function (a, i) { var li = document.createElement("li"); li.style.setProperty("--c", COLORS[i % COLORS.length]); li.textContent = a.name + " " + fmt(a.n); key.appendChild(li); });
    var rest = apps.slice(6).reduce(function (t, a) { return t + a.n; }, 0);
    if (rest) { var li = document.createElement("li"); li.style.setProperty("--c", "#8d99ad"); li.textContent = (apps.length - 6) + " more " + fmt(rest); key.appendChild(li); }
    var col = function (i) { return i < 6 ? COLORS[i % COLORS.length] : "#8d99ad"; };

    var ctx = cv.getContext("2d"), back = document.createElement("canvas"), bx = back.getContext("2d"), W, c, drawn = 0, G = Math.PI * (3 - Math.sqrt(5));
    function spot(i) { var r = c * Math.sqrt(i + .5), t = i * G; return [W / 2 + r * Math.cos(t), W / 2 + r * Math.sin(t)]; }
    function size() {
      W = Math.round(cv.clientWidth * Math.min(2, window.devicePixelRatio || 1));
      cv.width = cv.height = back.width = back.height = W; c = (W / 2 - 6) / Math.sqrt(N); drawn = 0;
    }
    function to(n) {
      var r = Math.max(.6, c * .62);
      for (; drawn < n; drawn++) { var p = spot(drawn); bx.fillStyle = col(who[drawn]); bx.globalAlpha = .88; bx.beginPath(); bx.arc(p[0], p[1], r, 0, 7); bx.fill(); }
      ctx.clearRect(0, 0, W, W); ctx.drawImage(back, 0, 0);
      if (n < N) { ctx.fillStyle = "#fff"; for (var i = Math.max(0, n - 260); i < n; i++) { var q = spot(i); ctx.globalAlpha = (i - n + 260) / 260; ctx.beginPath(); ctx.arc(q[0], q[1], r * 1.5, 0, 7); ctx.fill(); } ctx.globalAlpha = 1; }
      num.textContent = fmt(n);
      say.textContent = (store ? "downloads" : "installs, mirrors removed") + (n < N ? ", " + new Date(when[Math.max(0, n - 1)] + "T00:00:00Z").toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" })
        : ". One light for each: the oldest in the middle, the newest at the edge." + (missing ? " Some numbers did not load." : ""));
    }
    var n = 0, t0 = 0, done = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    size();
    function step(t) {
      if (done) return;
      t0 = t0 || t; var x = Math.min(1, (t - t0) / 6500); n = Math.round(N * (x < .5 ? 2 * x * x : 1 - 2 * (1 - x) * (1 - x))); to(Math.max(1, n));
      if (x < 1) requestAnimationFrame(step); else done = true;
    }
    if (done) to(N); else requestAnimationFrame(step);
    var w0 = cv.clientWidth;
    addEventListener("resize", function () { if (cv.clientWidth !== w0) { w0 = cv.clientWidth; size(); if (done) to(N); } });
  });
})();
