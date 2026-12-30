// The camera and everything that moves in the 3D view.
import * as T from './vendor/three.module.js';
import { City, Sky, sun } from './city.js';
import { Fleet, Crowd, box, merge } from './models.js';
import { LEN } from './sim.js';

export class View3D {
  constructor(canvas) {
    this.r = new T.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' }); this.r.shadowMap.enabled = true; this.r.shadowMap.type = T.PCFShadowMap; const gl = this.r.getContext(), gpu = gl.getExtension('WEBGL_debug_renderer_info'); this.small = /intel|adreno|mali|swiftshader|basic render/i.test(gpu ? gl.getParameter(gpu.UNMASKED_RENDERER_WEBGL) : ''); this.r.toneMapping = T.ACESFilmicToneMapping; this.r.toneMappingExposure = 1.12; this.r.setScissorTest(true);
    this.scene = new T.Scene(); this.cam = new T.PerspectiveCamera(42, 1, .3, 3000); this.sky = new Sky(this.scene, this.r); this.crowd = new Crowd(this.scene); this.mode = 'air'; this.orbit = { yaw: .6, tilt: .62, dist: 105, x: 0, z: 0 }; this.ratio = Math.min(this.small ? 1 : 1.5, devicePixelRatio || 1); if (this.small) this.sky.light.shadow.mapSize.set(1024, 1024); this.slow = 0; this.look = new T.Vector3(); this.eye = new T.Vector3(); this.v = new T.Vector3();
    this._crash(); this._drag(canvas);
  }
  load(j, geo, data, redraw) {
    this.city?.dispose(); this.j = j; this.geo = geo; this.fleet && this.scene.remove(...this._fleetParts); const before = new Set(this.scene.children); this.fleet = new Fleet(this.scene, null, j.country); this._fleetParts = this.scene.children.filter(c => !before.has(c)); this.city = new City(this.scene, geo, j, data, redraw);
    const a = [...geo.arms].filter(x => x.in).sort((p, q) => q.in - p.in)[0]; this.orbit = { yaw: Math.atan2(a.u[0], a.u[1]) + .42, tilt: .6, dist: 62 + geo.r * 1.9, x: 0, z: 0 }; this.street = this._corner(); this.mood();
  }
  buildings(data) { if (!data.buildings.length || !this.city) return; const c = this.city; c.dispose(); this.city = new City(this.scene, this.geo, this.j, data); this.city.mood(this.sky.dark, this.sky.wet); }
  // time: 'now' | 'day' | 'night'. weather from the live feed: rain in mm, cloud in percent.
  mood(time = this.time ?? 'now', rain = this.rainNow ?? 0, cloud = this.cloudNow ?? 20) {
    Object.assign(this, { time, rainNow: rain, cloudNow: cloud }); const s = sun(Date.now(), this.j.lat, this.j.lon), wet = rain > .05 ? Math.min(1, .55 + rain / 5) : 0;
    this.sky.set(time === 'day' ? { up: .72, az: s.az || 2.4 } : time === 'night' ? { up: -.4, az: 0 } : s, cloud / 100, wet); this.city?.mood(this.sky.dark, wet);
  }

  _corner() {                     // a pole by the junction with the clearest view, like a traffic camera
    const g = this.geo, clear = (x, y) => Math.min(...this.city.blocks.map(b => Math.hypot(b.c[0] - x, b.c[1] - y) - 9 - b.h * .1), 40); let best = null;
    for (const a of g.arms) for (const s of [-1, 1]) { const p = a.at(s * (a.half + 2.2), g.r + 13), v = clear(...p) + a.in * 2; if (!best || v > best.v) best = { v, p, a }; } return best;
  }
  _drag(c) {
    let at = null; c.addEventListener('pointerdown', e => { if (this.mode !== 'air') return; at = [e.clientX, e.clientY, e.button === 2 || e.shiftKey]; c.setPointerCapture(e.pointerId); }); c.addEventListener('contextmenu', e => e.preventDefault());
    c.addEventListener('pointermove', e => { if (!at) return; const dx = e.clientX - at[0], dy = e.clientY - at[1], o = this.orbit; at[0] = e.clientX; at[1] = e.clientY; if (at[2]) { const k = o.dist / 700; o.x = Math.max(-90, Math.min(90, o.x - (Math.cos(o.yaw) * dx + Math.sin(o.yaw) * dy) * k)); o.z = Math.max(-90, Math.min(90, o.z + (Math.sin(o.yaw) * dx - Math.cos(o.yaw) * dy) * k)); } else { o.yaw -= dx * .006; o.tilt = Math.max(.09, Math.min(1.5, o.tilt + dy * .005)); } });
    for (const n of ['pointerup', 'pointercancel']) c.addEventListener(n, () => { at = null; });
  }
  zoom(f) { this.orbit.dist = Math.max(16, Math.min(260, this.orbit.dist * f)); }

