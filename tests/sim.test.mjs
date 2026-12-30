import test from 'node:test';
import assert from 'node:assert/strict';
import { layout, Demand, Sim, Adaptive, FixedTimer, RULES, LEN } from '../web/sim.js';
import { People } from '../web/people.js';
import { CROSS, CASES, run } from './bench.mjs';

const make = (levels, C = Adaptive, j = CROSS, seed = 1) => { const g = layout(j); return new Sim(g, new Demand(g, levels, seed), C === Adaptive ? new C(g) : new C(g, 0.7)); };
const go = (s, secs, each) => { const end = s.t + secs; while (s.t < end) { s.step(); each?.(s); } return s; };

test('no two vehicles in a lane overlap, and none disappear', () => {
  for (const [name, c] of Object.entries(CASES)) for (const C of [Adaptive, FixedTimer]) {
    const g = layout(CROSS), s = new Sim(g, new Demand(g, c[0], 7), C === Adaptive ? new C(g) : new C(g, 0.7)); let worst = 0;
    while (s.t < 900) {
      c[1](s, g); s.step();
      for (const side of [s.in, s.out]) for (const r of side) for (const l of r) for (let n = 1; n < l.length; n++) worst = Math.max(worst, l[n].s - (l[n - 1].s - l[n - 1].len));
    }
    assert.ok(worst < 0.8, `${name} ${C.name}: overlap ${worst.toFixed(2)} m`);
    const inside = s.wait.flat().length + s.in.flat(2).filter(v => v.kind !== 'ambulance').length;
    assert.ok(Math.abs(s.arrived - s.passed - inside) <= 3, `${name}: ${s.arrived} arrived, ${s.passed} passed, ${inside} waiting`);
  }
});

test('one lane on green releases about 1,700 vehicles an hour', () => {
  const s = make([9, 0, 0, 0]); go(s, 100); const p = s.passed; go(s, 120);
  const rate = (s.passed - p) / 120 * 3600 / 2;
  assert.ok(rate > 1300 && rate < 2100, `rate ${rate | 0}`);
});

test('never two sides on green, with amber and all-red between', () => {
  const s = make([0.9, 0.9, 0.9, 0.9]); let last = null, gap = 0;
  go(s, 900, x => { const g = [0, 1, 2, 3].filter(i => x.lightOf(i) === 'green'); assert.ok(g.length <= 1); assert.ok([0, 1, 2, 3].every(i => ['red', 'amber', 'green'].includes(x.lightOf(i)))); if (!g.length) gap += 0.2; else { if (last !== null && last !== g[0]) assert.ok(gap >= 4.8, `gap ${gap}`); last = g[0]; gap = 0; } });
});

test('peak: the busy side gets most of the green and an empty side stays red', () => {
  const s = make([0, 0, 1.9, 0.2]), on = [0, 0, 0, 0];
  go(s, 60); go(s, 900, x => x.light === 'green' && on[x.arm]++);
  assert.ok(on[2] > 3 * on[3], on.join()); assert.equal(on[0] + on[1], 0);
});

test('nobody is forgotten', () => {
  let worst = 0; const s = make([0.1, 0.1, 2.2, 0.1]);
  go(s, 1500, x => x.in.forEach((r, i) => { if (r.flat().some(v => v.still > 1)) worst = Math.max(worst, Math.min(x.redFor(i), ...[Math.max(...r.flat().map(v => v.still || 0))])); }));
  assert.ok(worst <= RULES.longestRed + RULES.max + 15, `waited ${worst}`);
});

test('accident: the ambulance side is green when it arrives, and it beats the timer', () => {
  let a = 0, b = 0;
  for (let seed = 1; seed <= 8; seed++) for (const C of [Adaptive, FixedTimer]) {
    const s = make([0.7, 0.7, 0.7, 0.7], C, CROSS, seed); go(s, 200 + seed * 7); s.addCrash(0, 2);
    go(s, 200); assert.equal(s.trips.length, 1, `${C.name} ambulance never arrived`);
    if (C === Adaptive) { a += s.trips[0]; assert.ok(s.trips[0] < 45, `took ${s.trips[0]}`); } else b += s.trips[0];
  }
  assert.ok(a < b * 0.7, `${a / 8} against ${b / 8}`);
});

