"""Live public data about a junction: traffic cameras, local time, rain, road speeds, and where an ambulance would come from.

Works anywhere: map, local time, weather, hospitals and routes. Works where a city publishes cameras: London, Singapore,
Hong Kong and Finland. Works anywhere with a free TomTom key (TOMTOM_KEY): measured road speeds.
Every value carries its source, so the screen can say what is measured and what is estimated."""
import asyncio
import csv
import io
import json
import math
import os
import time
from datetime import datetime
from pathlib import Path

import httpx

import geo

CACHE = Path(__file__).parent / "data"
CACHE.mkdir(exist_ok=True)
PLACES = Path(__file__).parent / "places"  # map answers for the listed junctions, so they open even when the map servers are down
UA = {"User-Agent": "junction-signal-demo/1.0"}
KEY = os.environ.get("TOMTOM_KEY", "")
OVERPASS = ("https://overpass-api.de/api/interpreter", "https://overpass.kumi.systems/api/interpreter",
            "https://overpass.private.coffee/api/interpreter", "https://overpass-api.de/api/interpreter")
CAMERA_HOSTS = ("https://s3-eu-west-1.amazonaws.com/jamcams.tfl.gov.uk/", "https://images.data.gov.sg/",
                "https://tdcctv.data.one.gov.hk/", "https://weathercam.digitraffic.fi/")
FULL_VIEW = 15  # vehicles in one camera picture that count as a full road (assumption, cameras differ)
http = httpx.AsyncClient(headers=UA, timeout=20, follow_redirects=False)
_mem: dict[str, tuple[float, object]] = {}


def km(a, b, c, d) -> float:
    x, y = geo.flat(a, b)(c, d)
    return math.hypot(x, y) / 1000


async def cached(key: str, age: float, get, disk: bool = False):
    """Reuse an answer for a while; if the source is down, fall back to the last answer."""
    f = CACHE / (key.replace("/", "_") + ".json")
    shipped = PLACES / f.name
    if disk and shipped.exists():
        if key not in _mem:
            _mem[key] = (0, json.loads(shipped.read_text(encoding="utf8")))
        return _mem[key][1]
    hit = _mem.get(key)
    if hit is None and disk and f.exists():
        hit = _mem[key] = (f.stat().st_mtime, json.loads(f.read_text(encoding="utf8")))
    if hit and time.time() - hit[0] < age:
        return hit[1]
    try:
        v = await get()
    except Exception:
        if hit:
            return hit[1]
        raise
    if len(_mem) > 400:
        _mem.clear()
    _mem[key] = (time.time(), v)
    if disk:
        f.write_text(json.dumps(v), encoding="utf8")
    return v


async def overpass(q: str):
    """Ask the public map servers. They are often busy, so a spare one is asked every 4 seconds and the first answer wins."""
    async def ask(i: int, url: str):
        await asyncio.sleep(4 * i)
        r = await http.post(url, data={"data": q}, timeout=25)
        r.raise_for_status()
        return r.json()
    jobs = [asyncio.create_task(ask(i, u)) for i, u in enumerate(OVERPASS)]
    try:
        for done in asyncio.as_completed(jobs):
            try:
                return await done
            except Exception:
                continue
    finally:
        for t in jobs:
            t.cancel()
    raise RuntimeError("The map service is busy. Try again in a moment, or pick one of the listed junctions.")


async def _osm(lat: float, lon: float) -> dict:
    """The same roads from OpenStreetMap's own server. Used only as a backup, because it is meant for map editors."""
    for d in (0.0031, 0.0016):  # about 340 m, then 180 m where the map is too dense
        w = d / math.cos(math.radians(lat))
        r = await http.get("https://api.openstreetmap.org/api/0.6/map.json", timeout=25,
                           params={"bbox": f"{lon - w:.6f},{lat - d:.6f},{lon + w:.6f},{lat + d:.6f}"})
        if r.status_code == 200:
            return roads_only(r.json())
    r.raise_for_status()
    raise RuntimeError("No map answer")


