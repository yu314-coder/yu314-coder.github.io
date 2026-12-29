/* film.js: plays the home page's scenes (assets/css/film.css). A clip is only downloaded when its scene is near, only the
   scene on screen plays, and scenes with data-once stop on their last picture. Nothing is loaded with reduced motion or data saving. */
(function () {
  "use strict";
  var scenes = [].slice.call(document.querySelectorAll(".scene"));
  if (!scenes.length) return;
  var still = window.matchMedia("(prefers-reduced-motion: reduce)").matches || (navigator.connection && navigator.connection.saveData);
  var small = window.matchMedia("(max-width: 700px)").matches;

  function clip(s) {
    if (s._v !== undefined) return s._v;
    var pic = s.querySelector(".scene__pic[data-clip]");
    if (still || !pic) return (s._v = null);
    var v = document.createElement("video");
    v.muted = true; v.playsInline = true; v.setAttribute("playsinline", ""); v.setAttribute("aria-hidden", "true");
    v.loop = !pic.hasAttribute("data-once"); v.preload = "auto"; v.tabIndex = -1;
    v.src = (small && pic.getAttribute("data-clip-small")) || pic.getAttribute("data-clip");
    v.addEventListener("playing", function () { v.classList.add("is-on"); });
    // data-names="0:Text|2.65:Blender Local|...": the caption names what is on screen (seconds: text)
    var cap = s.querySelector(".scene__src"), names = (pic.getAttribute("data-names") || "").split("|").filter(Boolean).map(function (x) {
      var k = x.indexOf(":"); return [parseFloat(x.slice(0, k)), x.slice(k + 1)];
    });
    if (cap && names.length) v.addEventListener("timeupdate", function () {
      var on = names[0][1];
      names.forEach(function (n) { if (v.currentTime >= n[0]) on = n[1]; });
      if (cap.textContent !== on) cap.textContent = on;
    });
    // a project's opening waits in the dark for its clip, because its still shows the END of the clip; if the clip can't play, the still comes back
    if (s.classList.contains("scene--take")) {
      pic.classList.add("is-waiting");
      v.addEventListener("error", function () { pic.classList.remove("is-waiting"); });
    }
    pic.appendChild(v);
    return (s._v = v);
  }

  var queued = false;
  function update() {
    queued = false;
    var h = window.innerHeight, tops = scenes.map(function (s) { return s.getBoundingClientRect(); });
    scenes.forEach(function (s, i) {
      var r = tops[i], n = scenes[i + 1], covered = 0;
      if (n && n.parentNode === s.parentNode && getComputedStyle(s).position === "sticky") {
        covered = Math.min(1, Math.max(0, 1 - tops[i + 1].top / h));
      }
      s.style.setProperty("--covered", covered.toFixed(3));
      if (!r.height) { if (s._v && !s._v.paused) s._v.pause(); return; } // inside a closed tab
      var near = r.top < h * 1.6 && r.bottom > -h * .6, seen = r.top < h * .7 && r.bottom > h * .2 && covered < .97;
      var v = near ? clip(s) : s._v;
      if (!v) return;
      if (seen && !document.hidden) { if (v.paused && !v.ended) { var p = v.play(); if (p) p.catch(function () { if (!document.hidden && v.currentTime === 0) v.parentNode.classList.remove("is-waiting"); }); } }
      else if (!v.paused) v.pause();
    });
  }
  function ask() { if (!queued) { queued = true; requestAnimationFrame(update); } }
  function start() {
    addEventListener("scroll", ask, { passive: true }); addEventListener("resize", ask);
    document.addEventListener("visibilitychange", ask); document.addEventListener("shown.bs.tab", ask); update();
  }
  // the page itself first, the moving pictures after it
  if (document.readyState === "complete") start(); else addEventListener("load", start);
})();

/* The app cards on Home: pointing at a card (or reaching it with the Tab key) plays its clip once from the start.
   Only with a real pointer and without reduced motion; phones keep the still picture. */
(function () {
  "use strict";
  if (!window.matchMedia || !matchMedia("(hover: hover)").matches || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  document.querySelectorAll(".card__pic[data-hover]").forEach(function (pic) {
    var card = pic.parentNode, v;
    function on() {
      if (!v) {
        v = document.createElement("video");
        v.muted = true; v.playsInline = true; v.preload = "auto"; v.src = pic.getAttribute("data-hover"); v.setAttribute("aria-hidden", "true");
        v.addEventListener("playing", function () { v.classList.add("is-on"); });
        v.addEventListener("ended", function () { v.classList.remove("is-on"); });
        pic.appendChild(v);
      }
      if (v.paused) { try { v.currentTime = 0; } catch (e) {} var p = v.play(); if (p) p.catch(function () {}); }
    }
    function off() { if (v) { v.pause(); v.classList.remove("is-on"); } }
    card.addEventListener("mouseenter", on); card.addEventListener("mouseleave", off);
    card.addEventListener("focusin", on); card.addEventListener("focusout", off);
  });
})();
