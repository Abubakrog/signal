// Traffic at one junction, and the two signal controllers that can run it. No browser code here, so it can be tested in Node.
// Units: metres and seconds. x is east, y is north.

export const LEN = 180;           // metres of each road that are simulated
export const LANE = 3.2;
export const ZEBRA = 5;           // the stop line stands this far back, with the crossing in front of it
const DT = 0.2;
const AMBER = 3, ALL_RED = 2;
const SAT = 1700;                 // vehicles an hour one lane can release on green (checked in the tests)
const PEAK_LOAD = 0.72;           // how full the junction is when every side is at level 1 (assumption)
const ROAD = { motorway: 1.2, trunk: 1.1, primary: 1, secondary: 0.85, tertiary: 0.65, unclassified: 0.45, residential: 0.35, living_street: 0.2 };
const KINDS = {
  car: { len: 4.4, wid: 1.8, a: 2.2, share: 0.8 }, motorcycle: { len: 2.2, wid: 0.8, a: 2.8, share: 0.1 },
  bus: { len: 11, wid: 2.5, a: 1.2, share: 0.05 }, truck: { len: 8, wid: 2.4, a: 1.1, share: 0.05 },
  auto: { len: 2.7, wid: 1.35, a: 1.5, share: 0 },
  ambulance: { len: 6, wid: 2.1, a: 2.6, share: 0 },
};
// Which vehicles are common where. Rough shares, assumed from how streets in these countries look.
const TWO_WHEEL = { car: 0.36, motorcycle: 0.36, auto: 0.18, bus: 0.05, truck: 0.05 }, SCOOTERS = { car: 0.42, motorcycle: 0.48, auto: 0, bus: 0.05, truck: 0.05 };
const MIX = { in: TWO_WHEEL, pk: TWO_WHEEL, bd: TWO_WHEEL, lk: TWO_WHEEL, np: TWO_WHEEL, vn: SCOOTERS, id: SCOOTERS, th: SCOOTERS, ph: SCOOTERS, ke: { car: 0.62, motorcycle: 0.18, auto: 0.04, bus: 0.1, truck: 0.06 }, ng: { car: 0.66, motorcycle: 0.12, auto: 0.08, bus: 0.08, truck: 0.06 }, gb: { car: 0.76, motorcycle: 0.05, auto: 0, bus: 0.11, truck: 0.08 } };
export const mixOf = country => MIX[country] ?? Object.fromEntries(Object.entries(KINDS).map(([k, v]) => [k, v.share]));

// The numbers a traffic engineer would change.
export const RULES = {
  P: 1, A: 3, U: 0.6,             // weights: peak, accident, uneven
  start: 3, perVehicle: 2,        // seconds to get moving, and per queued vehicle in each lane
  min: 7, max: 60, maxAmbulance: 90,
  longestRed: 90,                 // nobody waits longer than this for a turn
  fullLane: 20,                   // vehicles queued in one lane that count as a full road
  sight: 150,                     // how far back the cameras can count
};

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const turnOf = d => ((d + 540) % 360) - 180;

