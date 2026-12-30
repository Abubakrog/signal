import { layout, Demand, Sim, Adaptive, FixedTimer } from './sim.js';
import { drawJunction, StreetMap, LAMP, secondsLeft } from './draw.js';
import { People } from './people.js';
import { View3D } from './view3d.js';

const $ = id => document.getElementById(id), esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const PLACES = [['London, Oval', 51.4817, -0.1106], ['London, Elephant and Castle', 51.4946, -0.0997], ['Delhi, ITO', 28.6289, 77.2410], ['Bengaluru, Silk Board', 12.9172, 77.6228], ['Singapore, Orchard', 1.3045, 103.8323], ['Hong Kong, Jordan', 22.3049, 114.1717], ['Tokyo, Ginza', 35.6712, 139.7650], ['New York, 8th Avenue', 40.7571, -73.9899], ['Nairobi', -1.2841, 36.8233], ['Berlin', 52.5075, 13.3903]];
const S = { j: null, geo: null, demand: null, a: null, f: null, levels: [], live: null, mode: 'live', speed: 1, view: 'a', aerial: true, zoom: 1, acc: 0, run: 0, events: [], amb: null };
let gen = 0, V = null;
try { V = new View3D($('scene')); } catch { /* no 3D on this computer: the map view still works */ }
S.cam = V ? 'air' : 'map';

const get = async (u, o) => { const r = await fetch(u, o); if (!r.ok) throw new Error((await r.json().catch(() => ({}))).detail || 'Something went wrong. Try again.'); return r.json(); };
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
const mmss = t => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;

// ---------- load a junction ----------
async function open(lat, lon) {
  const me = ++gen; $('veil').hidden = false; document.querySelector('aside').inert = true; $('veilt').textContent = 'Finding the junction…'; $('veils').textContent = 'Reading lanes and road names from the map';
  try {
    const j = await get(`/api/junction?lat=${lat}&lon=${lon}`); if (me !== gen) return;
    const quick = await get(`/api/live?quick=1&id=${encodeURIComponent(j.id)}`); if (me !== gen) return;
    S.j = j; S.live = quick; S.mode = 'live'; S.amb = null; S.geo = layout(j); V?.load(j, S.geo, { buildings: [], trees: [] }); weather();
    get(`/api/scene?id=${encodeURIComponent(j.id)}`).then(d => { if (me === gen) V?.buildings(d); }).catch(() => {});
    const names = [...new Set(j.arms.map(a => a.name).filter(Boolean))];
    $('title').textContent = names.slice(0, 2).join(' and ') || 'Unnamed junction';
    $('sub').textContent = `${j.place}${j.signals_on_map ? '' : '. The map shows no signals here today'}${j.more_sides ? `. ${j.more_sides} smaller side ${j.more_sides > 1 ? 'roads are' : 'road is'} left out` : ''}`;
    document.title = $('title').textContent;
    for (const [id, ok] of [['s1', a => a.in], ['s2', a => a.in], ['s3', a => a.out]]) $(id).innerHTML = S.geo.arms.filter(ok).map(a => `<option value="${a.i}">${esc(a.side)}</option>`).join('');
    start(quick.sides.map(s => s.level)); levels(); $('cams').innerHTML = ''; $('veil').hidden = true; document.querySelector('aside').inert = false;
    history.replaceState(0, '', `?lat=${j.lat}&lon=${j.lon}`);
    $('crash').disabled = true; $('crash').textContent = 'Loading';
    get(`/api/ambulance?id=${encodeURIComponent(j.id)}`).then(a => { if (me === gen) S.amb = a; }).catch(() => {}).finally(() => { if (me === gen) { $('crash').disabled = false; $('crash').textContent = 'Start'; } });
    refresh(me);
  } catch (e) { if (me !== gen) return; $('veilt').textContent = e.message; $('veils').textContent = 'Choose another junction, or try this one again.'; }
}

function start(lv) {
  S.levels = lv; S.demand = new Demand(S.geo, lv, (Math.random() * 1e9) | 0); S.events = []; S.acc = 0;
  S.a = new Sim(S.geo, S.demand, new Adaptive(S.geo)); S.f = new Sim(S.geo, S.demand, new FixedTimer(S.geo, Math.max(0.6, S.live.usual)));
  const seed = (Math.random() * 1e9) | 0; S.a.people = new People(S.a, seed); S.f.people = new People(S.f, seed);
  for (let i = 0; i < 300; i++) { S.a.step(); S.f.step(); }        // a minute of traffic first, so the roads aren't empty
  $('reset').hidden = S.mode === 'live'; $('amb').hidden = $('neck').hidden = true;
}

