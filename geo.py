"""Finds a real junction anywhere in the world from OpenStreetMap: its sides, lanes, names and driving side."""
import math
import re
from collections import defaultdict

CLASSES = {"motorway": 0, "trunk": 1, "primary": 2, "secondary": 3, "tertiary": 4, "unclassified": 5, "residential": 6,
           "living_street": 7}
LANES = {0: 3, 1: 2, 2: 2, 3: 2, 4: 1, 5: 1, 6: 1, 7: 1}  # each way, only when the map doesn't say
SPEED = {0: 80, 1: 60, 2: 50, 3: 50, 4: 40, 5: 40, 6: 30, 7: 20}
LEFT = set("gb ie im je gg in pk bd lk np bt mv jp sg my bn th id tl hk mo au nz fj pg sb to ws ki nr tv ck za na bw zw zm mw mz "
           "sz ls ke ug tz mu sc sh fk cy mt jm bb bs tt gy sr ag dm gd kn lc vc ai bm ky ms tc vg vi".split())
TRACE = 240  # metres of real road line to follow beyond that
REACH = 45.0  # metres from the centre at which a side of the junction is measured


def flat(lat0: float, lon0: float):
    """Metres east and north of a point."""
    kx = 111320 * math.cos(math.radians(lat0))
    return lambda lat, lon: ((lon - lon0) * kx, (lat - lat0) * 110540)


def roads_query(lat: float, lon: float, r: int = 320) -> str:
    kinds = "|".join(CLASSES)
    return (f'[out:json][timeout:20];way(around:{r},{lat:.6f},{lon:.6f})[highway~"^({kinds})(_link)?$"]'
            f'[area!=yes]->.w;.w out geom;node(w.w)[highway=traffic_signals];out;')


def _num(v, default=None):
    m = re.match(r"\d+(\.\d+)?", str(v or ""))
    return float(m[0]) if m else default


def parse(data: dict, lat: float, lon: float) -> dict:
    """Overpass answer to a graph in metres around the chosen point."""
    to = flat(lat, lon)
    pos, near, signals, ways = {}, defaultdict(list), set(), {}
    for e in data["elements"]:
        if e["type"] == "node":
            signals.add(e["id"])
            continue
        tags, ids = e["tags"], e["nodes"]
        for i, g in zip(ids, e["geometry"]):
            if g:
                pos[i] = to(g["lat"], g["lon"])
        one = tags.get("oneway")
        d = -1 if one == "-1" else 1 if one in ("yes", "true", "1") or tags.get("junction") == "roundabout" else 0
        ways[e["id"]] = {"tags": tags, "oneway": d, "cls": CLASSES[tags["highway"].replace("_link", "")],
                         "link": tags["highway"].endswith("_link")}
        for a, b in zip(ids, ids[1:]):
            if a in pos and b in pos:
                near[a].append((b, e["id"], d, True))
                near[b].append((a, e["id"], -d, False))
    return {"pos": pos, "near": near, "signals": signals, "ways": ways}


def _lanes(tags: dict, cls: int, oneway: bool, inward_is_forward: bool) -> tuple[int, int, bool]:
    """Lanes towards and away from the junction, and whether the map states them."""
    total = _num(tags.get("lanes"))
    if oneway:
        n = int(total or LANES[cls])
        return n, n, total is not None
    f, b = _num(tags.get("lanes:forward")), _num(tags.get("lanes:backward"))
    if f and b:
        return (int(f), int(b), True) if inward_is_forward else (int(b), int(f), True)
    n = max(1, round(total / 2)) if total else LANES[cls]
    return n, n, total is not None


