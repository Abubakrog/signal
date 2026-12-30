// Vehicles and people as light 3D models, built from simple shapes. Forward is +x, up is +y. Sizes are in metres.
import * as T from './vendor/three.module.js';

const C = c => new T.Color(c);
function paint(g, color, m) { if (m) g.applyMatrix4(m); g = g.index ? g.toNonIndexed() : g; const c = C(color), n = g.attributes.position.count, a = new Float32Array(n * 3); for (let i = 0; i < n; i++) a.set([c.r, c.g, c.b], i * 3); g.setAttribute('color', new T.BufferAttribute(a, 3)); return g; }
export function merge(list) {
  const out = new T.BufferGeometry();
  for (const [k, w] of [['position', 3], ['normal', 3], ['color', 3]]) { const a = new Float32Array(list.reduce((n, g) => n + g.attributes[k].array.length, 0)); let o = 0; for (const g of list) { a.set(g.attributes[k].array, o); o += g.attributes[k].array.length; } out.setAttribute(k, new T.BufferAttribute(a, w)); }
  return out;
}
const box = (x, y, z, w, h, d, c, rot) => { const g = new T.BoxGeometry(w, h, d); if (rot) g.rotateZ(rot); return paint(g, c, new T.Matrix4().makeTranslation(x, y, z)); };
const wheel = (x, z, r = 0.33, w = 0.22) => [paint(new T.CylinderGeometry(r, r, w, 16).rotateX(Math.PI / 2), '#15171a', new T.Matrix4().makeTranslation(x, r, z)), paint(new T.CylinderGeometry(r * 0.58, r * 0.58, w + 0.02, 10).rotateX(Math.PI / 2), '#8d949a', new T.Matrix4().makeTranslation(x, r, z))];

// A body drawn through cross-sections: [x, half width, bottom, top, corner size]
function loft(st, color) {
  const ring = ([x, w, a, b, c = 0.12]) => [[x, a, -w + c], [x, a + c, -w], [x, b - c * 1.3, -w], [x, b, -w + c * 1.8], [x, b, w - c * 1.8], [x, b - c * 1.3, w], [x, a + c, w], [x, a, w - c]];
  const R = st.map(ring), p = [], tri = (a, b, c) => p.push(...a, ...c, ...b);
  for (let i = 0; i + 1 < R.length; i++) for (let k = 0; k < 8; k++) { const a = R[i][k], b = R[i][(k + 1) % 8], c = R[i + 1][(k + 1) % 8], d = R[i + 1][k]; tri(a, c, b); tri(a, d, c); }
  for (let k = 1; k < 7; k++) { tri(R[0][0], R[0][k], R[0][k + 1]); const e = R.at(-1); tri(e[0], e[k + 1], e[k]); }
  const g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute(p, 3)); g.computeVertexNormals();
  // soften: average normals that are close, so curves look round and corners stay crisp
  const P = g.attributes.position.array, N = g.attributes.normal.array, map = new Map(), key = i => `${P[i].toFixed(3)},${P[i + 1].toFixed(3)},${P[i + 2].toFixed(3)}`, o = N.slice();
  for (let i = 0; i < P.length; i += 3) { const k = key(i); map.has(k) ? map.get(k).push(i) : map.set(k, [i]); }
  for (const l of map.values()) for (const i of l) { let x = 0, y = 0, z = 0; for (const j of l) if (N[i] * N[j] + N[i + 1] * N[j + 1] + N[i + 2] * N[j + 2] > 0.55) { x += N[j]; y += N[j + 1]; z += N[j + 2]; } const d = Math.hypot(x, y, z) || 1; o[i] = x / d; o[i + 1] = y / d; o[i + 2] = z / d; }
  g.attributes.normal.array.set(o); return paint(g, color);
}
const GLASS = '#10181f', TRIM = '#1b1e21';