async function refresh(me) {
  try {
    const l = await get(`/api/live?id=${encodeURIComponent(S.j.id)}`); if (me !== gen) return;
    S.live = l; weather(); if (S.mode === 'live') { S.levels = l.sides.map(s => s.level); S.demand.set(S.levels); } levels(); cams();
  } catch { /* keep the last values */ }
  if (me === gen) setTimeout(() => me === gen && refresh(me), 60000);
}

// ---------- side panel ----------
const word = v => v < 0.15 ? 'almost empty' : v < 0.45 ? 'light' : v < 0.8 ? 'steady' : v < 1.2 ? 'busy' : 'very busy';
function levels() {
  const l = S.live, real = l.sides.some((s, i) => s.source !== 'estimate' && S.geo.arms[i].in);
  $('live').textContent = `${l.day} ${l.local_time} there${l.rain > 0.2 ? ', raining' : ''}. ` + (S.mode === 'set' ? 'You set this traffic, so it is not live.' : S.mode === 'photo' ? 'Traffic counted in your picture.' : S.mode !== 'live' ? 'Traffic is set for this situation, so it is not live.' : real ? 'Measured now where a source is shown.' : 'No public camera nearby, so amounts are estimated from road type and local time.');
  $('levels').innerHTML = S.geo.arms.map(a => a.in ? `<div class="lev"><label for="l${a.i}">${esc(a.side)}</label><input type="range" id="l${a.i}" min="0" max="2" step="0.05" value="${S.levels[a.i]}"><span id="n${a.i}">${note(a.i)}</span></div>` : '').join('');
  for (const a of S.geo.arms) if (a.in) $(`l${a.i}`).oninput = e => { S.mode = 'set'; S.levels[a.i] = +e.target.value; S.demand.set(S.levels); $('reset').hidden = false; $(`n${a.i}`).textContent = note(a.i); $('live').textContent = 'You set this traffic, so it is not live.'; };
}
const note = i => { const f = Math.round(S.demand.flow[i] / 10) * 10; return `${cap(word(S.levels[i]))}, about ${f} vehicles an hour. ` + (S.mode === 'live' ? { camera: 'Counted: ', speed: 'Measured: ', estimate: 'Estimated from ' }[S.live.sides[i].source] + S.live.sides[i].note : S.mode === 'set' ? 'Set by you' : S.mode === 'photo' ? 'From your picture' : 'Set for this situation'); };

const boxes = f => `<svg viewBox="0 0 1000 1000" preserveAspectRatio="none">${f.map(d => `<rect x="${d.box[0] * 1000}" y="${d.box[1] * 1000}" width="${d.box[2] * 1000}" height="${d.box[3] * 1000}" fill="none" stroke="#31e078" stroke-width="2" vector-effect="non-scaling-stroke"/>`).join('')}</svg>`;
function cams() {
  const list = S.live.cameras.filter(c => c.count !== null);
  $('cams').innerHTML = list.map((c, i) => `<button data-i="${i}"><span class="shot"><img src="/api/camera/${encodeURIComponent(c.id)}?t=${c.read}" alt="">${boxes(c.found)}</span>${esc(c.name)}: ${c.count}</button>`).join('');
  $('cams').querySelectorAll('button').forEach(b => b.onclick = () => { const c = list[b.dataset.i]; $('camt').textContent = c.name; $('camb').innerHTML = `<div class="shot"><img src="/api/camera/${encodeURIComponent(c.id)}?t=${c.read}" alt="Latest camera picture">${boxes(c.found)}</div>`; $('camn').textContent = `${c.count} vehicles found. ${Math.round(c.km * 1000)} m from the junction, ${c.owner}. Read at ${new Date(c.read * 1000).toLocaleTimeString()} your time.`; $('cam').showModal(); });
}