export function random(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// ---------- the junction's shape ----------

export function layout(j) {
  const n = j.arms.length, half = j.arms.map(a => ((a.in + a.out) * LANE) / 2);
  let r = 13;
  for (let i = 0; i < n; i++) for (let k = i + 1; k < n; k++) {
    const g = Math.abs(turnOf(j.arms[i].bearing - j.arms[k].bearing)) * Math.PI / 180;
    r = Math.max(r, (half[i] + half[k] + 2) / (2 * Math.tan(clamp(g, 0.35, 3) / 2)) + 3);
  }
  r = Math.min(r, 38) + ZEBRA;
  const side = j.left ? 1 : -1;   // which side of the road inbound traffic uses
  const arms = j.arms.map((a, i) => {
    const t = a.bearing * Math.PI / 180, u = [Math.sin(t), Math.cos(t)], p = [Math.cos(t), -Math.sin(t)];
    const mid = a.out === 0 ? -a.in / 2 : a.in === 0 ? a.out / 2 : (a.out - a.in) / 2;   // centre the whole road on its bearing
    const line = follow(u, a.path, r);
    const at = (o, d) => {       // o metres to the right of the centre line, d metres out along the real road
      if (d <= r || !line) return [u[0] * d + p[0] * o, u[1] * d + p[1] * o];
      const q = Math.min(d / 4, line.length - 1.001), k = q | 0, f = q - k, A = line[k], B = line[k + 1], over = Math.max(0, d - (line.length - 1.001) * 4);
      const x = A[2] + (B[2] - A[2]) * f, y = A[3] + (B[3] - A[3]) * f;
      return [A[0] + (B[0] - A[0]) * f + y * o + x * over, A[1] + (B[1] - A[1]) * f - x * o + y * over];
    };
    return { ...a, i, u, p, half: half[i], inX: k => side * (mid + k + 0.5) * LANE, outX: k => side * (mid - k - 0.5) * LANE, at };
  });
  const moves = {};
  for (const a of arms) for (const b of arms) {
    if (a === b || !a.in || !b.out) continue;
    const rel = turnOf(b.bearing - (a.bearing + 180)), near = j.left ? rel < -35 : rel > 35, far = j.left ? rel > 35 : rel < -35;
    for (let k = 0; k < a.in; k++) {
      const e = near ? b.out - 1 : far ? 0 : Math.min(k, b.out - 1);
      const s = a.at(a.inX(k), r), f = b.at(b.outX(e), r), d = Math.hypot(f[0] - s[0], f[1] - s[1]) * (near || far ? 0.42 : 0.33);
      const c1 = [s[0] - a.u[0] * d, s[1] - a.u[1] * d], c2 = [f[0] - b.u[0] * d, f[1] - b.u[1] * d], pts = [];
      let len = 0;
      for (let q = 0; q <= 24; q++) {
        const t = q / 24, m = 1 - t, c = [0, 1].map(z => m * m * m * s[z] + 3 * m * m * t * c1[z] + 3 * m * t * t * c2[z] + t * t * t * f[z]);
        if (q) len += Math.hypot(c[0] - pts[q - 1][0], c[1] - pts[q - 1][1]);
        pts.push([c[0], c[1], len]);
      }
      moves[`${a.i}.${k}.${b.i}`] = { from: a.i, lane: k, to: b.i, exit: e, len, pts, turn: near || far, near, far };
    }
  }
  const cross = {};               // do two movements touch inside the junction?
  const M = Object.entries(moves);
  for (const [x, a] of M) for (const [y, b] of M) if (a.from !== b.from)
    cross[x + '|' + y] = a.pts.some(p => b.pts.some(q => Math.hypot(p[0] - q[0], p[1] - q[1]) < 2.6));
  return { r, arms, moves, cross, left: j.left, mix: mixOf(j.country) };
}

// A road's centre line: [x, y, direction x, direction y] every 4 metres from the middle of the junction, smoothed.
function follow(u, path, r) {
  if (!path || path.length < 6) return null;
  const raw = [[0, 0]]; for (let d = 4; d < 42; d += 4) raw.push([u[0] * d, u[1] * d]);
  for (const p of path) { let q = raw.at(-1), d = Math.hypot(p[0] - q[0], p[1] - q[1]); while (d >= 4) { q = [q[0] + (p[0] - q[0]) * 4 / d, q[1] + (p[1] - q[1]) * 4 / d]; raw.push(q); d = Math.hypot(p[0] - q[0], p[1] - q[1]); } }
  const hold = Math.ceil(r / 4) + 1; let pts = raw;          // straight as far as the stop line, then ease into the bend
  for (let pass = 0; pass < 6; pass++) pts = pts.map((p, i) => { if (i <= hold) return p; const w = Math.min(7, i - hold, pts.length - 1 - i); let x = 0, y = 0; for (let k = -w; k <= w; k++) { x += pts[i + k][0]; y += pts[i + k][1]; } return [x / (2 * w + 1), y / (2 * w + 1)]; });
  const even = [pts[0]]; for (const p of pts) { let q = even.at(-1), d = Math.hypot(p[0] - q[0], p[1] - q[1]); while (d >= 4) { q = [q[0] + (p[0] - q[0]) * 4 / d, q[1] + (p[1] - q[1]) * 4 / d]; even.push(q); d = Math.hypot(p[0] - q[0], p[1] - q[1]); } }
  const dir = i => { const a = even[Math.max(0, i - 1)], b = even[Math.min(even.length - 1, i + 1)], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [(b[0] - a[0]) / l, (b[1] - a[1]) / l]; };
  return even.map((p, i) => [...p, ...(i < hold ? u : dir(i))]);
}

// Vehicles an hour on each side when it is as busy as `levels` says (1 = a normal rush hour).
export function flows(arms, levels) {
  const fed = arms.filter(a => a.in), sum = fed.reduce((s, a) => s + (ROAD[a.road] ?? 0.5), 0);
  return arms.map((a, i) => a.in ? a.in * SAT * PEAK_LOAD * (ROAD[a.road] ?? 0.5) / sum * levels[i] : 0);
}

// One list of arrivals feeds both controllers, so they are compared on identical traffic.
export class Demand {
  constructor(geo, levels, seed = 1) {
    this.geo = geo; this.rnd = random(seed); this.t = 0; this.list = []; this.id = 0;
    this.next = geo.arms.map(() => null); this.split = geo.arms.map(a => {
      const w = geo.arms.map(b => a === b || !a.in || !b.out ? 0 : b.out * (ROAD[b.road] ?? 0.5) * (geo.moves[`${a.i}.0.${b.i}`].turn ? 0.45 : 1));
      const s = w.reduce((x, y) => x + y, 0) || 1; return w.map(x => x / s);
    });
    this.set(levels);
  }
  set(levels) { this.levels = [...levels]; this.flow = flows(this.geo.arms, levels); this.next = this.flow.map((_, i) => this._gap(i, this.t)); }
  _gap(i, t) { return this.flow[i] > 0 ? t + -Math.log(1 - this.rnd()) * 3600 / this.flow[i] : Infinity; }
  _pick(w) { let r = this.rnd() * w.reduce((a, b) => a + b, 0); for (let i = 0; i < w.length; i++) if ((r -= w[i]) <= 0 && w[i] > 0) return i; return w.findIndex(x => x > 0); }
  upTo(t) {
    for (this.t = t; ;) {
      const i = this.next.indexOf(Math.min(...this.next));
      if (!(this.next[i] <= t)) return;
      const names = Object.keys(this.geo.mix), kind = names[this._pick(names.map(k => this.geo.mix[k]))];
      this.list.push({ id: ++this.id, t: this.next[i], arm: i, to: this._pick(this.split[i]), kind, tone: this.rnd(), patient: this.rnd() < 0.5 });
      this.next[i] = this._gap(i, this.next[i]);
    }
  }
}

// ---------- the controllers ----------

// A normal timer: a fixed order and fixed times, planned with Webster's method from the usual traffic at this hour.
export class FixedTimer {
  constructor(geo, usual) {
    const f = flows(geo.arms, Array.isArray(usual) ? usual : geo.arms.map(() => usual)), y = geo.arms.map((a, i) => a.in ? f[i] / (a.in * SAT) : 0), Y = Math.min(0.85, y.reduce((a, b) => a + b, 0));
    this.order = geo.arms.filter(a => a.in).map(a => a.i);
    const lost = this.order.length * (AMBER + ALL_RED), C = clamp((1.5 * lost + 5) / (1 - Y), 50, 140);
    this.green = geo.arms.map((a, i) => a.in ? Math.max(RULES.min, (C - lost) * y[i] / Y) : 0);
    this.k = -1;
  }
  next() { this.k = (this.k + 1) % this.order.length; const i = this.order[this.k]; return { arm: i, green: this.green[i], why: 'Next in the fixed order' }; }
  done(sim) { return sim.held >= this.green[sim.arm]; }
}

export class EqualTimer extends FixedTimer {
  constructor(geo, usual) { super(geo, usual); this.green = geo.arms.map(a => a.in ? 30 : 0); }
}

// The adaptive signal. Each second it scores every side from what can be seen, then decides who goes next and for how long.
export class Adaptive {
  constructor(geo, rules = RULES) { this.geo = geo; this.R = rules; }

  read(sim) {
    const { R, geo } = this, amb = sim.ambulance, lanes = geo.arms.map(a => Math.max(1, a.in));
    const exits = geo.arms.map(a => a.out ? sim.exitRoom(a.i) : 1);
    const seen = geo.arms.map(a => a.in ? sim.seen(a.i, R.sight) : []);
    const N = seen.map(v => v.length), per = N.map((x, i) => x / lanes[i]), all = per.reduce((a, b) => a + b, 0), fed = geo.arms.filter(a => a.in).length;
    const out = geo.arms.map((a, i) => {
      if (!a.in) return { P: 0, A: 0, U: 0, open: 1, N: 0, score: 0, green: 0 };
      const P = Math.min(1, per[i] / R.fullLane);
      const U = all > 0 ? clamp((per[i] / all - 1 / fed) / (1 - 1 / fed), 0, 1) : 0;
      let A = 0;
      if (amb && amb.arm === i && !amb.through) {
        // start clearing this side early enough that the queue has gone when the ambulance gets here
        const ready = R.start + R.perVehicle * per[i] + 8;
        A = clamp(1 - (sim.ambulanceEta() - ready) / 15, 0, 1);
      }
      const front = seen[i].filter(v => v.s > LEN - 60);
      const open = !front.length ? 1 : front.reduce((s, v) => s + exits[v.to], 0) / front.length;
      const score = N[i] || A ? (R.P * P + R.U * U) * open + R.A * A : 0;
      const clear = R.start + R.perVehicle * per[i] * (1 + U / 2);
      return { P, A, U, open, N: N[i], score, green: A > 0.9 ? clamp(clear + 8, R.min, R.maxAmbulance) : clamp(clear, R.min, R.max) };
    });
    out.exits = exits;
    return out;
  }

  next(sim) {
    const m = this.read(sim), arms = this.geo.arms.filter(a => a.in);
    const urgent = arms.find(a => m[a.i].A > 0.9);
    const late = arms.filter(a => m[a.i].N && a.i !== sim.arm && sim.redFor(a.i) >= this.R.longestRed && m[a.i].open > 0.2).sort((a, b) => sim.redFor(b.i) - sim.redFor(a.i))[0];
    const best = urgent ?? late ?? [...arms].sort((a, b) => m[b.i].score - m[a.i].score || sim.redFor(b.i) - sim.redFor(a.i))[0];
    const x = m[best.i], shut = m.exits.map((e, i) => [e, i]).filter(([e]) => e < 0.4).map(([, i]) => i);
    let why;
    if (best === urgent) why = 'Ambulance is coming from this side';
    else if (best === late) why = `Waited ${Math.round(sim.redFor(best.i))} s, so it gets a turn`;
    else if (!x.N) why = 'No one is waiting anywhere';
    else if (shut.length) why = `${shut.map(i => this.geo.arms[i].side).join(' and ')} exit is full. ${pct(x.open)} of this side can still get through`;
    else if (x.U > 0.25) why = `Heaviest side: ${count(x.N)}`;
    else why = `Longest queue for its lanes: ${count(x.N)}`;
    return { arm: best.i, green: x.green, why };
  }

  done(sim) {
    const m = this.read(sim), me = m[sim.arm], others = this.geo.arms.filter(a => a.in && a.i !== sim.arm && (m[a.i].N || m[a.i].A > 0));
    if (sim.held < this.R.min || !others.length) return false;
    const urgent = others.some(a => m[a.i].A > 0.9);
    if (me.A > 0.9) return sim.held >= this.R.maxAmbulance;
    if (urgent) return true;
    if (!sim.seen(sim.arm, 38).length) return true;                                    // nobody left to use the green
    if (me.open < 0.6 && others.some(a => m[a.i].open > me.open + 0.2)) return true;  // its way out is blocked, others can move
    if (sim.t - sim.lastGo > 5 && me.open < 0.5) return true;
    if (sim.t - sim.lastGo > 9) return true;                                           // nothing is getting through
    if (sim.held >= this.R.max) return true;
    return sim.held >= sim.plan.green;
  }
}
const count = n => `${n} ${n === 1 ? 'vehicle' : 'vehicles'}`;
const pct = v => `${Math.round(v * 100)}%`;

// ---------- the traffic ----------

export class Sim {
  constructor(geo, demand, control) {
    Object.assign(this, { geo, demand, control, t: 0, taken: 0, arm: -1, light: 'red', held: 0, lastGo: 0, log: [] });
    const rows = k => geo.arms.map(a => Array.from({ length: a[k] }, () => []));
    this.in = rows('in'); this.out = rows('out'); this.box = []; this.wait = geo.arms.map(() => []);
    this.redSince = geo.arms.map(() => 0); this.jam = null; this.crash = null; this.ambulance = null; this.plan = null;
    this.arrived = 0; this.delay = 0; this.passed = 0; this.found = null; this.trips = []; this.people = null;
    this._stage();
  }

  _stage() { this.plan = this.control.next(this); this.arm = this.plan.arm; this.light = 'green'; this.held = 0; this.lastGo = this.t; this.log.push({ t: this.t, ...this.plan }); if (this.log.length > 60) this.log.shift(); }
  lightOf(i) { return i === this.arm && this.light !== 'clear' ? this.light : 'red'; }
  redFor(i) { return i === this.arm && this.light === 'green' ? 0 : this.t - this.redSince[i]; }
  seen(i, d) { return this.in[i].flat().filter(v => v.s > LEN - d); }
  queue(i) { return this.in[i].flat().filter(v => v.v < 1.5).length + this.wait[i].length; }

  // Metres free between the junction and the back of the standing queue on a road out, less what is already heading there.
  _free(i, k) {
    const lane = this.out[i][k], tail = lane.findIndex(v => v.v < 2.5), back = tail < 0 ? null : lane.filter(v => v.v < 2.5).at(-1);
    if (!back) return 999;
    const coming = lane.filter(v => v.s < back.s).length + this.box.filter(v => v.to === i && v.exit === k).length;
    return back.s - back.len - coming * 7;
  }
  // 1 when traffic is flowing away, 0 when the road out has backed up to the junction.
  exitRoom(i) { return this.out[i].reduce((s, _, k) => s + clamp((this._free(i, k) - 20) / 25, 0, 1), 0) / this.out[i].length; }

  // ---- things that go wrong ----
  addJam(i, perHour = 260) {      // traffic further along this road has stopped; it lets only a trickle out
    this.jam = { arm: i, rate: perHour / 3600, token: 0 };
    this.out[i].forEach((lane, k) => {
      if (lane.length > 8) return;
      lane.length = 0;
      for (let s = LEN - 1; s > LEN * 0.15; s -= 7.2) lane.push({ id: `j${i}.${k}.${s | 0}.${this.t | 0}`, kind: 'car', len: 4.4, s, v: 0, arm: -1, to: i, exit: k, tone: (s * 7.3 % 10) / 10, born: this.t, ghost: true });
    });
  }
  clearJam() { this.jam = null; }

  addCrash(i, from, eta = 45) {   // a crash blocks one lane; an ambulance is sent and will reach this junction from side `from`
    const lane = this.in[i].length > 1 ? this.in[i].length - 1 : 0;
    this.crash = { arm: i, lane, s: LEN - 70, at: this.t, clears: Infinity };
    const L = this.in[i][lane].find(v => Math.abs(v.s - this.crash.s) < 9); if (L) this.in[i][lane].splice(this.in[i][lane].indexOf(L), 1);
    const start = from === i || !this.out[i].length ? i : from;
    this.ambulance = { arm: start, crash: i, called: this.t, due: this.t + eta, veh: null, through: false, scene: null };
  }
  ambulanceEta() { const a = this.ambulance; return a.veh ? (LEN - a.veh.s) / 11 : a.due - this.t + LEN / 13; }

  _spawn() {
    this.demand.upTo(this.t);
    for (; this.taken < this.demand.list.length && this.demand.list[this.taken].t <= this.t; this.taken++) { const d = this.demand.list[this.taken]; this.wait[d.arm].push(d); this.arrived++; }
    this.wait.forEach((w, i) => {
      for (let tries = 0; w.length && tries < 3; tries++) {
        const d = w[0], ok = this._lanes(i, d.to).map(k => { const q = this.in[i][k], z = q[q.length - 1]; return { k, room: z ? z.s - z.len : 999, n: q.length }; }).filter(x => x.room > 7).sort((a, b) => a.n - b.n)[0];
        if (!ok) break;
        w.shift(); const z = this.in[i][ok.k].at(-1);
        this._place({ ...d, arm: i, born: d.t }, ok.k, z ? Math.min(12, z.v + 2) : 12);
      }
    });
    const a = this.ambulance;
    if (a && !a.veh && !a.scene && this.t >= a.due) {
      const best = this.in[a.arm].map((q, k) => ({ k, n: q.length, room: q.length ? q.at(-1).s - q.at(-1).len : 999 })).filter(x => x.room > 9).sort((x, y) => x.n - y.n)[0];
      if (best) { const outs = this.geo.arms.filter(b => b.out && b.i !== a.arm); a.veh = this._place({ id: `amb${this.t | 0}`, kind: 'ambulance', arm: a.arm, to: a.arm === a.crash ? outs[0].i : a.crash, tone: 0, patient: false, born: this.t }, best.k, 13); }
    }
  }
  _lanes(i, to) { const n = this.in[i].length, m = this.geo.moves[`${i}.0.${to}`]; return n === 1 ? [0] : m.near ? [n - 1] : m.far ? (n > 2 ? [0, 1] : [0]) : [...Array(n).keys()]; }
  _place(v, k, speed) { const K = KINDS[v.kind]; Object.assign(v, { lane: k, s: 0, v: speed, len: K.len, a: K.a, x: 0 }); this._aim(v); this.in[v.arm][k].push(v); return v; }
  _aim(v) { v.key = `${v.arm}.${v.lane}.${v.to}`; v.m = this.geo.moves[v.key]; v.exit = v.m.exit; }

  // ---- one time step ----
  step() {
    this.t += DT; this.held += this.light === 'green' ? DT : 0;
    this._signal(); this._spawn(); this._merge(); this.people?.step(DT);
    const move = [], limit = i => clamp((this.geo.arms[i].speed || 50) / 3.6, 7, 15);
    this.in.forEach((road, i) => road.forEach((lane, k) => lane.forEach((v, n) => {
      const amb = v.kind === 'ambulance', V = limit(i) * (amb ? 1.25 : 1), ahead = lane[n - 1];
      let want = V, gap = 999, lv = 0;
      if (v.m.turn && v.s > LEN - 22) want = Math.min(want, 7.5);
      if (ahead) { gap = ahead.s - ahead.len - v.s; lv = ahead.v; }
      if (n === 0) {
        for (const b of this.box) if (b.arm === i && b.lane === k && (b.to === v.to || b.s - LEN < b.len + 2)) { const g = b.s - b.len - v.s; if (g < gap) { gap = g; lv = b.v; } }
        const d = LEN - v.s;
        if (!this._mayGo(v, d) && d < gap) { gap = d + 1.4; lv = 0; }
      }
      const c = this.crash;
      if (c && c.arm === i && c.lane === k) {
        const d = c.s - 5 - v.s;
        if (road.length > 1) { if (d > -4 && d < gap) { gap = d; lv = 0; } }
        else if (d < 14 && d > -14) want = Math.min(want, amb ? 5 : 1.6);          // one lane: squeeze past slowly
        if (amb && this.ambulance?.crash === i && d < 6 && d > -14) this._reach(v);
      }
      if (v.yield && v.yieldTo?.s > v.s) { const g = v.yieldTo.s - v.yieldTo.len - v.s; if (g < gap) { gap = Math.max(0.5, g); lv = v.yieldTo.v; } }
      move.push([v, idm(v, want, gap, lv)]);
    })));
    for (const v of this.box) {
      let gap = 999, lv = 0; const rem = LEN + v.m.len - v.s;
      for (const b of this.box) if (b !== v && b.to === v.to && b.exit === v.exit) {
        const o = LEN + b.m.len - b.s;
        if (o < rem && (b.arm === v.arm ? true : rem < 14)) { const g = rem - o - b.len; if (g < gap) { gap = g; lv = b.v; } }
      }
      if (rem > ZEBRA - 0.5 && this.people?.on(v.to, 'out')) { const g = rem - ZEBRA + 0.9; if (g < gap) { gap = g; lv = 0; } }     // give way to people on the crossing
      const z = this.out[v.to][v.exit].at(-1);
      if (z) { const g = rem + z.s - z.len; if (g < gap) { gap = g; lv = z.v; } }
      move.push([v, idm(v, v.m.turn ? 7.5 : 11, gap, lv)]);
    }
    this.out.forEach((road, i) => { if (this.jam?.arm === i) this.jam.token = Math.min(2, this.jam.token + this.jam.rate * DT); road.forEach(lane => lane.forEach((v, n) => {
      const ahead = lane[n - 1]; let gap = 999, lv = 0;
      if (ahead) { gap = ahead.s - ahead.len - v.s; lv = ahead.v; }
      else if (this.jam?.arm === i && this.jam.token < 1) { gap = LEN + 1 - v.s; }
      if (v.kind === 'ambulance' && this.ambulance?.crash === i && v.s > 60) this._reach(v);
      v.a ??= 2; move.push([v, idm(v, limit(i), gap, lv)]);
    })); });
    for (const [v, a] of move) {
      const was = v.v; v.v = Math.max(0, v.v + a * DT); v.acc = (v.acc || 0) * 0.6 + (v.v - was) / DT * 0.4; v.s += (was + v.v) / 2 * DT;
      if (v.x) v.x = Math.abs(v.x) < 0.05 ? 0 : v.x * (1 - DT * 1.4);
      v.still = v.v < 0.3 ? (v.still || 0) + DT : 0;
    }
    this._aside(); this._advance(); this._look();
  }

  // Drivers ahead of an ambulance pull over to make room. Only their position across the lane changes.
  _aside() {
    const a = this.ambulance?.veh, kerb = this.geo.left ? -1 : 1, n = a ? this.in[a.arm].length : 0;
    for (const v of this.in.flat(2)) {
      const near = a && v !== a && v.arm === a.arm && v.lane === a.lane && a.s < LEN && v.s > a.s && v.s - a.s < 60;
      const want = near ? 0.8 * (n === 1 || v.lane === n - 1 ? kerb : -kerb) : 0;
      v.dodge = (v.dodge || 0) + clamp(want - (v.dodge || 0), -0.7 * DT, 0.7 * DT);
    }
  }

  _mayGo(v, d) {
    if (d < 25 && this.people?.on(v.arm, 'in')) return false;
    const i = v.arm, light = this.lightOf(i), busy = this.box.some(b => b.arm !== i && this.geo.cross[b.key + '|' + v.key]);
    if (busy && d < 25) return false;
    if (v.patient && d < 12 && this._free(v.to, v.exit) < v.len + 1) return false;       // half of drivers keep the junction clear
    if (light === 'green') return true;
    if (light === 'amber' && v.v * v.v / (2 * 3.2) > d) return true;                   // too close to stop
    return v.kind === 'ambulance' && d < 4 && (v.still > 2 || v.creep) && !this.box.some(b => b.arm !== i) ? (v.creep = true) : false;   // ambulances may edge through a red
  }

  _signal() {
    if (this.light === 'green') { if (this.control.done(this)) { this.light = 'amber'; this.change = this.t + AMBER; this.redSince[this.arm] = this.t; } }
    else if (this.light === 'amber') { if (this.t >= this.change) { this.light = 'clear'; this.change = this.t + ALL_RED; } }
    else if (this.t >= this.change) this._stage();
    if (this.light === 'green' && this.seen(this.arm, 6).some(v => v.v > 2)) this.lastGo = this.t;
  }

  // Leave a blocked lane: go round when there is a gap, and half the drivers alongside let one in.
  _merge() {
    this.in.forEach((road, i) => {
      if (road.length < 2) return;
      road.forEach((lane, k) => lane.forEach(v => { v.yield = false; }));
      road.forEach((lane, k) => [...lane].forEach((v, n) => {
        const c = this.crash, stuck = c && c.arm === i && c.lane === k && v.s < c.s - 5 && c.s - v.s < 75;
        const amb = v.kind === 'ambulance' && v.s < LEN - 25 && lane[n - 1] && lane[n - 1].s - v.s < 30;
        if (!stuck && !amb) return;
        for (const q of [k - 1, k + 1]) {
          if (!road[q] || (c?.arm === i && c.lane === q && v.s < c.s)) continue;
          const front = road[q].filter(o => o.s >= v.s).at(-1), back = road[q].find(o => o.s < v.s);
          if (amb && !stuck && front && front.s - front.len - v.s < 25) continue;
          const f = front ? front.s - front.len - v.s : 99, b = back ? v.s - v.len - back.s : 99;
          if (f > 1.5 && b > 1.5 + Math.max(0, back ? back.v - v.v : 0) * 1.3) {
            lane.splice(lane.indexOf(v), 1); v.x = this.geo.arms[i].inX(k) - this.geo.arms[i].inX(q); v.lane = q; this._aim(v);
            const at = road[q].findIndex(o => o.s < v.s); at < 0 ? road[q].push(v) : road[q].splice(at, 0, v);
            return;
          }
          if (stuck && back?.patient && c.s - v.s < 22 && v === lane.find(o => o.s < c.s - 5)) { back.yield = true; back.yieldTo = v; }
        }
      }));
    });
  }

  _reach(v) {
    const a = this.ambulance; if (!a || a.scene) return;
    a.scene = this.t; a.through = true; a.veh = null; this.crash.clears = this.t + 40;
    this.trips.push(this.t - a.due); this._gone = v;
  }

  _advance() {
    if (this._gone) { for (const road of [this.in, this.out]) for (const r of road) for (const l of r) { const n = l.indexOf(this._gone); if (n >= 0) l.splice(n, 1); } this._gone = null; }
    this.in.forEach(road => road.forEach(lane => { while (lane[0]?.s >= LEN) { const v = lane.shift(); this.box.push(v); this.passed++; this.lastGo = this.t; if (v.kind === 'ambulance') this.ambulance.through = true; else this.delay += Math.max(0, this.t - v.born - LEN / 12.5); } }));
    this.box = this.box.filter(v => { if (v.s < LEN + v.m.len) return true; v.s -= LEN + v.m.len; const l = this.out[v.to][v.exit]; const at = l.findIndex(o => o.s < v.s); at < 0 ? l.push(v) : l.splice(at, 0, v); return false; });
    this.out.forEach((road, i) => road.forEach(lane => { while (lane[0]?.s >= LEN) { const v = lane.shift(); if (this.jam?.arm === i) this.jam.token -= 1; if (v.kind === 'ambulance' && this.ambulance && !this.ambulance.scene) this._reach(v); } }));
    if (this.crash && this.t >= this.crash.clears) { this.crash = null; this.ambulance = null; }
  }

  // Find trouble from movement alone: a queue standing still with clear road in front of it.
  _look() {
    this.found = null;
    const c = this.crash;                                                              // the crashed cars themselves, once they have stood still a while
    if (c && this.t - c.at > 10 && !this.in[c.arm][c.lane].some(v => v.s - v.len > c.s && v.s - v.len < c.s + 14 && v.v < 0.5)) this.found = { arm: c.arm, lane: c.lane, back: Math.round(LEN - c.s) };
    this.in.forEach((road, i) => road.forEach((lane, k) => lane.forEach((v, n) => {
      const next = n ? lane[n - 1].s - lane[n - 1].len : LEN;
      if (v.still > 6 && next - v.s > 14 && v.s < LEN - 20) this.found = { arm: i, lane: k, back: Math.round(LEN - v.s) };
    })));
  }

  // Average seconds lost per vehicle so far, including those still waiting.
  average() {
    let d = this.delay, n = this.passed;
    this.wait.forEach(w => w.forEach(v => { d += this.t - v.t; n++; }));
    this.in.forEach(r => r.forEach(l => l.forEach(v => { if (v.kind === 'ambulance') return; d += Math.max(0, this.t - v.born - v.s / 12.5); n++; })));
    return n ? d / n : 0;
  }

  // Where to draw a vehicle: centre and heading.
  place(v, back = 0) {
    const at = s => {
      if (v.arm < 0 || (this.out[v.to]?.[v.exit]?.includes(v))) { const a = this.geo.arms[v.to]; if (s >= 0) return a.at(a.outX(v.exit), this.geo.r + s); if (!v.m) return a.at(a.outX(v.exit), this.geo.r + s); s += LEN + v.m.len; }
      const a = this.geo.arms[v.arm];
      if (s <= LEN) return a.at(a.inX(v.lane) + (v.x || 0), this.geo.r + LEN - s);
      const p = v.m.pts; let d = s - LEN, i = 1; while (i < p.length - 1 && p[i][2] < d) i++;
      const f = clamp((d - p[i - 1][2]) / (p[i][2] - p[i - 1][2] || 1), 0, 1.5);
      return [p[i - 1][0] + (p[i][0] - p[i - 1][0]) * f, p[i - 1][1] + (p[i][1] - p[i - 1][1]) * f];
    };
    const f = at(v.s - back), b = at(v.s - v.len - back);
    const a = Math.atan2(f[1] - b[1], f[0] - b[0]), off = (v.dodge || 0) + (v.len > 7 ? (this.geo.left ? -0.48 : 0.48) : (v.kind === 'motorcycle' ? 1.7 : v.kind === 'auto' ? 0.9 : 0.35) * ((v.tone * 7.13) % 1 - 0.5));   // nobody drives dead centre; buses keep to the kerb side
    return { x: (f[0] + b[0]) / 2 + Math.sin(a) * off, y: (f[1] + b[1]) / 2 - Math.cos(a) * off, a, len: v.len, wid: KINDS[v.kind].wid };
  }
  vehicles() { return [...this.in.flat(2), ...this.box, ...this.out.flat(2)]; }
}

// Intelligent Driver Model: speed up towards the wanted speed, keep a safe gap.
function idm(v, want, gap, lv) {
  const a = v.a || 2, b = 2.5, T = 1.1, s0 = 1.8, free = v.v < want ? 1 - (v.v / want) ** 4 : -(v.v - want) * 0.8;
  if (gap >= 900) return clamp(a * free, -4, a);
  const s = s0 + Math.max(0, v.v * T + v.v * (v.v - lv) / (2 * Math.sqrt(a * b))), g = Math.max(gap, 0.3);
  return clamp(a * (Math.min(1, free) - (s / g) ** 2), -8, a);
}