  _aim(sim, behind, aspect) {
    const c = this.cam, o = this.orbit; let fov = 42, snap = false;
    if (this.mode === 'street') { const { p, a } = this.street, q = a.at(0, this.geo.r * .1); this.eye.set(p[0], 7.4, -p[1]); this.look.set(-a.u[0] * 9 + q[0], .5, a.u[1] * 9 - q[1]); fov = aspect < 1 ? 78 : 62; snap = true; }
    else if (this.mode === 'ride') {
      let v = sim.ambulance?.veh; if (!v) { v = this.followed; if (!v || !sim.vehicles().includes(v) || (v.arm < 0)) v = sim.in.flat(2).filter(x => x.kind === 'car' && x.s < LEN - 45).sort((x, y) => x.s - y.s)[0] ?? sim.in.flat(2)[0]; } snap = v !== this.followed; this.followed = v;
      if (v) { const p = sim.place(v, behind * v.v), h = v.kind === 'bus' ? 5.6 : v.kind === 'ambulance' ? 4.4 : 3.1, back = v.len / 2 + 6.2; const e = new T.Vector3(p.x - Math.cos(p.a) * back, h, -p.y + Math.sin(p.a) * back), l = new T.Vector3(p.x + Math.cos(p.a) * 9, 1.1, -p.y - Math.sin(p.a) * 9); const k = snap ? 1 : .14; this.eye.lerp(e, k); this.look.lerp(l, k); } fov = 58; snap = false;
      if (this.last !== 'ride') { /* first frame jumps */ }
    } else { const h = Math.cos(o.tilt) * o.dist; this.eye.set(o.x + Math.sin(o.yaw) * h, Math.sin(o.tilt) * o.dist, o.z - Math.cos(o.yaw) * h); this.look.set(o.x, 1, o.z); fov = aspect < .9 ? 56 : 42; }
    this.last = this.mode; c.fov = fov; c.aspect = aspect; c.position.copy(this.eye); c.lookAt(this.look); c.updateProjectionMatrix();
  }

  _crash() {
    const cone = merge([box(0, .03, 0, .42, .05, .42, '#e2561b'), ...[0, 1, 2, 3].map(i => box(0, .14 + i * .15, 0, .28 - i * .06, .15, .28 - i * .06, i % 2 ? '#f4f4f0' : '#f0591a'))]), mat = new T.MeshStandardMaterial({ vertexColors: true, roughness: .8 }); this.wreck = new T.Group(); this.cones = Array.from({ length: 7 }, () => { const m = new T.Mesh(cone, mat); m.castShadow = true; this.wreck.add(m); return m; });
    const puff = document.createElement('canvas'); puff.width = puff.height = 64; const g = puff.getContext('2d'), f = g.createRadialGradient(32, 32, 0, 32, 32, 32); f.addColorStop(0, 'rgba(210,212,214,.5)'); f.addColorStop(1, 'rgba(210,212,214,0)'); g.fillStyle = f; g.fillRect(0, 0, 64, 64); const tex = new T.CanvasTexture(puff); this.smoke = Array.from({ length: 12 }, () => { const s = new T.Sprite(new T.SpriteMaterial({ map: tex, transparent: true, depthWrite: false })); this.wreck.add(s); return s; }); this.scene.add(this.wreck);
  }
  _wreckAt(sim, now) {
    const c = sim.crash; this.wreck.visible = !!c; if (!c) return { cars: [], folk: [] }; const a = this.geo.arms[c.arm], d = this.geo.r + LEN - c.s, x = a.inX(c.lane), at = (dd, o) => a.at(x + o, d + dd), p = at(0, 0), q = at(1, 0), out = Math.atan2(q[1] - p[1], q[0] - p[0]), kerb = Math.sign(a.inX(a.in) - a.inX(0)) || 1;
    const pose = (dd, o, turn) => { const s = at(dd, o); return { x: s[0], y: s[1], a: out + Math.PI + turn, len: 4.4, wid: 1.8 }; }, cars = [{ kind: 'car', tone: .62, v: 0, hazard: true, pose: pose(1.7, -.25, .55) }, { kind: 'car', tone: .09, v: 0, hazard: true, pose: pose(-2.6, .35, -.4) }];
    this.cones.forEach((m, i) => { const s = at(6.5 + i * 1.7, (i / 6 - .5) * 2.7); m.position.set(s[0], .03, -s[1]); }); const h = at(-.4, 0); this.smoke.forEach((s, i) => { const t = (now / 3800 + i / 12) % 1; s.position.set(h[0] + Math.sin(i * 9) * .5 + t * 1.6, .9 + t * 5, -h[1] + Math.cos(i * 7) * .5); s.scale.setScalar(.8 + t * 3.4); s.material.opacity = (1 - t) * .7; });
    const body = (dd, o, f, coat, k) => ({ at: at(dd, o), face: f, coat, skin: k, size: 1, road: 0, moving: false, step: 0 }), away = kerb * 2.3, folk = [body(2.6, away, out + 2, '#c08a3e', .3), body(1.2, away * 1.02, out - 1, '#33383d', .7), body(-1.6, away, out + 1.2, '#7a2f2f', .1)];
    if (sim.ambulance?.scene) { cars.push({ kind: 'ambulance', tone: 0, v: 0, hazard: true, pose: { ...pose(9.5, 0, .12), len: 6 } }); folk.push(body(4.4, .9, out + 3, '#157a4a', .5), body(4.9, -.8, out + 2.6, '#157a4a', .9)); this.cones.forEach((m, i) => { if (i > 0) { const s = at(14 + i * 1.6, (i / 6 - .5) * 2.7); m.position.set(s[0], .03, -s[1]); } }); }
    return { cars, folk };
  }

