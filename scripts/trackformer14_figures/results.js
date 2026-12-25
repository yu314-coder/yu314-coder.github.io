/* results.js: start */
(() => {                                       // TrackFormer page, results: read a graph with the pointer, a finger or the arrow keys; lines draw themselves once; rows to swipe on a phone
  const root = document.getElementById('results'); if (!root) return;
  const $$ = (s, e = root) => [...e.querySelectorAll(s)], NAMES = { 14: 'TrackFormer 1.4', g: 'NOAA GFS', m: 'Google DeepMind' }, calm = matchMedia('(prefers-reduced-motion:reduce)');
  const add = (tag, cls, to, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; if (to) to.append(e); return e; };
  const val = s => +s.replace(/,/g, ''), tip = add('div', 'tfp-r-tip', document.querySelector('main') || document.body); tip.setAttribute('role', 'status');
  let open = null;                             // the graph that is being read
  const row = (k, name, value) => { const r = add('div', 'c' + k, tip); add('i', 'm c' + k, r); add('span', '', r, name); add('b', '', r, value); };
  const close = () => { if (!open) return; const p = open; open = null; p.off(); tip.style.display = 'none'; };

  // the readout never covers the ends of the lines, where the names and the last numbers stand: right of the pointer while it fits there, else left of it, else under the graph (above it for a finger)
  function place(box, x, y, touch) {
    tip.style.display = 'block'; const w = tip.offsetWidth, h = tip.offsetHeight, V = document.documentElement.clientWidth;
    let l, t = Math.min(Math.max(y - h / 2, box.top - 6), Math.max(box.top - 6, box.bottom - h + 6));
    if (!touch && x + 16 + w <= box.right - 8) l = x + 16;
    else if (!touch && x - 16 - w >= box.left - 30) l = x - 16 - w;
    else { l = x - w / 2; const up = box.top - h - 12, down = box.bottom + 30, a = up > 118, b = down + h < innerHeight - 8; t = (touch ? a || !b : a && !b) ? up : down; }
    tip.style.transform = `translate(${Math.round(Math.max(8, Math.min(l, V - w - 8)))}px,${Math.round(t)}px)`;
  }

  // ---------- lines
  const plots = $$('.tfp-r-plot'), sea = root.querySelector('.tfp-r-map');
  plots.forEach(p => {
    const heads = p.dataset.x.split('|'), unit = p.dataset.u, n = heads.length, set = p.closest('.tfp-r-set'); let at = -1, marks = [];
    const S = $$('polyline', p).map(l => ({ k: l.dataset.k, name: l.dataset.n, v: l.dataset.v.split(' ') })).sort((a, b) => (b.k === '14') - (a.k === '14')); p.series = S;
    const last = S[0].v.filter(q => q !== '-').length - 1, where = p.closest('[data-sea]')?.dataset.sea;
    p.cross = i => {                           // the line under the pointer and a mark on every curve
      marks.forEach(m => m.parentNode.removeChild(m)); marks = []; at = i > last ? -1 : i; if (at < 0) return;
      const x = 100 * i / (n - 1) + '%', c = add('i', 'cr', p); c.style.left = x; marks = [c];
      [...S].reverse().forEach(s => { const m = add('i', 'm c' + s.k, p); m.style.left = x; m.style.top = 100 - 100 * val(s.v[i]) / p.dataset.hi + '%'; marks.push(m); });
    };
    const peers = set ? $$('.tfp-r-plot', set).filter(q => q !== p) : [];                 // the other graphs of the row show the same hour
    p.show = (i, y, touch) => {
      i = Math.max(0, Math.min(last, i)); if (open !== p) { close(); open = p; } const box = p.getBoundingClientRect();
      if (i !== at) { p.cross(i); peers.forEach(q => q.dataset.x.split('|').length === n && q.cross(i)); }
      tip.replaceChildren(); add('p', '', tip, heads[i]); S.forEach(s => row(s.k, s.name, s.v[i] + (unit === '°' ? '°' : ' ' + unit)));
      if (where && sea) { sea.classList.add('is-on'); $$('[data-sea]', sea).forEach(e => e.classList.toggle('is-on', where === 'Whole globe' || e.dataset.sea === where)); }
      place(box, box.left + box.width * i / (n - 1), y ?? box.top + box.height / 2, touch);
    };
    p.off = () => { [p, ...peers].forEach(q => q.cross(1e9)); if (where && sea) sea.classList.toggle('is-on', false); };
    p.step = d => p.show(at < 0 ? last : at + d);
    p.read = e => { const b = p.getBoundingClientRect(); p.show(Math.round((e.clientX - b.left) / b.width * (n - 1)), e.clientY, e.pointerType === 'touch'); };
  });

  // ---------- one mark for each storm
  $$('.tfp-r-dots').forEach(p => {
    const dots = $$('[data-i]', p).sort((a, b) => a.dataset.b - b.dataset.b), rival = p.dataset.o; let at = -1;
    const centre = d => { const b = d.getBoundingClientRect(); return [b.left + b.width / 2, b.top + b.height / 2]; };
    p.show = (i, y, touch) => {
      if (open !== p) { close(); open = p; } p.off(); at = Math.max(0, Math.min(dots.length - 1, i)); const d = dots[at];
      $$(`.tfp-r-dots [data-i="${d.dataset.i}"]`).forEach(q => { q.classList.add('hv'); q.parentNode.append(q); });      // the same storm lights up in both graphs
      tip.replaceChildren(); add('p', '', tip, d.dataset.l); row(14, NAMES[14], d.dataset.a + ' km'); row(rival === NAMES.g ? 'g' : 'm', rival, d.dataset.b + ' km'); add('div', 'n', tip, d.dataset.n + (d.dataset.n === '1' ? ' forecast' : ' forecasts'));
      const [cx, cy] = centre(d), b = p.getBoundingClientRect(); place({ left: 38, right: document.documentElement.clientWidth, top: b.top, bottom: b.bottom }, cx, cy, touch);
    };
    p.off = () => { $$('.hv').forEach(q => q.classList.toggle('hv', false)); at = -1; };
    p.step = d => p.show(at < 0 ? dots.length - 1 : at + d);
    p.read = e => {
      let best = -1, far = 24; dots.forEach((d, i) => { const [x, y] = centre(d), q = Math.hypot(x - e.clientX, y - e.clientY); if (q < far) { far = q; best = i; } });
      if (best < 0) { if (open === p) close(); } else if (best !== at || open !== p) p.show(best, 0, e.pointerType === 'touch');
    };
  });

  $$('.tfp-r-plot,.tfp-r-dots').forEach(p => {
    // a finger that only scrolls the page opens nothing: the readout comes with a tap, or after a rest of 0.16 s, and then follows the finger
    let rest, held = false, at; const finger = e => e.pointerType === 'touch', up = e => { clearTimeout(rest); if (e.type === 'pointerup' && finger(e) && !held) p.read(e); held = false; };
    p.addEventListener('pointerdown', e => { if (!finger(e)) return p.read(e); at = e; clearTimeout(rest); rest = setTimeout(() => { held = true; p.read(at); }, 160); });
    p.addEventListener('pointermove', e => { at = e; if (!finger(e) || held) p.read(e); }); p.addEventListener('pointerup', up); p.addEventListener('pointercancel', up);
    p.addEventListener('pointerleave', e => { if (e.pointerType !== 'touch' && open === p && !p.matches(':focus-visible')) close(); });
    p.addEventListener('focus', () => { if (p.matches(':focus-visible')) p.step(0); }); p.addEventListener('blur', () => { if (open === p) close(); });
    p.addEventListener('keydown', e => { const d = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key], end = { Home: 0, End: 1e9 }[e.key]; if (d) p.step(d); else if (end != null) p.show(end); else { if (e.key === 'Escape') close(); return; } e.preventDefault(); });
  });
  document.addEventListener('pointerdown', e => { if (open && !open.contains(e.target)) close(); });
  addEventListener('scroll', e => { if (open && e.target.contains(open)) open.matches(':focus-visible') ? open.step(0) : close(); }, { passive: true, capture: true });      // the page or the row of the graph, not some other part of the page that moves

  // ---------- what is not yet in the window draws itself once: when it has been there, below the two bars, for a quarter of a second.  400 px in that time is a jump to a chapter, which uses nothing up on its way
  const parts = $$('.tfp-r-score table,.tfp-r-fig--big,.tfp-r-set');
  if (!calm.matches && window.IntersectionObserver) {
    const wait = new Map(), arm = (t, y) => wait.set(t, setTimeout(draw, 250, t, y));
    const draw = (t, y) => { const now = t.getBoundingClientRect().top; if (Math.abs(now - y) > 400) return arm(t, now); seen.unobserve(t); t.classList.replace('is-wait', 'is-in'); setTimeout(() => t.classList.toggle('is-in', false), 2600); };
    const seen = new IntersectionObserver(list => list.forEach(({ target: t, isIntersecting: yes, boundingClientRect: b }) => { clearTimeout(wait.get(t)); if (yes) arm(t, b.top); }), { rootMargin: '-120px 0px -12% 0px', threshold: .15 });
    parts.forEach(t => { const b = t.getBoundingClientRect(); if (b.top > innerHeight || b.bottom < 0) { t.classList.add('is-wait'); seen.observe(t); } });
  }

  // ---------- phones: the small graphs stand in a row to swipe; a count and two buttons say how many there are
  $$('.tfp-r-hint').forEach(h => {
    const set = h.nextElementSibling, all = [...set.children], of = add('i', '', h), go = ['Previous graph', 'Next graph'].map(t => { const b = add('button', '', h); b.type = 'button'; b.setAttribute('aria-label', t); return b; }); let at = 0;
    h.querySelector('svg').style.display = 'none';
    const left = i => all[i].offsetLeft - all[0].offsetLeft, look = () => { const x = set.scrollLeft, end = x + set.clientWidth > set.scrollWidth - 4; at = end && x > 4 ? all.length - 1 : all.findIndex((_, i) => i === all.length - 1 || left(i + 1) + left(i) > 2 * x); of.textContent = `${at + 1} / ${all.length}`; go.forEach((b, j) => b.setAttribute('aria-disabled', at === (j ? all.length - 1 : 0))); };
    go.forEach((b, j) => b.addEventListener('click', () => { const i = Math.max(0, Math.min(all.length - 1, at + (j ? 1 : -1))); set.scrollTo({ left: left(i), behavior: calm.matches ? 'auto' : 'smooth' }); }));
    set.addEventListener('scroll', look, { passive: true }); look();
  });

  // ---------- the large route graph counts by storm or by forecast: the lines move to the other numbers
  const seg = root.querySelector('.tfp-r-count');
  if (seg) {
    const p = seg.parentNode.querySelector('.tfp-r-plot'), svg = p.querySelector('svg'), L = $$('polyline', p), hi = +p.dataset.hi, B = $$('button', seg), n = L[0].dataset.v.split(' ').length, title = p.getAttribute('aria-label').split(': ')[0]; let run = 0;
    const sets = ['v', 'w'].map(a => Object.fromEntries(L.map(l => [l.dataset.k, l.dataset[a].split(' ').map(val)]))); let now = sets[0]; seg.hidden = false;
    const X = i => 1000 * i / (n - 1), Y = v => 1000 * (1 - v / hi), P = (i, v) => X(i).toFixed(1) + ' ' + Y(v).toFixed(1);
    const area = (a, b) => {                   // the space between TrackFormer and GFS, cut where the lines cross
      const out = { up: '', dn: '' }, s = i => b[i] - a[i] || 1e-6; let U = [P(0, a[0])], V = [P(0, b[0])]; const put = (f, c) => { out[f > 0 ? 'up' : 'dn'] += 'M' + [...U, ...c, ...V.reverse()].join('L') + 'Z'; };
      for (let i = 1; i < n; i++) { if (s(i - 1) * s(i) < 0) { const t = s(i - 1) / (s(i - 1) - s(i)), c = P(i - 1 + t, a[i - 1] + t * (a[i] - a[i - 1])); put(s(i - 1), [c]); U = [c]; V = [c]; } U.push(P(i, a[i])); V.push(P(i, b[i])); }
      put(s(n - 1), []); return out;
    };
    const ld = p.querySelector('.ld') || (() => { const e = document.createElementNS(svg.namespaceURI, 'svg'); e.setAttribute('class', 'ld'); e.setAttribute('viewBox', '0 0 10 1000'); e.setAttribute('preserveAspectRatio', 'none'); p.insertBefore(e, svg.nextSibling); return e; })();
    const draw = q => {
      now = q; L.forEach(l => l.setAttribute('points', q[l.dataset.k].map((v, i) => P(i, v).replace(' ', ',')).join(' ')));
      const f = area(q[14], q.g); for (const k in f) { let e = svg.querySelector('path.' + k); if (!e) { e = document.createElementNS(svg.namespaceURI, 'path'); e.setAttribute('class', k); svg.prepend(e); } e.setAttribute('d', f[k]); }
      const ends = L.map(l => ({ k: l.dataset.k, v: q[l.dataset.k][n - 1] })).sort((a, b) => b.v - a.v), at = ends.map(e => Y(e.v)), gap = 19000 / 240;                   // the same distances as in gen_figs.py
      for (let r = 0; r < 300; r++) for (let i = 0; i < at.length - 1; i++) { const d = gap - at[i + 1] + at[i]; if (d > .01) { at[i] -= d / 2; at[i + 1] += d / 2; } if (!i) at[0] = Math.max(at[0], -20); }
      ld.innerHTML = ends.map((e, i) => Math.abs(at[i] - Y(e.v)) > 12.5 ? `<path class="c${e.k}" d="M0 ${Y(e.v).toFixed(0)}L10 ${at[i].toFixed(0)}"/>` : '').join('');
      ends.forEach((e, i) => { p.querySelector(`.m.c${e.k}:not(.cr~*)`).style.top = Y(e.v) / 10 + '%'; const b = p.querySelector('.e.c' + e.k); b.style.top = at[i] / 10 + '%'; b.firstChild.data = Math.round(e.v); });
    };
    B.forEach((b, j) => b.addEventListener('click', () => {
      close(); B.forEach((c, i) => c.setAttribute('aria-pressed', i === j)); p.series.forEach(s => { const l = L.find(e => e.dataset.k === s.k); s.v = l.dataset[j ? 'w' : 'v'].split(' '); });
      p.setAttribute('aria-label', title + (j ? ', every forecast counts once: ' : ': ') + p.series.map(s => s.name + ' ' + [3, 7, 11, 15, 19].map(i => s.v[i]).join(', ') + ' km').join('; '));
      const from = now, to = sets[j], t0 = performance.now(), me = ++run, step = t => { if (me !== run) return; const u = calm.matches ? 1 : Math.min(1, Math.max(0, (t - t0) / 520)), e = 1 - (1 - u) ** 3; draw(u === 1 ? to : Object.fromEntries(Object.keys(to).map(k => [k, to[k].map((v, i) => from[k][i] + (v - from[k][i]) * e)]))); if (u < 1) requestAnimationFrame(step); };
      requestAnimationFrame(step);
    }));
  }
})();
/* results.js: end */
