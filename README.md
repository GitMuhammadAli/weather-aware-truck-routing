# Weather-aware truck routing

Compares three truck routes by weather risk, load weight and travel time, and recommends one.

**Live app:** https://weather-aware-truck-routing-zeta-orcin.vercel.app

The driver enters origin, destination, departure and load. The app then:

- finds three different routes
- checks the forecast every 10, 25 or 50 miles, **at the time the truck gets there**
- scores each checkpoint with the wind, rain, snow and load rules
- recommends a route and says why
- draws a weather heatmap along the corridor for the 48 hours after departure
- shows the drive itself in 3D, with the light and weather of the chosen hour

## Run it locally

You need Python 3.13 and Node 24. No API keys and no database.

```bash
# API on port 8010
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
cd backend && python manage.py runserver 8010

# Web app on http://localhost:5173, in a second terminal
cd frontend && npm install && npm run dev
```

Tests (no network needed): `cd backend && python manage.py test`

## Where things are

| File | Job |
|---|---|
| `backend/planner/rules.py` | Every threshold and load rule. The map legend reads them from here too |
| `backend/planner/routing.py` | Three distinct routes from Valhalla or OSRM |
| `backend/planner/weather.py` | Open-Meteo forecasts, looked up by place and time |
| `backend/planner/planning.py` | Checkpoints, scores, recommendation, heatmap grid |
| `frontend/src/heatField.ts` | Paints the forecast grid as a smooth image |
| `frontend/src/particles.ts` | Moving wind, rain and snow on the map |
| `frontend/src/driveWorld.ts` | The 3D drive (three.js) |
| `frontend/src/sky.ts` | Sun height, so day and night match the trip |
| `frontend/src/components/RouteMap.tsx` | The map |

Two endpoints: `POST /api/plan` returns the routes, `POST /api/heatmap` returns the hourly grid.
They are separate so the driver sees the recommendation before the heatmap has loaded.

## How it decides

**Risk at a checkpoint** is the worst of wind, rain and snow. The load rules then raise wind risk
for heavy loads.

**Miles at a risk level.** Each checkpoint stands for the road halfway to its neighbours, so the
miles always add up to the full route.

**Recommendation** follows the order in the brief: fewest Severe miles, fewest High miles, lowest
average risk, shortest time.

## Choices where the brief was open

| Question | Choice |
|---|---|
| A value on a shared edge, such as 0.25 in/hr of rain | The higher level, because it is safer |
| Exactly 1.00 in/hr rain or 3.0 in/hr snow | Severe. The brief says No Travel is *above* these |
| Where No Travel fits in the ranking | Before Severe. If all three routes have a No Travel stretch, nothing is recommended |
| Rounding | Routes are compared on the numbers the page shows: whole miles and average risk to two decimals. No Travel miles round up, so even a short closed stretch closes a route. The page also says how much longer the safer route takes |
| Which wind | Sustained wind sets the risk. Gusts are shown at each checkpoint |
| Which hour of rain and snow | Forecast totals cover the hour that *ends* at their timestamp, so a 14:20 arrival uses the 15:00 value |
| Time zones | Departure is local time at the origin. Each ETA is local time at that checkpoint |
| Start of the 0 to 48 hour slider | The departure time, so the truck marker and the weather match |

## Three routes

Valhalla's truck profile respects height, weight and truck bans, but it often finds only one or two
alternatives. The rest are routed through a major road to the side of the direct line. A route only
counts if at least 15% of it runs on different roads, and any out-and-back driving at the detour
point is cut.

Valhalla's public server refuses trips over 1,500 km. Those use OSRM with car roads, and the app
says so. OSRM also takes over if Valhalla is down.

## Speed

- **Slider:** which grid cells each heatmap pixel blends is worked out once per trip. Each step is
  then one pass over the pixels: about 8 ms in headless Chromium on a laptop,
  with the 3D scene and the wind running.
- **3D scene:** three.js loads after the form is usable, and only draws while it is on screen.
  People who ask for less motion get a still picture.
- **API:** Chicago to Denver took 4.3 s the first time and 0.9 s when repeated on the live app.
  Routes are cached for 6 hours and forecasts for 15 minutes.

## Limits

- ETAs are driving time only. They do not include fuel, rest breaks or traffic.
- Open-Meteo's free plan allows about 600 places a minute. Checkpoints are rounded to a grid of
  about 7 miles (wider on very long trips) to stay under it. If the limit is hit, the app says so
  and the heatmap retries on its own.
- The cache is per server process. A shared cache such as Redis would be the next step.
- Place search covers cities and ZIP codes, not street addresses.
- US, Canada and Mexico only, with departures up to 10 days ahead.

Data: OpenStreetMap, Valhalla (FOSSGIS), OSRM, OpenFreeMap, Mapzen terrain tiles and Open-Meteo.

Built with [Claude Code](https://claude.com/claude-code), an AI coding tool.
