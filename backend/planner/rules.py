"""Risk rules from the brief. The only place where a threshold is written down.

The brief's bands share their edges ("0.10-0.25" then "0.25-0.50"). A value
exactly on a shared edge takes the higher, safer level. "No Travel" is ">1.00"
rain and ">3.0" snow, so exactly 1.00 and 3.0 are still Severe.
"""

from enum import IntEnum


class Risk(IntEnum):
    LOW = 0
    MODERATE = 1
    HIGH = 2
    SEVERE = 3
    NO_TRAVEL = 4


# Lower edge of Moderate, High, Severe and No Travel.
WIND_MPH = (25, 35, 45, 55)
RAIN_IN_HR = (0.10, 0.25, 0.50, 1.00)
SNOW_IN_HR = (0.5, 1.0, 2.0, 3.0)


def wind_risk(mph: float, load_lb: float) -> Risk:
    level = Risk(sum(mph >= edge for edge in WIND_MPH))
    if level == Risk.SEVERE and load_lb > 30_000:
        return Risk.NO_TRAVEL
    if level == Risk.HIGH and load_lb > 40_000:
        return Risk.SEVERE
    return level


def precipitation_risk(rate: float, edges: tuple[float, ...]) -> Risk:
    *inclusive, no_travel_above = edges
    if rate > no_travel_above:
        return Risk.NO_TRAVEL
    return Risk(sum(rate >= edge for edge in inclusive))


def assess(wind_mph: float, rain: float, snow: float, load_lb: float) -> tuple[Risk, str]:
    """Overall risk is the worst single condition. Also returns which one it was."""
    levels = {
        "wind": wind_risk(wind_mph, load_lb),
        "rain": precipitation_risk(rain, RAIN_IN_HR),
        "snow": precipitation_risk(snow, SNOW_IN_HR),
    }
    cause = max(levels, key=levels.get)
    return levels[cause], cause
