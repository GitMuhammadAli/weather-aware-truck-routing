"""Every threshold in the brief, tested on both sides."""

from django.test import SimpleTestCase

from planner.rules import RAIN_IN_HR, SNOW_IN_HR, Risk, assess, precipitation_risk, wind_risk

LOW, MODERATE, HIGH, SEVERE, NO_TRAVEL = Risk


class RulesTest(SimpleTestCase):
    def check(self, function, cases):
        for *args, expected in cases:
            with self.subTest(args=args):
                self.assertEqual(function(*args), expected)

    def test_wind_with_a_light_load(self):
        self.check(
            lambda mph: wind_risk(mph, 10_000),
            [
                (0, LOW),
                (24.9, LOW),
                (25, MODERATE),
                (34.9, MODERATE),
                (35, HIGH),
                (44.9, HIGH),
                (45, SEVERE),
                (54.9, SEVERE),
                (55, NO_TRAVEL),
            ],
        )

    def test_load_rules(self):
        self.check(
            wind_risk,
            [
                (55, 0, NO_TRAVEL),
                (45, 30_000, SEVERE),
                (45, 30_001, NO_TRAVEL),
                (54.9, 30_001, NO_TRAVEL),
                (44.9, 40_000, HIGH),
                (44.9, 40_001, SEVERE),
                (35, 40_001, SEVERE),
                (34.9, 80_000, MODERATE),
            ],
        )

    def test_rain(self):
        self.check(
            lambda rate: precipitation_risk(rate, RAIN_IN_HR),
            [
                (0.09, LOW),
                (0.10, MODERATE),
                (0.24, MODERATE),
                (0.25, HIGH),
                (0.49, HIGH),
                (0.50, SEVERE),
                (1.00, SEVERE),
                (1.01, NO_TRAVEL),
            ],
        )

    def test_snow(self):
        self.check(
            lambda rate: precipitation_risk(rate, SNOW_IN_HR),
            [
                (0.49, LOW),
                (0.5, MODERATE),
                (0.99, MODERATE),
                (1.0, HIGH),
                (1.99, HIGH),
                (2.0, SEVERE),
                (3.0, SEVERE),
                (3.01, NO_TRAVEL),
            ],
        )

    def test_overall_risk_is_the_worst_condition(self):
        self.assertEqual(assess(26, 0.3, 0, 0), (HIGH, "rain"))
        self.assertEqual(assess(36, 0.3, 2.5, 0), (SEVERE, "snow"))
        self.assertEqual(assess(46, 0, 0, 45_000), (NO_TRAVEL, "wind"))