def _arms(g: dict, hub: set, cx: float, cy: float) -> list[dict]:
    """Follow every road out of the junction until it is REACH metres away. That ignores flyovers and side streets."""
    pos, hits, seen, todo = g["pos"], [], set(hub), list(hub)
    while todo:
        a = todo.pop()
        ax, ay = pos[a]
        for b, wid, d, fwd in g["near"][a]:
            bx, by = pos[b]
            if math.hypot(bx - cx, by - cy) >= REACH:
                lo, hi = 0.0, 1.0
                for _ in range(20):
                    t = (lo + hi) / 2
                    inside = math.hypot(ax + (bx - ax) * t - cx, ay + (by - ay) * t - cy) < REACH
                    lo, hi = (t, hi) if inside else (lo, t)
                hits.append({"x": ax + (bx - ax) * lo - cx, "y": ay + (by - ay) * lo - cy, "way": wid, "d": d, "fwd": fwd, "step": (a, b)})
            elif b not in seen:
                seen.add(b)
                todo.append(b)
    raw = []
    for h in hits:
        w = g["ways"][h["way"]]
        ang = math.degrees(math.atan2(h["x"], h["y"])) % 360  # compass bearing out of the junction
        # d = 1: the way runs outwards here and is one-way, so traffic only leaves
        inn, out, known = _lanes(w["tags"], w["cls"], h["d"] != 0, not h["fwd"])  # fwd: the map draws this road outwards
        raw.append({"bearing": ang, "in": 0 if h["d"] == 1 else inn, "out": 0 if h["d"] == -1 else out, "known": known,
                    "cls": w["cls"], "name": w["tags"].get("name:en") or w["tags"].get("name") or w["tags"].get("ref") or "",
                    "speed": _speed(w["tags"], w["cls"]), "link": w["link"],
                    "path": _trace(g, h["step"], (h["x"], h["y"]), cx, cy)})
    raw.sort(key=lambda a: a["cls"] + a["link"] * 0.5)
    arms: list[dict] = []
    for a in raw:
        for b in arms:
            gap = abs((a["bearing"] - b["bearing"] + 180) % 360 - 180)
            same = a["name"] and a["name"] == b["name"]
            split = not (a["in"] and b["in"]) and not (a["out"] and b["out"])  # two halves of a divided road
            if gap < (55 if same and split else 38 if split else 28):
                if split:
                    turn = (a["bearing"] - b["bearing"] + 180) % 360 - 180
                    b["bearing"] = (b["bearing"] + turn / 2) % 360
                    b["path"] = _between(a["path"], b["path"])
                b["in"], b["out"] = max(a["in"], b["in"]), max(a["out"], b["out"])
                b["name"] = b["name"] or a["name"]
                break
        else:
            arms.append(dict(a))
    return arms


def _trace(g: dict, step: tuple, start: tuple, cx: float, cy: float) -> list:
    """The real line of a road from REACH outwards, a point every 8 metres, so the drawn road bends where the road bends."""
    pos, (a, b), pts, left, seen = g["pos"], step, [start], TRACE, {step[0]}
    while left > 0:
        x, y = pos[b][0] - cx, pos[b][1] - cy
        d = math.hypot(x - pts[-1][0], y - pts[-1][1])
        if d > 0.5:
            pts.append((x, y))
            left -= d
        seen.add(b)
        way = next(e[1] for e in g["near"][b] if e[0] == a) if any(e[0] == a for e in g["near"][b]) else None
        name = g["ways"][way]["tags"].get("name") if way else None
        head = math.atan2(pos[b][0] - pos[a][0], pos[b][1] - pos[a][1])
        best = None
        for c, wid, _, _ in g["near"][b]:
            if c in seen:
                continue
            turn = abs((math.atan2(pos[c][0] - pos[b][0], pos[c][1] - pos[b][1]) - head + math.pi) % (2 * math.pi) - math.pi)
            cost = turn + (0 if name and g["ways"][wid]["tags"].get("name") == name else 0.4)
            if turn < 0.9 and (best is None or cost < best[0]):
                best = (cost, c)
        if not best:
            break
        a, b = b, best[1]
    return _even(pts)


def _even(pts: list, gap: float = 8) -> list:
    out, need = [pts[0]], gap
    for (x0, y0), (x1, y1) in zip(pts, pts[1:]):
        d, at = math.hypot(x1 - x0, y1 - y0), 0.0
        while d - at >= need:
            at += need
            need = gap
            out.append((x0 + (x1 - x0) * at / d, y0 + (y1 - y0) * at / d))
        need -= d - at
    return out


def _between(p: list, q: list) -> list:
    """The middle of a divided road, for as long as its two halves run together."""
    out = []
    for a, b in zip(p, q):
        if math.hypot(a[0] - b[0], a[1] - b[1]) > 32:
            break
        out.append(((a[0] + b[0]) / 2, (a[1] + b[1]) / 2))
    return out


def _speed(tags, cls) -> int:
    v = _num(tags.get("maxspeed"))
    if not v:
        return SPEED[cls]
    return int(round(v * 1.609 if "mph" in str(tags.get("maxspeed")) else v))