test('accident: found from standing traffic, and cleared after the ambulance arrives', () => {
  const s = make([1.2, 0.5, 0.5, 0.5]); go(s, 120); s.addCrash(0, 1); let seen = null;
  go(s, 60, x => { if (x.found?.arm === 0) seen ??= x.found; });
  assert.ok(seen && Math.abs(seen.back - 75) < 12, JSON.stringify(seen)); go(s, 200); assert.equal(s.crash, null);
});

test('uneven: with one road out blocked, sides that can still move go first and the junction stays clear', () => {
  const total = C => { let stuck = 0, passed = 0; for (let seed = 1; seed <= 24; seed++) { const s = make([0.7, 0.7, 0.7, 0.7], C, CROSS, seed); go(s, 200); s.addJam(seed % 4); go(s, 400, x => { stuck += x.box.some(v => v.still > 3) ? 0.2 : 0; }); passed += s.passed; } return { stuck: stuck / 24, passed }; };
  const a = total(Adaptive), f = total(FixedTimer);
  assert.ok(a.stuck <= f.stuck, `middle blocked for ${a.stuck.toFixed(1)} s against ${f.stuck.toFixed(1)} s`); assert.ok(a.passed >= f.passed, `${a.passed} against ${f.passed}`);
});

test('the same seed gives the same traffic, whichever controller runs', () => {
  const a = go(make([0.8, 0.8, 0.8, 0.8], Adaptive), 300), b = go(make([0.8, 0.8, 0.8, 0.8], FixedTimer), 300);
  assert.deepEqual(a.demand.list.map(v => [v.t, v.arm, v.to]), b.demand.list.map(v => [v.t, v.arm, v.to]));
});

test('every shape and driving side gives lanes that do not cross at the kerb', () => {
  for (const left of [true, false]) { const g = layout({ ...CROSS, left }), a = g.arms[0]; const x = a.at(a.inX(1), 50)[0]; assert.ok(left ? x > 0 : x < 0, 'southbound traffic is on the wrong side'); assert.ok(LEN > 0 && g.r < 40); }
});

test('people cross, are never on the road in front of moving traffic, and do not wait for ever', () => {
  for (const C of [Adaptive, FixedTimer]) for (const lv of [0.3, 0.9]) {
    const s = make([lv, lv, lv, lv], C); s.people = new People(s, 5); let crossed = 0, longest = 0, hit = 0; const was = new Map();
    go(s, 900, x => {
      for (const p of x.people.list) { if (was.get(p.id) === 'cross' && p.state === 'away') crossed++; was.set(p.id, p.state); longest = Math.max(longest, p.wait); }
      const on = x.people.list.filter(p => p.road >= 0);
      if (!on.length) return;
      for (const v of x.vehicles()) if (v.v > 1) { const q = x.place(v), c = Math.cos(q.a), n = Math.sin(q.a); for (const p of on) { const dx = p.at[0] - q.x, dy = p.at[1] - q.y; if (Math.abs(dx * c + dy * n) < q.len / 2 && Math.abs(dy * c - dx * n) < q.wid / 2) hit++; } }
    });
    assert.ok(crossed > 60, `${C.name} ${lv}: only ${crossed} crossed`); assert.equal(hit, 0, `${C.name} ${lv}: ${hit} hits`); assert.ok(longest < 200, `waited ${longest}`);
  }
});

test('a road follows its real bend and lanes keep their width', () => {
  const path = Array.from({ length: 30 }, (_, i) => { const t = i * 8 / 120; return [120 * (1 - Math.cos(t)), 45 + 120 * Math.sin(t)]; });
  const g = layout({ ...CROSS, arms: [{ ...CROSS.arms[0], path }, ...CROSS.arms.slice(1)] }), a = g.arms[0];
  assert.ok(a.at(0, 150)[0] > 25, 'road is still straight');
  for (let d = 5; d < 240; d += 3) { const l = a.at(-3, d), r = a.at(3, d); assert.ok(Math.abs(Math.hypot(l[0] - r[0], l[1] - r[1]) - 6) < 0.3); const m = a.at(0, d), n = a.at(0, d + 1); assert.ok(Math.abs(Math.hypot(m[0] - n[0], m[1] - n[1]) - 1) < 0.15); }
});
