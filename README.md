# Junction signal

A traffic signal that decides from what is on the road. Pick a crossroads anywhere in the world and watch it run all sides in 3D, next to a normal fixed timer on the same traffic.

[![Preview of the film: an ambulance in traffic, vehicles being counted, scores, and the ambulance passing on green](docs/preview.webp)](docs/demo.mp4)

**[Watch the 1-minute film, with sound](docs/demo.mp4)** ([download in full quality](https://github.com/Abubakrog/signal/raw/main/docs/demo-1080p.mp4), 27 MB)

The street scenes are the app's own 3D junctions, traffic and signal logic, filmed with an added camera look: lens blur, motion blur, colour, captions and music. The traffic in them is simulated. The night pictures of London are from real public cameras.

In simulation, vehicles lost **23 to 40% less time** than with the best of three fixed timers, and an ambulance covered its last 200 m or so in **22 s instead of 63 s**.

## How it works

```mermaid
flowchart TD
  A["<b>Look</b><br/>cameras, road speeds or an estimate"] --> B
  E["Ambulance on its way"] --> B
  F["Road out blocked"] --> B
  B["<b>Score</b> every side, every second"] --> C["<b>Go</b>: the highest score gets green"]
  C --> D["<b>Check</b>: stop early if the side is empty<br/>or its way out is full, then score again"]
```

### 1. It looks

![Vehicles marked by green corners on a London traffic camera at night](docs/count.jpg)

Public traffic cameras are read every minute and the vehicles are counted with YOLO11. Where there is no camera, the traffic is estimated and labelled so. *Picture: Transport for London.*

### 2. It scores every side

![Three sides of a Mumbai junction with live scores 0.15, 1.44 and 0.15](docs/score.jpg)

The side with 1.44 gets the green. The same formula handles a queue, an ambulance and a blocked road:

![The formula with three worked examples](docs/formula.svg)

### 3. It clears the road for an ambulance

![An ambulance crossing the junction while the other sides wait at red](docs/ambulance.jpg)

The app finds the nearest ambulance station or hospital, gets its road route, and works out which side it comes in from. That side turns green early enough to clear the queue first.

### 4. It keeps the middle clear

![A road out is full, and each side shows how much of its traffic can still leave](docs/blocked.jpg)

When a road out is full, a green would only block the junction. The side whose traffic can still leave goes first.

### 5. It is compared with a timer, on the same traffic

![Two copies of the same junction, with 7 vehicles waiting under Junction Signal and 17 under a fixed timer](docs/race.jpg)

One moment from one run. The [results](#results) use 144.

### 6. It works at a crossroads you pick

![Tokyo, New York, Hong Kong and Mumbai in the 3D view](docs/cities.jpg)

## Run it

```powershell
pip install -r requirements.txt
python server.py
```

Open http://localhost:8020. Python 3.10 or newer. No keys or accounts are needed.

## The rules in full

Every second, each side of the junction gets a score:

```
Score = (Peak + 0.6 × Uneven) × Way out + 3 × Accident
Green = 3 s + 2 s × vehicles per lane × (1 + Uneven ÷ 2)      (7 to 60 s, up to 90 s for an ambulance)
```

| Value | Meaning | Range |
|---|---|---|
| Peak | How full this side is: vehicles per lane ÷ 20 | 0 to 1 |
| Accident | An ambulance is coming from this side. Rises early enough to clear the queue before it arrives | 0 to 1 |
| Uneven | How much more than its fair share of the traffic waits here | 0 to 1 |
| Way out | How much of this side's traffic has a clear road to leave by | 0 to 1 |

The highest score goes next. Green ends early when the side is empty or its way out fills up. A side that has waited 90 seconds goes next, unless an ambulance is coming. Amber is 3 s and all sides stay red for 2 s between greens.

- **Peak:** the busy side gets most of the green. An empty side stays red.
- **Accident:** the app finds the nearest ambulance station or hospital, gets its road route, and works out which side it comes in from. That side is cleared before it arrives.
- **Uneven traffic:** when a road out is blocked, the app names it as the bottleneck and shows the order to open the sides. Traffic that can still leave goes first, so the middle stays clearer.

## The app

![The junction from above, by day](docs/day.jpg)

![The same junction from a street camera, at night in the rain](docs/night.jpg)

- **From above** (drag to turn, scroll to zoom, right-drag to move), **Street camera**, **Follow a vehicle** (the ambulance, when there is one) and the flat **Map**.
- Real building outlines, trees, road bends and aerial photo. The sun is where it is at that place and time, with its weather now. You can also pick day, night or rain.
- Each country gets its own mix of vehicles, such as auto-rickshaws in India and double-deckers in London.
- People walk and cross when it is safe, drivers pull over for the ambulance, and an accident brings cones, smoke and hazard lights.
- The picture gets simpler by itself on slow computers. Without 3D graphics the app shows the map view.

## What is real and what is simulated

| | Source |
|---|---|
| Junction shape, lanes, one-way roads, driving side | OpenStreetMap. Lanes missing from the map are guessed from the road type |
| Traffic amount in London, Hong Kong, Singapore, Finland | Public cameras within 1.5 km, counted with YOLO11 every minute |
| Traffic amount anywhere, with a free TomTom key | Measured road speeds. Set `$env:TOMTOM_KEY` before starting. Not tested with a real key |
| Traffic amount anywhere, from your own photo or clip | Counted on this computer. You mark which side is which |
| Traffic amount everywhere else | **Estimated** from road type and local time, and labelled so |
| Buildings and trees | Outlines and many heights from OpenStreetMap. Other heights are **estimated** from nearby buildings. Walls, windows and shop fronts are made up. Some trees are placed where the aerial photo looks like trees |
| Sun and weather | Worked out from place and time, and Open-Meteo |
| Mix of vehicles in each country | **Assumed**, not measured |
| Ambulance route | Real place and road route (OSRM). Its journey is simulated |
| Vehicles, people, accidents and blocked roads | **Simulated**. Public feeds do not report these per lane |

## Results

![Average seconds lost per vehicle in six situations, Junction Signal against the best of three timers](docs/results.svg)

`node tests/bench.mjs`, 24 runs per case on four junction shapes, 20 minutes each, identical traffic for every controller. All of it is simulation.

| Case | Time lost, against a timer planned for usual traffic | Against the best of three timers |
|---|---|---|
| Even, medium | −37% | −34% |
| Even, rush hour | −51% | −30% |
| Peak on one side | −94% | −37% |
| Two busy sides | −89% | −40% |
| Accident and ambulance | −38% | −37% |
| Road out blocked | −31% | −23% |

The fairer column is the last one: one of those timers was planned knowing the exact average traffic. The ambulance covered the last 200 m or so in 22 s on average, against 63 s with the usual timer. People crossing are not part of these runs.

## Limits

- It does not control real signals.
- One side is green at a time. Many real junctions run opposite sides together, which this does not model or compare with.
- People have no green of their own. They cross a road while its traffic is held.
- A camera shows part of a road, so its count is a guide to how busy that side is, not a full count.
- At most four sides are shown. Very complex junctions are simplified.
- The free map servers are often busy. A new place usually opens in about 5 seconds but took 25 in one test. The ten listed junctions are saved with the app, so their maps and ambulance routes load without those servers.

## Tests

```powershell
python -m pytest -q
node --test tests/sim.test.mjs
node tests/bench.mjs
```

## Files

`geo.py` junction from the map · `feeds.py` cameras, weather, speeds, ambulance · `vision.py` vehicle counting · `server.py` web server · `web/sim.js` traffic and signal logic · `web/people.js` people on foot · `web/city.js`, `web/models.js`, `web/view3d.js` 3D view · `web/draw.js` map view · `web/app.js` screen

Map data © OpenStreetMap contributors (ODbL). Imagery © Esri. 3D drawing: [Three.js](https://threejs.org) (MIT), included in `web/vendor`. Camera pictures: Transport for London, Hong Kong Transport Department, LTA Singapore, Fintraffic. YOLO11 by Ultralytics is under AGPL-3.0, which matters if you publish or sell this.
