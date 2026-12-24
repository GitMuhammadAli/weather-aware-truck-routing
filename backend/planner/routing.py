"""Three distinct route options from public routing APIs.

Valhalla knows truck restrictions (height, weight, truck bans) but refuses trips
over 1,500 km. OSRM handles any length with car roads, so it covers long trips
and Valhalla outages. All options in one plan come from the same provider,
otherwise their travel times could not be compared.
"""

import re
from bisect import bisect_right
from collections import Counter
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from contextlib import suppress
from dataclasses import dataclass
from itertools import accumulate, pairwise
from time import monotonic

from django.core.cache import cache

from .geo import Point, decode_polyline, distance, offset_midpoint
from .http import ProviderError, fetch_json

VALHALLA_URL = "https://valhalla1.openstreetmap.de"
OSRM_URL = "https://router.project-osrm.org"
VALHALLA_MAX_MILES = 930  # 1,500 km, measured in a straight line
ROUTE_COUNT = 3
CACHE_SECONDS = 6 * 3600
INCOMPLETE_CACHE_SECONDS = 60
DETOUR_BUDGET_SECONDS = 15

TRACTOR_TRAILER_EMPTY_LB = 35_000
TONNES_PER_LB = 0.000453592
MILES_PER_METER = 1 / 1609.344

ROUTING_FAILED = (
    "No route could be calculated. Check that both places can be reached by road, "
    "or try again in a minute."
)


@dataclass(frozen=True)
class Route:
    points: list[Point]
    miles: list[float]  # distance from the start at each point
    seconds: list[float]  # drive time from the start at each point
    highways: list[str]  # main highways, in driving order

    @property
    def length(self) -> float:
        return self.miles[-1]

    @property
    def duration(self) -> float:
        return self.seconds[-1]

    def at(self, mile: float) -> tuple[Point, float]:
        """Position and drive time (seconds) at a distance from the start."""
        i = min(max(bisect_right(self.miles, mile), 1), len(self.miles) - 1)
        step = self.miles[i] - self.miles[i - 1]
        share = min(max((mile - self.miles[i - 1]) / step, 0), 1) if step else 0

        def between(a: float, b: float) -> float:
            return a + (b - a) * share

        a, b = self.points[i - 1], self.points[i]
        return (
            (between(a[0], b[0]), between(a[1], b[1])),
            between(self.seconds[i - 1], self.seconds[i]),
        )

    def between(self, start: float, end: float) -> list[Point]:
        """The road geometry between two distances from the start."""
        inner = self.points[bisect_right(self.miles, start) : bisect_right(self.miles, end)]
        return [self.at(start)[0], *inner, self.at(end)[0]]


def build_route(points: list[Point], step_seconds: list[float], names: list[tuple[str, float]]):
    """`step_seconds` has one entry per pair of points, `names` is (road name, miles)."""
    steps = [distance(a, b) for a, b in pairwise(points)]
    return Route(
        points=points,
        miles=list(accumulate(steps, initial=0.0)),
        seconds=list(accumulate(step_seconds, initial=0.0)),
        highways=main_highways(names),
    )


def remove_spur(route: Route, via: int) -> Route:
    """Cut out-and-back driving around a via point (given as an index into `points`).

    A via point can sit on a side road. The route then drives there and returns the
    same way, so the road before and after the via point overlaps. Step outwards
    until the two sides separate and drop everything in between.
    """
    step = 0.1  # miles
    middle = route.miles[via]
    reach = 0.0
    while reach + step < min(middle, route.length - middle):
        before = route.at(middle - reach - step)[0]
        after = route.at(middle + reach + step)[0]
        if distance(before, after) > step:
            break
        reach += step
    if not reach:
        return route
    left, left_seconds = route.at(middle - reach)
    right, right_seconds = route.at(middle + reach)
    head = bisect_right(route.miles, middle - reach)
    tail = bisect_right(route.miles, middle + reach)
    saved = right_seconds - left_seconds
    return Route(
        points=[*route.points[:head], left, right, *route.points[tail:]],
        miles=[
            *route.miles[:head],
            middle - reach,
            middle - reach,
            *(m - 2 * reach for m in route.miles[tail:]),
        ],
        seconds=[
            *route.seconds[:head],
            left_seconds,
            left_seconds,
            *(s - saved for s in route.seconds[tail:]),
        ],
        highways=route.highways,
    )


