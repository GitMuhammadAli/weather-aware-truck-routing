import type { Route } from './types'

export type LonLat = [lon: number, lat: number]

/** Decodes a precision 5 polyline into GeoJSON order. */
export function decodePolyline(text: string): LonLat[] {
  const points: LonLat[] = []
  let index = 0
  let lat = 0
  let lon = 0
  const next = () => {
    let value = 0
    let shift = 0
    let chunk
    do {
      chunk = text.charCodeAt(index++) - 63
      value |= (chunk & 31) << shift
      shift += 5
    } while (chunk >= 32)
    return value & 1 ? ~(value >> 1) : value >> 1
  }
  while (index < text.length) {
    lat += next()
    lon += next()
    points.push([lon / 1e5, lat / 1e5])
  }
  return points
}

/** Flat distance, with longitude shrunk to match latitude. Good enough along one stretch of road. */
export const flatDistance = (a: LonLat, b: LonLat) =>
  Math.hypot((a[0] - b[0]) * Math.cos((a[1] * Math.PI) / 180), a[1] - b[1])

/** Where the truck is, `seconds` after departure. */
export function truckPosition(route: Route, paths: LonLat[][], seconds: number): LonLat {
  const stops = route.checkpoints
  const next = stops.findIndex((c) => c.seconds > seconds)
  if (next === -1) return paths.at(-1)!.at(-1)!
  if (next === 0) return paths[0][0]
  const [a, b] = [stops[next - 1], stops[next]]
  const share = (seconds - a.seconds) / (b.seconds - a.seconds)
  const mile = a.mile + (b.mile - a.mile) * share
  // Each checkpoint owns the road up to halfway to its neighbours.
  const index = share < 0.5 ? next - 1 : next
  const start = index === 0 ? 0 : (stops[index - 1].mile + stops[index].mile) / 2
  return pointAlong(paths[index], Math.min((mile - start) / stops[index].stretch, 1))
}

function pointAlong(path: LonLat[], share: number): LonLat {
  const lengths = path.slice(1).map((p, i) => flatDistance(path[i], p))
  let left = share * lengths.reduce((sum, d) => sum + d, 0)
  for (let i = 0; i < lengths.length; i++) {
    if (left <= lengths[i] && lengths[i] > 0) {
      const t = left / lengths[i]
      const [a, b] = [path[i], path[i + 1]]
      return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]
    }
    left -= lengths[i]
  }
  return path.at(-1)!
}

/** The checkpoint furthest from all other routes: the clearest place for a route label. */
export function labelPosition(routes: Route[], index: number): LonLat {
  const position = (c: { lon: number; lat: number }): LonLat => [c.lon, c.lat]
  const others = routes.filter((_, i) => i !== index).flatMap((r) => r.checkpoints.map(position))
  const own = routes[index].checkpoints.map(position)
  const clearance = own.map((p) => Math.min(...others.map((q) => flatDistance(p, q))))
  return own[clearance.indexOf(Math.max(...clearance))]
}