function car(country) {
  const body = loft([[-2.2, 0.72, 0.42, 0.8], [-2.08, 0.85, 0.3, 0.96], [-1.5, 0.89, 0.26, 1.0], [0.75, 0.89, 0.26, 0.97], [1.5, 0.87, 0.27, 0.86], [2.02, 0.8, 0.32, 0.74], [2.2, 0.66, 0.4, 0.62]], '#fff');
  const roof = loft([[-1.32, 0.62, 1.38, 1.46, 0.03], [-1.0, 0.65, 1.41, 1.5, 0.03], [0.1, 0.64, 1.41, 1.5, 0.03], [0.42, 0.6, 1.37, 1.44, 0.03]], '#fff');
  const glass = loft([[-1.92, 0.7, 0.93, 0.98, 0.02], [-1.28, 0.69, 0.93, 1.42, 0.05], [0.36, 0.68, 0.93, 1.41, 0.05], [1.12, 0.72, 0.9, 0.95, 0.02]], GLASS);
  const pillars = [-1, 1].flatMap(z => [box(-0.42, 1.17, z * 0.675, 0.08, 0.48, 0.05, '#fff'), box(-1.22, 1.18, z * 0.66, 0.24, 0.46, 0.05, '#fff', -0.35)]);
  return { paint: merge([body, roof, ...pillars]), fixed: merge([glass, ...[-1.35, 1.35].flatMap(x => [...wheel(x, 0.8), ...wheel(x, -0.8)]), box(0, 0.3, 0, 4.1, 0.14, 1.6, TRIM), box(2.17, 0.52, 0, 0.08, 0.16, 0.9, TRIM), box(-2.2, 0.62, 0, 0.03, 0.12, 0.5, country === 'gb' || country === 'hk' ? '#e8d44d' : '#eceeea'), box(0.72, 1.0, 0.98, 0.16, 0.12, 0.18, TRIM), box(0.72, 1.0, -0.98, 0.16, 0.12, 0.18, TRIM)]), front: [2.16, 0.64, 0.6, 0.12, 0.3], rear: [-2.17, 0.76, 0.66, 0.14, 0.3] };
}
function bus(two) {
  const h = two ? 4.3 : 3.05, wins = [[1.35, 2.35], ...(two ? [[2.95, 3.85]] : [])], fixed = [];
  for (const [a, b] of wins) { for (const z of [-1, 1]) for (let i = 0; i < 7; i++) fixed.push(box(-4.5 + i * 1.42, (a + b) / 2, z * 1.255, 1.3, b - a, 0.03, GLASS)); fixed.push(box(5.49, (a + b) / 2, 0, 0.05, b - a, 2.1, GLASS), box(-5.49, (a + b) / 2, 0, 0.05, (b - a) * 0.8, 1.7, GLASS)); }
  fixed.push(box(5.5, h - 0.3, 0, 0.05, 0.28, 1.5, '#ffb52e'), box(0, 0.36, 0, 10.7, 0.12, 2.46, TRIM), box(4.6, 1.35, 1.262, 0.9, 1.9, 0.02, '#2a3138'), ...[-3.3, 3.5].flatMap(x => [...wheel(x, 1.13, 0.48, 0.28), ...wheel(x, -1.13, 0.48, 0.28)]));
  return { paint: merge([loft([[-5.5, 1.18, 0.4, h - 0.08, 0.14], [-5.38, 1.25, 0.34, h, 0.14], [5.3, 1.25, 0.34, h, 0.14], [5.48, 1.16, 0.4, h - 0.12, 0.14]], '#fff')]), fixed: merge(fixed), front: [5.5, 0.78, 0.85, 0.2, 0.34], rear: [-5.52, 0.95, 0.95, 0.34, 0.18] };
}
function truck() {
  return { paint: merge([loft([[1.85, 1.08, 0.55, 2.35, 0.1], [2.0, 1.12, 0.5, 2.5, 0.12], [3.5, 1.12, 0.5, 2.45, 0.14], [3.98, 1.05, 0.55, 1.5, 0.12]], '#fff')]),
    fixed: merge([loft([[-3.95, 1.18, 0.95, 3.25, 0.05], [1.65, 1.18, 0.95, 3.25, 0.05]], '#d6d8d4'), box(3.72, 1.95, 0, 0.06, 0.75, 1.95, GLASS, 0.42), box(2.9, 1.9, 1.125, 0.9, 0.6, 0.03, GLASS), box(2.9, 1.9, -1.125, 0.9, 0.6, 0.03, GLASS), box(-0.9, 0.72, 0, 6, 0.25, 1.2, TRIM), box(-3.96, 2.1, 0, 0.03, 2.1, 0.03, TRIM), box(-3.97, 1.8, 0.14, 0.04, 1.5, 0.05, '#8d949a'), box(-3.97, 1.8, -0.14, 0.04, 1.5, 0.05, '#8d949a'), box(-3.96, 0.55, 0, 0.1, 0.12, 2.1, '#c9301f'), ...[-3, -1.9, 2.9].flatMap(x => [...wheel(x, 1.0, 0.46, 0.28), ...wheel(x, -1.0, 0.46, 0.28)])]), front: [4.0, 0.78, 0.8, 0.16, 0.3], rear: [-3.97, 0.82, 0.95, 0.16, 0.3] };
}
function rider(x, coat = '#fff') {
  return [box(x, 1.22, 0, 0.26, 0.58, 0.42, coat, -0.22), paint(new T.SphereGeometry(0.17, 12, 9), '#fff', new T.Matrix4().makeTranslation(x + 0.12, 1.68, 0)), box(x + 0.3, 1.24, 0.22, 0.5, 0.1, 0.1, coat, -0.35), box(x + 0.3, 1.24, -0.22, 0.5, 0.1, 0.1, coat, -0.35)];
}
function motorcycle() {
  return { paint: merge([box(0.2, 0.86, 0, 0.6, 0.24, 0.26, '#fff'), ...rider(-0.18)]), fixed: merge([...wheel(0.72, 0, 0.31, 0.12), ...wheel(-0.68, 0, 0.31, 0.14), box(0, 0.52, 0, 0.75, 0.34, 0.24, TRIM), box(-0.45, 0.88, 0, 0.75, 0.1, 0.26, '#24201d'), box(0.62, 0.78, 0, 0.08, 0.75, 0.1, '#7c8389', 0.35), box(0.5, 1.12, 0, 0.06, 0.05, 0.68, TRIM), box(0, 0.72, 0.17, 0.5, 0.14, 0.13, '#2c3e55', 0.2), box(0, 0.72, -0.17, 0.5, 0.14, 0.13, '#2c3e55', 0.2), box(0.18, 1.7, 0, 0.12, 0.1, 0.24, GLASS)]), front: [0.86, 0.9, 0, 0.14, 0.16], rear: [-0.92, 0.82, 0, 0.09, 0.14] };
}
function auto() {                // three-wheeled auto-rickshaw
  return { paint: merge([loft([[-1.32, 0.6, 0.35, 0.95, 0.1], [-1.15, 0.66, 0.3, 1.0, 0.1], [-0.2, 0.66, 0.3, 0.72, 0.1], [0.5, 0.6, 0.3, 0.72, 0.1], [0.85, 0.5, 0.32, 1.12, 0.12], [1.28, 0.26, 0.42, 0.95, 0.1]], '#fff')]),
    fixed: merge([loft([[-1.28, 0.6, 1.62, 1.72, 0.03], [-0.9, 0.66, 1.68, 1.82, 0.04], [0.45, 0.63, 1.68, 1.82, 0.04], [0.78, 0.55, 1.6, 1.7, 0.03]], '#e9b91c'), box(-1.2, 1.32, 0, 0.05, 0.75, 1.1, '#20262a'), box(0.8, 1.38, 0, 0.04, 0.55, 0.95, GLASS, 0.18), ...[[-1.2, 0.6], [0.72, 0.52], [-0.25, 0.63]].flatMap(([x, z]) => [box(x, 1.3, z, 0.05, 0.85, 0.05, TRIM), box(x, 1.3, -z, 0.05, 0.85, 0.05, TRIM)]), box(-0.85, 0.85, 0, 0.5, 0.35, 1.05, '#3a2620'), ...rider(0.15, '#a89468').slice(0, 2), ...wheel(1.0, 0, 0.23, 0.12), ...wheel(-0.85, 0.58, 0.23, 0.12), ...wheel(-0.85, -0.58, 0.23, 0.12)]), front: [1.27, 0.76, 0, 0.16, 0.18], rear: [-1.33, 0.66, 0.5, 0.12, 0.14] };
}
function ambulance() {
  const stripes = []; for (let i = 0; i < 12; i++) for (const z of [-1, 1]) stripes.push(box(-2.75 + i * 0.46, i % 2 ? 1.02 : 1.24, z * 1.035, 0.46, 0.22, 0.02, '#f2d21b'), box(-2.75 + i * 0.46, i % 2 ? 1.24 : 1.02, z * 1.035, 0.46, 0.22, 0.02, '#157a4a'));
  return { paint: merge([loft([[-3.0, 0.98, 0.42, 2.5, 0.1], [-2.9, 1.02, 0.38, 2.58, 0.1], [1.0, 1.02, 0.38, 2.58, 0.12], [1.55, 1.0, 0.38, 2.2, 0.14], [2.15, 0.97, 0.38, 1.32, 0.12], [2.85, 0.9, 0.42, 1.12, 0.12], [3.0, 0.8, 0.5, 0.95, 0.1]], '#fff')]),
    fixed: merge([...stripes, ...[-1, 1].flatMap(z => [box(-3.01, 1.95, z * 0.42, 0.03, 0.5, 0.6, GLASS), box(-3.012, 1.2, z * 0.1, 0.03, 0.22, 0.05, TRIM), ...[0, 1, 2, 3].map(i => paint(new T.BoxGeometry(0.02, 0.62, 0.13), i % 2 ? '#d3281e' : '#f2d21b', new T.Matrix4().makeRotationX(z * 0.7).setPosition(-3.015, 1.0, z * (0.12 + i * 0.17))))]), box(-3.012, 1.5, 0, 0.03, 1.75, 0.025, TRIM), box(-3.03, 0.46, 0, 0.12, 0.14, 1.8, TRIM), box(1.86, 1.72, 0, 0.05, 0.92, 1.66, GLASS, 0.62), box(1.25, 1.75, 1.02, 0.7, 0.55, 0.04, GLASS), box(1.25, 1.75, -1.02, 0.7, 0.55, 0.04, GLASS), box(-1.2, 2.05, 1.03, 0.5, 0.14, 0.03, '#d3281e'), box(-1.2, 2.05, 1.03, 0.14, 0.5, 0.03, '#d3281e'), box(-1.2, 2.05, -1.03, 0.5, 0.14, 0.03, '#d3281e'), box(-1.2, 2.05, -1.03, 0.14, 0.5, 0.03, '#d3281e'), box(0.7, 2.62, 0, 0.3, 0.06, 1.6, TRIM), ...[-1.8, 1.95].flatMap(x => [...wheel(x, 0.92, 0.37, 0.24), ...wheel(x, -0.92, 0.37, 0.24)])]), front: [2.96, 0.8, 0.68, 0.18, 0.28], rear: [-3.02, 0.95, 0.85, 0.3, 0.14] };
}
// Which end of the box shape carries the lamps: [x, height, half distance apart, height, width]
const lamps = ([x, y, z, h, w], c = '#fff') => merge(z ? [box(x, y, z, 0.06, h, w, c), box(x, y, -z, 0.06, h, w, c)] : [box(x, y, 0, 0.06, h, w, c)]);