def roads_only(data: dict) -> dict:
    """A full map extract cut down to what geo.parse needs: roads with their shape, and signals."""
    at = {e["id"]: {"lat": e["lat"], "lon": e["lon"]} for e in data["elements"] if e["type"] == "node"}
    ways = [{"type": "way", "id": e["id"], "tags": e["tags"], "nodes": e["nodes"], "geometry": [at.get(n) for n in e["nodes"]]}
            for e in data["elements"] if e["type"] == "way" and e.get("tags", {}).get("highway", "").replace("_link", "") in geo.CLASSES
            and e["tags"].get("area") != "yes"]
    return {"elements": ways + [e for e in data["elements"] if e["type"] == "node" and e.get("tags", {}).get("highway") == "traffic_signals"]}


async def road_map(lat: float, lon: float) -> dict:
    main = asyncio.create_task(overpass(geo.roads_query(lat, lon)))
    await asyncio.wait([main], timeout=4)
    if main.done() and not main.exception():
        return main.result()
    left = {main, asyncio.create_task(_osm(lat, lon))}
    err = None
    while left:
        done, left = await asyncio.wait(left, return_when=asyncio.FIRST_COMPLETED)
        for t in done:
            if not t.exception():
                for o in left:
                    o.cancel()
                return t.result()
            err = t.exception()
    raise RuntimeError("The map service is busy. Try again in a moment, or pick one of the listed junctions.") from err


async def search(q: str) -> list[dict]:
    r = await http.get("https://nominatim.openstreetmap.org/search",
                       params={"q": q, "format": "json", "limit": 6, "accept-language": "en"})
    r.raise_for_status()
    return [{"name": x["display_name"], "lat": float(x["lat"]), "lon": float(x["lon"])} for x in r.json()]


async def place(lat: float, lon: float) -> dict:
    async def get():
        r = await http.get("https://nominatim.openstreetmap.org/reverse", params={
            "lat": lat, "lon": lon, "format": "json", "zoom": 16, "accept-language": "en"})
        r.raise_for_status()
        a = r.json().get("address", {})
        town = a.get("city") or a.get("town") or a.get("municipality") or a.get("county") or a.get("state") or ""
        area = a.get("suburb") or a.get("neighbourhood") or a.get("quarter") or ""
        code = {"CN-HK": "hk", "CN-MO": "mo"}.get(a.get("ISO3166-2-lvl3"), a.get("country_code", ""))
        return {"country": code, "label": ", ".join(dict.fromkeys(x for x in (area, town, a.get("country", "")) if x))}
    try:
        return await cached(f"place_{lat:.3f}_{lon:.3f}", 30 * 86400, get, disk=True)
    except Exception:
        return {"country": "", "label": ""}


async def junction(lat: float, lon: float) -> dict | None:
    where, roads = await asyncio.gather(place(lat, lon), cached(
        f"roads_{lat:.4f}_{lon:.4f}", 30 * 86400, lambda: road_map(lat, lon), disk=True))
    j = geo.find(roads, lat, lon, where["country"])
    if j:
        j["place"] = where["label"]
    return j


# ---- cameras ----

async def _london():
    r = await http.get("https://api.tfl.gov.uk/Place/Type/JamCam", timeout=30)
    r.raise_for_status()
    out = []
    for c in r.json():
        p = {q["key"]: q["value"] for q in c["additionalProperties"]}
        if p.get("available") == "true" and p.get("videoUrl"):
            out.append({"id": c["id"], "name": c["commonName"], "lat": c["lat"], "lon": c["lon"], "url": p["videoUrl"],
                        "owner": "Transport for London"})
    return out


async def _singapore():
    r = await http.get("https://api.data.gov.sg/v1/transport/traffic-images")
    r.raise_for_status()
    return [{"id": f"SG{c['camera_id']}", "name": f"Camera {c['camera_id']}", "lat": c["location"]["latitude"],
             "lon": c["location"]["longitude"], "url": c["image"], "owner": "LTA Singapore"}
            for c in r.json()["items"][0]["cameras"]]


