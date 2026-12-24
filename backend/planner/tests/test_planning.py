from datetime import datetime, timedelta
from unittest.mock import patch
from zoneinfo import ZoneInfo

from django.core.cache import cache
from django.test import SimpleTestCase

from planner import planning, routing
from planner.geo import decode_polyline, encode_polyline
from planner.http import ProviderError
from planner.planning import Score, place_checkpoints, recommend, score
from planner.routing import build_route, is_distinct, main_highways
from planner.rules import Risk
from planner.weather import Forecast, parse_forecast

DENVER = ZoneInfo("America/Denver")


def straight_road(lat=40.0, degrees=2.0, hours=2.0, name="I 80"):
    """An eastbound road with 101 evenly spaced points."""
    points = [(lat, -104 + degrees * i / 100) for i in range(101)]
    return build_route(points, [hours * 36] * 100, [(name, 100)])


def forecast(start, hours, wind=10.0, rain=0.0):
    flat = [0.0] * hours
    return Forecast("America/Denver", start, [wind] * hours, flat, flat, [rain] * hours, flat)


class GeometryTest(SimpleTestCase):
    def test_polyline_round_trip_and_reference_value(self):
        points = [(38.5, -120.2), (40.7, -120.95), (43.252, -126.453)]
        self.assertEqual(encode_polyline(points), "_p~iF~ps|U_ulLnnqC_mqNvxq`@")
        self.assertEqual(decode_polyline("_p~iF~ps|U_ulLnnqC_mqNvxq`@", 5), points)

    def test_position_and_time_along_a_route(self):
        road = straight_road()
        point, seconds = road.at(road.length / 4)
        self.assertAlmostEqual(point[1], -103.5, places=3)
        self.assertAlmostEqual(seconds, 1800, delta=1)
        self.assertEqual(road.at(0), ((40.0, -104.0), 0.0))
        self.assertAlmostEqual(road.at(road.length + 5)[1], road.duration)


class RoutingTest(SimpleTestCase):
    def test_main_highways_keep_driving_order(self):
        names = [("Oak Street", 1), ("I 80", 300), ("US-6 I-76", 90), ("I 80", 100), ("I 25", 9)]
        self.assertEqual(main_highways(names)[0], "I-80")
        self.assertCountEqual(main_highways(names), ["I-80", "I-76", "US-6"])

    def test_a_near_copy_is_not_a_distinct_route(self):
        self.assertFalse(is_distinct(straight_road(lat=40.001), [straight_road()]))
        self.assertTrue(is_distinct(straight_road(lat=40.5), [straight_road()]))

    def test_a_side_trip_to_the_via_point_is_cut(self):
        east = [(40.0, -104 + i / 100) for i in range(101)]
        spur = [(40 + i / 100, -103.0) for i in range(1, 11)]
        rest = [(40.0, -103 + i / 100) for i in range(101)]
        points = [*east, *spur, *spur[-2::-1], *rest]
        route = build_route(points, [60] * (len(points) - 1), [])
        clean = routing.remove_spur(route, via=len(east) + len(spur) - 1)
        self.assertAlmostEqual(clean.length, straight_road().length, delta=0.3)
        self.assertLess(max(lat for lat, _ in clean.points), 40.005)
        self.assertAlmostEqual(clean.duration, 200 * 60, delta=60)
        self.assertEqual(len(clean.points), len(clean.miles))
        self.assertEqual(clean.miles, sorted(clean.miles))

    def test_a_straight_pass_through_the_via_point_is_kept(self):
        road = straight_road()
        self.assertIs(routing.remove_spur(road, via=50), road)

    def test_missing_options_are_filled_with_detours(self):
        def provider(stops, load_lb):
            if len(stops) == 2:
                return [straight_road(hours=2)]
            return [straight_road(lat=stops[1][0], hours=3)]

        with patch.object(routing, "snap_to_highway", side_effect=lambda point: point):
            found = routing.three_routes(provider, (40, -104), (40, -102), 0)
        self.assertEqual([round(r.duration / 3600) for r in found], [2, 3, 3])

    def test_osrm_takes_over_when_valhalla_fails(self):
        cache.clear()
        with (
            patch.object(routing, "valhalla_routes", side_effect=ProviderError("down")),
            patch.object(routing, "osrm_routes", side_effect=lambda *_: [straight_road()]),
            patch.object(routing, "snap_to_highway", return_value=None),
        ):
            routes, truck_roads = routing.find_routes((40, -104), (40, -102), 0)
        self.assertEqual((len(routes), truck_roads), (1, False))


