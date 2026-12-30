// The place itself: aerial photo ground, real buildings and trees, road surface, markings, lamps, sky, sun and rain.
import * as T from './vendor/three.module.js';
import { LANE, LEN, ZEBRA } from './sim.js';
import { KERB, meet } from './people.js';
import { box, merge, paint } from './models.js';
import { world, tile } from './draw.js';

const WALK = 3.2, SIZE = 460, V = (p, y = 0) => [p[0], y, -p[1]];
const rnd = i => { const x = Math.sin(i * 127.1 + 11.7) * 43758.5453; return x - Math.floor(x); };
function canvas(w, h, draw, repeat) { const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h); const t = new T.CanvasTexture(c); t.colorSpace = T.SRGBColorSpace; t.anisotropy = 8; if (repeat) t.wrapS = t.wrapT = T.RepeatWrapping; return t; }
function mesh(tris, uv, mat, cast = false) { const g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute(tris, 3)); if (uv) g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2)); g.computeVertexNormals(); const m = new T.Mesh(g, mat); m.receiveShadow = true; m.castShadow = cast; return m; }

export class City {
  constructor(scene, geo, j, data, redraw) {
    Object.assign(this, { scene, geo, j, redraw, group: new T.Group() }); scene.add(this.group);
    this.far = geo.r + LEN + 20; this.night = []; this._ground(); this._roads(); this._buildings(data.buildings); this._trees(data.trees); this._lamps(); this._signals();
  }

  // Is a point on a road or pavement? Returns the arm and how far across, or null.
  road(x, y, extra = 0) {
    if (Math.hypot(x, y) < this.geo.r - ZEBRA + 2) return { a: null };
    for (const a of this.geo.arms) { const w = a.half + WALK + extra; for (const c of (this._mid ??= this.geo.arms.map(b => { const l = []; for (let d = 4; d < this.far + 6; d += 5) { const p = b.at(0, d), q = b.at(1, d); l.push([p[0], p[1], q[0] - p[0], q[1] - p[1], d]); } return l; }))[a.i]) { const dx = x - c[0], dy = y - c[1]; if (dx * dx + dy * dy < w * w + 9) { const o = dx * c[2] + dy * c[3]; if (Math.abs(o) < w && dx * dx + dy * dy - o * o < 9.5) return { a, o, d: c[4], c }; } } }
    return null;
  }