const p100 = v => `${Math.round(v * 100)}%`;
function panel() {
  const s = S.view === 'f' ? S.f : S.a, m = S.a.control.read(S.a), arm = S.geo.arms[s.arm];
  $('nowlamp').style.background = LAMP[s.light] || LAMP.red;
  $('nowt').textContent = s.light === 'green' ? `${arm.side} is green${secondsLeft(s) ? ` for ${secondsLeft(s)} s` : ' until others arrive or it empties'}` : s.light === 'amber' ? `${arm.side} is turning red` : 'All red for a moment';
  $('nowy').textContent = s.plan.why;
  $('sides').tBodies[0].innerHTML = S.geo.arms.map(a => a.in ? `<tr><td><i style="background:${LAMP[S.a.lightOf(a.i)] || LAMP.red}"></i>${esc(a.side)}</td><td>${m[a.i].P.toFixed(2)}</td><td class="${m[a.i].A ? 'hot' : ''}">${m[a.i].A.toFixed(2)}</td><td>${m[a.i].U.toFixed(2)}</td><td class="${m[a.i].open < 0.4 ? 'hot' : ''}">${p100(m[a.i].open)}</td><td><b>${m[a.i].score.toFixed(2)}</b></td><td>${m[a.i].score ? Math.round(m[a.i].green) + ' s' : '–'}</td></tr>` : `<tr class="off"><td>${esc(a.side)}</td><td colspan="6">exit only, no signal needed</td></tr>`).join('');
  const row = (t, a, f, low = true, u = '') => `<tr><td>${t}</td><td class="${a !== null && f !== null && a !== f && (a < f) === low ? 'w' : ''}">${a === null ? '–' : a + u}</td><td>${f === null ? '–' : f + u}</td></tr>`;
  const Q = x => S.geo.arms.reduce((n, a) => n + (a.in ? x.queue(a.i) : 0), 0), T = x => x.trips.length ? Math.round(x.trips.at(-1)) : null;
  $('cmp').tBodies[0].innerHTML = row('Average time lost per vehicle', Math.round(S.a.average()), Math.round(S.f.average()), true, ' s') + row('Waiting now', Q(S.a), Q(S.f)) + row('Got through', S.a.passed, S.f.passed, false) + (S.a.ambulance || T(S.a) !== null ? row('Ambulance, last 200 m', T(S.a), T(S.f), true, ' s') : '');
  const all = [...S.a.log.map(l => ({ t: l.t, h: `<b>${esc(S.geo.arms[l.arm].side)}</b>${Number.isFinite(l.green) ? `, ${Math.round(l.green)} s` : ''}. ${esc(l.why)}` })), ...S.events.map(e => ({ t: e.t, h: `<span class="ev">${esc(e.x)}</span>` }))].sort((a, b) => b.t - a.t).slice(0, 12);
  $('log').innerHTML = all.map(l => `<li><time>${mmss(l.t)}</time><span>${l.h}</span></li>`).join('');
  trouble(m);
}

function trouble(m) {
  const s = S.a, am = s.ambulance;
  if (s.found && !S.told) { S.told = true; event(`Found a blocked lane on ${S.geo.arms[s.found.arm].side}, ${s.found.back} m back`); }
  if (am?.scene && !S.there) { S.there = true; event('Ambulance reached the accident'); }
  if (!s.crash && S.there && !S.clear) { S.clear = true; event('Accident cleared, lane open again'); }
  if (!$('amb').hidden) {
    const a = S.amb, eta = am ? Math.max(0, Math.round(s.ambulanceEta())) : 0;
    $('ambt').textContent = !am ? 'The road is clear again' : am.scene ? 'The ambulance is at the accident' : am.through ? 'The ambulance is through the junction' : am.veh ? `Ambulance is in the ${S.geo.arms[am.arm].side} queue, ${eta} s away` : `Ambulance arrives from the ${S.geo.arms[am.arm].side} in ${eta} s`;
    if (map2 && a?.route.length) { const n = am && !am.veh && !am.through ? Math.max(0, 1 - (am.due - s.t) / 45) : 1, k = Math.min(a.route.length - 1, Math.floor(a.route.length * (0.55 + 0.45 * n))), d = a.route[k]; if (map2.k !== k) { map2.k = k; map2.dot = [d[1], d[0]]; map2.draw(); } }
  }
  if (!$('neck').hidden) {
    const z = s.jam?.arm ?? S.jamArm, side = S.geo.arms[z].side, room = s.exitRoom(z), next = S.geo.arms.filter(a => a.in && m[a.i].N).sort((a, b) => m[b.i].score - m[a.i].score);
    $('neckt').textContent = room < 0.4 ? `Bottleneck: the road out to the ${side} is full` : `The road out to the ${side} is filling up`;
    $('necks').textContent = next.length ? `Opening order: ${next.map(a => `${a.side} (${p100(m[a.i].open)} can move)`).join(', then ')}. The side with the most traffic that can still get out goes first.` : 'No one is waiting.';
  }
}
const event = x => { S.events.push({ t: S.a.t, x }); S.events = S.events.slice(-20); };

