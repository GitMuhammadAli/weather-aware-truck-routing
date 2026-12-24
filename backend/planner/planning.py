"""Turns a trip into scored routes, a recommendation and heatmap data."""

from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from datetime import datetime, timedelta
from itertools import pairwise
from math import ceil, hypot
from zoneinfo import ZoneInfo

from . import rules
from .geo import Point, encode_polyline
from .routing import Route, find_routes
from .rules import Risk
from .weather import HOUR, Forecast, fetch_forecasts, timezone_at

MAX_DAYS_AHEAD = 10
HEATMAP_HOURS = 48
# Open-Meteo's free tier counts every place as one call, with 600 calls a minute.
MAX_WEATHER_PLACES = 300
MAX_HEATMAP_CELLS = 100


class TripError(ValueError):
    """The trip itself is not possible. The message is safe to show a user."""


@dataclass(frozen=True)
class Checkpoint:
    mile: float
    start: float  # the stretch of road this checkpoint stands for, in miles
    end: float
    position: Point
    seconds: float  # drive time from the start

    @property
    def stretch(self) -> float:
        return self.end - self.start


@dataclass(frozen=True)
class Score:
    """What the recommendation compares. `rank` is the order given in the brief."""

    no_travel_miles: float
    severe_miles: float
    high_miles: float
    average_risk: float
    seconds: float

    @property
    def rank(self) -> tuple:
        # Rounded to what the page shows, so the choice always matches the visible numbers.
        # No Travel comes first and is rounded up: even a short closed stretch closes the route.
        return (
            ceil(self.no_travel_miles),
            round(self.severe_miles),
            round(self.high_miles),
            round(self.average_risk, 2),
            round(self.seconds / 60),
        )


def place_checkpoints(route: Route, interval: int) -> list[Checkpoint]:
    """A checkpoint every `interval` miles, plus the destination.

    Each one stands for the road halfway to its neighbours, so the stretches add
    up to exactly the length of the route.
    """
    miles = [float(m) for m in range(0, int(route.length) + 1, interval)]
    if route.length - miles[-1] < 1 and len(miles) > 1:
        miles.pop()
    miles.append(route.length)
    edges = [0.0, *((a + b) / 2 for a, b in pairwise(miles)), route.length]
    return [
        Checkpoint(mile, start, end, *route.at(mile))
        for mile, (start, end) in zip(miles, pairwise(edges), strict=True)
    ]


def weather_grid(points: list[Point]) -> float:
    """Grid step in degrees that keeps the number of forecast places affordable.

    0.1 degrees is about 7 miles, finer than most of the weather model. Only very
    long trips sampled every 10 miles need a coarser grid.
    """
    for step in (0.1, 0.2):
        if len({snap(p, step) for p in points}) <= MAX_WEATHER_PLACES:
            return step
    return 0.4


def snap(point: Point, step: float) -> Point:
    return round(round(point[0] / step) * step, 2), round(round(point[1] / step) * step, 2)


def score(levels: list[Risk], checkpoints: list[Checkpoint], seconds: float) -> Score:
    pairs = list(zip(levels, checkpoints, strict=True))

    def miles_at(level: Risk) -> float:
        return sum(c.stretch for risk, c in pairs if risk == level)

    return Score(
        no_travel_miles=miles_at(Risk.NO_TRAVEL),
        severe_miles=miles_at(Risk.SEVERE),
        high_miles=miles_at(Risk.HIGH),
        average_risk=sum(risk * c.stretch for risk, c in pairs) / checkpoints[-1].end,
        seconds=seconds,
    )


def recommend(scores: list[Score]) -> tuple[int | None, str]:
    """Index of the best route (None if every route is closed) and the reason."""
    order = sorted(range(len(scores)), key=lambda i: scores[i].rank)
    best = scores[order[0]]
    if best.rank[0] > 0:
        return None, "Every route has a No Travel stretch at this departure time."
    if len(scores) == 1:
        return order[0], "It is the only route found."
    runner_up = scores[order[1]]
    reasons = (
        f"It avoids {ceil(runner_up.no_travel_miles)} No Travel miles on the next best route.",
        f"Fewest Severe miles: {best.severe_miles:.0f}, next best {runner_up.severe_miles:.0f}.",
        f"Fewest High miles: {best.high_miles:.0f}, next best {runner_up.high_miles:.0f}.",
        f"Lowest average risk: {best.average_risk:.2f}, next best {runner_up.average_risk:.2f}.",
        "Risk is equal to the next best route, and this one is faster.",
        "Risk and travel time are equal to the next best route.",
    )
    differs = [a != b for a, b in zip(best.rank, runner_up.rank, strict=True)]
    return order[0], reasons[differs.index(True) if True in differs else -1]


