// People on foot. They walk along the pavement, and cross a road when its traffic is held and the way is clear.
import { random, ZEBRA, LEN } from './sim.js';

const COATS = ['#2c3e55', '#7a2f2f', '#d8d3c8', '#33383d', '#4d6b4a', '#c08a3e', '#8f9aa5', '#5b3f66', '#e4e6e8', '#1f2326'];
export const KERB = 1.5;          // how far from the road edge people walk

export class People {
  constructor(sim, seed = 1, perMinute = 22) {
    Object.assign(this, { sim, geo: sim.geo, rnd: random(seed), list: [], next: 0, gap: 60 / perMinute, t: 0, id: 0, waitLong: 0 });
    for (let i = 0; i < 14; i++) { this._add(); const p = this.list.at(-1); if (p) p.go = this.rnd() * 40; }
  }
  // Is anyone on the part of the crossing used by traffic coming in ("in") or going out ("out")?
  on(arm, part) { return this.list.some(p => p.road === arm && p.part === part); }
  waiting(arm) { return this.list.filter(p => p.arm === arm && p.state === 'wait').length; }

  _add() {
    const a = this.geo.arms[(this.rnd() * this.geo.arms.length) | 0], side = this.rnd() < 0.5 ? -1 : 1;
    this.list.push({ id: ++this.id, arm: a.i, side, d: this.geo.r + 35 + this.rnd() * 45, state: 'to', speed: 1.15 + this.rnd() * 0.45, coat: COATS[(this.rnd() * COATS.length) | 0], skin: this.rnd(), size: 0.92 + this.rnd() * 0.14, cross: this.rnd() < 0.75, wander: this.rnd() * 0.9 - 0.3, step: this.rnd() * 6, wait: 0, at: [0, 0], face: 0, go: 0 });
  }

  // The kerb strip between road and pavement edge at the crossing, seen across the road.
  _edge(a, side) { return side * (a.half + KERB); }
  _parts(a) {                     // [from, to, name] across the road, left to right
    if (!a.in) return [[-a.half, a.half, 'out']]; if (!a.out) return [[-a.half, a.half, 'in']];
    const mid = (a.inX(0) + a.outX(0)) / 2, inLeft = a.inX(0) < a.outX(0);
    return [[-a.half, mid, inLeft ? 'in' : 'out'], [mid, a.half, inLeft ? 'out' : 'in']];
  }

  _clear(a, part, secs) {
    const s = this.sim, amb = s.ambulance?.veh;
    if (amb && (amb.arm === a.i || amb.to === a.i)) return false;
    if (s.box.some(v => v.arm === a.i && v.s - v.len < LEN + ZEBRA + 1)) return false;      // someone is still driving over the crossing
    const turning = v => v.len > 7 && v.to === a.i;                                      // the back of a bus swings over the middle
    if (s.box.some(turning) || (s.light !== 'clear' && s.seen(s.arm, 30).some(v => turning(v) && v.v > 1))) return false;
    if (part === 'in') {
      if (s.lightOf(a.i) !== 'red') return !s.seen(a.i, 100).length && secs < 5;          // a green nobody is using
      return s.light === 'green' && s.held < 25 && !s.seen(a.i, 12).some(v => v.v > 2);
    }
    if (s.out[a.i].some(l => l.some(v => v.s - v.len < 1))) return false;                 // the tail of a long vehicle
    return !s.box.some(v => v.to === a.i) && !(s.light !== 'clear' && s.seen(s.arm, 30).some(v => v.to === a.i && v.v > 2.5));
  }

