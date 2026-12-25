/* tf-globe.js: one real TrackFormer 1.4 forecast on a planet that you can turn. WebGL 2, no library.
   TFGlobe.mount(stage, { data: 'folder/' }). The stage is a square element with the first picture in it; the controls are plain HTML with data-tfg attributes
   (see the first screen of trackformer.html). The data are made by pack.py, the first picture by poster.mjs, the small file by build.sh. */
(() => {
'use strict';
// The sun stands still for the viewer, right of the camera: the left of the planet, behind the headline, is always in the night.
const HEAD = `#version 300 es
precision highp float;precision highp int;precision highp sampler3D;precision highp usampler2D;
const vec3 SUN=vec3(.8099,.3300,.4849);float day(float d){return smoothstep(0.,.64,d);}
`;
// The forecast: 3D pictures (east, south, time). B: smooth cubic B-spline out of four reads. V: from grey level to value. val: coarse picture + fine picture.
const FIELD = `uniform sampler3D D,D2;uniform vec4 G,G2,C,C2,C3;uniform float T;uniform ivec4 Z;
float B(sampler3D D,vec4 G,vec3 w,float r){vec2 p=vec2(atan(w.y,w.x)/6.2831853*G.x,(G.z-degrees(asin(clamp(w.z,-1.,1.))))*G.w)+.5,i=floor(p-.5)+.5,f=p-i,h=1.-f,
a=h*h*h/6.,b=(4.-6.*f*f+3.*f*f*f)/6.,u=a+b,v=1.-u,s=(i-1.+b/u)/G.xy,t=(i+1.+f*f*f/6./v)/G.xy;
return u.y*(u.x*texture(D,vec3(s,r)).r+v.x*texture(D,vec3(t.x,s.y,r)).r)+v.y*(u.x*texture(D,vec3(s.x,t.y,r)).r+v.x*texture(D,vec3(t,r)).r);}
float V(float e,vec4 c){return c.x+c.y*sinh(c.z*e+c.w);}
float val(vec3 w,int c){float t=T+.5+float(c*Z.x),v=V(B(D,G,w,t/float(Z.y)),C);if(Z.z>0){v+=V(B(D2,G2,w,(min(T,float(Z.w-1))+.5+float(c*Z.w))/float(Z.z)),C2);if(C3.y>0.)v+=V(B(D2,G2,w,1.),C3);}return v;}
`;
const QUAD = `out vec2 q;uniform vec4 S;void main(){vec2 p=vec2(gl_VertexID&1,gl_VertexID>>1)*4.-1.;q=p*S.xy+S.zw;gl_Position=vec4(p,0,1);}`;
// The planet: colour of the value, land, relief of the ground, isobars, then the light of the sun and the air at the edge.
const GLOBE = FIELD + `in vec2 q;out vec4 o;uniform mat3 M;uniform sampler2D L,E;uniform vec4 P[9];uniform vec3 N;uniform vec2 O;uniform float X,A,J,I,F;uniform int K;
void main(){float r=length(q),k=clamp((1.-r)*X+.5,0.,1.);if(r>1.02){o=vec4(0);return;}
vec3 n=vec3(r>.9995?q/r*.9995:q,0);n.z=sqrt(1.-dot(n.xy,n.xy));vec3 w=M*n;float la=degrees(asin(clamp(w.z,-1.,1.))),v=val(w,0),cl=max(length(w.xy),1e-4),m=0.;
if(K==0)v=length(vec2(v,val(w,1)));if(G.z<90.){m=smoothstep(-.5,.5,abs(la)-G.z);v*=1.-m;}
vec3 c=P[0].yzw;for(int i=0;i<8;i++)c=mix(c,P[i+1].yzw,clamp((v-P[i].x)/(P[i+1].x-P[i].x),0.,1.));
vec2 u=vec2(atan(w.y,w.x)/6.2831853+.5,la/180.+.5);float l=textureLod(L,u,O.x).r;
c=c*(1.-N.x*l)+l*N.y*vec3(.118,.141,.204)*(N.z>0.?clamp(1.-v/N.z,0.,1.):1.);if(m>0.)c=mix(c,vec3(.092,.102,.138),.62*m);
#define H(a,b) textureLod(E,vec2(u.x+a/1440.,1.-u.y+b/720.),max(O.y-log2(n.z),0.)).r
vec3 e=vec3(-w.y,w.x,0)/cl,s=M*SUN;float b=-dot(vec2((H(1.,0.)-H(-1.,0.))/max(cl,.08),H(0.,-1.)-H(0.,1.)),vec2(dot(e,s),dot(cross(w,e),s)))*F*mix(.26,1.,l);c*=1.+clamp(b,-.6,.75);
if(J>0.){float g=length(vec2(dFdx(v),dFdy(v))),a=clamp(I*.62+.5-abs(fract(v/J+.5)-.5)*J/max(g,1e-5),0.,1.)*clamp(g*X*.2,0.,1.)*smoothstep(.08,.4,n.z);
c=mix(c,abs(fract(v/20.+.5)-.5)<.05?vec3(1.,.88,.59):vec3(.66,.87,.95),a*.78);}
float y=day(dot(n,SUN)+b*.3),z=1.-n.z;c*=mix(vec3(.075,.085,.11),vec3(1),y);
c=mix(c,vec3(.36,.60,.98),y*.60*pow(z,2.6))+vec3(.42,.66,1.)*y*.55*pow(z,13.)+vec3(.05,.12,.26)*pow(z,4.);
c+=(fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))))-.5)/255.;
o=vec4(max(c,0.),1)*k*A;}`;                              // the glow around the planet is CSS: the same for the first picture and for the live one
// The streaks (a tail ends where it would bend more than 60 degrees, so that no swirl closes to a ring around a storm). State: one pixel for each speck (place on the sphere, age), 16 rows of them = where it was at the last 16 steps.
const STATE = `uniform usampler2D H;vec4 at(int i,int j){return uintBitsToFloat(texelFetch(H,ivec2(i%128,i/128+64*j),0));}
`;
const MOVE = FIELD + STATE + `out uvec4 o;uniform float Y;uniform uint R;uniform int W;
void main(){ivec2 c=ivec2(gl_FragCoord.xy);int i=c.x+c.y%64*128,j=c.y/64;vec4 h=at(i,0);
if(R==0u||h.w>46.){uint k=uint(i)+R*8192u;float z=1.-2.*float(k*3242174889u)/4294967296.,l=float(k*2447445414u)/4294967296.*6.2831853;
h=vec4(sqrt(1.-z*z)*vec2(cos(l),sin(l)),z,R==0u?float(uint(i)*2654435769u>>8)/16777216.*46.:0.);}
else if(j>0)h=at(i,j-1);
else{vec3 e=vec3(-h.y,h.x,0)/max(length(h.xy),.03);h=vec4(normalize(h.xyz+Y*(e*val(h.xyz,W)+cross(h.xyz,e)*val(h.xyz,W+1))),h.w+1.);}
o=floatBitsToUint(h);}`;
const STREAK = STATE + `uniform mat3 M;uniform vec4 S;uniform float X,I,U,Q,Y,A;out float e,a;
vec3 at3(int i,int j){return normalize(mix(at(i,j+1).xyz,at(i,j).xyz,U))*M;}
void main(){int i=gl_InstanceID,j=gl_VertexID>>1;vec3 p=at3(i,j),d=j>0?at3(i,j-1)-p:p-at3(i,1);float s=float(gl_VertexID&1)*2.-1.,w=at(i,0).w+U,f=1.-float(j)/14.,v=length(at(i,0).xyz-at(i,1).xyz)/Y;
vec2 t=length(d.xy)>1e-6?normalize(d.xy):vec2(1,0),y=(at3(i,0)-at3(i,2)).xy+1e-7;e=s*(I*.5+1.);a=j<1?0.:smoothstep(.45,.85,dot(y,t)/length(y))*A*clamp(v/Q,.10,1.5)*f*f*clamp(min(w,46.-w)/9.,0.,1.)*smoothstep(.02,.5,p.z)*mix(.05,1.,day(dot(p,SUN)));
gl_Position=p.z<-.2?vec4(2):vec4((p.xy+vec2(-t.y,t.x)*e/X-S.zw)/S.xy,0,1);}`;
const STREAKF = `in float e,a;uniform float I;out vec4 o;void main(){o=vec4(vec3(.86,1.,1.04)*a*clamp(I*.5+.5-abs(e),0.,1.),0);}`;
// Lines on the sphere, w pixels wide, corners mitred: coast and routes. A point (0,0,0) lifts the pen.
const LINE = `layout(location=0)in vec3 a;layout(location=1)in vec3 b;layout(location=2)in vec3 c;layout(location=3)in vec3 d;uniform mat3 M;uniform vec4 S;uniform float X,W,Y;out float e,f;
void main(){bool s=gl_VertexID>1;vec3 B=b*M,C=c*M,p=s?C:B,h=s?d:a;vec2 t=normalize(C.xy-B.xy+1e-7),u=dot(h,h)<.5?t:normalize(s?(h*M).xy-C.xy:B.xy-(h*M).xy),n;
if(dot(t,u)<.2)u=t;n=normalize(t+u);n=vec2(-n.y,n.x)/dot(n,t);e=(float(gl_VertexID&1)*2.-1.)*(W*.5+1.);f=smoothstep(.0,.45,p.z)*mix(Y,1.,day(dot(p,SUN)));
gl_Position=dot(b,b)<.5||dot(c,c)<.5||p.z<-.1?vec4(2):vec4((p.xy+n*e/X-S.zw)/S.xy,0,1);}`;
const LINEF = `in float e,f;uniform float W;uniform vec4 C;out vec4 o;void main(){o=vec4(C.rgb,1)*C.a*f*clamp(W*.5+.5-abs(e),0.,1.);}`;

const rad = Math.PI / 180, clamp = (v, a, b) => Math.min(b, Math.max(a, v)), still = matchMedia('(prefers-reduced-motion:reduce)'), nap = t => new Promise(r => setTimeout(r, t));
const xyz = (lo, la) => [Math.cos(la * rad) * Math.cos(lo * rad), Math.cos(la * rad) * Math.sin(lo * rad), Math.sin(la * rad)], idle = (f, t = 3000) => window.requestIdleCallback ? requestIdleCallback(f, { timeout: t }) : setTimeout(f, 60);

function mount(el, opt = {}) {
  const ui = opt.ui || el.closest('[data-tfg]') || document, $ = n => ui.querySelector(`[data-tfg-${n}]`), all = n => [...ui.querySelectorAll(`[data-tfg-${n}]`)], base = opt.data || 'data/', clip = opt.clip || el.parentElement;
  const poster = el.querySelector('picture,img'), slider = $('time'), play = $('play'), lead = $('lead'), when = $('when'), legend = $('legend'), title = $('name'), needle = $('needle'), hint = $('hint'), first = el.querySelector('[data-tfg-first]');
  let gl, cv, hit, J, live = false, dead = false, seen = false, raf = 0, last = 0, tick = 0, frac = 0, quality = 1, slow = [], trial = 0, settled = false, labels = [], P = {}, tex = {}, files = {}, X, R, W, S, px, geo, keep = [], view, low, height;
  const home = opt.lon ?? 140, drawn = opt.layer || 'jet', words = [title?.textContent, legend?.innerHTML];      // what the first picture shows, and what stands below it
  let lon = home, lat = opt.lat ?? -7, hour = opt.hour ?? 6, goal = null, vx = 0, vy = 0, hold = 1, soft = -.6, back = 0, far, run = !still.matches, flow = run, spin = true, want = drawn, cur, old, fade = 1, wl, wa = 0, stale, shown, ready;
  const api = { stats: { n: 0 } };

  // ---------- WebGL ----------
  const program = (vs, fs) => {
    const p = gl.createProgram(); for (const [t, s] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) { const h = gl.createShader(t); gl.shaderSource(h, HEAD + s); gl.compileShader(h); gl.attachShader(p, h); }
    gl.linkProgram(p); let u;
    const use = v => {                                      // use it, with these uniforms
      gl.useProgram(p);
      if (!u) { if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(p) + gl.getAttachedShaders(p).map(s => gl.getShaderInfoLog(s))); u = {}; for (let i = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i--;) { const a = gl.getActiveUniform(p, i); u[a.name.split('[')[0]] = [gl.getUniformLocation(p, a.name), a.type]; } }
      for (const k in v) if (u[k]) { const [l, t] = u[k], a = v[k]; t === gl.FLOAT ? gl.uniform1f(l, a) : t === gl.FLOAT_VEC2 ? gl.uniform2fv(l, a) : t === gl.FLOAT_VEC4 ? gl.uniform4fv(l, a) : t === gl.FLOAT_VEC3 ? gl.uniform3fv(l, a) : t === gl.FLOAT_MAT3 ? gl.uniformMatrix3fv(l, false, a) : t === gl.INT_VEC4 ? gl.uniform4iv(l, a) : t === gl.UNSIGNED_INT ? gl.uniform1ui(l, a) : gl.uniform1i(l, a); }
    };
    use.p = p; return use;
  };
  const bind = (unit, type, t) => { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(type, t); };
  const texture = (type, unit, filter, wrap) => { const t = gl.createTexture(); bind(unit, type, t); gl.texParameteri(type, gl.TEXTURE_MIN_FILTER, filter); gl.texParameteri(type, gl.TEXTURE_MAG_FILTER, filter === gl.NEAREST ? filter : gl.LINEAR); gl.texParameteri(type, gl.TEXTURE_WRAP_S, wrap); gl.texParameteri(type, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE); gl.texParameteri(type, gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE); return t; };
  const target = t => { gl.bindFramebuffer(gl.FRAMEBUFFER, t && P.fb); if (t) gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0); };
  const get = u => fetch(base + u).then(r => { if (!r.ok) throw Error(u); return r; });
  const picture = u => files[u] ||= get(u).then(r => r.blob()).then(b => createImageBitmap(b, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' }).catch(() => createImageBitmap(b))).catch(e => { delete files[u]; throw e; });
  const grey = b => { gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1); gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, gl.RED, gl.UNSIGNED_BYTE, b); };
  const parts = n => [J.layers[n].base, J.layers[n].fine].filter(Boolean);
  const layer = async n => {                                // all time steps of a layer: from the tiles of its pictures into 3D textures
    if (tex[n]) return; const B = await Promise.all(parts(n).map(A => picture(A.file))); if (tex[n] || dead || gl.isContextLost()) return;
    const T3 = gl.TEXTURE_3D, out = parts(n).map((A, i) => {
      const flat = texture(gl.TEXTURE_2D, 0, gl.NEAREST, gl.CLAMP_TO_EDGE), t = texture(T3, 0, gl.LINEAR, gl.REPEAT), c = Math.floor(B[i].width / A.w);
      grey(B[i]); gl.texStorage3D(T3, 1, gl.R8, A.w, A.h, A.parts); target(flat); B[i].close(); delete files[A.file];
      for (let k = 0; k < A.parts; k++) gl.copyTexSubImage3D(T3, 0, 0, 0, k, k % c * A.w, Math.floor(k / c) * A.h, A.w, A.h);
      target(null); gl.deleteTexture(flat); return t;
    });
    if (gl.getError()) throw Error('texture'); tex[n] = out;
  };
  const field = (n, wind) => {                              // the uniforms that read layer n
    const L = J.layers[n], [A, F] = parts(n), g = a => [a.w, a.h, L.top, (a.h - 1) / 2 / L.top], O = [0, 0, 0, 0]; bind(0, gl.TEXTURE_3D, tex[n][0]); bind(3, gl.TEXTURE_3D, tex[n][1] || tex[n][0]);
    return { D: 0, D2: 3, G: g(A), G2: F ? g(F) : O, C: wind && L.wcurve || A.curve, C2: F?.curve || O, C3: F?.still || O, T: clamp(hour / J.step - (L.first || 0), 0, L.n - 1), Z: [L.n, A.parts, F?.parts || 0, F?.n || 1] };
  };

  // ---------- coast and land ----------
  const land = b => {
    const s = new Int8Array(b), d = new DataView(b), line = [0, 0, 0], tri = [], cut = (x, y) => Math.abs(x) > 8998 || y < -4475; let x, y, x0, y0, c;
    for (let i = 0; i < s.length;) {
      const u = x, v = y, a = s[i] === -128;
      if (a) { x = x0 = d.getInt16(i + 1, true); y = y0 = d.getInt16(i + 3, true); i += 5; line.push(0, 0, 0); } else { x += s[i++]; y += s[i++]; tri.push(x0, y0, u, v, x, y); if (c && cut(x, y)) line.push(0, 0, 0); }
      c = cut(x, y); line.push(...xyz(x / 50, y / 50));
    }
    line.push(0, 0, 0, 0, 0, 0); return { line: new Float32Array(line), tri: new Int16Array(tri) };
  };
  const lines = (a, use) => { const v = gl.createVertexArray(), b = gl.createBuffer(); gl.bindVertexArray(v); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, a, use); for (let i = 0; i < 4; i++) { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, 3, gl.FLOAT, false, 12, i * 12); gl.vertexAttribDivisor(i, 1); } gl.bindVertexArray(null); return { v, b, n: a.length / 3 - 3 }; };
  const setup = async () => {                               // everything that lives on the graphics card (again after a lost context)
    if (gl.getParameter(gl.MAX_3D_TEXTURE_SIZE) < 720) throw Error('3D textures too small');
    const fill = program('layout(location=0)in vec2 a;void main(){gl_Position=vec4(a/vec2(9000,4500),0,1);}', 'out vec4 o;void main(){o=vec4(1);}');
    tex = {}; P = { fb: gl.createFramebuffer(), globe: program(QUAD, GLOBE), move: program(QUAD, MOVE), streak: program(STREAK, STREAKF), line: program(LINE, LINEF), empty: gl.createVertexArray() };
    if (gl.getExtension('KHR_parallel_shader_compile')) for (const k of ['globe', 'move', 'streak', 'line']) while (!gl.isContextLost() && !gl.getProgramParameter(P[k].p, 0x91B1)) await nap(16);      // the page stays free while the graphics driver works
    P.state = [0, 1].map(() => { const t = texture(gl.TEXTURE_2D, 0, gl.NEAREST, gl.CLAMP_TO_EDGE); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32UI, 128, 1024); return t; });
    P.coast = lines(geo.line, gl.STATIC_DRAW); P.route = lines(new Float32Array(1200), gl.DYNAMIC_DRAW);
    P.relief = texture(gl.TEXTURE_2D, 4, gl.LINEAR_MIPMAP_LINEAR, gl.REPEAT); grey(height); gl.generateMipmap(gl.TEXTURE_2D);
    // land: every ring as a fan of triangles that flips the pixels it covers; what is flipped an odd number of times is land
    const w = Math.min(4096, gl.getParameter(gl.MAX_TEXTURE_SIZE)), v = gl.createVertexArray(), b = gl.createBuffer();
    P.land = texture(gl.TEXTURE_2D, 1, gl.LINEAR_MIPMAP_LINEAR, gl.REPEAT); P.lw = w; gl.texStorage2D(gl.TEXTURE_2D, 13 - Math.log2(8192 / w), gl.R8, w, w / 2); target(P.land); gl.viewport(0, 0, w, w / 2); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    fill({}); gl.bindVertexArray(v); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, geo.tri, gl.STATIC_DRAW); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.SHORT, false, 0, 0); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE_MINUS_DST_COLOR, gl.ZERO); gl.drawArrays(gl.TRIANGLES, 0, geo.tri.length / 2);
    target(null); gl.generateMipmap(gl.TEXTURE_2D); gl.bindVertexArray(null); gl.deleteBuffer(b);
  };
  const size = () => {                                      // as sharp as the screen, and only as large as the part of the planet that the page shows
    const b = el.getBoundingClientRect(), c = clip.getBoundingClientRect(), d = devicePixelRatio || 1, on = v => Math.round(v * d) / d, x0 = on(b.left), y0 = on(b.top + scrollY) - scrollY; W = on(b.right) - x0; if (!W || !cv) return;      // on whole pixels, as the browser draws the first picture
    const l = on(Math.max(b.left, c.left)), t = on(Math.max(b.top, c.top) + scrollY) - scrollY, w = on(Math.min(b.right, c.right)) - l, h = on(Math.min(b.bottom, c.bottom) + scrollY) - scrollY - t; if (w < 1 || h < 1) return;
    px = Math.min(d, 3, Math.sqrt((opt.pixels || 5.6e6) / w / h)) * quality; const n = Math.round(w * px), m = Math.round(h * px); if (cv.width !== n || cv.height !== m) { cv.width = n; cv.height = m; }
    R = W * .47; X = R * px; S = [n / 2 / X, m / 2 / X, (n / 2 / px - (x0 + W / 2 - l)) / R, (y0 + W / 2 - t - m / 2 / px) / R]; Object.assign(cv.style, { width: w + 'px', height: h + 'px', left: l - b.left + 'px', top: t - b.top + 'px' });
    view = [l - b.left, l - b.left + w]; low = c.bottom - b.top - (parseFloat(getComputedStyle(clip).getPropertyValue('--low')) || 0); const r = document.createRange(); keep = all('keep').flatMap(e => { r.selectNodeContents(e); return [...(e.childElementCount ? e : r).getClientRects()]; }).map(k => [k.left - b.left, k.top - b.top, k.right - b.left, k.bottom - b.top]); labels.forEach(l => l.w = l.lastChild.offsetWidth + 8);
    if (live) draw();
  };

  // ---------- one picture ----------
  const pace1 = w => w[1] * rad * Math.sqrt(clamp(300 / R, 1, 2));      // way of a speck in one step for 1 m/s
  const step = n => {                                       // move the streaks n steps along the wind (n < 0: sow them anew first)
    const L = J.layers[wl], w = L.wind; if (n < 0) { tick = 0; n = -n; }
    gl.disable(gl.BLEND); gl.viewport(0, 0, 128, 1024); gl.bindVertexArray(P.empty); P.move({ ...field(wl, 1), H: 2, Y: pace1(w), W: w[0], S: [1, 1, 0, 0] });
    while (n--) { P.move({ R: tick++ }); target(P.state[1]); bind(2, gl.TEXTURE_2D, P.state[0]); gl.drawArrays(gl.TRIANGLES, 0, 3); P.state.reverse(); }
    target(null);
  };
  const place = (p, h) => { let i = p.findIndex(q => q[0] >= h); if (i < 1) i = 1; const a = p[i - 1], b = p[i], f = (h - a[0]) / (b[0] - a[0]); return [a[2] + (b[2] - a[2]) * f, a[1] + (b[1] - a[1]) * f]; };
  const draw = () => {
    const cl = Math.cos(lon * rad), sl = Math.sin(lon * rad), cp = Math.cos(lat * rad), sp = Math.sin(lat * rad), M = [-sl, cl, 0, -sp * cl, -sp * sl, cp, cp * cl, cp * sl, sp], fat = Math.max(1, R / 520);
    api.stats.n++; target(null); gl.viewport(0, 0, cv.width, cv.height); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); bind(4, gl.TEXTURE_2D, P.relief);
    for (const [n, A] of fade < 1 ? [[old, 1], [cur, fade * fade * (3 - 2 * fade)]] : [[cur, 1]]) {
      const L = J.layers[n], s = L.stops, c = []; for (let i = 0; i < 9; i++) { const q = s[i] || s[s.length - 1]; c.push(q[0] + (i < s.length ? 0 : i), q[1] / 255, q[2] / 255, q[3] / 255); }
      gl.bindVertexArray(P.empty); bind(1, gl.TEXTURE_2D, P.land);
      P.globe({ ...field(n), S, M, X, A, I: px * fat, P: c, N: L.land, L: 1, E: 4, F: L.relief ?? 5.5, J: L.iso || 0, O: [Math.max(0, Math.log2(P.lw / 6.283 / X) - .3), Math.log2(229 / X)], K: L.wind && !L.wind[0] ? 0 : 1 }); gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    const co = J.layers[cur].coast, line = (g, w, C, Y) => { gl.bindVertexArray(g.v); P.line({ M, S, X, W: w * px * fat, C, Y }); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, g.n); };
    line(P.coast, clamp(R / 330, .7, 1), co.map((v, i) => i < 3 ? v / 255 : v), .3);
    if (wl && wa > 0) { const L = J.layers[wl]; gl.bindVertexArray(P.empty); bind(2, gl.TEXTURE_2D, P.state[0]); P.streak({ H: 2, M, S, X, I: px * fat * clamp(R / 300, .8, 1), U: frac, Q: L.wind[2], Y: pace1(L.wind), A: wa * L.wind[3] }); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 30, clamp((R * 32 - 2500) * quality | 0, 1500, 8192)); }
    // storms: the route so far, a dot (HTML) and the name (HTML); they come and go together
    J.storms.forEach((s, i) => {
      const p = s.points, a = p[0][0], z = p[p.length - 1][0], h = clamp(hour, a, z), on = clamp((hour - a) / 3 + (a ? 0 : 1), 0, 1) * (z < 120 ? clamp((z + 6 - hour) / 6, 0, 1) : 1), w = xyz(...place(p, h)), e = labels[i], v = [0, 3, 6].map(k => w[0] * M[k] + w[1] * M[k + 1] + w[2] * M[k + 2]);
      const x = W / 2 + v[0] * R, y = W / 2 - v[1] * R, go = p[p.length - 1][2] < p[0][2], left = go ? x - e.w > view[0] + (e.L ? 6 : 26) : x + e.w > view[1] - (e.L ? 26 : 6); let o = on * clamp((v[2] - .28) * 6, 0, 1) * clamp(Math.min(x - view[0], view[1] - x, low - y) / 14, 0, 1); e.L = left;      // --low: where the page lets the planet fade out at the bottom
      for (const k of keep) { const g = Math.max(k[0] - (left ? x + 6 : x + e.w), (left ? x - e.w : x - 6) - k[2], k[1] - y - 12, y - 12 - k[3]); o *= clamp(g / 14, 0, 1); }       // no name behind the text of the page: line by line, or the whole box where it holds more than text
      e.style.transform = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px)`; e.style.opacity = o.toFixed(2); e.style.visibility = o ? 'visible' : 'hidden'; e.classList.toggle('is-left', left);
      if (o) { const r = [0, 0, 0]; for (const q of p) if (q[0] < h) r.push(...xyz(q[2], q[1])); r.push(...w, 0, 0, 0, 0, 0, 0); gl.bindBuffer(gl.ARRAY_BUFFER, P.route.b); gl.bufferSubData(gl.ARRAY_BUFFER, 0, new Float32Array(r)); P.route.n = r.length / 3 - 3; line(P.route, 3.6, [0, .01, .04, .38 * o], 1); line(P.route, 1.5, [1, 1, 1, .92 * o], .5); }
    });
  };

  // ---------- time and motion ----------
  const near = h => 6 * Math.round(h / 6), date = h => { const d = new Date(Date.parse(J?.issued || opt.issued) + h * 36e5).toUTCString(); return `${d.slice(0, 3)} ${+d.slice(5, 7)} ${d.slice(8, 11)}, ${d.slice(17, 19)} UTC`; };
  const ruler = h => { if (slider) { slider.value = h; slider.setAttribute('aria-valuetext', `${h} hours ahead, ${date(h)}`); } };
  const text = () => {                                      // the hand of the clock moves smoothly; the words change with each map of the forecast, every six hours. On the way to a chosen hour the ruler already stands there: it must not be taken back
    if (needle) needle.style.transform = `translateX(${(hour / 1.2).toFixed(2)}%)`; const h = near(hour); if (h === shown) return; shown = h;
    if (lead) lead.textContent = h ? `+${h} h` : 'Start'; if (when) when.textContent = date(h); if (goal === null) ruler(h);
  };
  const frame = now => {
    raf = 0; if (!live || dead) return; if (last && now - last < 11.5) return wake();       // 60 pictures a second are enough, also on a screen with 120
    const t0 = performance.now(), dt = clamp((now - last) / 1e3, 0, .1); if (last && run) pace(now - last); last = now;
    if (run && spin) lon -= dt * .9 * clamp(soft += dt, 0, 1);
    if (goal !== null) { hour += (goal - hour) * (1 - Math.exp(-11 * dt)); if (Math.abs(goal - hour) < .05) { hour = goal; goal = null; } }
    else if (run && hold > 0) hold -= dt;
    else if (run && back) {                                 // after five days the hours run back, and the planet turns back to the first view with them, unless the visitor has turned it: every round is like the first one
      if (back === 1) far = lon; back = still.matches ? 0 : Math.max(0, back - dt / 2); const e = back * back * (3 - 2 * back); hour = 120 * e; if (spin) lon = home + (far - home) * e; if (!back) { hold = 1; soft = -.6; }
    } else if (run && (hour += dt * 4.5) >= 120) { hour = 120; hold = 3; back = 1; }
    if (vx || vy) { lon += vx * dt; lat = clamp(lat + vy * dt, -58, 62); const f = Math.exp(-3.2 * dt); vx *= f; vy *= f; if (Math.hypot(vx, vy) < .4) vx = vy = 0; }
    if (fade < 1) fade = Math.min(1, fade + (still.matches ? 1 : dt / .55));
    const w = J.layers[cur].wind && cur;                    // the streaks belong to the wind of this layer and hour: old ones fade out, new ones in
    if (wl !== w || stale) { wa = still.matches ? 0 : Math.max(0, wa - dt / .22); if (!wa && goal === null) { wl = w; stale = false; if (w) step(-24); } }
    if (w && wl === w && !stale) wa = still.matches ? 1 : Math.min(1, wa + dt / .7);
    if (wl && flow) { frac += dt * 30; let n = Math.min(3, Math.floor(frac)); frac -= Math.floor(frac); if (n) step(n); }
    draw(); text(); api.stats.ms = (api.stats.ms ?? 1) * .95 + .05 * (performance.now() - t0);
    if (run || flow && wl || vx || vy || goal !== null || fade < 1 || wl !== w || stale || w && wa < 1) wake(); else last = 0;
  };
  const wake = () => { if (live && seen && !raf && !document.hidden) raf = requestAnimationFrame(frame); };
  const pace = ms => {                                      // too slow: fewer pixels and streaks, but only if that helps (in low power mode a phone shows 30 pictures a second whatever we do)
    if (ms < 200 && !settled) slow.push(ms); if (slow.length < 50) return; const m = slow.sort((a, b) => a - b)[25]; slow = [];
    if (trial && m > trial * .85) { quality /= .72; settled = true; size(); } else if (m > 26 && quality > .5) { trial = m; quality *= .72; size(); } else trial = 0;
  };
  const state = (r, f = r) => { if (r && !run) { hold = soft = 0; if ((goal ?? hour) >= 120) back = 1; } run = r; flow = f; if (play) { play.dataset.state = r ? 'playing' : 'paused'; play.setAttribute('aria-label', r ? 'Pause' : 'Play'); } wake(); tell(); };
  const touch = () => { if (run) state(false, flow); };     // the visitor sets the time: it stands still, the wind goes on
  const turn = () => { spin = false; if (hint) hint.dataset.used = ''; };     // the visitor turns the planet: it no longer turns by itself
  const tell = () => el.dispatchEvent(new CustomEvent('tfglobe', { bubbles: true, detail: { live, layer: want, hour, playing: run } }));
  const setHour = h => { back = hold = 0; h = clamp(+h, 0, 120); if (!flow && h !== hour) stale = true; if (still.matches || !live) hour = h; else goal = h; ruler(near(h)); live ? wake() : text(); };
  const key = L => {                                        // the colour scale: the same numbers as in the shader
    const s = L.stops, a = s[0][0], z = s[s.length - 1][0] - a; legend.innerHTML = `<span class="tfg-bar" style="background:linear-gradient(90deg,${s.map(q => `rgb(${q.slice(1)}) ${+((q[0] - a) / z * 100).toFixed(1)}%`)})"></span><span class="tfg-ticks">${L.ticks.map(t => `<span style="left:${+((t - a) / z * 100).toFixed(1)}%">${String(t).replace('-', '\u2212')}</span>`).join('')}</span><span class="tfg-unit">${L.unit}</span>`;
  };
  const choose = async n => {                               // the button answers at once; the name and the colour scale change with the map
    want = n; all('layer').forEach(b => { const on = b.dataset.tfgLayer === n; b.setAttribute('aria-pressed', on); on && !tex[n] && (live || n !== drawn) ? b.setAttribute('aria-busy', true) : b.removeAttribute('aria-busy'); });
    if (!ready) return; try { await layer(n); } catch (e) { if (want === n) tex[cur] ? choose(cur) : fail(e); return; }
    if (want !== n || !tex[n]) return; const b = all('layer').find(b => b.dataset.tfgLayer === n); b?.removeAttribute('aria-busy'); if (live && cur === n) return;
    old = cur; cur = n; fade = live ? 0 : 1; if (title && b) title.textContent = b.dataset.tfgLabel || b.textContent; if (legend) key(J.layers[n]); if (live) { wake(); tell(); } else show();
  };
  const fail = e => {                                       // the first picture comes back, with its own name and scale
    live = false; cancelAnimationFrame(raf); raf = 0; for (const p of [cv, hit, ...labels]) if (p) p.style.visibility = 'hidden'; for (const p of [poster, first]) if (p) p.style.visibility = '';
    if (title) title.textContent = words[0]; if (legend) legend.innerHTML = words[1]; if (hint) hint.hidden = true; all('ui').forEach(u => u.hidden = true); if (e) console.warn('TFGlobe:', e.message || e);
  };

  // ---------- hands ----------
  const hands = () => {
    let d; const k = () => 57.3 / R, end = e => { if (!d || e.pointerId !== d.id) return; if (d.on && (still.matches || performance.now() - d.t > 60)) vx = vy = 0; d = null; hit.style.cursor = 'grab'; wake(); };
    hit.addEventListener('pointerdown', e => { if (e.button || d) return; d = { id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now() }; if (e.pointerType === 'mouse') { turn(); vx = vy = 0; e.preventDefault(); hit.focus({ preventScroll: true }); hit.setPointerCapture(e.pointerId); hit.style.cursor = 'grabbing'; } });
    hit.addEventListener('pointermove', e => {
      if (!d || e.pointerId !== d.id) return; const x = e.clientX - d.x, y = e.clientY - d.y, t = performance.now(), dt = Math.max(4, t - d.t) / 1e3;
      if (!d.on) { if (Math.hypot(x, y) < 3) return; if (e.pointerType !== 'mouse' && Math.abs(y) > Math.abs(x)) return d = null; d.on = true; turn(); vx = vy = 0; d.x = e.clientX; d.y = e.clientY; d.t = t; return; }
      lon -= x * k(); lat = clamp(lat + y * k(), -58, 62); d.vx = clamp(-x * k() / dt, -240, 240); d.vy = clamp(y * k() / dt, -120, 120); d.p = [(d.p?.[0] ?? d.vx) * .6 + d.vx * .4, (d.p?.[1] ?? d.vy) * .6 + d.vy * .4]; d.x = e.clientX; d.y = e.clientY; d.t = t; d.go = d.p; vx = vy = 0; wake();
    });
    const drop = e => { if (d?.go && e.pointerId === d.id && performance.now() - d.t < 60) [vx, vy] = d.go; end(e); };
    hit.addEventListener('pointerup', drop); hit.addEventListener('pointercancel', end);
    hit.addEventListener('keydown', e => { const m = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.key]; if (!m) return; e.preventDefault(); turn(); if (still.matches) { lon += m[0] * 12; lat = clamp(lat + m[1] * 9, -58, 62); } else { vx = m[0] * 38 || vx; vy = m[1] * 28 || vy; } wake(); });
  };
  const set = () => { touch(); setHour(slider.value); }; for (const t of ['input', 'click']) slider?.addEventListener(t, set); slider?.addEventListener('pointerdown', e => e.pointerType === 'mouse' && touch());      // the hand on the ruler stops the clock, also where the value stays the same
  play?.addEventListener('click', () => state(!run)); all('layer').forEach(b => b.addEventListener('click', () => choose(b.dataset.tfgLayer)));       // they work at once, also before the planet is there

  // ---------- start ----------
  const start = async () => {
    try {
      cv = document.createElement('canvas'); gl = cv.getContext('webgl2', { antialias: false }); if (!gl) throw Error('no WebGL 2'); picture(want + '.webp').catch(() => {});
      [J, geo, height] = await Promise.all([get('globe.json').then(r => r.json()), get('coast.bin').then(r => r.arrayBuffer()).then(land), picture('relief.webp')]); if (dead) return;
      hit = document.createElement('div'); Object.assign(cv.style, { position: 'absolute', visibility: 'hidden' }); Object.assign(hit.style, { position: 'absolute', visibility: 'hidden', inset: '3%', borderRadius: '50%', touchAction: 'pan-y pinch-zoom', cursor: 'grab' }); for (const [a, v] of [['tabindex', 0], ['role', 'application'], ['aria-roledescription', 'globe'], ['aria-label', opt.label || 'Weather forecast on a globe. Arrow keys turn it.']]) hit.setAttribute(a, v); hit.className = 'tfg-hit';
      labels = J.storms.map(s => { const e = document.createElement('span'); e.className = 'tfg-storm'; e.setAttribute('aria-hidden', true); e.innerHTML = '<i></i><b></b>'; e.lastChild.textContent = s.name; Object.assign(e.style, { position: 'absolute', left: 0, top: 0, visibility: 'hidden', pointerEvents: 'none' }); return e; });
      el.append(cv, ...labels, hit); hands(); for (const e of [el, clip]) new ResizeObserver(size).observe(e); document.addEventListener('visibilitychange', () => { last = 0; wake(); });
      cv.addEventListener('webglcontextlost', e => { e.preventDefault(); ready = false; fail(); }); cv.addEventListener('webglcontextrestored', card);
      // the other layers come as soon as somebody turns to the controls with a mouse or the keyboard, one after the other, the wanted one always first. A finger loads only what it chooses: mobile data
      let asked; const more = async e => {
        const u = e.currentTarget; if (asked || (e.type === 'focusin' ? !e.target.matches(':focus-visible') : e.pointerType !== 'mouse')) return; await nap(400); if (asked || !u.matches(':hover,:focus-within')) return; asked = true;
        for (const n in J.layers) { await new Promise(r => idle(r)); for (const k of [want, n]) if (live) await layer(k).catch(() => {}); }
      };
      if (!navigator.connection?.saveData) for (const u of all('ui')) for (const t of ['pointerenter', 'focusin']) u.addEventListener(t, more);
      await card();
    } catch (e) { fail(e); }
  };
  const card = async () => { try { await setup(); ready = true; await choose(want); } catch (e) { fail(e); } };      // also when the browser gives the graphics card back
  const show = () => {
    live = true; wl = J.layers[cur].wind && cur; size(); if (wl) { step(-24); wa = 1; } shown = null; draw(); text(); state(run, flow); cv.style.visibility = hit.style.visibility = ''; all('ui').forEach(u => { u.hidden = false; u.dataset.live = ''; });
    let a; for (a of [...labels, cv]) a = a.animate([{ opacity: 0 }, {}], still.matches ? 1 : 700); a.onfinish = () => { if (live) for (const p of [poster, first]) if (p) p.style.visibility = 'hidden'; }; if (hint) hint.hidden = false; wake();
  };
  let begun; new IntersectionObserver(e => { seen = e[e.length - 1].isIntersecting; last = 0; if (seen && !begun) { begun = true; idle(start, 400); } else wake(); }).observe(el);
  still.addEventListener('change', () => state(!still.matches && run, !still.matches && flow)); state(run, flow);
  return Object.assign(api, { play: () => state(true), pause: () => state(false), layer: n => choose(n), hour: h => { touch(); setHour(h); hour = goal ?? hour; goal = null; }, look: (a, b = lat) => { turn(); lon = a; lat = b; wake(); }, draw: () => draw(), destroy: () => { dead = true; fail(); cv?.remove(); hit?.remove(); labels.forEach(l => l.remove()); }, info: () => ({ lon, lat, hour, layer: cur, run, flow, quality, live, fade, wa, gl, cv, tex, R, px }) });
}
window.TFGlobe = { mount };
})();
