"""Backend tests. They use saved map answers, so they need no internet:  python -m pytest -q"""
import json
import math
import sys
from pathlib import Path

import cv2
import numpy as np
import pytest
from fastapi.testclient import TestClient

ROOT = Path(__file__).parent.parent
sys.path.insert(0, str(ROOT))
import feeds  # noqa: E402
import geo  # noqa: E402
import server  # noqa: E402

PLACES = {"london": (51.4817, -0.1106, "gb"), "delhi": (28.6289, 77.2410, "in"), "tokyo": (35.6712, 139.7650, "jp"),
          "newyork": (40.7571, -73.9899, "us"), "hongkong": (22.3049, 114.1717, "hk"), "bengaluru": (12.9172, 77.6228, "in")}


def junction(name):
    lat, lon, cc = PLACES[name]
    return geo.find(json.loads((ROOT / f"places/roads_{lat:.4f}_{lon:.4f}.json").read_text(encoding="utf8")), lat, lon, cc)


@pytest.mark.parametrize("name", PLACES)
def test_junction_has_four_distinct_sides(name):
    j = junction(name)
    assert len(j["arms"]) == 4 and len({a["side"] for a in j["arms"]}) == 4
    assert sum(1 for a in j["arms"] if a["in"]) >= 2 and any(a["out"] for a in j["arms"])
    assert all(0 <= a[k] <= 4 for a in j["arms"] for k in ("in", "out"))


def test_backup_map_gives_the_same_junction():
    lat, lon, cc = PLACES["tokyo"]
    data = json.loads((ROOT / f"places/roads_{lat:.4f}_{lon:.4f}.json").read_text(encoding="utf8"))
    nodes, ways = {e["id"]: e for e in data["elements"] if e["type"] == "node"}, []
    for w in (e for e in data["elements"] if e["type"] == "way"):
        for n, g in zip(w["nodes"], w["geometry"]):
            nodes.setdefault(n, {"type": "node", "id": n, **g})
        ways.append({k: v for k, v in w.items() if k != "geometry"})
    raw = {"elements": [*nodes.values(), *ways, {"type": "way", "id": 1, "nodes": [], "tags": {"building": "yes"}}, {"type": "relation", "id": 2}]}
    assert geo.find(feeds.roads_only(raw), lat, lon, cc) == junction("tokyo")


def test_new_place_still_opens_when_the_map_servers_fail(monkeypatch, tmp_path):
    import asyncio
    saved = json.loads((ROOT / "places/roads_35.6712_139.7650.json").read_text(encoding="utf8"))

    async def busy(q):
        raise RuntimeError("busy")

    async def spare(lat, lon):
        return saved

    async def where(lat, lon):
        return {"country": "jp", "label": "Tokyo"}
    monkeypatch.setattr(feeds, "CACHE", tmp_path)
    monkeypatch.setattr(feeds, "overpass", busy)
    monkeypatch.setattr(feeds, "_osm", spare)
    monkeypatch.setattr(feeds, "place", where)
    j = asyncio.run(feeds.junction(35.6713, 139.7651))
    assert len(j["arms"]) == 4 and j["place"] == "Tokyo"


def test_driving_side_and_one_way():
    assert junction("london")["left"] and junction("delhi")["left"] and junction("tokyo")["left"] and junction("hongkong")["left"]
    ny = junction("newyork")
    assert not ny["left"]
    north = next(a for a in ny["arms"] if a["side"] == "North")
    assert north["in"] == 0 and north["out"] > 0  # 8th Avenue runs north only


def test_route_entry_side():
    j = junction("tokyo")
    east = next(i for i, a in enumerate(j["arms"]) if a["side"] == "East")
    b, k = math.radians(j["arms"][east]["bearing"]), 111320 * math.cos(math.radians(j["lat"]))
    route = [[j["lon"] + d * math.sin(b) / k, j["lat"] + d * math.cos(b) / 110540] for d in (600, 300, 100, 0)]
    assert geo.entry_side(route, j["lat"], j["lon"], j["arms"])["from"] == east
    assert geo.entry_side([[p[0] + 0.02, p[1]] for p in route], j["lat"], j["lon"], j["arms"]) is None