def plan_trip(
    origin: Point, destination: Point, departure: datetime, load_lb: float, interval: int
) -> dict:
    """`departure` is a naive wall-clock time at the origin."""
    with ThreadPoolExecutor(2) as pool:
        zone = pool.submit(timezone_at, origin)
        found = pool.submit(find_routes, origin, destination, load_lb)
        departs = departure.replace(tzinfo=zone.result())
        check_departure(departs)
        routes, truck_roads = found.result()

    stops = [place_checkpoints(route, interval) for route in routes]
    positions = [c.position for checkpoints in stops for c in checkpoints]
    grid = weather_grid(positions)
    start = departs.timestamp()
    forecasts = fetch_forecasts(
        {snap(p, grid) for p in positions}, start, start + max(r.duration for r in routes)
    )

    scores, payloads = [], []
    for route, checkpoints in zip(routes, stops, strict=True):
        levels, rows = [], []
        for checkpoint in checkpoints:
            forecast = forecasts[snap(checkpoint.position, grid)]
            level, row = describe(checkpoint, forecast, departs, load_lb)
            levels.append(level)
            rows.append(
                row | {"path": encode_polyline(route.between(checkpoint.start, checkpoint.end))}
            )
        result = score(levels, checkpoints, route.duration)
        scores.append(result)
        payloads.append(
            {
                "highways": route.highways,
                "miles": round(route.length, 1),
                "seconds": round(route.duration),
                "arrival": rows[-1]["eta"],
                "arrival_zone": rows[-1]["zone"],
                "no_travel_miles": round(result.no_travel_miles, 1),
                "severe_miles": round(result.severe_miles, 1),
                "high_miles": round(result.high_miles, 1),
                "average_risk": round(result.average_risk, 2),
                "worst": max(levels),
                "checkpoints": rows,
            }
        )

    best, reason = recommend(scores)
    step, cells = corridor(routes)
    return {
        "departure": departs.isoformat(),
        "truck_roads": truck_roads,
        "recommended": best,
        "reason": reason,
        "routes": payloads,
        "heatmap": {"step": step, "cells": cells},
        "thresholds": {
            "wind": rules.WIND_MPH,
            "rain": rules.RAIN_IN_HR,
            "snow": rules.SNOW_IN_HR,
        },
    }


def check_departure(departs: datetime) -> None:
    now = datetime.now(departs.tzinfo)
    if departs < now - timedelta(hours=1):
        raise TripError("The departure time has already passed at the origin.")
    if departs > now + timedelta(days=MAX_DAYS_AHEAD):
        raise TripError(f"Choose a departure within the next {MAX_DAYS_AHEAD} days.")


def describe(checkpoint: Checkpoint, forecast: Forecast, departs: datetime, load_lb: float):
    moment = departs.timestamp() + checkpoint.seconds
    now = forecast.at(moment)
    level, cause = rules.assess(now.wind, now.rain, now.snow, load_lb)
    local = datetime.fromtimestamp(moment, ZoneInfo(forecast.timezone))
    return level, {
        "mile": round(checkpoint.mile, 1),
        "stretch": round(checkpoint.stretch, 1),
        "lat": round(checkpoint.position[0], 5),
        "lon": round(checkpoint.position[1], 5),
        "seconds": round(checkpoint.seconds),
        "eta": local.strftime("%Y-%m-%dT%H:%M"),
        "zone": local.strftime("%Z"),
        "risk": level,
        "cause": cause,
        "wind": round(now.wind, 1),
        "gust": round(now.gust, 1),
        "rain": round(now.rain, 2),
        "snow": round(now.snow, 2),
    }


def corridor(routes: list[Route]) -> tuple[float, list[Point]]:
    """Grid cells around all routes, on the finest grid that stays affordable."""
    for step in (0.1, 0.2, 0.3, 0.5, 0.75, 1.0, 1.5, 2.0, 3.0):
        cells = set()
        for route in routes:
            spacing = step * 25  # miles, about half a cell
            for i in range(int(route.length / spacing) + 2):
                lat, lon = route.at(i * spacing)[0]
                row, column = lat / step, lon / step
                cells |= {
                    (round(r * step, 2), round(c * step, 2))
                    for r in range(round(row) - 1, round(row) + 2)
                    for c in range(round(column) - 1, round(column) + 2)
                    if hypot(r - row, c - column) <= 1.1
                }
        if len(cells) <= MAX_HEATMAP_CELLS:
            break
    return step, sorted(cells)


def heatmap(cells: list[Point], start: datetime, load_lb: float) -> dict:
    """Weather and risk at every cell for each hour from departure to +48 h."""
    check_departure(start)
    first = start.timestamp()
    forecasts = fetch_forecasts(set(cells), first, first + HEATMAP_HOURS * HOUR)
    rows = []
    for cell in cells:
        hours = [forecasts[cell].at(first + h * HOUR) for h in range(HEATMAP_HOURS + 1)]
        rows.append(
            {
                "wind": [round(c.wind, 1) for c in hours],
                "direction": [c.direction for c in hours],
                "rain": [c.rain for c in hours],
                "snow": [c.snow for c in hours],
                "risk": [rules.assess(c.wind, c.rain, c.snow, load_lb)[0] for c in hours],
            }
        )
    return {"cells": rows}