// ---------- situations ----------
let map2 = null;
function begin(mode, lv, then) { S.mode = mode; S.told = S.there = S.clear = false; start(lv); levels(); then?.(); if (!S.speed) setSpeed(1); }
$('peak').onclick = () => { const i = +$('s1').value; begin('peak', S.geo.arms.map(a => a.i === i ? 1.9 : 0.25)); event(`Peak started on ${S.geo.arms[i].side}`); };
$('crash').onclick = () => {
  const i = +$('s2').value, a = S.amb, fed = S.geo.arms.filter(x => x.in && x.i !== i), from = a?.real ? a.from : fed[0]?.i ?? i;
  begin('crash', S.live.sides.map(s => Math.max(0.65, Math.min(1, s.level))), () => {
    for (const s of [S.a, S.f]) s.addCrash(i, from, 45);
    event(`Accident on ${S.geo.arms[i].side}, ambulance called`); $('amb').hidden = false;
    $('ambs').textContent = a?.real ? `Nearest ${a.station ? 'ambulance station' : 'hospital'}: ${a.name}, ${a.km} km and about ${a.min} min by road. The demo joins for the last minute.` : 'No ambulance station found nearby on the map, so the direction is assumed.';
    $('ambmap').hidden = !a?.route.length;
    if (a?.route.length) { map2 ??= new StreetMap($('ambmap')); Object.assign(map2, { line: a.route, pin: [S.j.lat, S.j.lon], k: -1 }); map2.fit(a.route); }
  });
};
$('jam').onclick = () => { const i = +$('s3').value; S.jamArm = i; begin('jam', S.live.sides.map(s => Math.max(0.65, Math.min(1, s.level))), () => { for (const s of [S.a, S.f]) s.addJam(i); event(`Traffic stopped on the road out to the ${S.geo.arms[i].side}`); $('neck').hidden = false; }); };
$('reset').onclick = () => { S.mode = 'live'; start(S.live.sides.map(s => s.level)); levels(); };

// ---------- controls ----------
const press = (id, key, val) => $(id).querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', b.dataset[key] === String(val)));
const setSpeed = v => { S.speed = v; press('speed', 's', v); };
$('speed').onclick = e => e.target.dataset.s && setSpeed(+e.target.dataset.s);
$('view').onclick = e => { if (e.target.dataset.v) { S.view = e.target.dataset.v; press('view', 'v', S.view); } };
const showCam = c => { S.cam = c; const flat = c === 'map'; press('camera', 'c', c); $('road').hidden = !flat; $('scene').hidden = $('tags').hidden = $('when').hidden = $('wet').hidden = flat; $('photo').hidden = !flat; if (V) { V.mode = c; V.followed = null; } };
$('camera').onclick = e => { const c = e.target.dataset.c; if (c && (V || c === 'map')) showCam(c); };
function weather() { const l = S.live, r = $('rain').value; V?.mood($('time').value, r === 'rain' ? 3 : r === 'dry' ? 0 : l?.rain ?? 0, r === 'rain' ? 95 : r === 'dry' ? 10 : l?.cloud ?? 25); }
$('time').onchange = $('rain').onchange = weather;
if (!V) { showCam('map'); $('camera').hidden = true; }
$('photo').onclick = e => { S.aerial = !S.aerial; e.target.setAttribute('aria-pressed', S.aerial); $('credit').textContent = (S.aerial ? 'Imagery © Esri, Maxar. ' : '') + 'Roads © OpenStreetMap contributors'; };
$('stage').addEventListener('wheel', e => { e.preventDefault(); if (S.cam !== 'map') return V.zoom(e.deltaY < 0 ? 0.92 : 1.09); S.zoom = Math.max(0.55, Math.min(3, S.zoom * (e.deltaY < 0 ? 1.1 : 0.91))); }, { passive: false });

