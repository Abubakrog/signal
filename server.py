"""Web server: python server.py, then open http://localhost:8020"""
import asyncio
import os
import time
from pathlib import Path

import cv2
import uvicorn
from fastapi import FastAPI, File, HTTPException, Query, UploadFile
from fastapi.responses import Response
from fastapi.staticfiles import StaticFiles

import feeds
import vision

app = FastAPI(title="Junction signal")
JUNCTIONS: dict[str, dict] = {}
SHOTS: dict[str, dict] = {}  # camera id -> latest picture, count and time
FRESH = 60  # seconds before a camera is read again
MAX_UPLOAD = 40 * 1024 * 1024
gate = asyncio.Semaphore(2)


def _junction(key: str) -> dict:
    if key not in JUNCTIONS:
        raise HTTPException(404, "Choose the junction again")
    return JUNCTIONS[key]


@app.get("/api/search")
async def search(q: str = Query(min_length=2, max_length=120)):
    try:
        return await feeds.search(q)
    except Exception:
        raise HTTPException(502, "Search is not answering. Try again, or click the map.")


@app.get("/api/junction")
async def junction(lat: float = Query(ge=-85, le=85), lon: float = Query(ge=-180, le=180)):
    try:
        j = await feeds.junction(lat, lon)
    except Exception as e:
        raise HTTPException(502, str(e) if isinstance(e, RuntimeError) else "The map service is not answering. Try again.")
    if not j:
        raise HTTPException(404, "No road junction within 280 metres. Pick a point nearer a crossroads.")
    key = f"{j['lat']:.5f},{j['lon']:.5f}"
    if len(JUNCTIONS) > 200:
        JUNCTIONS.clear()
    JUNCTIONS[key] = j
    return {**j, "id": key}


async def _shoot(cam: dict) -> dict:
    """Read one camera and count its vehicles, unless that was done in the last minute."""
    s = SHOTS.get(cam["id"])
    if not s or time.time() - s["at"] > FRESH:
        async with gate:
            try:
                data = await feeds.picture(cam)
                img, found, _ = await asyncio.to_thread(vision.read, data, Path(cam["url"].split("?")[0]).suffix)
                if vision.broken(img):
                    raise ValueError("Camera is offline")
                if len(SHOTS) > 150:
                    SHOTS.clear()
                s = SHOTS[cam["id"]] = {"at": time.time(), "jpg": cv2.imencode(".jpg", img)[1].tobytes(), "found": found}
            except Exception:
                s = SHOTS.pop(cam["id"], None) and None
    ok = s is not None
    return {**{k: cam[k] for k in ("id", "name", "km", "lat", "lon", "owner")}, "count": len(s["found"]) if ok else None,
            "found": s["found"] if ok else [], "read": int(s["at"]) if ok else None}


@app.get("/api/live")
async def live(id: str, quick: bool = False):
    """quick: answer at once from map and clock; the full answer reads the cameras and takes a few seconds."""
    j = _junction(id)
    cams = [] if quick else await asyncio.gather(*(_shoot(c) for c in await feeds.cameras_near(j)))
    return {**await feeds.live(j, list(cams)), "cameras": cams, "speeds": bool(feeds.KEY)}


@app.get("/api/camera/{cid}")
async def camera(cid: str):
    if cid not in SHOTS:
        raise HTTPException(404, "No picture from this camera yet")
    return Response(SHOTS[cid]["jpg"], media_type="image/jpeg", headers={"Cache-Control": "no-store"})


@app.get("/api/scene")
async def scene(id: str):
    return await feeds.scene(_junction(id))


@app.get("/api/ambulance")
async def ambulance(id: str):
    return await feeds.ambulance(_junction(id))


@app.post("/api/count")
async def count(file: UploadFile = File(...)):
    """Count vehicles in the user's own picture or clip. Nothing is stored."""
    data = await file.read(MAX_UPLOAD + 1)
    if len(data) > MAX_UPLOAD:
        raise HTTPException(413, "That file is over 40 MB")
    try:
        async with gate:
            img, found, frames = await asyncio.to_thread(vision.read, data, Path(file.filename or "").suffix)
    except Exception as e:
        raise HTTPException(400, str(e) if isinstance(e, ValueError) else "That file could not be read")
    import base64

    k = min(1, 1280 / max(img.shape[:2]))
    img = cv2.resize(img, None, fx=k, fy=k) if k < 1 else img
    return {"found": found, "frames": frames, "jpg": base64.b64encode(cv2.imencode(".jpg", img)[1]).decode()}


app.mount("/", StaticFiles(directory=Path(__file__).parent / "web", html=True))

if __name__ == "__main__":
    uvicorn.run(app, host="127.0.0.1", port=int(os.environ.get("PORT", 8020)))