async def _hongkong():
    r = await http.get("https://static.data.gov.hk/td/traffic-snapshot-images/code/Traffic_Camera_Locations_En.csv")
    r.raise_for_status()
    return [{"id": f"HK{c['key']}", "name": c["description"].split(" [")[0], "lat": float(c["latitude"]),
             "lon": float(c["longitude"]), "url": c["url"], "owner": "Transport Department, Hong Kong"}
            for c in csv.DictReader(io.StringIO(r.content.decode("utf-16").lstrip("\ufeff")), delimiter="\t")]


async def _finland():
    r = await http.get("https://tie.digitraffic.fi/api/weathercam/v1/stations", headers={"Digitraffic-User": "junction-signal-demo"})
    r.raise_for_status()
    out = []
    for s in r.json()["features"]:
        lon, lat = s["geometry"]["coordinates"][:2]
        for p in s["properties"]["presets"][:1]:
            if p.get("inCollection"):
                out.append({"id": f"FI{p['id']}", "name": s["properties"]["name"].replace("_", " "), "lat": lat, "lon": lon,
                            "url": f"https://weathercam.digitraffic.fi/{p['id']}.jpg", "owner": "Fintraffic"})
    return out


NETWORKS = {"gb": ("london", _london, 6 * 3600), "sg": ("singapore", _singapore, 60), "hk": ("hongkong", _hongkong, 86400),
            "fi": ("finland", _finland, 86400)}


async def cameras_near(j: dict, limit: int = 6) -> list[dict]:
    if j["country"] not in NETWORKS:
        return []
    name, get, age = NETWORKS[j["country"]]
    try:
        cams = await cached(f"cams_{name}", age, get, disk=True)
    except Exception:
        return []
    out = [{**c, "km": round(km(j["lat"], j["lon"], c["lat"], c["lon"]), 2)} for c in cams]
    return sorted((c for c in out if c["km"] <= 1.5), key=lambda c: c["km"])[:limit]


async def picture(cam: dict) -> bytes:
    if not cam["url"].startswith(CAMERA_HOSTS):
        raise ValueError("Unknown camera host")
    r = await http.get(cam["url"])
    r.raise_for_status()
    return r.content


def assign(j: dict, cams: list[dict]) -> dict[int, dict]:
    """Which camera speaks for which side: the nearest one in that direction, or one standing at the junction."""
    to, got = geo.flat(j["lat"], j["lon"]), {}
    for c in sorted((c for c in cams if c.get("count") is not None), key=lambda c: c["km"]):
        x, y = to(c["lat"], c["lon"])
        b = math.degrees(math.atan2(x, y)) % 360
        for i, a in enumerate(j["arms"]):
            gap = abs((b - a["bearing"] + 180) % 360 - 180)
            if i not in got and c["km"] > 0.07 and gap <= 40:
                got[i] = c
    here = next((c for c in cams if c["km"] <= 0.07 and c.get("count") is not None), None)
    for i in range(len(j["arms"])):
        if i not in got and here:
            got[i] = here
    return got


# ---- time of day, rain, speeds ----

def profile(hour: float, weekend: bool) -> float:
    """How busy a city road usually is, 0 to 1, by local time. An assumption used only where nothing is measured."""
    bell = lambda c, w: math.exp(-((hour - c) / w) ** 2 / 2)
    v = 0.1 + 0.55 * bell(13.5, 4) if weekend else 0.1 + 0.8 * bell(8.8, 1.3) + 0.9 * bell(18.2, 1.7) + 0.5 * bell(13, 2.8)
    return round(min(1.0, v), 2)


async def weather(lat: float, lon: float) -> dict:
    async def get():
        r = await http.get("https://api.open-meteo.com/v1/forecast", params={
            "latitude": round(lat, 2), "longitude": round(lon, 2), "current": "precipitation,temperature_2m,cloud_cover", "timezone": "auto"})
        r.raise_for_status()
        d = r.json()
        return {"offset": d["utc_offset_seconds"], "rain": d["current"]["precipitation"], "temp": d["current"]["temperature_2m"],
                "cloud": d["current"]["cloud_cover"]}
    try:
        return await cached(f"wx_{lat:.2f}_{lon:.2f}", 600, get)
    except Exception:
        return {"offset": round(lon / 15) * 3600, "rain": None, "temp": None, "cloud": None}