// choose a junction
let map = null; const choose = (la, lo) => { $('pick').close(); open(la, lo); };
$('change').onclick = () => { $('pick').showModal(); map ??= new StreetMap($('map'), (la, lo) => { if (map.z < 14) { map.go(la, lo, Math.min(16, map.z + 3)); $('pickm').textContent = 'Zoom in a little more, then click a crossroads.'; } else choose(la, lo); }); if (S.j) { map.pin = [S.j.lat, S.j.lon]; map.go(S.j.lat, S.j.lon, 15); } else map.draw(); };
$('zi').onclick = () => map.zoom(1); $('zo').onclick = () => map.zoom(-1);
$('find').onsubmit = async e => { e.preventDefault(); const q = $('q').value.trim(); if (q.length < 2) return; $('hits').textContent = 'Searching…'; try { const h = await get(`/api/search?q=${encodeURIComponent(q)}`); $('hits').innerHTML = h.length ? h.map((x, i) => `<button type="button" data-i="${i}">${esc(x.name)}</button>`).join('') : 'Nothing found. Try a street and city name.'; $('hits').querySelectorAll('button').forEach(b => b.onclick = () => { const x = h[b.dataset.i]; map.pin = [x.lat, x.lon]; map.go(x.lat, x.lon, 17); $('hits').innerHTML = ''; $('pickm').textContent = 'Now click the crossroads you want.'; }); } catch (x) { $('hits').textContent = x.message; } };
$('presets').innerHTML = PLACES.map((p, i) => `<button type="button" class="btn" data-i="${i}">${p[0]}</button>`).join(''); $('presets').onclick = e => { const p = PLACES[e.target.dataset.i]; if (p) choose(p[1], p[2]); };

// count from the user's own picture
let shot = null; $('own').onclick = () => $('up').showModal();
$('file').onchange = async e => {
  const f = e.target.files[0]; if (!f) return; $('upm').textContent = 'Counting vehicles…'; $('mark').hidden = true; const b = new FormData(); b.append('file', f);
  try { shot = { ...await get('/api/count', { method: 'POST', body: b }), marks: {}, side: S.geo.arms.find(a => a.in).i }; $('upm').textContent = `${shot.found.length} vehicles found.`; $('mark').hidden = !shot.found.length; mark(); } catch (x) { $('upm').textContent = x.message; }
};
const share = () => { const n = {}, ks = Object.keys(shot.marks); ks.forEach(k => n[k] = 0); for (const d of shot.found) { const x = d.box[0] + d.box[2] / 2, y = d.box[1] + d.box[3] / 2; let best = null, m = 9; for (const k of ks) { const q = Math.hypot(x - shot.marks[k][0], y - shot.marks[k][1]); if (q < m) { m = q; best = k; } } if (best !== null) n[best]++; } return n; };
function mark() {
  const n = share(); $('msides').innerHTML = S.geo.arms.filter(a => a.in).map(a => `<button type="button" data-k="${a.i}" aria-pressed="${a.i === shot.side}">${esc(a.side)}${a.i in n ? `: ${n[a.i]}` : ''}</button>`).join('');
  $('mpic').innerHTML = `<div class="shot"><img src="data:image/jpeg;base64,${shot.jpg}" alt="Your picture">${boxes(shot.found).replace('</svg>', '')}</svg>${Object.entries(shot.marks).map(([k, p]) => `<b style="position:absolute;left:${p[0] * 100}%;top:${p[1] * 100}%;transform:translate(-50%,-50%);background:#fff;padding:2px 8px;border-radius:4px">${esc(S.geo.arms[k].side)}</b>`).join('')}</div>`;
  $('use').disabled = !Object.keys(shot.marks).length;
  $('mpic').firstChild.onclick = e => { const b = e.currentTarget.getBoundingClientRect(); shot.marks[shot.side] = [(e.clientX - b.left) / b.width, (e.clientY - b.top) / b.height]; const left = S.geo.arms.find(a => a.in && !(a.i in shot.marks)); if (left) shot.side = left.i; mark(); };
}
$('msides').onclick = e => { const b = e.target.closest('button'); if (b) { shot.side = +b.dataset.k; mark(); } };
$('use').onclick = () => { const n = share(); begin('photo', S.geo.arms.map(a => a.i in n ? Math.min(2, n[a.i] / (6 * Math.max(1, a.in))) : 0)); event('Traffic set from your picture'); $('up').close(); };

