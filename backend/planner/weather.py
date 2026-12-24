"""Hourly forecasts from Open-Meteo, looked up by place and time."""

from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from zoneinfo import ZoneInfo

from django.core.cache import cache

from .geo import Point
from .http import ProviderError, fetch_json

FORECAST_URL = "https://api.open-meteo.com/v1/forecast"
BATCH_SIZE = 150
CACHE_SECONDS = 15 * 60
HOUR = 3600
DAY = 24 * HOUR
WEATHER_FAILED = "The weather service is busy. Please try again in a minute."
OUT_OF_RANGE = "The forecast does not reach that far ahead. Choose an earlier departure."


@dataclass(frozen=True)
class Conditions:
    wind: float  # mph, sustained
    gust: float  # mph
    direction: float  # degrees the wind blows FROM
    rain: float  # in/hr
    snow: float  # in/hr


@dataclass(frozen=True)
class Forecast:
    timezone: str
    start: int  # unix time of the first hour
    wind: list[float]
    gust: list[float]
    direction: list[float]
    rain: list[float]
    snow: list[float]

    def at(self, moment: float) -> Conditions:
        """Conditions at a unix time.

        Wind is an instant value, so it is interpolated between hours. Rain, snow
        and gusts are reported for the hour that ENDS at each timestamp, so 14:20
        belongs to the 15:00 value.
        """
        hour, rest = divmod(moment - self.start, HOUR)
        i = int(hour)
        if i < 0 or i + 1 >= len(self.wind):
            raise ProviderError(OUT_OF_RANGE)
        share = rest / HOUR
        return Conditions(
            wind=self.wind[i] + (self.wind[i + 1] - self.wind[i]) * share,
            gust=self.gust[i + 1],
            direction=self.direction[i],
            rain=self.rain[i + 1],
            snow=self.snow[i + 1],
        )


def timezone_at(point: Point) -> ZoneInfo:
    key = f"timezone:{point[0]:.2f}:{point[1]:.2f}"
    if not (name := cache.get(key)):
        params = {"latitude": point[0], "longitude": point[1], "timezone": "auto"}
        name = fetch_json("GET", FORECAST_URL, WEATHER_FAILED, params=params)["timezone"]
        cache.set(key, name, None)
    return ZoneInfo(name)


def fetch_forecasts(places: set[Point], start: float, end: float) -> dict[Point, Forecast]:
    """Forecasts for every place, covering unix times `start` to `end`."""
    # Whole UTC days: a new departure hour or load then reuses the cached forecast.
    first, last = int(start // DAY) * DAY, (int(end // DAY) + 1) * DAY
    keys = {place: f"forecast:{place[0]}:{place[1]}:{first}:{last}" for place in places}
    cached = cache.get_many(keys.values())
    found = {place: cached[key] for place, key in keys.items() if key in cached}
    missing = sorted(places - found.keys())
    batches = [missing[i : i + BATCH_SIZE] for i in range(0, len(missing), BATCH_SIZE)]
    with ThreadPoolExecutor(4) as pool:
        for batch in pool.map(lambda b: fetch_batch(b, first, last), batches):
            found |= batch
    cache.set_many({keys[place]: found[place] for place in missing}, CACHE_SECONDS)
    return found


def fetch_batch(places: list[Point], first: int, last: int) -> dict[Point, Forecast]:
    # With timezone=auto the window is read as local time at each place. North America
    # is 2.5 to 10 hours behind UTC, so start 11 hours early and trim by unix time below.
    def label(moment: datetime) -> str:
        return moment.strftime("%Y-%m-%dT%H:%M")

    params = {
        "latitude": ",".join(str(lat) for lat, _ in places),
        "longitude": ",".join(str(lon) for _, lon in places),
        "hourly": "wind_speed_10m,wind_gusts_10m,wind_direction_10m,rain,showers,snowfall",
        "wind_speed_unit": "mph",
        "precipitation_unit": "inch",
        "timeformat": "unixtime",
        "timezone": "auto",
        "start_hour": label(datetime.fromtimestamp(first, UTC) - timedelta(hours=11)),
        "end_hour": label(datetime.fromtimestamp(last, UTC)),
    }
    data = fetch_json("GET", FORECAST_URL, WEATHER_FAILED, params=params)
    answers = data if isinstance(data, list) else [data]
    return {
        place: parse_forecast(answer, first, last)
        for place, answer in zip(places, answers, strict=True)
    }


def parse_forecast(answer: dict, first: int, last: int) -> Forecast:
    hourly = answer["hourly"]
    window = [i for i, time in enumerate(hourly["time"]) if first <= time <= last]

    def column(name: str) -> list[float]:
        return [hourly[name][i] for i in window]

    wind, gust, snow = column("wind_speed_10m"), column("wind_gusts_10m"), column("snowfall")
    rain, showers = column("rain"), column("showers")
    direction = column("wind_direction_10m")
    expected_hours = (last - first) // HOUR + 1
    if len(window) != expected_hours or None in (*wind, *gust, *direction, *rain, *showers, *snow):
        raise ProviderError(OUT_OF_RANGE)
    return Forecast(
        timezone=answer["timezone"],
        start=first,
        wind=wind,
        gust=gust,
        direction=direction,
        # Open-Meteo splits liquid rain into large-scale rain and convective showers.
        rain=[round(a + b, 3) for a, b in zip(rain, showers, strict=True)],
        snow=snow,
    )
