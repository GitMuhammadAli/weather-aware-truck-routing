import { truckMile } from './geo'
import type { Plan, Route } from './types'

const rad = Math.PI / 180

/** Height of the sun above the horizon in degrees. Good to about half a degree. */
export function sunElevation(time: number, lat: number, lon: number): number {
  const days = time / 86_400_000 - 10_957.5 // since noon on 1 January 2000
  const anomaly = (357.529 + 0.98560028 * days) * rad
  const longitude =
    (280.459 + 0.98564736 * days + 1.915 * Math.sin(anomaly) + 0.02 * Math.sin(2 * anomaly)) * rad
  const tilt = 23.439 * rad
  const declination = Math.asin(Math.sin(tilt) * Math.sin(longitude))
  const ascension = Math.atan2(Math.cos(tilt) * Math.sin(longitude), Math.cos(longitude))
  const siderealDegrees = (18.697374558 + 24.06570982441908 * days) * 15
  const hourAngle = (siderealDegrees + lon) * rad - ascension
  return (
    Math.asin(
      Math.sin(lat * rad) * Math.sin(declination) +
        Math.cos(lat * rad) * Math.cos(declination) * Math.cos(hourAngle),
    ) / rad
  )
}

/** Sun height, then the colour of the sky overhead and at the horizon. */
const SKY: [number, number[], number[]][] = [
  [-14, [10, 18, 44], [27, 42, 84]],
  [-6, [32, 42, 98], [122, 74, 122]],
  [-1, [48, 70, 134], [226, 116, 88]],
  [6, [50, 102, 168], [238, 166, 104]],
  [16, [38, 108, 184], [112, 170, 218]],
]

export interface Sky {
  /** Degrees above the horizon */
  sun: number
  dark: boolean
  zenith: string
  horizon: string
}

export function skyFor(sun: number): Sky {
  const next = SKY.findIndex(([height]) => sun < height)
  const [a, b] = next === -1 ? [SKY.at(-1)!, SKY.at(-1)!] : [SKY[Math.max(next - 1, 0)], SKY[next]]
  const t = a[0] === b[0] ? 0 : (sun - a[0]) / (b[0] - a[0])
  const mix = (from: number[], to: number[]) =>
    `rgb(${from.map((v, i) => Math.round(v + (to[i] - v) * t)).join(', ')})`
  return { sun, dark: sun < 0, zenith: mix(a[1], b[1]), horizon: mix(a[2], b[2]) }
}

/** The checkpoint whose weather the truck is driving through. */
export function checkpointAt(route: Route, hour: number) {
  const mile = truckMile(route, hour * 3600)
  return route.checkpoints.reduce((best, c) =>
    Math.abs(c.mile - mile) < Math.abs(best.mile - mile) ? c : best,
  )
}

/** The sky above the truck, `hour` hours after departure. */
export function skyAt(plan: Plan, route: Route, hour: number): Sky {
  const { lat, lon } = checkpointAt(route, hour)
  return skyFor(sunElevation(Date.parse(plan.departure) + hour * 3_600_000, lat, lon))
}