def test_camera_speaks_only_for_its_own_side():
    j = junction("london")
    i = next(i for i, a in enumerate(j["arms"]) if a["side"] == "North")
    b = math.radians(j["arms"][i]["bearing"])
    lat = j["lat"] + 200 * math.cos(b) / 110540
    lon = j["lon"] + 200 * math.sin(b) / (111320 * math.cos(math.radians(j["lat"])))
    got = feeds.assign(j, [{"lat": lat, "lon": lon, "km": 0.2, "count": 9, "id": "x"}])
    assert list(got) == [i]
    assert feeds.assign(j, [{"lat": lat, "lon": lon, "km": 0.2, "count": None, "id": "x"}]) == {}


def test_usual_traffic_and_speed_levels():
    assert feeds.profile(18, False) > 0.9 > 0.2 > feeds.profile(3, False)
    assert feeds.profile(8.8, True) < feeds.profile(8.8, False)
    slow, clear = ({"currentSpeed": v, "freeFlowSpeed": 50} for v in (10, 50))
    assert feeds.speed_level(slow)["level"] > 1 > 0.3 > feeds.speed_level(clear)["level"]


def test_pictures_come_only_from_known_cameras():
    import asyncio
    with pytest.raises(ValueError):
        asyncio.run(feeds.picture({"url": "http://127.0.0.1:8020/secret"}))


client = TestClient(server.app)


def test_bad_requests_are_explained():
    assert client.get("/api/junction?lat=999&lon=0").status_code == 422
    assert client.get("/api/live?id=nowhere").status_code == 404
    assert client.get("/api/camera/unknown").status_code == 404
    r = client.post("/api/count", files={"file": ("a.jpg", b"not a picture", "image/jpeg")})
    assert r.status_code == 400 and r.json()["detail"]


def test_count_an_uploaded_picture():
    jpg = cv2.imencode(".jpg", np.full((360, 640, 3), 120, np.uint8))[1].tobytes()
    r = client.post("/api/count", files={"file": ("road.jpg", jpg, "image/jpeg")})
    assert r.status_code == 200 and r.json()["found"] == [] and r.json()["jpg"]


def test_offline_camera_is_not_an_empty_road():
    rng = np.random.default_rng(1)
    street = rng.integers(0, 255, (240, 320, 3), np.uint8)
    dead = street.copy()
    dead[:, :170] = 128
    assert server.vision.broken(dead) and not server.vision.broken(street)


def test_page_is_served():
    assert "Junction signal" in client.get("/").text


def test_buildings_and_trees_for_the_3d_view():
    corner = [(0, 0), (0.0002, 0), (0.0002, 0.0002), (0, 0.0002)]
    def block(start, tags):
        return [{"type": "node", "id": start + i, "lat": 0.0005 + a, "lon": 0.0005 + b} for i, (a, b) in enumerate(corner)] + \
               [{"type": "way", "id": start + 9, "tags": {"building": "yes", **tags}, "nodes": [start, start + 1, start + 2, start + 3, start]}]
    data = {"elements": block(10, {"height": "20"}) + block(30, {"building:levels": "5"}) + block(50, {}) + block(70, {"building": "no"})
            + [{"type": "node", "id": 1, "lat": 0.0001, "lon": 0, "tags": {"natural": "tree"}}]}
    out = feeds.outlines(data, 0, 0)
    assert [h for h, _ in out["buildings"]] == [20, 17, 10.6]      # given, from floors, estimated
    assert out["known"] == 2 and len(out["trees"]) == 1
    assert out["trees"][0][1] == pytest.approx(11.1, abs=0.2)      # north is up