export const COLORS = ['#e9ebec', '#dfe2e4', '#b4babf', '#7d858c', '#3b4146', '#f4f4f2', '#1d2023', '#8e1f1c', '#1d3f73', '#27506b', '#5e6b52', '#a08c6c'];
export function vehicleColor(v, country) {
  const pick = COLORS[(v.tone * COLORS.length) | 0], t = (v.tone * 13.7) % 1;
  if (v.kind === 'ambulance') return '#ffffff';
  if (v.kind === 'bus') return { gb: '#b5201c', sg: '#6f9c3c', hk: '#b8231f', in: t < 0.5 ? '#2f7f4a' : '#b2362a', us: '#e6e9ec', ke: '#2b5d9b' }[country] ?? '#2f6ea5';
  if (v.kind === 'auto') return t < 0.7 ? '#1f7a45' : '#22262a';
  if (v.kind === 'truck') return ['#b5472f', '#2f5f8f', '#e2e4e2', '#c79a2c'][(t * 4) | 0];
  if (v.kind === 'car' && t < 0.22) return { us: '#eeb111', gb: '#111315', hk: '#b8231f', jp: '#14181d', in: '#e8e8e4' }[country] ?? pick;
  return pick;
}

const MAX = { car: 230, motorcycle: 150, auto: 90, bus: 50, truck: 50, ambulance: 2 };
export class Fleet {              // every vehicle on screen, drawn with a few draw calls
  constructor(scene, env, country) {
    this.country = country; this.kinds = {};
    const body = new T.MeshStandardMaterial({ vertexColors: true, metalness: 0.25, roughness: 0.24 });
    const fixed = new T.MeshStandardMaterial({ vertexColors: true, metalness: 0.2, roughness: 0.28 });
    this.lit = new T.MeshBasicMaterial({ vertexColors: true, toneMapped: false });
    const beam = beamTexture(), beams = this.beamMat = new T.MeshBasicMaterial({ map: beam, transparent: true, opacity: 0, blending: T.AdditiveBlending, depthWrite: false, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -4 });
    const models = { car: car(country), motorcycle: motorcycle(), auto: auto(), bus: bus(country === 'gb' || country === 'hk' || country === 'sg'), truck: truck(), ambulance: ambulance() };
    for (const [k, m] of Object.entries(models)) {
      const make = (g, mat, shadow) => { const x = new T.InstancedMesh(g, mat, MAX[k]); x.castShadow = shadow; x.receiveShadow = shadow; x.frustumCulled = false; x.count = 0; x.instanceColor = new T.InstancedBufferAttribute(new Float32Array(MAX[k] * 3).fill(1), 3); scene.add(x); return x; };
      const plate = new T.PlaneGeometry(15, k === 'motorcycle' || k === 'auto' ? 3.4 : 5.4).rotateX(-Math.PI / 2).translate(m.front[0] + 7.4, 0.09, 0); paint(plate, '#fff'); 
      this.kinds[k] = { paint: make(m.paint, body, true), fixed: make(m.fixed, fixed, true), front: make(lamps(m.front), this.lit, false), rear: make(lamps(m.rear), this.lit, false), beam: make(plate, beams, false),
        left: make(lamps2(m, -1), this.lit, false), right: make(lamps2(m, 1), this.lit, false) };
    }
    this.bar = new T.InstancedMesh(merge([box(0.7, 2.72, 0, 0.26, 0.16, 0.7, '#fff')]), this.lit, 4); this.bar.frustumCulled = false; this.bar.count = 0; this.bar.instanceColor = new T.InstancedBufferAttribute(new Float32Array(12), 3); scene.add(this.bar);
    this.blue = new T.PointLight('#2f6bff', 0, 45, 1.6); this.blue.visible = false; scene.add(this.blue);     // costs time on every pixel, so it is only there with the ambulance
    this.M = new T.Matrix4(); this.Q = new T.Quaternion(); this.E = new T.Euler(); this.P = new T.Vector3(); this.S = new T.Vector3(); this.c = new T.Color();
  }
  draw(list, sim, behind, now, dark) {
    const n = {}, blink = now % 760 < 400; for (const k in this.kinds) n[k] = 0;
    this.beamMat.opacity = dark * 0.5; let bars = 0;
    for (const v of list) {
      const K = this.kinds[v.kind], i = n[v.kind]; if (!K || i >= MAX[v.kind]) continue; n[v.kind]++;
      const p = v.pose ?? sim.place(v, behind * v.v), tilt = Math.max(-0.05, Math.min(0.05, (v.acc || 0) * (v.kind === 'motorcycle' ? 0.004 : 0.009))), h = v.kind === 'car' ? 0.96 + ((v.tone * 5.3) % 1) * 0.2 : 1;
      this.E.set(0, p.a, tilt, 'YZX'); this.Q.setFromEuler(this.E); this.P.set(p.x, 0.03, -p.y); this.S.set(1, h, 1); this.M.compose(this.P, this.Q, this.S);
      for (const k in K) K[k].setMatrixAt(i, this.M);
      const set = (k, c, f = 1) => { this.c.set(c).multiplyScalar(f); K[k].setColorAt(i, this.c); };
      const stop = v.v < 0.6 || (v.acc || 0) < -0.7, on = dark > 0.25 || v.kind === 'motorcycle';
      set('paint', vehicleColor(v, this.country)); set('front', on ? '#fff3d6' : '#b9c0c4', on ? 1.6 : 0.9); set('rear', stop ? '#ff1a10' : on ? '#8c0b08' : '#5a0d0b', stop ? 1.7 : 1); set('beam', '#fff', v.v > 40 ? 0 : 1);
      const turn = v.hazard ? 2 : v.m?.near || v.m?.far ? ((v.m.near ? 1 : -1) * (sim.geo.left ? -1 : 1) > 0 ? 1 : -1) : 0, soon = v.hazard || (v.s > 95 && !(v.s < 60)) ;
      set('left', soon && blink && (turn === -1 || turn === 2) ? '#ff9a10' : '#54340f', soon && blink && (turn === -1 || turn === 2) ? 1.7 : 0.8); set('right', soon && blink && turn > 0 ? '#ff9a10' : '#54340f', soon && blink && turn > 0 ? 1.7 : 0.8);
      if (v.kind === 'ambulance' && bars < 4) {
        const f = now % 300 < 150;
        for (const z of [-0.45, 0.45]) { const m = this.M.clone().multiply(new T.Matrix4().makeTranslation(0, 0, z)); this.bar.setMatrixAt(bars, m); this.c.set('#2a6bff').multiplyScalar((z < 0) === f ? 3.2 : 0.25); this.bar.setColorAt(bars++, this.c); }
        const l = this.blue; l.position.set(p.x, 4, -p.y); l.intensity = f ? 60 + 160 * dark : 12;
      }
    }
    for (const k in this.kinds) for (const m of Object.values(this.kinds[k])) { m.count = n[k]; m.instanceMatrix.needsUpdate = true; m.instanceColor.needsUpdate = true; }
    this.blue.visible = bars > 0; this.bar.count = bars; this.bar.instanceMatrix.needsUpdate = true; this.bar.instanceColor.needsUpdate = true;
  }
}
const lamps2 = (m, s) => { const [x, y, z, h] = m.front, [a, b, c, d] = m.rear, w = 0.08; return merge([box(x - 0.05, y - h * 0.2, s * (z + (z ? 0.17 : 0.22)), 0.07, h * 0.7, w, '#fff'), box(a + 0.02, b - d * 0.2, s * (c + (c > 0.8 ? 0.12 : c ? 0.17 : 0.2)), 0.07, d * 0.7, w, '#fff')]); };
function beamTexture() {
  const c = document.createElement('canvas'); c.width = 256; c.height = 128; const g = c.getContext('2d'), im = g.createImageData(256, 128);
  for (let y = 0; y < 128; y++) for (let x = 0; x < 256; x++) { const t = x / 255, w = 0.16 + 0.8 * t, d = Math.abs(y / 127 - 0.5) * 2 / w, v = Math.max(0, 1 - d * d) * Math.min(1, t * 7) * (1 - t) ** 1.4 * 235, o = (y * 256 + x) * 4; im.data[o] = v; im.data[o + 1] = v * 0.93; im.data[o + 2] = v * 0.76; im.data[o + 3] = 255; }
  g.putImageData(im, 0, 0); const t = new T.CanvasTexture(c); t.colorSpace = T.SRGBColorSpace; return t;
}

