"""Small geometry helpers. Points are (lat, lon) in degrees, distances in miles."""

from math import asin, cos, radians, sin, sqrt

Point = tuple[float, float]

EARTH_RADIUS_MILES = 3958.8


def distance(a: Point, b: Point) -> float:
    lat_a, lat_b = radians(a[0]), radians(b[0])
    h = sin((lat_b - lat_a) / 2) ** 2 + cos(lat_a) * cos(lat_b) * sin(radians(b[1] - a[1]) / 2) ** 2
    return 2 * EARTH_RADIUS_MILES * asin(sqrt(min(1, h)))


def offset_midpoint(a: Point, b: Point, fraction: float) -> Point:
    """The midpoint of a-b, pushed sideways by `fraction` of the a-b distance."""
    lat, lon = (a[0] + b[0]) / 2, (a[1] + b[1]) / 2
    shrink = cos(radians(lat))
    return (
        lat + fraction * (b[1] - a[1]) * shrink,
        lon - fraction * (b[0] - a[0]) / shrink,
    )


def decode_polyline(text: str, precision: int) -> list[Point]:
    scale = 10**precision
    values, points = [], []
    value = shift = 0
    for char in text:
        chunk = ord(char) - 63
        value |= (chunk & 0x1F) << shift
        shift += 5
        if chunk < 0x20:
            values.append(~(value >> 1) if value & 1 else value >> 1)
            value = shift = 0
    lat = lon = 0
    for d_lat, d_lon in zip(values[::2], values[1::2], strict=True):
        lat += d_lat
        lon += d_lon
        points.append((lat / scale, lon / scale))
    return points


def encode_polyline(points: list[Point], precision: int = 5) -> str:
    scale = 10**precision
    out = []
    previous = (0, 0)
    for point in points:
        current = (round(point[0] * scale), round(point[1] * scale))
        for now, before in zip(current, previous, strict=True):
            delta = now - before
            value = ~(delta << 1) if delta < 0 else delta << 1
            while value >= 0x20:
                out.append(chr((0x20 | (value & 0x1F)) + 63))
                value >>= 5
            out.append(chr(value + 63))
        previous = current
    return "".join(out)
