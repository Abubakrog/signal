// Runs the adaptive signal and two fixed timers on identical traffic:  node tests/bench.mjs
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { layout, Demand, Sim, Adaptive, FixedTimer, EqualTimer } from '../web/sim.js';
// A timer planned with exact knowledge of the traffic to come. No real timer has that, so this is the toughest fixed opponent.
export class Perfect extends FixedTimer {}
const A = (side, bearing, i, o, road = 'primary') => ({ side, bearing, in: i, out: o, road, speed: 50 });
export const CROSS = { left: true, arms: [A('North', 0, 2, 2), A('East', 90, 2, 2, 'secondary'), A('South', 180, 2, 2), A('West', 270, 2, 2, 'secondary')] };
const SKEW = { left: false, arms: [A('North', 12, 3, 3, 'trunk'), A('East', 80, 1, 1, 'tertiary'), A('South', 185, 3, 3, 'trunk'), A('West', 240, 2, 2)] };
const ONEWAY = { left: false, arms: [A('North', 29, 0, 4, 'secondary'), A('East', 119, 2, 2), A('South', 209, 4, 0, 'secondary'), A('West', 299, 3, 2)] };
const SMALL = { left: true, arms: [A('North', 0, 1, 1, 'tertiary'), A('East', 90, 1, 1, 'tertiary'), A('South', 180, 1, 1, 'tertiary'), A('West', 270, 1, 1, 'residential')] };
export const CASES = {
  'Even, medium': [[0.6, 0.6, 0.6, 0.6], () => {}],
  'Even, rush hour': [[0.95, 0.95, 0.95, 0.95], () => {}],
  'Peak on one side': [[0.25, 0.25, 1.9, 0.15], () => {}],
  'Two busy sides': [[1.3, 0.2, 1.3, 0.2], () => {}],
  'Crash + ambulance': [[0.7, 0.7, 0.7, 0.7], (s, g) => { const f = g.arms.filter(a => a.in && a.out); if (Math.abs(s.t - 240) < 0.05) s.addCrash(f[0].i, f.at(-1).i); }],
  'Road out blocked': [[0.7, 0.7, 0.7, 0.7], (s, g) => { const f = g.arms.filter(a => a.out); if (Math.abs(s.t - 240) < 0.05) s.addJam(f[0].i); if (Math.abs(s.t - 600) < 0.05) s.clearJam(); }],
};
export function run(j, [levels, event], Control, seed, secs = 1200) {
  const g = layout(j), s = new Sim(g, new Demand(g, levels, seed), Control === Adaptive ? new Adaptive(g) : new Control(g, Control === Perfect ? levels : 0.7));
  while (s.t < secs) { event(s, g); s.step(); }
  return s;
}
const SHAPES = { 'four-way': CROSS, skewed: SKEW, 'one-way': ONEWAY, small: SMALL }, KINDS = [Adaptive, FixedTimer, EqualTimer, Perfect];
const m = a => a.reduce((x, y) => x + y, 0) / a.length;
if (!isMainThread && workerData?.bench) parentPort.on('message', ({ c, n, seeds }) => parentPort.postMessage({ c, n, r: KINDS.map(C =>
  Array.from({ length: seeds }, (_, i) => { const s = run(SHAPES[n], CASES[c], C, 100 + i); return { lost: s.average(), passed: s.passed, trips: s.trips }; })) }));

if (isMainThread && process.argv[1]?.endsWith('bench.mjs')) {
  const seeds = +(process.argv[2] || 6), jobs = Object.keys(CASES).flatMap(c => Object.keys(SHAPES).map(n => ({ c, n, seeds }))), order = [...jobs], out = {};
  await Promise.all(Array.from({ length: 4 }, () => new Promise((ok, bad) => {     // four at a time leaves the computer usable
    const w = new Worker(new URL(import.meta.url), { workerData: { bench: true } }), next = () => { const j = jobs.shift(); j ? w.postMessage(j) : (w.terminate(), ok()); };
    w.on('message', d => { out[d.c + d.n] = d.r; next(); }); w.on('error', bad); next();
  })));
  console.log(`Average seconds lost per vehicle (20 minutes, ${seeds} runs each)\n${'case'.padEnd(20)}${'shape'.padEnd(10)}   smart   usual timer   equal timer   perfect timer   got through, smart/usual   ambulance, smart/usual`);
  const total = {};
  for (const { c, n } of order) {
    const r = out[c + n], am = r.slice(0, 2).map(q => q.flatMap(s => s.trips));
    console.log(c.padEnd(20) + n.padEnd(10) + r.map(q => m(q.map(s => s.lost)).toFixed(1).padStart(8)).join('      ') + '      ' + r.slice(0, 2).map(q => Math.round(m(q.map(s => s.passed)))).join('/') + (am[0].length ? '      ' + am.map(a => m(a).toFixed(0) + ' s').join(' / ') : ''));
    r[0].forEach((s, i) => { const t = total[c] ??= { n: 0, win: 0, a: 0, u: 0, b: 0, x: 0, y: 0 }, best = Math.min(...r.slice(1).map(q => q[i].lost)); t.n++; t.win += s.lost < best; t.a += s.lost; t.u += r[1][i].lost; t.b += best; });
    total[c].x += am[0].length ? m(am[0]) / 4 : 0; total[c].y += am[1].length ? m(am[1]) / 4 : 0;
  }
  console.log('\nTime lost with the smart signal:');
  for (const [c, t] of Object.entries(total)) console.log(c.padEnd(20), `${Math.round(100 * (t.a / t.u - 1))}% against the usual timer, ${Math.round(100 * (t.a / t.b - 1))}% against the best timer, better in ${t.win}/${t.n} runs${t.x ? `; ambulance ${t.x.toFixed(0)} s against ${t.y.toFixed(0)} s` : ''}`);
}