const SKIN = ['#e6bd9b', '#c68e63', '#8a5a3a', '#5a3a28', '#d9a57f'];
export class Crowd {
  constructor(scene) {
    const mat = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 }), make = g => { const m = new T.InstancedMesh(g, mat, 80); m.castShadow = true; m.frustumCulled = false; m.count = 0; m.instanceColor = new T.InstancedBufferAttribute(new Float32Array(240).fill(1), 3); scene.add(m); return m; };
    const cap = (r, l, x, y, z, c = '#fff', s = [1, 1, 1]) => paint(new T.CapsuleGeometry(r, l, 3, 8).scale(...s), c, new T.Matrix4().makeTranslation(x, y, z));
    this.top = make(merge([cap(0.17, 0.34, 0, 1.17, 0, '#fff', [0.75, 1, 1.15])])); this.head = make(merge([paint(new T.SphereGeometry(0.115, 10, 8), '#fff', new T.Matrix4().makeTranslation(0.01, 1.63, 0))]));
    this.hair = make(merge([paint(new T.SphereGeometry(0.122, 10, 6, 0, 7, 0, 1.6), '#2a2019', new T.Matrix4().makeTranslation(-0.02, 1.655, 0))]));
    this.leg = make(merge([cap(0.075, 0.62, 0, -0.4, 0)])); this.arm = make(merge([cap(0.05, 0.46, 0, -0.28, 0)]));
    this.M = new T.Matrix4(); this.L = new T.Matrix4(); this.c = new T.Color();
  }
  draw(list) {
    let n = 0;
    for (const p of list) {
      if (n >= 38) break;
      this.M.makeRotationY(p.face); this.M.scale(new T.Vector3(p.size, p.size, p.size)); this.M.setPosition(p.at[0], p.road >= 0 ? 0.03 : 0.16, -p.at[1]);
      for (const [k, c] of [['top', p.coat], ['head', SKIN[(p.skin * 5) | 0]], ['hair', '#ffffff']]) { this[k].setMatrixAt(n, this.M); this[k].setColorAt(n, this.c.set(c)); }
      const sw = p.moving ? Math.sin(p.step * 2.1) * 0.55 : 0;
      for (const s of [0, 1]) { const z = s ? 0.09 : -0.09, a = s ? sw : -sw; this.leg.setMatrixAt(n * 2 + s, this.L.makeRotationZ(a).setPosition(0, 0.86, z).premultiply(this.M)); this.leg.setColorAt(n * 2 + s, this.c.set(p.skin * 7 % 1 < 0.5 ? '#23303f' : '#3a3632')); this.arm.setMatrixAt(n * 2 + s, this.L.makeRotationZ(-a * 0.8).setPosition(0, 1.4, z * 2.6).premultiply(this.M)); this.arm.setColorAt(n * 2 + s, this.c.set(p.coat)); }
      n++;
    }
    this.top.count = this.head.count = this.hair.count = n; this.leg.count = this.arm.count = n * 2;
    for (const m of [this.top, this.head, this.hair, this.leg, this.arm]) { m.instanceMatrix.needsUpdate = true; m.instanceColor.needsUpdate = true; }
  }
}
export { box, paint, loft };