def main_highways(names: list[tuple[str, float]]) -> list[str]:
    """The three interstates or US highways driven the longest, in driving order."""
    miles_on = Counter()
    for name, miles in names:
        for kind, number in dict.fromkeys(re.findall(r"\b(I|US)[ -]?(\d+)\b", name)):
            miles_on[f"{kind}-{number}"] += miles
    longest = {name for name, _ in miles_on.most_common(3)}
    return [name for name in miles_on if name in longest]


def valhalla_routes(stops: list[Point], load_lb: float) -> list[Route]:
    """Up to three alternatives for a direct trip, or one route through a via point."""
    truck = {
        "weight": round((TRACTOR_TRAILER_EMPTY_LB + load_lb) * TONNES_PER_LB, 1),
        "height": 4.11,
        "width": 2.6,
        "length": 21.5,
    }

    def request(leg: tuple[Point, Point]) -> list[dict]:
        body = {
            "locations": [{"lat": lat, "lon": lon} for lat, lon in leg],
            "costing": "truck",
            "costing_options": {"truck": truck},
            "alternates": ROUTE_COUNT - 1 if len(stops) == 2 else 0,
            "units": "miles",
        }
        data = fetch_json("POST", f"{VALHALLA_URL}/route", ROUTING_FAILED, json=body)
        return [data["trip"], *(a["trip"] for a in data.get("alternates", []))]

    # Via trips are asked leg by leg, so each leg stays under the distance limit.
    with ThreadPoolExecutor(2) as pool:
        answers = list(pool.map(request, pairwise(stops)))
    if len(stops) == 2:
        return [parse_valhalla([trip]) for trip in answers[0]]
    return [parse_valhalla([trips[0] for trips in answers])]


def parse_valhalla(trips: list[dict]) -> Route:
    points, step_seconds, names = [], [], []
    via = None
    for leg in (leg for trip in trips for leg in trip["legs"]):
        shape = decode_polyline(leg["shape"], 6)
        if points:
            via = len(points)
            step_seconds.append(0.0)  # the seam between two legs
        points += shape
        seconds = [0.0] * (len(shape) - 1)
        for maneuver in leg["maneuvers"]:
            first, last = maneuver["begin_shape_index"], maneuver["end_shape_index"]
            steps = [distance(a, b) for a, b in pairwise(shape[first : last + 1])]
            total = sum(steps)
            for i, step in enumerate(steps, first):
                seconds[i] = maneuver["time"] * step / total if total else 0.0
            names.append((" ".join(maneuver.get("street_names", [])), maneuver["length"]))
        step_seconds += seconds
    route = build_route(points, step_seconds, names)
    return remove_spur(route, via) if via else route


def osrm_routes(stops: list[Point], load_lb: float) -> list[Route]:
    """Same contract as `valhalla_routes`. OSRM has no truck profile: load is unused."""
    path = ";".join(f"{lon},{lat}" for lat, lon in stops)
    params = {
        "alternatives": ROUTE_COUNT if len(stops) == 2 else "false",
        "overview": "full",
        "geometries": "polyline6",
        "annotations": "duration",
        "steps": "true",
        "continue_straight": "true",
    }
    url = f"{OSRM_URL}/route/v1/driving/{path}"
    data = fetch_json("GET", url, ROUTING_FAILED, params=params)
    return [parse_osrm(route) for route in data["routes"]]