def find(data: dict, lat: float, lon: float, country: str = "") -> dict | None:
    """The best junction near the point: close, with four sides if possible, and with signals."""
    g = parse(data, lat, lon)
    pos = g["pos"]
    knots = [n for n in g["near"] if len({e[0] for e in g["near"][n]}) >= 3]
    knots.sort(key=lambda n: math.hypot(*pos[n]))
    best = None
    for n in knots[:60]:
        x, y = pos[n]
        far = math.hypot(x, y)
        if far > 280:
            break
        # a wide junction is several map nodes: take them together
        hub = {k for k in knots if math.hypot(pos[k][0] - x, pos[k][1] - y) < 28}
        cx, cy = sum(pos[k][0] for k in hub) / len(hub), sum(pos[k][1] for k in hub) / len(hub)
        arms = _arms(g, hub, cx, cy)
        usable = [a for a in arms if a["in"] or a["out"]]
        fed = sum(1 for a in usable if a["in"])
        if len(usable) < 3 or fed < 2 or not any(a["out"] for a in usable):
            continue
        keep = sorted(usable, key=lambda a: (a["cls"], -a["in"]))[:4]  # the screen shows at most four sides
        if not any(a["out"] for a in keep) or sum(1 for a in keep if a["in"]) < 2:
            continue
        lit = any(math.hypot(pos[s][0] - cx, pos[s][1] - cy) < 45 for s in g["signals"] if s in pos)
        major = sum(max(0, 5 - a["cls"]) for a in usable)
        score = far + (0 if len(usable) >= 4 and fed == 4 else 70 if len(usable) >= 4 else 130) + 50 * max(0, len(usable) - 4) - 35 * lit - 4 * major
        if best is None or score < best[0]:
            best = (score, cx, cy, usable, lit)
    if not best:
        return None
    _, cx, cy, arms, lit = best
    dropped = max(0, len(arms) - 4)
    arms = sorted(arms, key=lambda a: (a["cls"], -a["in"]))[:4]
    arms.sort(key=lambda a: a["bearing"])
    names = ["North", "North-east", "East", "South-east", "South", "South-west", "West", "North-west"]
    plain, used = [], set()
    for a in arms:
        s = names[round(a["bearing"] / 45) % 8]
        four = ["North", "East", "South", "West"][round(a["bearing"] / 90) % 4]
        plain.append(four)
        a["side"] = s
    if len(set(plain)) == len(plain):  # simple compass names whenever they are unambiguous
        for a, s in zip(arms, plain):
            a["side"] = s
    for a in arms:
        while a["side"] in used:
            a["side"] += " (2)"
        used.add(a["side"])
        a["in"], a["out"] = min(a["in"], 4), min(a["out"], 4)
        if a["path"]:
            a["bearing"] = math.degrees(math.atan2(*a["path"][0])) % 360
        a["path"] = [[round(x, 1), round(y, 1)] for x, y in a["path"]]
        a["bearing"] = round(a["bearing"], 1)
        a["road"] = list(CLASSES)[a["cls"]]
        a.pop("link")
    clat = lat + cy / 110540
    clon = lon + cx / (111320 * math.cos(math.radians(lat)))
    return {"lat": round(clat, 6), "lon": round(clon, 6), "moved": round(math.hypot(cx, cy)), "signals_on_map": lit,
            "left": country.lower() in LEFT, "country": country.lower(), "more_sides": dropped, "arms": arms}


def entry_side(route: list[list[float]], lat: float, lon: float, arms: list[dict]) -> dict | None:
    """Which side of the junction a route arrives from and leaves by. route = [[lon, lat], ...]."""
    to = flat(lat, lon)
    p = []
    for (x0, y0), (x1, y1) in zip([to(b, a) for a, b in route], [to(b, a) for a, b in route[1:]]):
        n = max(1, int(math.hypot(x1 - x0, y1 - y0) / 4))
        p += [(x0 + (x1 - x0) * i / n, y0 + (y1 - y0) * i / n) for i in range(n)]
    p.append(to(route[-1][1], route[-1][0]))
    d = [math.hypot(*q) for q in p]
    k = min(range(len(d)), key=d.__getitem__)
    if d[k] > 35:
        return None

    def side(idx):
        for i in idx:
            if d[i] >= REACH:
                b = math.degrees(math.atan2(*p[i])) % 360
                gaps = [abs((b - a["bearing"] + 180) % 360 - 180) for a in arms]
                j = gaps.index(min(gaps))
                return j if gaps[j] < 50 else None
        return None

    return {"from": side(range(k, -1, -1)), "to": side(range(k, len(p)))}