// ---------- run ----------
let last = performance.now(), shown = 0;
function frame(now) {
  const dt = Math.min(0.1, (now - last) / 1000); last = now;
  if (S.a) {
    S.acc += dt * S.speed; let n = 0; while (S.acc >= 0.2 && n++ < 8) { S.a.step(); S.f.step(); S.acc -= 0.2; } if (S.acc > 0.4) S.acc = 0;
    if (S.cam !== 'map') { scene3d(now, dt); if (now - shown > 250) { shown = now; panel(); } requestAnimationFrame(frame); return; }
    const c = $('road'), w = c.clientWidth, h = c.clientHeight, d = Math.min(2, devicePixelRatio || 1); if (c.width !== Math.round(w * d) || c.height !== Math.round(h * d)) { c.width = Math.round(w * d); c.height = Math.round(h * d); }
    const g = c.getContext('2d'); g.setTransform(d, 0, 0, d, 0, 0);
    const opt = { zoom: S.zoom, aerial: S.aerial, behind: Math.max(0, 0.2 - S.acc), now };
    if (S.view === 'b') {
      const tall = h > w, A = tall ? { x: 0, y: 0, w, h: h / 2 - 1 } : { x: 0, y: 0, w: w / 2 - 1, h }, B = tall ? { x: 0, y: h / 2 + 1, w, h: h / 2 - 1 } : { x: w / 2 + 1, y: 0, w: w / 2 - 1, h };
      g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); drawJunction(g, A, S.a, S.j, opt); drawJunction(g, B, S.f, S.j, opt); tag(g, A, 'Smart signal', S.a, tall ? 60 : 60); tag(g, B, 'Fixed timer', S.f, tall ? 14 : 60);
    } else drawJunction(g, { x: 0, y: 0, w, h }, S.view === 'a' ? S.a : S.f, S.j, opt);
    if (now - shown > 250) { shown = now; panel(); }
  }
  requestAnimationFrame(frame);
}
function tag(g, b, t, s, dy) { const x = `${t}: ${Math.round(s.average())} s lost per vehicle`; g.font = '650 15px Instrument, sans-serif'; const w = g.measureText(x).width + 20; g.fillStyle = '#fff'; g.beginPath(); g.roundRect(b.x + 14, b.y + dy, w, 30, 5); g.fill(); g.fillStyle = '#14181c'; g.textAlign = 'left'; g.textBaseline = 'middle'; g.fillText(x, b.x + 24, b.y + dy + 15.5); }
function scene3d(now, dt) {
  const c = $('scene'), w = c.clientWidth, h = c.clientHeight; if (!w) return; const two = S.view === 'b', tall = h > w;
  const boxes = !two ? [{ x: 0, y: 0, w, h, sim: S.view === 'f' ? S.f : S.a }] : tall ? [{ x: 0, y: 0, w, h: h / 2 - 1, sim: S.a }, { x: 0, y: h / 2 + 1, w, h: h / 2 - 1, sim: S.f }] : [{ x: 0, y: 0, w: w / 2 - 1, h, sim: S.a }, { x: w / 2 + 1, y: 0, w: w / 2 - 1, h, sim: S.f }];
  V.draw(boxes, w, h, Math.max(0, 0.2 - S.acc), now, dt);
  const tags = boxes.flatMap((b, n) => [...b.labels.map(l => { const a = S.geo.arms[l.i], s = b.sim, on = a.in ? s.lightOf(l.i) : null, left = on === 'green' ? secondsLeft(s) : 0, bad = s.found?.arm === l.i ? 'Lane blocked' : s.jam?.arm === l.i ? 'Road out blocked' : ''; return { ...l, w: b, html: `${on ? `<i style="background:${LAMP[on]}"></i>` : ''}<b>${esc(a.side)}</b><span>${a.in ? `${s.queue(l.i)} waiting` : 'exit only'}</span>${left ? `<b>${left} s</b>` : ''}${bad ? `<em>${bad}</em>` : ''}` }; }), ...(two ? [{ on: true, x: b.x + b.w / 2, y: b.y + (tall && n ? 26 : 84), html: `<b>${n ? 'Fixed timer' : 'Smart signal'}</b><span>${Math.round(b.sim.average())} s lost per vehicle</span>` }] : [])]);
  const box = $('tags'); while (box.children.length < tags.length) { const d = document.createElement('div'); d.className = 'tag'; box.append(d); }
  [...box.children].forEach((d, i) => { const t = tags[i]; d.hidden = !t?.on; if (!t?.on) return; if (d.last !== t.html) { d.innerHTML = d.last = t.html; } d.style.transform = `translate(${Math.round(t.x)}px,${Math.round(t.y)}px) translate(-50%,-50%)`; });
}
requestAnimationFrame(frame);
window.S = S; window.V = V;
const u = new URLSearchParams(location.search), la = parseFloat(u.get('lat')), lo = parseFloat(u.get('lon'));
Number.isFinite(la) && Number.isFinite(lo) ? open(la, lo) : open(PLACES[0][1], PLACES[0][2]);
