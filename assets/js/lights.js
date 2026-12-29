/* lights.js: the opening of Store Stats and PyPI Stats. Every app is a tower of lights, one light for ten real
   downloads, and the towers grow in the order the downloads happened. It reads the same files as the page below it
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
          return { id: a.id, name: a.name + (apple ? "" : / \(Windows\)$/.test(a.name) ? "" : " (Windows)"), rows: rows.map(function (r) { return [r.date, (apple && r.dl_first_time != null ? r.dl_first_time : r.installs) || 0]; }) };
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
    // six towers at most; the small apps share the last one
    var TOP = 6, PER = 10, towers = apps.slice(0, TOP), rest = apps.slice(TOP);
    if (rest.length) towers.push({ name: rest.length + " more", n: rest.reduce(function (t, a) { return t + a.n; }, 0), color: "#8d99ad",
      rows: rest.reduce(function (t, a) { return t.concat(a.rows); }, []) });
    // days in order; inside one day the apps are mixed evenly
    var days = {}, who = [], when = [];
    towers.forEach(function (a, i) {
      a.color = a.color || COLORS[i % COLORS.length]; a.lights = Math.max(1, Math.round(a.n / PER));
      a.rows.forEach(function (r) { for (var k = 0; k < r[1]; k++) (days[r[0]] = days[r[0]] || []).push([(k + .5) / r[1], i]); });
    });
    Object.keys(days).sort().forEach(function (d) { days[d].sort(function (x, y) { return x[0] - y[0] || x[1] - y[1]; }).forEach(function (x) { who.push(x[1]); when.push(d); }); });
    var N = who.length, key = $("[data-lights-key]"), num = $("[data-lights-n]"), say = $("[data-lights-say]");
    towers.forEach(function (a) {
      var li = document.createElement("li"), ic = document.createElement("span"), b = document.createElement("b"), nm = document.createElement("em"), f = (window.SS_ICONS || {})[a.id];
      // a long name may break between its words, ManimStudio after Manim
      li.style.setProperty("--c", a.color); ic.className = "lights__icon";
      if (f) { var im = new Image(); im.alt = ""; im.src = "assets/img/app-icons/" + f[0] + ".webp"; ic.appendChild(im); }
      a.name.replace(/([a-z])([A-Z])/g, "$1\n$2").split("\n").forEach(function (w, k) { if (k) nm.appendChild(document.createElement("wbr")); nm.appendChild(document.createTextNode(w)); }); a.label = b; b.textContent = "0";
      if (f || store) li.appendChild(ic);
      li.appendChild(b); li.appendChild(nm); key.appendChild(li);
    });

    var ctx = cv.getContext("2d"), W, H, dpr, step, across, colW, sprites;
    var seen, born, at;                       // downloads counted, birth time of every light, position in the queue
    function size() {
      dpr = Math.min(2, window.devicePixelRatio || 1); W = cv.clientWidth; H = cv.clientHeight; if (!W || !H) return;
      cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); colW = W / towers.length;
      var most = towers[0].lights;            // the largest spacing at which the tallest tower still fits
      for (step = 16; step > 2; step -= .1) { across = Math.max(1, Math.floor(colW * .72 / step)); if (Math.ceil(most / across) * step <= H - 14) break; }
      sprites = towers.map(function (a) {
        var c = document.createElement("canvas"), r = step * 1.5 * dpr, x = c.getContext("2d"), g; c.width = c.height = Math.ceil(r * 2);
        g = x.createRadialGradient(r, r, 0, r, r, r); g.addColorStop(0, a.color + "66"); g.addColorStop(1, a.color + "00"); x.fillStyle = g; x.fillRect(0, 0, 2 * r, 2 * r);
        x.fillStyle = a.color; x.beginPath(); x.arc(r, r, step * .33 * dpr, 0, 7); x.fill();
        return c;
      });
    }
    function reset() { seen = towers.map(function () { return 0; }); born = towers.map(function () { return []; }); at = 0; }
    function count(n, now) {
      for (; at < n; at++) {
        var i = who[at], a = towers[i]; seen[i]++;
        while (born[i].length < Math.min(a.lights, seen[i] === a.n ? a.lights : Math.floor(seen[i] / PER))) born[i].push(now);
      }
      towers.forEach(function (a, i) { a.label.textContent = fmt(seen[i]); });
      num.textContent = fmt(n);
      say.textContent = (store ? "downloads" : "installs, mirrors removed") + (n < N ? ", " + new Date(when[Math.max(0, n - 1)] + "T00:00:00Z").toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" })
        : ". One light is ten " + (store ? "downloads." : "installs.") + (missing ? " Some numbers did not load." : ""));
    }
    function draw(now) {
      if (!W || !H) return false;
      var moving = false; ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, cv.width, cv.height);
      towers.forEach(function (a, i) {
        var s = sprites[i], x0 = colW * (i + .5) - (across - 1) * step / 2;
        ctx.globalAlpha = .55; ctx.fillStyle = a.color; ctx.fillRect(colW * (i + .5) * dpr - across * step / 2 * dpr, (H - 2) * dpr, across * step * dpr, 1.5 * dpr);
        born[i].forEach(function (t, k) {
          var age = Math.min(1, (now - t) / 450), fall = (1 - age) * (1 - age) * 70; if (age < 1) moving = true;
          ctx.globalAlpha = .25 + .75 * age;
          ctx.drawImage(s, (x0 + k % across * step) * dpr - s.width / 2, (H - 8 - step / 2 - Math.floor(k / across) * step - fall) * dpr - s.height / 2);
        });
      });
      ctx.globalAlpha = 1; return moving;
    }
    var t0 = 0, SECONDS = 6.5, done = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    size(); reset();
    function frame(t) {
      t0 = t0 || t; var x = Math.min(1, (t - t0) / 1000 / SECONDS), n = Math.round(N * (x < .5 ? 2 * x * x : 1 - 2 * (1 - x) * (1 - x)));
      if (!done) { count(Math.max(1, n), t); done = x === 1; }
      if (draw(t) || !done) requestAnimationFrame(frame);
    }
    if (done) { count(N, -1e4); draw(0); } else requestAnimationFrame(frame);
    addEventListener("resize", function () { if (cv.clientWidth !== W || cv.clientHeight !== H) { size(); if (done) draw(1e12); } });
  });
})();
