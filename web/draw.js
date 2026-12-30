// Draws one junction on a canvas: aerial photo, roads, vehicles, signals.
import { LANE, LEN, ZEBRA } from './sim.js';

const TILE = 256, INK = '#14181c', ASPHALT = '#3b4147';
export const LAMP = { red: '#ff3b30', amber: '#ffb000', green: '#1fd15f' };
const PAINT = ['#e9ecee', '#c3c9ce', '#8f979e', '#4a5258', '#23282c', '#b23a32', '#2f5f9e', '#d8c7a0'];
const images = new Map();
export function tile(url, done) {
  let t = images.get(url);
  if (!t) { if (images.size > 500) images.clear(); t = new Image(); t.onload = done; t.src = url; images.set(url, t); }
  return t.complete && t.naturalWidth ? t : null;
}
export const world = (lat, lon, z) => { const n = TILE * 2 ** z, s = Math.sin(lat * Math.PI / 180); return [(lon + 180) / 360 * n, (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n]; };
export const place = (x, y, z) => { const n = TILE * 2 ** z; return [Math.atan(Math.sinh(Math.PI * (1 - 2 * y / n))) * 180 / Math.PI, x / n * 360 - 180]; };

export function drawJunction(g, box, sim, j, opt) {
  const { x: X, y: Y, w: W, h: H } = box, geo = sim.geo, r = geo.r, k = Math.min(W, H) / 2 / (r + 78) * opt.zoom, cx = X + W / 2, cy = Y + H / 2;
  const P = p => [cx + p[0] * k, cy - p[1] * k];
  g.save(); g.beginPath(); g.rect(X, Y, W, H); g.clip();
  g.fillStyle = '#5c665f'; g.fillRect(X, Y, W, H);
  if (opt.aerial) aerial(g, box, j, k, opt.redraw);
  g.lineJoin = 'round';
  const along = (a, o, d0, d1) => { const p = [a.at(o, d0)]; for (let d = Math.ceil((d0 + 0.1) / 6) * 6; d < d1; d += 6) p.push(a.at(o, d)); p.push(a.at(o, d1)); return p; };
  const line = (pts, close) => { g.beginPath(); pts.forEach((p, i) => { const q = P(p); i ? g.lineTo(...q) : g.moveTo(...q); }); if (close) g.closePath(); };

  // road surface
  const far = r + LEN + 60; g.fillStyle = opt.aerial ? 'rgba(48,54,60,.86)' : ASPHALT;
  const corner = [];
  for (const a of geo.arms) corner.push(a.at(-a.half - 0.4, r - ZEBRA), a.at(a.half + 0.4, r - ZEBRA));
  g.beginPath();
  for (const a of geo.arms) { [...along(a, -a.half - 0.4, r - ZEBRA - 0.5, far), ...along(a, a.half + 0.4, r - ZEBRA - 0.5, far).reverse()].forEach((p, i) => { const q = P(p); i ? g.lineTo(...q) : g.moveTo(...q); }); g.closePath(); }
  corner.sort((p, q) => Math.atan2(p[0], p[1]) - Math.atan2(q[0], q[1]));
  corner.forEach((p, i) => { const q = P(p); i ? g.lineTo(...q) : g.moveTo(...q); }); g.closePath();
  g.fill('nonzero');

  // markings
  for (const a of geo.arms) {
    const edge = v => geo.left === undefined ? v : v, all = [...Array(a.in).keys()].map(q => a.inX(q)).concat([...Array(a.out).keys()].map(q => a.outX(q))).sort((p, q) => p - q);
    g.lineWidth = Math.max(1, 0.15 * k);
    for (let i = 1; i < all.length; i++) {
      const o = edge((all[i] + all[i - 1]) / 2), mid = a.in && a.out && Math.abs(o - (a.inX(0) + a.outX(0)) / 2) < 0.1;
      g.strokeStyle = mid ? '#f4c542' : 'rgba(255,255,255,.55)'; g.setLineDash(mid ? [] : [3 * k, 5 * k]); line(along(a, o, r + 0.5, far)); g.stroke();
    }
    g.setLineDash([]);
    if (a.in) { g.strokeStyle = '#fff'; g.lineWidth = 0.55 * k; const s = Math.sign(a.inX(a.in - 1) - a.inX(0)) || (geo.left ? 1 : -1); line([a.at(a.inX(0) - s * LANE / 2, r + 0.8), a.at(a.inX(a.in - 1) + s * LANE / 2, r + 0.8)]); g.stroke(); }
    for (let n = -a.half + 0.6; n < a.half; n += 1.3) { g.strokeStyle = 'rgba(255,255,255,.42)'; g.lineWidth = 0.6 * k; line([a.at(n, r - 1.2), a.at(n, r - 4.2)]); g.stroke(); }
  }

  // trouble on the road
  if (sim.jam) { const a = geo.arms[sim.jam.arm]; g.fillStyle = 'rgba(255,59,48,.28)'; const s = Math.sign(a.outX(0)) || 1, lo = a.outX(0) - s * LANE / 2, hi = a.outX(a.out - 1) + s * LANE / 2; line([...along(a, lo, r + 4, far), ...along(a, hi, r + 4, far).reverse()], true); g.fill(); }
  for (const v of sim.vehicles()) vehicle(g, P, k, v, sim.place(v, opt.behind * v.v), opt.now, sim);
  for (const p of sim.people?.list ?? []) { const [x, y] = P(p.at); g.fillStyle = p.coat; g.beginPath(); g.arc(x, y, Math.max(1.8, 0.4 * k), 0, 7); g.fill(); }
  if (sim.crash) crash(g, P, k, geo.arms[sim.crash.arm], sim, r, opt.now);

  // signals, one for every side that traffic comes in from
  const size = Math.max(0.5, Math.min(1.25, Math.min(W, H) / 720));
  for (const a of geo.arms) {
    const s = geo.left ? 1 : -1;
    if (a.in) {
      const at = P(a.at(s * (a.half + 4.2), r + 3)), on = sim.lightOf(a.i);
      signal(g, at[0], at[1], size, on, on === 'green' ? secondsLeft(sim) : null);
    }
    const o = a.half + 2, d = Math.min((Math.min(W / Math.max(0.35, Math.abs(a.u[0])), H / Math.max(0.35, Math.abs(a.u[1]))) / 2) / k - 16, r + 70);
    const q = P(a.at(-s * o, d)); label(g, q, box, a, a.in ? sim.queue(a.i) : null, size, sim.found?.arm === a.i ? 'Lane blocked' : sim.jam?.arm === a.i ? 'Road out blocked' : '', a.at(-s, 0));
  }
  g.restore();
}

export const secondsLeft = sim => sim.light !== 'green' || !Number.isFinite(sim.plan.green) ? 0 : Math.max(0, Math.ceil(sim.plan.green - sim.held));

function aerial(g, { x, y, w, h }, j, k, redraw) {
  const z = 19, per = 156543.034 * Math.cos(j.lat * Math.PI / 180) / 2 ** z, s = per * k, [wx, wy] = world(j.lat, j.lon, z), T = TILE * s;
  const x0 = Math.floor((wx - w / 2 / s) / TILE), x1 = Math.floor((wx + w / 2 / s) / TILE), y0 = Math.floor((wy - h / 2 / s) / TILE), y1 = Math.floor((wy + h / 2 / s) / TILE);
  if ((x1 - x0) * (y1 - y0) > 120) return;
  for (let a = x0; a <= x1; a++) for (let b = y0; b <= y1; b++) {
    const t = tile(`https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${b}/${a}`, redraw);
    if (t) g.drawImage(t, x + w / 2 + (a * TILE - wx) * s, y + h / 2 + (b * TILE - wy) * s, T + 0.6, T + 0.6);
  }
  g.fillStyle = 'rgba(16,20,24,.32)'; g.fillRect(x, y, w, h);
}

function vehicle(g, P, k, v, p, now) {
  const [x, y] = P([p.x, p.y]), L = p.len * k, W = p.wid * k;
  g.save(); g.translate(x, y); g.rotate(-p.a);
  const amb = v.kind === 'ambulance';
  if (amb) { g.fillStyle = `rgba(40,120,255,${0.25 + 0.2 * Math.sin(now / 90)})`; g.beginPath(); g.arc(0, 0, L * 1.15, 0, 7); g.fill(); }
  g.fillStyle = amb ? '#fff' : v.kind === 'bus' ? '#c8443a' : v.kind === 'truck' ? '#d9dcd6' : v.kind === 'auto' ? '#e7b416' : PAINT[(v.tone * PAINT.length) | 0];
  g.beginPath(); g.roundRect(-L / 2, -W / 2, L, W, Math.min(W * 0.3, 0.6 * k)); g.fill(); g.strokeStyle = 'rgba(0,0,0,.45)'; g.lineWidth = 1; g.stroke();
  if (v.kind === 'car' || amb) { g.fillStyle = 'rgba(15,25,35,.75)'; g.fillRect(L * 0.12, -W * 0.38, L * 0.14, W * 0.76); if (!amb) g.fillRect(-L * 0.36, -W * 0.36, L * 0.09, W * 0.72); }
  if (v.kind === 'truck') { g.fillStyle = '#6a737a'; g.fillRect(L * 0.28, -W / 2, L * 0.22, W); }
  if (amb) { g.fillStyle = '#e02b20'; g.fillRect(-L * 0.3, -W * 0.09, L * 0.3, W * 0.18); g.fillRect(-L * 0.15 - W * 0.09, -L * 0.13, W * 0.18, L * 0.26); g.fillStyle = Math.sin(now / 90) > 0 ? '#2d7dff' : '#ff3030'; g.fillRect(L * 0.02, -W * 0.42, L * 0.07, W * 0.84); }
  if (v.v < 1.5 && v.kind !== 'motorcycle') { g.fillStyle = '#ff4136'; g.fillRect(-L / 2, -W * 0.45, Math.max(1.5, L * 0.05), W * 0.22); g.fillRect(-L / 2, W * 0.23, Math.max(1.5, L * 0.05), W * 0.22); }
  g.restore();
}

function crash(g, P, k, a, sim, r, now) {
  const c = sim.crash, car = (d, o, turn, col) => { const [x, y] = P(a.at(a.inX(c.lane) + o, r + LEN - c.s + d)); g.save(); g.translate(x, y); g.rotate(Math.atan2(a.u[1], -a.u[0]) + turn); g.fillStyle = col; g.beginPath(); g.roundRect(-2.2 * k, -0.9 * k, 4.4 * k, 1.8 * k, 0.4 * k); g.fill(); g.strokeStyle = '#000'; g.stroke(); g.fillStyle = 'rgba(15,25,35,.8)'; g.fillRect(0.5 * k, -0.7 * k, 0.6 * k, 1.4 * k); g.restore(); };
  car(1.6, -0.3, 0.5, '#d9a441'); car(-2.6, 0.4, -0.35, '#7fa7c9');
  if (sim.ambulance?.scene) { const [x, y] = P(a.at(a.inX(c.lane) + Math.sign(a.inX(0) || 1) * -0.2, r + LEN - c.s + 9)); vehicle(g, q => [x, y], k, { kind: 'ambulance', v: 0 }, { x: 0, y: 0, a: Math.atan2(-a.u[1], -a.u[0]), len: 6, wid: 2.1 }, now); }
}

function signal(g, x, y, s, on, secs) {
  const w = 22 * s, h = 58 * s; g.save(); g.translate(x, y);
  g.fillStyle = INK; g.strokeStyle = 'rgba(255,255,255,.75)'; g.lineWidth = 1.5; g.beginPath(); g.roundRect(-w / 2, -h / 2, w, h, 6 * s); g.fill(); g.stroke();
  ['red', 'amber', 'green'].forEach((c, i) => { const lit = on === c, Y = (i - 1) * 18 * s; if (lit) { g.fillStyle = LAMP[c] + '55'; g.beginPath(); g.arc(0, Y, 14 * s, 0, 7); g.fill(); } g.fillStyle = lit ? LAMP[c] : '#3a4147'; g.beginPath(); g.arc(0, Y, 7.4 * s, 0, 7); g.fill(); });
  if (secs) { g.font = `650 ${17 * s}px Instrument, sans-serif`; g.textAlign = 'center'; const t = String(secs), tw = g.measureText(t).width + 10; g.fillStyle = LAMP.green; g.beginPath(); g.roundRect(-tw / 2, h / 2 + 4, tw, 22 * s, 4); g.fill(); g.fillStyle = '#05270f'; g.textBaseline = 'middle'; g.fillText(t, 0, h / 2 + 4 + 11.5 * s); }
  g.restore();
}

function label(g, [x, y], box, a, n, s, warn, dir) {
  const f = 14 * Math.max(0.9, s), name = a.side, sub = n === null ? 'exit only' : `${n} waiting`;
  g.font = `650 ${f}px Instrument, sans-serif`; const w1 = g.measureText(name).width; g.font = `${f}px Instrument, sans-serif`; const w = Math.max(w1 + 8 + g.measureText(sub).width, warn ? g.measureText(warn).width : 0) + 18, h = warn ? f * 3.1 : f * 1.85;
  x += dir[0] * w / 2; y -= dir[1] * h / 2;                                          // stand clear of the road
  x = Math.max(box.x + 8 + w / 2, Math.min(box.x + box.w - 8 - w / 2, x)); y = Math.max(box.y + 60 + h / 2, Math.min(box.y + box.h - 12 - h / 2, y));
  g.fillStyle = 'rgba(255,255,255,.95)'; g.beginPath(); g.roundRect(x - w / 2, y - h / 2, w, h, 5); g.fill();
  g.textBaseline = 'middle'; g.textAlign = 'left'; const ty = warn ? y - f * 0.62 : y; g.fillStyle = INK; g.font = `650 ${f}px Instrument, sans-serif`; g.fillText(name, x - w / 2 + 9, ty); g.font = `${f}px Instrument, sans-serif`; g.fillStyle = '#4d565e'; g.fillText(sub, x - w / 2 + 17 + w1, ty);
  if (warn) { g.fillStyle = '#b3180f'; g.font = `650 ${f}px Instrument, sans-serif`; g.fillText(warn, x - w / 2 + 9, y + f * 0.68); }
}

// A small street map that can be dragged, zoomed and clicked.
export class StreetMap {
  constructor(canvas, onPick) {
    Object.assign(this, { c: canvas, onPick, lat: 20, lon: 40, z: 2, line: null, pin: null, dot: null });
    const at = e => { const b = canvas.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top]; };
    let from = null;
    canvas.onpointerdown = e => { canvas.setPointerCapture(e.pointerId); from = { p: at(e), w: world(this.lat, this.lon, this.z), moved: false }; };
    canvas.onpointermove = e => { if (!from) return; const [x, y] = at(e), dx = x - from.p[0], dy = y - from.p[1]; if (Math.hypot(dx, dy) > 4) from.moved = true; if (from.moved) this.go(...place(from.w[0] - dx, from.w[1] - dy, this.z), this.z); };
    canvas.onpointerup = e => { const f = from; from = null; if (!f || f.moved || !this.onPick) return; const [x, y] = at(e); this.onPick(...this.at(x, y)); };
    canvas.addEventListener('wheel', e => { e.preventDefault(); const [x, y] = at(e); this.zoom(Math.sign(-e.deltaY), x, y); }, { passive: false });
  }
  at(x, y) { const [wx, wy] = world(this.lat, this.lon, this.z); return place(wx + x - this.c.clientWidth / 2, wy + y - this.c.clientHeight / 2, this.z); }
  zoom(d, x = this.c.clientWidth / 2, y = this.c.clientHeight / 2) { const z = Math.max(2, Math.min(18, this.z + d)); if (z === this.z) return; const p = world(...this.at(x, y), z); this.go(...place(p[0] - x + this.c.clientWidth / 2, p[1] - y + this.c.clientHeight / 2, z), z); }
  go(lat, lon, z = this.z) { this.lat = Math.max(-84, Math.min(84, lat)); this.lon = ((lon + 540) % 360) - 180; this.z = z; this.draw(); }
  fit(pts) { const la = pts.map(p => p[1]), lo = pts.map(p => p[0]), mid = [(Math.min(...la) + Math.max(...la)) / 2, (Math.min(...lo) + Math.max(...lo)) / 2]; let z = 17; for (; z > 3; z--) { const a = world(Math.max(...la), Math.min(...lo), z), b = world(Math.min(...la), Math.max(...lo), z); if (b[0] - a[0] < this.c.clientWidth - 40 && b[1] - a[1] < this.c.clientHeight - 40) break; } this.go(...mid, z); }
  draw() {
    const c = this.c, w = c.clientWidth, h = c.clientHeight, d = devicePixelRatio || 1; if (!w) return;
    if (c.width !== w * d || c.height !== h * d) { c.width = w * d; c.height = h * d; }
    const g = c.getContext('2d'), [wx, wy] = world(this.lat, this.lon, this.z), ox = w / 2 - wx, oy = h / 2 - wy, n = 2 ** this.z; g.setTransform(d, 0, 0, d, 0, 0); g.fillStyle = '#dfe3e0'; g.fillRect(0, 0, w, h);
    for (let a = Math.floor(-ox / TILE); a * TILE + ox < w; a++) for (let b = Math.max(0, Math.floor(-oy / TILE)); b * TILE + oy < h && b < n; b++) { const t = tile(`https://tile.openstreetmap.org/${this.z}/${((a % n) + n) % n}/${b}.png`, () => this.draw()); if (t) g.drawImage(t, a * TILE + ox, b * TILE + oy); }
    const at = (lat, lon) => { const p = world(lat, lon, this.z); return [p[0] + ox, p[1] + oy]; };
    if (this.line?.length) { g.beginPath(); this.line.forEach(([lo, la], i) => { const p = at(la, lo); i ? g.lineTo(...p) : g.moveTo(...p); }); g.lineCap = g.lineJoin = 'round'; g.strokeStyle = '#fff'; g.lineWidth = 8; g.stroke(); g.strokeStyle = '#1667d9'; g.lineWidth = 4.5; g.stroke(); }
    for (const [p, col, s] of [[this.pin, INK, 7], [this.dot, '#e02b20', 8]]) if (p) { const q = at(...p); g.fillStyle = col; g.strokeStyle = '#fff'; g.lineWidth = 3; g.beginPath(); g.arc(q[0], q[1], s, 0, 7); g.fill(); g.stroke(); }
  }
}