  // Draw one or two runs. boxes: [{x, y, w, h, sim}] in CSS pixels.
  draw(boxes, W, H, behind, now, dt) {
    if (!this.city) return; const r = this.r; const real = now - (this.seen ?? now); this.seen = now;
    if (real > 250) this.slow = 0; else if (real > 26) this.slow++; else   // a long gap means the page was in the background, not a slow computer
      this.slow = Math.max(0, this.slow - .5);
    if (this.slow > 80 && now - (this.eased || 0) > 5000) { this.eased = now; this.slow = 0; if (this.ratio > 1) this.ratio = 1; else if (this.ratio > .8) this.ratio = .8; else if (this.sky.light.shadow.mapSize.x > 1024) { this.sky.light.shadow.mapSize.set(1024, 1024); this.sky.light.shadow.map?.dispose(); this.sky.light.shadow.map = null; } else this.ratio = Math.max(.6, this.ratio - .1); }
    if (r.getPixelRatio() !== this.ratio || this.W !== W || this.H !== H) { r.setPixelRatio(this.ratio); r.setSize(W, H, false); this.W = W; this.H = H; }
    r.shadowMap.autoUpdate = boxes.length > 1;
    for (const b of boxes) {
      if (boxes.length === 1) { this.tick = (this.tick || 0) + 1; r.shadowMap.needsUpdate = this.tick % (this.small ? 3 : 2) === 0 || this.tick < 4; }
      this._aim(b.sim, behind, b.w / b.h); this.sky.step(dt / boxes.length, this.cam); this.city.signals(b.sim); const w = this._wreckAt(b.sim, now); this.fleet.draw([...b.sim.vehicles(), ...w.cars], b.sim, behind, now, this.sky.dark); this.crowd.draw([...w.folk, ...(b.sim.people?.list ?? [])]);
      r.setViewport(b.x, H - b.y - b.h, b.w, b.h); r.setScissor(b.x, H - b.y - b.h, b.w, b.h); r.render(this.scene, this.cam);
      b.labels = this.geo.arms.map(a => { const p = a.at((this.geo.left ? 1 : -1) * (a.half + 3), this.geo.r + (this.mode === 'air' ? 22 : 10)); this.v.set(p[0], this.mode === 'air' ? 9 : 6.5, -p[1]).project(this.cam); return { i: a.i, x: b.x + (this.v.x + 1) / 2 * b.w, y: b.y + (1 - this.v.y) / 2 * b.h, on: (this.mode !== 'ride' || (this.followed?.arm === a.i && this.followed.s < LEN - 6)) && this.v.z < 1 && Math.abs(this.v.x) < 1.02 && Math.abs(this.v.y) < 1.02 }; });
    }
  }
}