async def tomtom(j: dict, i: int) -> dict | None:
    """Measured speed about 120 m up one side of the junction."""
    b = math.radians(j["arms"][i]["bearing"])
    lat = j["lat"] + 120 * math.cos(b) / 110540
    lon = j["lon"] + 120 * math.sin(b) / (111320 * math.cos(math.radians(j["lat"])))

    async def get():
        r = await http.get("https://api.tomtom.com/traffic/services/4/flowSegmentData/absolute/18/json",
                           params={"key": KEY, "point": f"{lat:.6f},{lon:.6f}", "unit": "KMPH"})
        r.raise_for_status()
        return speed_level(r.json()["flowSegmentData"])
    try:
        return await cached(f"tt_{lat:.5f}_{lon:.5f}", 120, get)
    except Exception:
        return None


def speed_level(d: dict) -> dict:
    ratio = d["currentSpeed"] / max(1, d["freeFlowSpeed"])
    return {"kmh": d["currentSpeed"], "free": d["freeFlowSpeed"], "level": round(min(1.2, 0.25 + 1.4 * (1 - ratio)), 2),
            "closed": bool(d.get("roadClosure"))}


async def live(j: dict, cams: list[dict]) -> dict:
    """How busy each side is now, from the best source available for it."""
    wx = await weather(j["lat"], j["lon"])
    now = datetime.utcfromtimestamp(time.time() + wx["offset"])
    usual = profile(now.hour + now.minute / 60, now.weekday() >= 5)
    speeds = await asyncio.gather(*(tomtom(j, i) for i in range(len(j["arms"])))) if KEY else [None] * len(j["arms"])
    seen, sides = assign(j, cams), []
    for i in range(len(j["arms"])):
        c, s = seen.get(i), speeds[i]
        if s:
            level = max(s["level"], 0.6 * usual)
            sides.append({"level": round(level, 2), "source": "speed", "note": f"{s['kmh']} km/h now, {s['free']} when clear"})
        elif c:
            n = c["count"]
            where = "at the junction" if c["km"] <= 0.07 else f"{round(c['km'] * 1000, -1):.0f} m away"
            sides.append({"level": round(min(1.2, max(0.06, n / FULL_VIEW)), 2), "source": "camera", "camera": c["id"],
                          "note": f"{n} {'vehicle' if n == 1 else 'vehicles'} on camera {where}"})
        else:
            sides.append({"level": usual, "source": "estimate", "note": "road type and local time"})
    return {"local_time": now.strftime("%H:%M"), "day": now.strftime("%A"), "usual": usual, "rain": wx["rain"],
            "temp": wx["temp"], "cloud": wx["cloud"], "sides": sides}


# ---- buildings and trees ----

async def scene(j: dict) -> dict:
    """Real building outlines and trees around the junction, in metres east and north of it."""
    lat, lon = j["lat"], j["lon"]

    async def get():
        for d in (0.0021, 0.0012):
            w = d / math.cos(math.radians(lat))
            r = await http.get("https://api.openstreetmap.org/api/0.6/map.json", timeout=30, params={
                "bbox": f"{lon - w:.6f},{lat - d:.6f},{lon + w:.6f},{lat + d:.6f}"})
            if r.status_code == 200:
                return outlines(r.json(), lat, lon)
        r.raise_for_status()
    try:
        return await cached(f"scene_{lat:.5f}_{lon:.5f}", 90 * 86400, get, disk=True)
    except Exception:
        return {"buildings": [], "trees": [], "known": 0}