class CheckpointTest(SimpleTestCase):
    def test_spacing_and_stretches(self):
        road = straight_road()  # about 106 miles
        for interval, count in ((10, 12), (25, 6), (50, 4)):
            with self.subTest(interval=interval):
                checkpoints = place_checkpoints(road, interval)
                self.assertEqual(len(checkpoints), count)
                self.assertEqual(checkpoints[1].mile, interval)
                self.assertEqual(checkpoints[-1].mile, road.length)
                self.assertAlmostEqual(sum(c.stretch for c in checkpoints), road.length)

    def test_very_short_trip_has_start_and_end(self):
        checkpoints = place_checkpoints(straight_road(degrees=0.01), 50)
        self.assertEqual([c.mile for c in checkpoints], [0, checkpoints[-1].end])


class WeatherTest(SimpleTestCase):
    def test_lookup_uses_the_arrival_hour(self):
        f = Forecast(
            "UTC", 0, [10, 20, 30], [15, 25, 35], [0, 90, 180], [0.0, 0.1, 0.2], [0.0, 0.0, 1.0]
        )
        now = f.at(1.5 * 3600)
        self.assertEqual((now.wind, now.gust, now.rain, now.snow), (25, 35, 0.2, 1.0))
        with self.assertRaises(ProviderError):
            f.at(2 * 3600)

    def test_showers_count_as_rain_and_gaps_are_refused(self):
        hourly = {
            "time": [0, 3600, 7200],
            "wind_speed_10m": [1, 2, 3],
            "wind_gusts_10m": [1, 2, 3],
            "wind_direction_10m": [0, 90, 180],
            "rain": [0.1, 0.1, 0.1],
            "showers": [0.0, 0.2, 0.0],
            "snowfall": [0, 0, 0],
        }
        parsed = parse_forecast({"timezone": "UTC", "hourly": hourly}, 3600, 7200)
        self.assertEqual((parsed.start, parsed.rain), (3600, [0.3, 0.1]))
        hourly["snowfall"][2] = None
        with self.assertRaises(ProviderError):
            parse_forecast({"timezone": "UTC", "hourly": hourly}, 3600, 7200)


class RecommendationTest(SimpleTestCase):
    def best(self, *rows):
        return recommend([Score(*row) for row in rows])[0]

    def test_order_from_the_brief(self):
        # (no travel miles, severe miles, high miles, average risk, seconds)
        self.assertEqual(self.best((0, 9, 0, 0.1, 100), (0, 5, 80, 2.0, 9000)), 1)
        self.assertEqual(self.best((0, 5, 9, 0.1, 100), (0, 5, 5, 2.0, 9000)), 1)
        self.assertEqual(self.best((0, 5, 5, 1.0, 100), (0, 5, 5, 0.5, 9000)), 1)
        self.assertEqual(self.best((0, 5, 5, 0.5, 9000), (0, 5, 5, 0.5, 100)), 1)

    def test_a_small_risk_difference_still_beats_time(self):
        self.assertEqual(self.best((0, 0, 0, 0.11, 100), (0, 0, 0, 0.05, 9000)), 1)
        self.assertEqual(self.best((0, 0, 0, 0.051, 9000), (0, 0, 0, 0.049, 100)), 1)

    def test_no_travel_loses_to_any_open_route(self):
        self.assertEqual(self.best((1, 0, 0, 0.1, 100), (0, 300, 90, 2.9, 9000)), 1)

    def test_even_a_very_short_no_travel_stretch_closes_a_route(self):
        self.assertEqual(self.best((0.1, 0, 0, 0.1, 100), (0, 300, 90, 2.9, 9000)), 1)
        self.assertIsNone(self.best((0.1, 0, 0, 0.1, 100), (5, 0, 0, 1, 100)))

    def test_nothing_is_recommended_when_every_route_is_closed(self):
        self.assertIsNone(self.best((10, 0, 0, 1, 100), (5, 0, 0, 1, 100)))

    def test_average_risk_is_weighted_by_miles(self):
        checkpoints = place_checkpoints(straight_road(), 50)
        levels = [Risk.LOW, Risk.HIGH, Risk.LOW, Risk.LOW]
        result = score(levels, checkpoints, 7200)
        self.assertAlmostEqual(result.high_miles, 50)
        self.assertAlmostEqual(result.average_risk, 100 / checkpoints[-1].end)