def parse_osrm(route: dict) -> Route:
    points = decode_polyline(route["geometry"], 6)
    step_seconds = [s for leg in route["legs"] for s in leg["annotation"]["duration"]]
    names = [
        (step.get("ref", ""), step["distance"] * MILES_PER_METER)
        for leg in route["legs"]
        for step in leg["steps"]
    ]
    built = build_route(points, step_seconds, names)
    via = len(route["legs"][0]["annotation"]["duration"])
    return remove_spur(built, via) if len(route["legs"]) > 1 else built


def snap_to_highway(point: Point) -> Point | None:
    """The closest major road, so a via point never sends a truck down a farm track."""
    location = {
        "lat": point[0],
        "lon": point[1],
        "search_filter": {"min_road_class": "trunk"},
    }
    body = {"locations": [location], "costing": "truck"}
    try:
        found = fetch_json("POST", f"{VALHALLA_URL}/locate", ROUTING_FAILED, json=body)
    except ProviderError:
        return None
    edges = found[0].get("edges") or []
    return (edges[0]["correlated_lat"], edges[0]["correlated_lon"]) if edges else None


def is_distinct(candidate: Route, others: list[Route]) -> bool:
    """True if at least 15% of the candidate runs away from each other route."""
    spacing = max(candidate.length / 200, 0.25)
    samples = [candidate.at(i * spacing)[0] for i in range(int(candidate.length / spacing) + 1)]
    for other in others:
        # Compare on a coarse grid with neighbours: fast, and exact enough for "same road".
        size = spacing / 50  # degrees, a bit more than one sample step
        used = {
            (round(p[0] / size) + i, round(p[1] / size) + j)
            for p in (other.at(k * spacing)[0] for k in range(int(other.length / spacing) + 2))
            for i in (-1, 0, 1)
            for j in (-1, 0, 1)
        }
        away = sum((round(p[0] / size), round(p[1] / size)) not in used for p in samples)
        if away < 0.15 * len(samples):
            return False
    return True


def three_routes(provider: Callable, origin: Point, destination: Point, load_lb: float):
    """The provider's own alternatives, topped up with routes through a via point."""
    started = monotonic()
    routes: list[Route] = []
    for route in provider([origin, destination], load_lb):
        if is_distinct(route, routes):
            routes.append(route)

    def detour(fraction: float) -> list[Route]:
        via = snap_to_highway(offset_midpoint(origin, destination, fraction))
        if via is None:
            return []
        try:
            return provider([origin, via, destination], load_lb)
        except ProviderError:
            return []

    for fraction in (0.15, 0.3):
        if len(routes) >= ROUTE_COUNT or monotonic() - started > DETOUR_BUDGET_SECONDS:
            break
        with ThreadPoolExecutor(2) as pool:
            found = [r for batch in pool.map(detour, (fraction, -fraction)) for r in batch]
        for route in sorted(found, key=lambda r: r.duration):
            if len(routes) < ROUTE_COUNT and is_distinct(route, routes):
                routes.append(route)
    return sorted(routes, key=lambda r: r.duration)


def find_routes(origin: Point, destination: Point, load_lb: float) -> tuple[list[Route], bool]:
    """Three routes, fastest first, and whether they respect truck restrictions."""
    key = f"routes:{origin}:{destination}:{load_lb}".replace(" ", "")
    if cached := cache.get(key):
        return cached
    result = None
    if distance(origin, destination) < VALHALLA_MAX_MILES:
        # A failure is already logged, and OSRM takes over below.
        with suppress(ProviderError):
            result = three_routes(valhalla_routes, origin, destination, load_lb), True
    if result is None:
        result = three_routes(osrm_routes, origin, destination, load_lb), False
    if not result[0]:
        raise ProviderError(ROUTING_FAILED)
    # Fewer than three can mean a provider was slow, so try again soon.
    complete = len(result[0]) == ROUTE_COUNT
    cache.set(key, result, CACHE_SECONDS if complete else INCOMPLETE_CACHE_SECONDS)
    return result