def outlines(data: dict, lat: float, lon: float) -> dict:
    to = geo.flat(lat, lon)
    at = {e["id"]: to(e["lat"], e["lon"]) for e in data["elements"] if e["type"] == "node"}
    ways = {e["id"]: e for e in data["elements"] if e["type"] == "way"}
    shapes = [(w["tags"], w["nodes"]) for w in ways.values() if "building" in w.get("tags", {})]
    for r in data["elements"]:
        if r["type"] == "relation" and "building" in r.get("tags", {}):
            shapes += [(r["tags"], ways[m["ref"]]["nodes"]) for m in r["members"] if m["type"] == "way" and m["role"] == "outer" and m["ref"] in ways]
    out = []
    for t, ids in shapes:
        p = [at[n] for n in ids if n in at]
        if t["building"] in ("no", "roof") or geo._num(t.get("layer"), 0) or geo._num(t.get("min_height"), 0) or len(p) < 4 or p[0] != p[-1]:
            continue
        area = abs(sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(p, p[1:]))) / 2
        if area < 12 or min(math.hypot(*q) for q in p) > 230:
            continue
        floors = geo._num(t.get("building:levels"))
        h = geo._num(t.get("height")) or (floors * 3.2 + 1 if floors else None)
        out.append([h, area, [round(v, 1) for q in p[:-1] for v in q]])
    known = sorted(b[0] for b in out if b[0])
    usual = known[len(known) // 2] if len(known) > 5 else 10.6  # height not on the map: use what is normal nearby
    trees = [to(e["lat"], e["lon"]) for e in data["elements"] if e["type"] == "node" and e.get("tags", {}).get("natural") == "tree"]
    return {"buildings": [[round(min(b[0] or (3.6 if b[1] < 45 else usual), 260), 1), b[2]] for b in out],
            "trees": [[round(x, 1), round(y, 1)] for x, y in trees if math.hypot(x, y) < 230], "known": len(known)}


# ---- ambulance ----

async def _hospitals(lat: float, lon: float) -> list[tuple]:
    """Backup lookup when the map servers are busy: hospitals only, no ambulance stations."""
    try:
        r = await http.get("https://photon.komoot.io/api/", params={"q": "hospital", "lat": lat, "lon": lon, "zoom": 14,
                           "osm_tag": "amenity:hospital", "limit": 15, "lang": "en"})
        r.raise_for_status()
    except Exception:
        return []
    out = []
    for f in r.json()["features"]:
        b, a = f["geometry"]["coordinates"]
        d = km(lat, lon, a, b)
        if 0.25 < d < 8:
            out.append((d, f["properties"].get("name") or "Hospital", False, a, b))
    return out


async def ambulance(j: dict) -> dict:
    """The nearest real ambulance station or hospital by road, and the side of the junction its route comes in on."""
    lat, lon = j["lat"], j["lon"]
    q = (f'[out:json][timeout:20];(nwr(around:6000,{lat},{lon})[emergency=ambulance_station];'
         f'nwr(around:6000,{lat},{lon})[amenity=hospital];);out tags center 150;')
    found = []
    try:
        for e in (await asyncio.wait_for(cached(f"hosp_{lat:.3f}_{lon:.3f}", 30 * 86400, lambda: overpass(q), disk=True), 12))["elements"]:
            c, t = e.get("center", e), e.get("tags", {})
            d = km(lat, lon, c["lat"], c["lon"])
            if d > 0.25:
                station = t.get("emergency") == "ambulance_station"
                name = t.get("name:en") or t.get("name") or ("Ambulance station" if station else "Hospital")
                found.append((d * (0.8 if station else 1), name, station, c["lat"], c["lon"]))
    except Exception:
        found = await _hospitals(lat, lon)
    for _, name, station, a, b in sorted(found)[:5]:
        async def get():
            r = await http.get(f"https://router.project-osrm.org/route/v1/driving/{b:.6f},{a:.6f};{lon:.6f},{lat:.6f}",
                               params={"overview": "full", "geometries": "geojson"})
            r.raise_for_status()
            return r.json()["routes"][0]
        try:
            r = await cached(f"route_{a:.5f}_{b:.5f}_{lat:.5f}_{lon:.5f}", 30 * 86400, get, disk=True)
        except Exception:
            continue
        side = geo.entry_side(r["geometry"]["coordinates"], lat, lon, j["arms"])
        if side and side["from"] is not None and j["arms"][side["from"]]["in"]:
            return {"name": name, "station": station, "km": round(r["distance"] / 1000, 1),
                    "min": max(1, round(r["duration"] / 60)), "from": side["from"], "route": r["geometry"]["coordinates"], "real": True}
    fed = [i for i, a in enumerate(j["arms"]) if a["in"]]
    return {"name": "Unknown", "station": False, "km": None, "min": None, "from": fed[0], "route": [], "real": False}
