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

/** How far the truck has driven, `seconds` after departure. */
export function truckMile({ checkpoints, seconds: total }: Route, seconds: number): number {
  const next = checkpoints.findIndex((c) => c.seconds > seconds)
  if (seconds >= total || next === -1) return checkpoints.at(-1)!.mile
  if (next === 0) return 0
  const [a, b] = [checkpoints[next - 1], checkpoints[next]]
  return a.mile + ((b.mile - a.mile) * (seconds - a.seconds)) / (b.seconds - a.seconds)
}

/** The point on the map at a distance from the start. `paths` holds one stretch per checkpoint. */
export function pointAtMile({ checkpoints }: Route, paths: LonLat[][], mile: number): LonLat {
  // Each checkpoint owns the road up to halfway to its neighbours.
  const startOf = (i: number) => (i ? (checkpoints[i - 1].mile + checkpoints[i].mile) / 2 : 0)
  const index = checkpoints.findLastIndex((_, i) => startOf(i) <= mile)
  return pointAlong(paths[index], Math.min((mile - startOf(index)) / checkpoints[index].stretch, 1))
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