  _ground() {
    const px = this.px = 4096, z = 19, per = 156543.034 * Math.cos(this.j.lat * Math.PI / 180) / 2 ** z, k = px / SIZE * per, [wx, wy] = world(this.j.lat, this.j.lon, z), c = document.createElement('canvas'); c.width = c.height = px;
    const g = this.photo = c.getContext('2d', { willReadFrequently: true }); g.fillStyle = '#6d7268'; g.fillRect(0, 0, px, px);
    const tex = this.photoTex = new T.CanvasTexture(c); tex.colorSpace = T.SRGBColorSpace; tex.anisotropy = 8;
    const half = SIZE / 2 / per, x0 = Math.floor((wx - half) / 256), x1 = Math.floor((wx + half) / 256), y0 = Math.floor((wy - half) / 256), y1 = Math.floor((wy + half) / 256); let left = (x1 - x0 + 1) * (y1 - y0 + 1), seen = false;
    const done = () => { if (--left === 0 || (!seen && left % 12 === 0)) { tex.needsUpdate = true; if (left === 0) { seen = true; this._treesFromPhoto(); this.redraw?.(); } } };
    for (let a = x0; a <= x1; a++) for (let b = y0; b <= y1; b++) { const im = new Image(); im.crossOrigin = 'anonymous'; im.onload = () => { if (!this.gone) g.drawImage(im, px / 2 + (a * 256 - wx) * k, px / 2 + (b * 256 - wy) * k, 256 * k + 0.6, 256 * k + 0.6); done(); }; im.onerror = done; im.src = `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${b}/${a}`; }
    const m = new T.Mesh(new T.PlaneGeometry(SIZE, SIZE).rotateX(-Math.PI / 2), new T.MeshLambertMaterial({ map: tex, color: new T.Color(1.5, 1.5, 1.5) })); m.receiveShadow = true; m.position.y = -0.06; m.material.onBeforeCompile = s => { s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vG;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvG = position.xz;'); s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec2 vG; float hh(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7))) * 43758.5453); } float nn(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f); return mix(mix(hh(i),hh(i+vec2(1,0)),f.x), mix(hh(i+vec2(0,1)),hh(i+vec2(1,1)),f.x), f.y); }').replace('#include <map_fragment>', '#include <map_fragment>\ndiffuseColor.rgb = mix(vec3(.17, .17, .16), diffuseColor.rgb, .8); diffuseColor.rgb *= .74 + .28 * nn(vG * 2.3) + .24 * nn(vG * 11.);'); }; this.group.add(m);
    const out = new T.Mesh(new T.CircleGeometry(1500, 48).rotateX(-Math.PI / 2), new T.MeshStandardMaterial({ color: '#66695f', roughness: 1 })); out.position.y = -0.5; this.group.add(out);
  }

  _strip(a, o0, o1, d0, d1, y, pos, uv, s = 4) {
    const f = d => [a.at(o0, d), a.at(o1, d), d]; let p = f(d0);
    for (let d = d0 + 4; ; d += 4) { const q = f(Math.min(d, d1)); pos.push(...V(p[0], y), ...V(p[1], y), ...V(q[1], y), ...V(p[0], y), ...V(q[1], y), ...V(q[0], y)); uv?.push(o0 / s, p[2] / s, o1 / s, p[2] / s, o1 / s, q[2] / s, o0 / s, p[2] / s, o1 / s, q[2] / s, o0 / s, q[2] / s); p = q; if (d >= d1) return; }
  }

  _roads() {
    const { r, arms, left } = this.geo, near = r - ZEBRA, far = this.far;
    const grain = canvas(512, 512, (g, w) => { g.fillStyle = '#4b4e51'; g.fillRect(0, 0, w, w); for (let i = 0; i < 26000; i++) { const v = 52 + rnd(i) * 62; g.fillStyle = `rgba(${v},${v},${v + 3},.45)`; g.fillRect(rnd(i + .3) * w, rnd(i + .7) * w, 1.6, 1.6); } for (let i = 0; i < 9; i++) { g.strokeStyle = 'rgba(25,26,28,.35)'; g.lineWidth = 1.2; g.beginPath(); let x = rnd(i * 9) * w, y = rnd(i * 7) * w; g.moveTo(x, y); for (let k = 0; k < 7; k++) g.lineTo(x += (rnd(i * 5 + k) - .5) * 80, y += (rnd(i * 3 + k) - .5) * 80); g.stroke(); } }, true);
    this.asphalt = new T.MeshStandardMaterial({ map: grain, roughness: 0.93, metalness: 0 });
    const slab = canvas(256, 256, (g, w) => { g.fillStyle = '#9c9a94'; g.fillRect(0, 0, w, w); for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) { const v = 142 + rnd(x + y * 4) * 24; g.fillStyle = `rgb(${v},${v - 2},${v - 7})`; g.fillRect(x * 64 + 1.5 + (y % 2) * 32 % 64, y * 64 + 1.5, 61, 61); } }, true);
    const paving = this.paving = new T.MeshStandardMaterial({ map: slab, roughness: 0.95 }), kerb = new T.MeshStandardMaterial({ color: '#b5b3ac', roughness: 0.9 });
    const road = [], ruv = [], walk = [], wuv = [], edge = [], white = [], yellow = [], order = [...arms].sort((p, q) => p.bearing - q.bearing);
    for (const a of arms) {
      this._strip(a, -a.half, a.half, near - 1, far, 0, road, ruv, 7);
      for (const s of [-1, 1]) { const e = [s * a.half, s * (a.half + WALK)].sort((p, q) => p - q); this._strip(a, e[0], e[1], near, far, 0.15, walk, wuv, 2.4); const k = [s * a.half, s * (a.half + 0.16)].sort((p, q) => p - q); this._strip(a, k[0], k[1], near, far, 0.165, edge); this._wall(a.at.bind(a), s * a.half, near, far, s, edge); }
    }
    // corners between neighbouring roads, rounded like a real kerb
    const ring = [];
    order.forEach((a, i) => {
      const b = order[(i + 1) % order.length], oa = a.half, ob = -b.half, curve = (e, d) => { const A = a.at(oa + e, near), B = b.at(ob - e, near), C = meet(a, oa + e, b, ob - e) ?? [(A[0] + B[0]) / 2 * (1 + e * 0.04), (A[1] + B[1]) / 2 * (1 + e * 0.04)]; return Array.from({ length: 13 }, (_, k) => { const t = k / 12, m = 1 - t; return [m * m * A[0] + 2 * m * t * C[0] + t * t * B[0], m * m * A[1] + 2 * m * t * C[1] + t * t * B[1]]; }); };
      const I = curve(0), K = curve(0.16), O = curve(WALK); ring.push(a.at(-oa, near), ...I);
      for (let k = 0; k < 12; k++) { const quad = (p, q, y, to, u) => { to.push(...V(p[k], y), ...V(q[k], y), ...V(q[k + 1], y), ...V(p[k], y), ...V(q[k + 1], y), ...V(p[k + 1], y)); u?.push(...[p[k], q[k], q[k + 1], p[k], q[k + 1], p[k + 1]].flatMap(z => [z[0] / 2.4, z[1] / 2.4])); }; quad(O, I, 0.15, walk, wuv); quad(K, I, 0.165, edge); edge.push(...V(I[k]), ...V(I[k], 0.165), ...V(I[k + 1], 0.165), ...V(I[k]), ...V(I[k + 1], 0.165), ...V(I[k + 1])); }
    });
    ring.forEach((p, i) => { const q = ring[(i + 1) % ring.length]; road.push(0, -0.004, 0, ...V(q, -0.004), ...V(p, -0.004)); ruv.push(0, 0, q[0] / 7, q[1] / 7, p[0] / 7, p[1] / 7); });
    // markings
    for (const a of arms) {
      const all = [...Array(a.in).keys()].map(q => a.inX(q)).concat([...Array(a.out).keys()].map(q => a.outX(q))).sort((p, q) => p - q), mid = a.in && a.out ? (a.inX(0) + a.outX(0)) / 2 : null;
      for (let i = 1; i < all.length; i++) { const o = (all[i] + all[i - 1]) / 2; if (mid !== null && Math.abs(o - mid) < 0.1) { const c = this.j.country === 'gb' ? white : yellow; this._strip(a, o - 0.17, o - 0.06, r + 1, far, 0.012, c); this._strip(a, o + 0.06, o + 0.17, r + 1, far, 0.012, c); } else for (let d = r + 1; d < far; d += 7) this._strip(a, o - 0.06, o + 0.06, d, d + (d < r + 24 ? 5 : 2.6), 0.012, white); }
      if (a.in) { const e = [a.inX(0), a.inX(a.in - 1)], lo = Math.min(...e) - LANE / 2 + 0.1, hi = Math.max(...e) + LANE / 2 - 0.1; this._strip(a, lo, hi, r + 0.35, r + 0.75, 0.013, white); for (let k = 0; k < a.in; k++) this._arrow(a, k, white); }
      for (let n = -a.half + 0.5; n < a.half - 0.3; n += 1.15) this._strip(a, n, n + 0.58, r - 4.2, r - 1.2, 0.013, white);
      if (mid !== null) { const isle = []; this._strip(a, mid - 0.42, mid + 0.42, r - 0.7, r + 1.1, 0.17, isle); this._strip(a, mid - 0.42, mid + 0.42, r - 6, r - 4.7, 0.17, isle); this.group.add(mesh(isle, null, kerb)); }
    }
    const lay = (p, m) => { const x = mesh(p, null, m); x.castShadow = false; this.group.add(x); };
    this.group.add(mesh(road, ruv, this.asphalt), mesh(walk, wuv, paving)); lay(edge, new T.MeshStandardMaterial({ color: '#c2c0b8', roughness: 0.9, side: T.DoubleSide }));
    lay(white, new T.MeshStandardMaterial({ color: '#e8e8e2', roughness: 0.75 })); if (yellow.length) lay(yellow, new T.MeshStandardMaterial({ color: '#e2b431', roughness: 0.75 }));
    void left;
  }
  _wall(at, o, d0, d1, s, out) { let p = at(o, d0); for (let d = d0 + 4; ; d += 4) { const q = at(o, Math.min(d, d1)); out.push(...V(p), ...V(p, 0.165), ...V(q, 0.165), ...V(p), ...V(q, 0.165), ...V(q)); p = q; if (d >= d1) return; } }
  _arrow(a, k, out) {
    const x = a.inX(k), d = this.geo.r + 9, tri = (p, q, s) => out.push(...V(a.at(...p), 0.013), ...V(a.at(...q), 0.013), ...V(a.at(...s), 0.013)); this._strip(a, x - 0.09, x + 0.09, d, d + 2.6, 0.013, out); tri([x - 0.34, d], [x + 0.34, d], [x, d - 1.3]); tri([x + 0.34, d], [x - 0.34, d], [x, d - 1.3]);
  }

  _buildings(list) {
    const S = [ // wall colour, window colour, window share of a 3.2 m bay
      { wall: '#a5674c', w: 0.42, h: 0.6, brick: true }, { wall: '#cfc6b4', w: 0.5, h: 0.58 }, { wall: '#b9bcbd', w: 0.78, h: 0.55 }, { wall: '#7f97a8', w: 0.93, h: 0.88, glass: true }, { wall: '#d9d6cf', w: 0.55, h: 0.5 }];
    this.facades = S.map((q, n) => {
      const N = 8, P = 64, day = (g, w) => { g.fillStyle = q.wall; g.fillRect(0, 0, w, w); for (let i = 0; i < 5000; i++) { g.fillStyle = `rgba(${rnd(i) < .5 ? '0,0,0' : '255,255,255'},.05)`; g.fillRect(rnd(i + .2) * w, rnd(i + .6) * w, 3, 1.5); } if (q.brick) { g.fillStyle = 'rgba(60,30,20,.18)'; for (let y = 0; y < w; y += 4) g.fillRect(0, y, w, 1); }
        for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const ww = P * q.w, hh = P * q.h, X = x * P + (P - ww) / 2, Y = y * P + (P - hh) * 0.45, t = rnd(x * 7 + y * 31 + n * 97); g.fillStyle = q.glass ? '#5d7585' : 'rgba(245,243,236,.85)'; g.fillRect(X - 2, Y - 2, ww + 4, hh + 5); const f = g.createLinearGradient(X, Y, X + ww * .4, Y + hh); const b = 34 + t * 38; f.addColorStop(0, `rgb(${b + 44},${b + 62},${b + 78})`); f.addColorStop(1, `rgb(${b * .6},${b * .75},${b * .85})`); g.fillStyle = f; g.fillRect(X, Y, ww, hh); if (!q.glass) { g.fillStyle = 'rgba(240,238,230,.8)'; g.fillRect(X + ww / 2 - 1, Y, 2, hh); if (t > .6) { g.fillStyle = 'rgba(228,222,208,.75)'; g.fillRect(X, Y, ww, hh * (t - .45)); } } } };
      const lit = (g, w) => { g.fillStyle = '#000'; g.fillRect(0, 0, w, w); for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const t = rnd(x * 13 + y * 57 + n * 31); if (t > .4) continue; const ww = P * q.w, hh = P * q.h; g.fillStyle = t < .1 ? '#cfe0f2' : t < .28 ? '#ffd494' : '#e8a65a'; g.globalAlpha = .45 + t; g.fillRect(x * P + (P - ww) / 2, y * P + (P - hh) * .45, ww, hh); g.globalAlpha = 1; } };
      return new T.MeshStandardMaterial({ map: canvas(512, 512, day, true), emissiveMap: canvas(512, 512, lit, true), emissive: '#ffffff', emissiveIntensity: 0, roughness: q.glass ? 0.25 : 0.85, metalness: q.glass ? 0.35 : 0, vertexColors: true, side: T.DoubleSide });
    });
    const shopDay = (g, w, h) => { for (let i = 0; i < 6; i++) { const x = i * w / 6, c = ['#28404f', '#5b2430', '#2f4a36', '#3c3c42', '#7a5a2a', '#24305a'][i]; g.fillStyle = '#c9c4b9'; g.fillRect(x, 0, w / 6, h); g.fillStyle = c; g.fillRect(x + 4, 12, w / 6 - 8, 34); g.fillStyle = 'rgba(255,255,255,.75)'; g.fillRect(x + 20, 25, w / 6 - 60, 8); g.fillStyle = '#1a242b'; g.fillRect(x + 6, 50, w / 6 - 12, h - 62); const f = g.createLinearGradient(x, 50, x + w / 6, h); f.addColorStop(0, 'rgba(190,215,225,.45)'); f.addColorStop(.5, 'rgba(90,110,120,.1)'); g.fillStyle = f; g.fillRect(x + 6, 50, w / 6 - 12, h - 62); g.fillStyle = c; g.fillRect(x + w / 6 - 40, 50, 3, h - 62); } };
    const shopLit = (g, w, h) => { g.fillStyle = '#000'; g.fillRect(0, 0, w, h); for (let i = 0; i < 6; i++) { const x = i * w / 6; if (i === 3) continue; g.fillStyle = ['#ffdca0', '#ffe9c8', '#dff0ff', '', '#ffcf87', '#fff2d8'][i]; g.fillRect(x + 6, 52, w / 6 - 12, h - 66); g.fillRect(x + 20, 25, w / 6 - 60, 8); g.fillStyle = 'rgba(30,18,8,.55)'; for (let k = 0; k < 3; k++) { g.fillRect(x + 8, 74 + k * 24, w / 6 - 52, 3); for (let q = 0; q < 14; q++) { const t = rnd(i * 50 + k * 17 + q); g.fillStyle = `rgba(${40 + t * 160},${30 + rnd(q + k) * 110},${20 + t * 60},.7)`; g.fillRect(x + 10 + q * 8.4, 74 + k * 24 - 5 - t * 11, 6, 5 + t * 11); } g.fillStyle = 'rgba(30,18,8,.55)'; } const f = g.createLinearGradient(0, 52, 0, h); f.addColorStop(0, 'rgba(0,0,0,0)'); f.addColorStop(1, 'rgba(0,0,0,.6)'); g.fillStyle = f; g.fillRect(x + 6, 52, w / 6 - 12, h - 66); } };
    this.shops = new T.MeshStandardMaterial({ map: canvas(1024, 160, shopDay, true), emissiveMap: canvas(1024, 160, shopLit, true), emissive: '#ffffff', emissiveIntensity: 0, roughness: 0.4, side: T.DoubleSide });
    const roofs = this.roofMat = new T.MeshLambertMaterial({ map: this.photoTex, side: T.DoubleSide, color: new T.Color(1.45, 1.45, 1.45) }), wall = S.map(() => ({ p: [], u: [], c: [] })), sp = [], su = [], rp = [], ru = [], extras = [];
    this.blocks = [];
    list.forEach(([h, flat], n) => {
      let pts = []; for (let i = 0; i < flat.length; i += 2) pts.push([flat[i], flat[i + 1]]);
      const c = pts.reduce((s, p) => [s[0] + p[0] / pts.length, s[1] + p[1] / pts.length], [0, 0]); if (this.road(...c, -WALK + 1) || Math.hypot(...c) > SIZE / 2 - 12) return;
      if (pts.reduce((s, p, i) => { const q = pts[(i + 1) % pts.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0) < 0) pts.reverse();
      const fine = []; pts.forEach((p, i) => { const q = pts[(i + 1) % pts.length], m = Math.max(1, Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / 7)), near = Math.hypot(...p) < 240; for (let k = 0; k < (near ? m : 1); k++) fine.push([p[0] + (q[0] - p[0]) * k / m, p[1] + (q[1] - p[1]) * k / m]); });
      let moved = false; for (const p of fine) { const o = this.road(...p, 0.2); if (!o) continue; if (!o.a) { const d = Math.hypot(...p) || 1, R = this.geo.r + 2; p[0] *= R / d; p[1] *= R / d; } else { const w = (o.o < 0 ? -1 : 1) * (o.a.half + WALK + 0.3) - o.o; p[0] += o.c[2] * w; p[1] += o.c[3] * w; } moved = true; }
      if (moved && fine.some(p => this.road(p[0], p[1], -0.8))) return;                       // the map disagrees with the road here: leave it out
      const ring = moved ? fine : pts; let faces; try { faces = T.ShapeUtils.triangulateShape(ring.map(p => new T.Vector2(...p)), []); } catch { return; }
      const s = h > 45 ? (rnd(n) < .6 ? 3 : 2) : h > 22 ? [2, 1, 4, 3][(rnd(n) * 4) | 0] : [0, 1, 4, 0][(rnd(n) * 4) | 0], W = wall[s], tint = 0.78 + rnd(n + .5) * 0.34, warm = 1 + (rnd(n + .9) - .5) * .1, top = Math.max(1, Math.round(h / 3.2)) * 3.2 / 25.6, shop = h > 6 && this.geo.arms.some(a => Math.abs(this._across(a, c)) < 45) ? 3.6 : 0; let u = 0;
      ring.forEach((p, i) => {
        const q = ring[(i + 1) % ring.length], l = Math.hypot(q[0] - p[0], q[1] - p[1]); if (l < 0.05) return;
        const put = (P, U, y0, y1, a, b, v0, v1) => { P.push(...V(p, y0), ...V(q, y0), ...V(q, y1), ...V(p, y0), ...V(q, y1), ...V(p, y1)); U.push(a, v0, b, v0, b, v1, a, v0, b, v1, a, v1); };
        if (shop) put(sp, su, 0, shop, u / 27, (u + l) / 27, 0, 1); put(W.p, W.u, shop, h, u / 25.6, (u + l) / 25.6, shop ? 1 / 8 : 0, top); for (let k = 0; k < 6; k++) W.c.push(tint * warm, tint, tint / warm); u += l;
      });
      for (const f of faces) for (const i of f) { rp.push(...V(ring[i], h)); ru.push(ring[i][0] / SIZE + .5, ring[i][1] / SIZE + .5); }
      const area = Math.abs(ring.reduce((s, p, i) => { const q = ring[(i + 1) % ring.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0)) / 2;
      if (h > 14 && area > 160) for (let k = 0; k < 2; k++) extras.push(box(c[0] + (rnd(n + k) - .5) * 5, h + .8, -c[1] + (rnd(n - k) - .5) * 5, 2.6, 1.6, 2, '#a9aca9'));
      this.blocks.push({ c, h });
    });
    this.walls = wall.map((w, i) => { if (!w.p.length) return null; const m = mesh(w.p, w.u, this.facades[i], true); m.geometry.setAttribute('color', new T.Float32BufferAttribute(w.c, 3)); this.group.add(m); return m; });
    if (sp.length) this.group.add(mesh(sp, su, this.shops, true)); if (rp.length) { const m = mesh(rp, ru, roofs, true); this.group.add(m); } if (extras.length) { const m = new T.Mesh(merge(extras), new T.MeshStandardMaterial({ vertexColors: true, roughness: .8 })); m.castShadow = true; this.group.add(m); }
    this.buildings = list;
  }
  _across(a, p) { const d = p[0] * a.u[0] + p[1] * a.u[1]; return d < 0 ? 999 : p[0] * a.p[0] + p[1] * a.p[1]; }

  _trees(list) {
    this.spots = list.filter(p => !this.road(...p, -1.6)).map(p => [...p]); 
    const leaf = canvas(128, 128, (g, w) => { g.fillStyle = '#4e6b35'; g.fillRect(0, 0, w, w); for (let i = 0; i < 1500; i++) { const t = rnd(i); g.fillStyle = `rgb(${48 + t * 62},${78 + t * 62},${30 + t * 32})`; g.beginPath(); g.ellipse(rnd(i + .2) * w, rnd(i + .5) * w, 4, 2.2, t * 6, 0, 7); g.fill(); } }, true);
    const lump = (r, x, y, z) => { const g = new T.IcosahedronGeometry(r, r > 1.5 ? 2 : 1), P = g.attributes.position; for (let i = 0; i < P.count; i++) { const k = 1 + .2 * Math.sin(P.getX(i) * 4.1 + y) * Math.cos(P.getZ(i) * 4.7 + x) + .12 * Math.sin(P.getY(i) * 9); P.setXYZ(i, P.getX(i) * k + x, P.getY(i) * k * .86 + y, P.getZ(i) * k + z); } g.computeVertexNormals(); return g; };
    const parts = [lump(1.75, 0, 5, 0), lump(1.25, 1.2, 4.3, .5), lump(1.3, -1, 4.5, -.7), lump(1.1, .1, 4.1, 1.3), lump(1, -.2, 6.1, .2)], crown = new T.BufferGeometry();
    for (const [k, w] of [['position', 3], ['normal', 3], ['uv', 2]]) crown.setAttribute(k, new T.Float32BufferAttribute(parts.flatMap(p => [...p.attributes[k].array]), w));
    // only trees near the junction cast shadows: far ones cost a lot and are barely seen
    const lm = new T.MeshLambertMaterial({ map: leaf, color: new T.Color(1.3, 1.3, 1.3) }), tm = new T.MeshLambertMaterial({ color: '#6b5846' }), stem = new T.CylinderGeometry(.13, .22, 4, 6).translate(0, 2, 0);
    this.stand = [true, false].map(near => [new T.InstancedMesh(crown, lm, 420), new T.InstancedMesh(stem, tm, 420)].map(m => { m.castShadow = near; m.receiveShadow = near; m.frustumCulled = false; this.group.add(m); return m; })); this._plant();
  }
  _plant() {
    const M = new T.Matrix4(), Q = new T.Quaternion(), up = new T.Vector3(0, 1, 0), c = new T.Color(), n = [0, 0];
    for (const [x, y, k = .8 + rnd(x + y) * .6] of this.spots) { const f = Math.hypot(x, y) < 78 ? 0 : 1; if (n[f] >= 420) continue; M.compose(new T.Vector3(x, 0, -y), Q.setFromAxisAngle(up, rnd(x) * 6.3), new T.Vector3(k, k * (.88 + rnd(y) * .3), k)); for (const m of this.stand[f]) m.setMatrixAt(n[f], M); this.stand[f][0].setColorAt(n[f]++, c.setHSL(.24 + rnd(x * 2) * .06, .25, .72 + rnd(y * 3) * .2)); }
    this.stand.forEach((p, f) => { for (const m of p) { m.count = n[f]; m.instanceMatrix.needsUpdate = true; } if (p[0].instanceColor) p[0].instanceColor.needsUpdate = true; });
  }
  // Trees missing from the map: put one wherever the aerial photo shows dark, rough green.
  _treesFromPhoto() {
    if (this.gone) return; let d; const n = 512; try { const c = document.createElement('canvas'); c.width = c.height = n; const g = c.getContext('2d'); g.drawImage(this.photo.canvas, 0, 0, n, n); d = g.getImageData(0, 0, n, n).data; } catch { return; }
    const at = (x, y) => { const X = ((x / SIZE + .5) * n) | 0, Y = ((.5 - y / SIZE) * n) | 0; let r = 0, g = 0, b = 0, lo = 999, hi = 0; for (let i = -3; i <= 3; i++) for (let k = -3; k <= 3; k++) { const o = (Math.max(0, Math.min(n - 1, Y + i)) * n + Math.max(0, Math.min(n - 1, X + k))) * 4, l = d[o] + d[o + 1] + d[o + 2]; r += d[o]; g += d[o + 1]; b += d[o + 2]; lo = Math.min(lo, l); hi = Math.max(hi, l); } return [r / 49, g / 49, b / 49, hi - lo]; };
    const boxes = this.buildings.map(([, f]) => { const p = []; for (let i = 0; i < f.length; i += 2) p.push([f[i], f[i + 1]]); return p; }), inside = (x, y) => boxes.some(p => { let k = false; for (let i = 0, q = p.length - 1; i < p.length; q = i++) if ((p[i][1] > y) !== (p[q][1] > y) && x < (p[q][0] - p[i][0]) * (y - p[i][1]) / (p[q][1] - p[i][1]) + p[i][0]) k = !k; return k; });
    for (let gx = -205; gx < 205; gx += 6.5) for (let gy = -205; gy < 205; gy += 6.5) { if (this.spots.length >= 420) break; const x = gx + (rnd(gx * 3 + gy) - .5) * 4, y = gy + (rnd(gy * 5 + gx) - .5) * 4, [r, g, b, v] = at(x, y); if (g > r * 1.03 && g > b * 1.06 && g < 105 && v > 40 && !this.road(x, y, -.8) && !inside(x, y) && !this.spots.some(p => Math.hypot(p[0] - x, p[1] - y) < 4.6)) this.spots.push([x, y, .75 + rnd(x) * .6]); }
    this._plant();
  }

  _lamps() {
    const spots = []; for (const a of this.geo.arms) for (let d = this.geo.r - ZEBRA + 1.5, i = a.i; d < this.far - 6; d += 25, i++) { const s = i % 2 ? 1 : -1; spots.push([a.at(s * (a.half + .7), d), a.at(s * (a.half - 1.6), d), a.at(s * (a.half - 2.2), d)]); }
    const post = merge([box(0, 4, 0, .13, 8, .13, '#4a4f54'), box(1.1, 7.95, 0, 2.3, .09, .09, '#4a4f54'), box(2.3, 7.93, 0, .7, .1, .26, '#3a3f44')]), M = new T.Matrix4(), I = new T.InstancedMesh(post, new T.MeshStandardMaterial({ vertexColors: true, roughness: .5, metalness: .5 }), spots.length), glow = new T.InstancedMesh(new T.PlaneGeometry(.6, .22).rotateX(Math.PI / 2), this.lampGlow = new T.MeshBasicMaterial({ color: '#3b3b38', toneMapped: false }), spots.length);
    const spot = canvas(128, 128, (g, w) => { const f = g.createRadialGradient(64, 64, 0, 64, 64, 64); f.addColorStop(0, 'rgba(255,205,135,1)'); f.addColorStop(.35, 'rgba(255,190,115,.5)'); f.addColorStop(1, 'rgba(255,170,90,0)'); g.fillStyle = f; g.fillRect(0, 0, w, w); });
    const pool = new T.InstancedMesh(new T.PlaneGeometry(26, 26).rotateX(-Math.PI / 2), this.poolMat = new T.MeshBasicMaterial({ map: spot, transparent: true, opacity: 0, blending: T.AdditiveBlending, depthWrite: false, toneMapped: false }), spots.length);
    spots.forEach(([p, q, c], i) => { const a = Math.atan2(q[1] - p[1], q[0] - p[0]); M.makeRotationY(a).setPosition(p[0], 0, -p[1]); I.setMatrixAt(i, M); glow.setMatrixAt(i, M.clone().multiply(new T.Matrix4().makeTranslation(2.3, 7.86, 0))); pool.setMatrixAt(i, new T.Matrix4().makeTranslation(c[0], .22, -c[1])); });
    I.castShadow = true; I.frustumCulled = glow.frustumCulled = pool.frustumCulled = false; pool.renderOrder = 2; this.group.add(I, glow, pool);
  }

  _signals() {
    this.heads = []; const metal = new T.MeshStandardMaterial({ vertexColors: true, roughness: .5, metalness: .3 }), side = this.geo.left ? 1 : -1;
    const spot = canvas(64, 64, (g) => { const f = g.createRadialGradient(32, 32, 0, 32, 32, 32); f.addColorStop(0, 'rgba(255,255,255,.95)'); f.addColorStop(.25, 'rgba(255,255,255,.4)'); f.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = f; g.fillRect(0, 0, 64, 64); });
    for (const a of this.geo.arms) {
      if (!a.in) continue; const r = this.geo.r, face = Math.atan2(a.u[1], a.u[0]), W = Math.min(a.in * LANE, 7.5);
      const put = (o, d, arm) => {
        const p = a.at(o, d), g = new T.Group(), parts = [box(0, arm ? 3.1 : 1.6, 0, .16, arm ? 6.2 : 3.2, .16, '#33383c')], heads = arm ? [[W * .28, 5.7], [W * .8, 5.7]] : [[0, 3.6]]; if (arm) parts.push(box(0, 6.15, side * W / 2 * -1, .12, .12, W, '#33383c'));
        const lamps = { red: [], amber: [], green: [] };
        for (const [z, y] of heads) { const Z = arm ? -side * z : 0; parts.push(box(.1, y, Z, .3, 1.5, .52, '#14171a'), box(.27, y, Z, .02, 1.7, .72, '#0c0e10')); ['red', 'amber', 'green'].forEach((c, i) => { const m = new T.Mesh(new T.CircleGeometry(.17, 20).rotateY(Math.PI / 2), new T.MeshBasicMaterial({ toneMapped: false })); m.position.set(.3, y + .46 - i * .46, Z); const s = new T.Sprite(new T.SpriteMaterial({ map: spot, blending: T.AdditiveBlending, depthWrite: false, toneMapped: false })); s.scale.setScalar(1.9); s.position.set(.55, y + .46 - i * .46, Z); g.add(m, s); lamps[c].push([m, s]); parts.push(box(.38, y + .66 - i * .46, Z, .2, .03, .4, '#14171a')); }); }
        const b = new T.Mesh(merge(parts), metal); b.castShadow = true; g.add(b); g.position.set(p[0], .15, -p[1]); g.rotation.y = face; g.scale.setScalar(1.12); this.group.add(g); this.heads.push({ arm: a.i, lamps });
      };
      put(side * (a.half + .7), r + .6, true); put(-side * (a.half + .7), r - ZEBRA - .5, false);
    }
  }
  signals(sim) { const C = { red: '#ff2a1c', amber: '#ffa400', green: '#19e06a' }, off = { red: '#3a0d0a', amber: '#3a2a08', green: '#0a3318' }; for (const h of this.heads) { const on = sim.lightOf(h.arm); for (const c in h.lamps) for (const [m, s] of h.lamps[c]) { m.material.color.set(on === c ? C[c] : off[c]).multiplyScalar(on === c ? 1.6 : 1); s.visible = on === c; s.material.color.set(C[c]); } } }

  // dark: 0 by day, 1 at night. wet: 0 dry, 1 raining.
  mood(dark, wet) {
    this.facades.forEach(m => { m.emissiveIntensity = dark * .75; }); this.shops.emissiveIntensity = dark * .85; this.lampGlow.color.set(dark > .2 ? '#ffd9a0' : '#8b8d88').multiplyScalar(dark > .2 ? 1.8 : 1); this.poolMat.opacity = dark * .5;
    this.asphalt.roughness = .93 - wet * .66; this.asphalt.color.setScalar(1 - wet * .34); this.asphalt.metalness = wet * .12; this.paving.roughness = .95 - wet * .5; this.paving.color.setScalar(1 - wet * .3);
  }
  dispose() { this.gone = true; this.scene.remove(this.group); this.group.traverse(o => { o.geometry?.dispose(); for (const m of [o.material].flat()) if (m) { for (const k of ['map', 'emissiveMap']) m[k]?.dispose(); m.dispose(); } }); this.photo.canvas.width = 1; }
}

// Where the sun is: height above the horizon and compass direction, in radians.
export function sun(date, lat, lon) {
  const rad = Math.PI / 180, n = date / 86400000 + 2440587.5 - 2451545, L = (280.46 + 0.9856474 * n) * rad, g = (357.528 + 0.9856003 * n) * rad, l = L + (1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * rad, e = 23.439 * rad, dec = Math.asin(Math.sin(e) * Math.sin(l)), ra = Math.atan2(Math.cos(e) * Math.sin(l), Math.cos(l));
  const h = ((18.697374558 + 24.06570982441908 * n) * 15 + lon) * rad - ra, p = lat * rad, up = Math.asin(Math.sin(p) * Math.sin(dec) + Math.cos(p) * Math.cos(dec) * Math.cos(h));
  return { up, az: Math.atan2(-Math.sin(h) * Math.cos(dec), Math.sin(dec) * Math.cos(p) - Math.cos(dec) * Math.sin(p) * Math.cos(h)) };
}

export class Sky {
  constructor(scene, renderer) {
    Object.assign(this, { scene, renderer }); this.pmrem = new T.PMREMGenerator(renderer);
    this.mat = new T.ShaderMaterial({ side: T.BackSide, depthWrite: false, fog: false, uniforms: { top: { value: new T.Color() }, low: { value: new T.Color() }, glow: { value: new T.Color() }, dir: { value: new T.Vector3(0, 1, 0) }, cloud: { value: 0 }, seed: { value: 0 } },
      vertexShader: 'varying vec3 d; void main(){ d = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.); }',
      fragmentShader: `varying vec3 d; uniform vec3 top, low, glow, dir; uniform float cloud, seed;
        float h(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7))) * 43758.5453); } float n(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f); return mix(mix(h(i),h(i+vec2(1,0)),f.x), mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x), f.y); }
        float f(vec2 p){ float v=0., a=.5; for(int i=0;i<5;i++){ v+=a*n(p); p*=2.03; a*=.5; } return v; }
        void main(){ vec3 v = normalize(d); float y = max(v.y, 0.); vec3 c = mix(low, top, pow(y, .55)); float s = max(dot(v, dir), 0.); c += glow * (pow(s, 6.) * .28 + pow(s, 900.) * 9. * (1. - cloud));
          if (v.y > .02) { float m = f(v.xz / (v.y + .12) * 1.1 + seed); float k = smoothstep(.72 - cloud * .55, .95 - cloud * .4, m) * smoothstep(.02, .2, v.y); c = mix(c, mix(low * 1.12 + glow * .05, low * .72, m * cloud), k * .85); } gl_FragColor = vec4(c, 1.);
#include <tonemapping_fragment>
#include <colorspace_fragment>
}` });
    this.dome = new T.Mesh(new T.SphereGeometry(1400, 32, 20), this.mat); this.dome.frustumCulled = false; scene.add(this.dome);
    this.light = new T.DirectionalLight('#fff', 3); this.light.castShadow = true; this.light.shadow.mapSize.set(2048, 2048); Object.assign(this.light.shadow.camera, { left: -115, right: 115, top: 115, bottom: -115, near: 10, far: 620 }); this.light.shadow.bias = -.0004; this.light.shadow.normalBias = .5; this.hemi = new T.HemisphereLight('#fff', '#666', 1); scene.add(this.light, this.light.target, this.hemi);
    scene.fog = new T.Fog('#ccc', 160, 620);
    const n = 5200, p = new Float32Array(n * 6); this.drops = Array.from({ length: n }, (_, i) => [(rnd(i) - .5) * 90, rnd(i + .3) * 40, (rnd(i + .6) - .5) * 90]); const g = new T.BufferGeometry(); g.setAttribute('position', new T.BufferAttribute(p, 3)); this.rain = new T.LineSegments(g, new T.LineBasicMaterial({ color: '#c8d4de', transparent: true, opacity: .32 })); this.rain.frustumCulled = false; this.rain.visible = false; scene.add(this.rain);
  }
  set({ up, az }, cloud, wet) {
    const mix = (a, b, t) => new T.Color(a).lerp(new T.Color(b), Math.max(0, Math.min(1, t))), day = Math.max(0, Math.min(1, (up + .1) / .3)), dusk = Math.max(0, 1 - Math.abs(up - .02) / .22), grey = Math.max(cloud * .8, wet);
    const top = mix(mix('#0d1426', '#3b74b8', day), '#8f9aa3', grey * day), low = mix(mix(mix('#35405c', '#bcd3e6', day), '#e8a06a', dusk * (1 - grey) * .75), '#b3bbc1', grey * day * .9);
    this.dark = Math.max(0, Math.min(1, 1 - (up + .03) / .16)); if (wet && day > .5) this.dark = Math.max(this.dark, .22);
    const e = Math.max(up, .12), moon = up < -.06, dir = new T.Vector3(Math.cos(e) * Math.sin(az), Math.sin(e), -Math.cos(e) * Math.cos(az)); if (moon) dir.set(.45, .75, .35).normalize();
    const u = this.mat.uniforms; u.top.value.copy(top); u.low.value.copy(low); u.glow.value.copy(mix('#ff9d55', '#fff4dc', up * 3)).multiplyScalar(day * (1 - grey * .85)); u.dir.value.copy(dir); u.cloud.value = Math.min(1, .15 + grey * .85);
    this.light.color.copy(moon ? new T.Color('#9db4e0') : mix('#ff9a52', '#fff3df', up * 2.6)); this.light.intensity = moon ? .75 : 3.6 * day * (1 - grey * .72); this.light.position.copy(dir).multiplyScalar(300);
    this.hemi.color.copy(low).lerp(new T.Color('#fff'), .3); this.hemi.groundColor.set('#5b574e')
    .multiplyScalar(.55 + day * .45); this.hemi.intensity = 1.5 + day * 0 + grey * day * .5; this.scene.fog.color.copy(low); this.scene.fog.near = wet ? 70 : 170; this.scene.fog.far = wet ? 420 : 700;
    this.wet = wet; this.rain.visible = wet > 0;
    const s = new T.Scene(), dome = new T.Mesh(this.dome.geometry, this.mat); s.add(dome); this.env?.dispose(); this.env = this.pmrem.fromScene(s, 0, 1, 2000); this.scene.environment = this.env.texture; this.scene.environmentIntensity = .5 + day * .75;
  }
  step(dt, cam) {
    this.dome.position.copy(cam.position); if (!this.wet) return; const a = this.rain.geometry.attributes.position; this.drops.forEach((d, i) => { d[1] -= 26 * dt; if (d[1] < 0) d[1] += 40; const x = cam.position.x + d[0], y = Math.max(0, cam.position.y - 22) + d[1], z = cam.position.z + d[2]; a.array.set([x, y, z, x + .05, y + .75, z], i * 6); }); a.needsUpdate = true;
  }
}