class CorridorTest(SimpleTestCase):
    def test_even_a_coast_to_coast_trip_fits_the_api_limit(self):
        roads = [straight_road(lat=lat, degrees=48) for lat in (34, 38, 42)]
        roads = [build_route([(p[0], p[1] - 18) for p in r.points], [1] * 100, []) for r in roads]
        step, cells = planning.corridor(roads)
        self.assertLessEqual(len(cells), planning.MAX_HEATMAP_CELLS)
        for road in roads:
            for point in road.points:
                nearest = min(max(abs(point[0] - c[0]), abs(point[1] - c[1])) for c in cells)
                self.assertLessEqual(nearest, step)


class PlanApiTest(SimpleTestCase):
    def setUp(self):
        cache.clear()
        self.body = {
            "origin": {"lat": 40, "lon": -104},
            "destination": {"lat": 40, "lon": -102},
            "departure": (datetime.now(DENVER) + timedelta(days=1)).strftime("%Y-%m-%dT%H:%M"),
            "load_lb": 42_000,
            "interval": 50,
        }

    def post(self, **changes):
        return self.client.post("/api/plan", self.body | changes, content_type="application/json")

    def test_a_windy_route_loses_to_a_calm_one(self):
        def fetch(places, start, end):
            # 36 mph on the 40.0 road is Severe with 42,000 lb. The 41.0 road is calm.
            first, hours = int(start // 3600) * 3600, int((end - start) // 3600) + 3
            return {p: forecast(first, hours, wind=36 if p[0] < 40.5 else 10) for p in places}

        roads = [straight_road(hours=2), straight_road(lat=41, hours=3)]
        with (
            patch.object(planning, "timezone_at", return_value=DENVER),
            patch.object(planning, "find_routes", return_value=(roads, True)),
            patch.object(planning, "fetch_forecasts", side_effect=fetch),
        ):
            data = self.post().json()
        self.assertEqual(data["recommended"], 1)
        self.assertIn("Fewest Severe miles: 0, next best 106", data["reason"])
        first = data["routes"][0]["checkpoints"][0]
        self.assertEqual((first["risk"], first["cause"]), (Risk.SEVERE, "wind"))
        self.assertEqual(first["eta"], self.body["departure"])

    def test_bad_input_is_refused(self):
        self.assertEqual(self.post(interval=30).status_code, 400)
        self.assertEqual(self.post(load_lb=-1).status_code, 400)
        self.assertEqual(self.post(departure="2026-02-31T10:00").status_code, 400)
        self.assertEqual(self.post(origin={"lat": 51.5, "lon": 0}).status_code, 400)
        self.assertEqual(self.post(destination=self.body["origin"]).status_code, 400)

    def test_heatmap_refuses_dates_outside_the_forecast(self):
        body = {"cells": [{"lat": 40, "lon": -104}], "load_lb": 0}
        for start in ("2020-01-01T00:00:00Z", "2099-01-01T00:00:00Z"):
            with patch.object(planning, "fetch_forecasts") as fetch:
                response = self.client.post(
                    "/api/heatmap", body | {"start": start}, content_type="application/json"
                )
            self.assertEqual(response.status_code, 400)
            fetch.assert_not_called()

    def test_provider_outage_is_a_clear_502(self):
        with (
            patch.object(planning, "timezone_at", side_effect=ProviderError("Try again.")),
            patch.object(planning, "find_routes", return_value=([], True)),
        ):
            response = self.post()
        self.assertEqual((response.status_code, response.json()["detail"]), (502, "Try again."))