  step(dt) {
    this.t += dt;
    if (this.t > this.next && this.list.length < 46) { this._add(); this.next = this.t + this.gap * (0.4 + this.rnd() * 1.2); }
    const { r } = this.geo, line = r - ZEBRA / 2 - 0.2;
    for (const p of this.list) {
      const a = this.geo.arms[p.arm]; let v = p.speed, o = this._edge(a, p.side) + p.side * p.wander;
      if (p.state === 'to') {
        p.d -= v * dt;
        if (p.d <= line) { p.d = line; p.state = p.cross ? 'wait' : 'round'; p.x = this._edge(a, p.side); if (p.state === 'round') this._corner(p); }
      } else if (p.state === 'wait' || p.state === 'cross') {
        const dir = -p.side, parts = this._parts(a), edge = p.x * dir;                    // progress across, always increasing
        const seq = dir > 0 ? parts : parts.map(q => [-q[1], -q[0], q[2]]).reverse();
        const move = v * 1.12 * dt, ahead = seq.find(q => p.pass !== q[2] && edge <= q[0] + 1e-6 && edge + move > q[0] - (q === seq[0] ? 0.2 : 0.08));   // stop in the middle of the island
        if (ahead && !this._clear(a, ahead[2], (ahead[1] - ahead[0]) / v)) { p.state = 'wait'; v = 0; p.wait += dt; }
        else { p.state = 'cross'; p.x += dir * move; if (ahead) p.pass = ahead[2]; p.wait = 0; }
        const now = seq.find(q => p.x * dir > q[0] - 0.05 && p.x * dir < q[1] + 0.2); p.road = p.state === 'cross' && now ? a.i : -1; p.part = now?.[2];
        o = p.x;
        if (p.x * dir >= a.half + KERB) { p.side = -p.side; p.state = 'away'; p.road = -1; p.wander = 0; p.pass = null; }
      } else if (p.state === 'round') {
        p.k += v * dt / p.len; const q = Math.min(1, p.k), [A, C, B] = p.curve, m = 1 - q;
        this._move(p, [m * m * A[0] + 2 * m * q * C[0] + q * q * B[0], m * m * A[1] + 2 * m * q * C[1] + q * q * B[1]], v, dt);
        if (q >= 1) { p.arm = p.toArm; p.side = p.toSide; p.state = 'away'; p.d = line; }
        continue;
      } else { p.d += v * dt; if (p.d > r + 85) p.gone = true; }
      if (p.state !== 'cross' && p.state !== 'wait') o = this._edge(this.geo.arms[p.arm], p.side) + p.side * p.wander * Math.min(1, Math.abs(p.d - line) / 6);
      this._move(p, this.geo.arms[p.arm].at(o, p.d), v, dt);
    }
    this.list = this.list.filter(p => !p.gone);
  }

  _corner(p) {                    // walk round the corner to the next road
    const arms = this.geo.arms, a = arms[p.arm], line = this.geo.r - ZEBRA / 2 - 0.2, sorted = [...arms].sort((x, y) => x.bearing - y.bearing), k = sorted.indexOf(a), b = sorted[(k + (p.side > 0 ? 1 : -1) + sorted.length) % sorted.length];
    p.toArm = b.i; p.toSide = -p.side;
    const A = a.at(this._edge(a, p.side), line), B = b.at(this._edge(b, p.toSide), line), C = meet(a, this._edge(a, p.side), b, this._edge(b, p.toSide)) ?? [(A[0] + B[0]) / 2, (A[1] + B[1]) / 2];
    p.curve = [A, C, B]; p.k = 0; p.len = Math.max(4, Math.hypot(A[0] - C[0], A[1] - C[1]) + Math.hypot(B[0] - C[0], B[1] - C[1])) * 0.85;
  }
  _move(p, to, v, dt) {
    const dx = to[0] - p.at[0], dy = to[1] - p.at[1], d = Math.hypot(dx, dy);
    if (d > 0.01 && d < 3) { const f = Math.atan2(dy, dx), turn = Math.atan2(Math.sin(f - p.face), Math.cos(f - p.face)); p.face += turn * Math.min(1, dt * 6); }
    p.at = to; p.moving = v > 0; if (v) p.step += v * dt * 2.3;
  }
}

// Where the edge lines of two roads meet, if they meet in front of both.
export function meet(a, oa, b, ob) {
  const A = [a.p[0] * oa, a.p[1] * oa], B = [b.p[0] * ob, b.p[1] * ob], den = a.u[0] * b.u[1] - a.u[1] * b.u[0];
  if (Math.abs(den) < 0.12) return null;
  const t = ((B[0] - A[0]) * b.u[1] - (B[1] - A[1]) * b.u[0]) / den;
  return t > -2 && t < 70 ? [A[0] + a.u[0] * t, A[1] + a.u[1] * t] : null;
}
