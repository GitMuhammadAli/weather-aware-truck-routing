import type { Condition, HeatLayer, Risk } from './types'

export const RISKS: { name: string; color: string }[] = [
  { name: 'Low', color: '#2bb583' },
  { name: 'Moderate', color: '#ffd447' },
  { name: 'High', color: '#ff8426' },
  { name: 'Severe', color: '#f0325a' },
  { name: 'No Travel', color: '#b26bff' },
]

export const riskName = (risk: Risk) => RISKS[risk].name
export const routeLetter = (index: number) => 'ABC'[index]

export const UNITS: Record<Condition, string> = { wind: 'mph', rain: 'in/hr', snow: 'in/hr' }

/**
 * Puts any value on one 0 to 5 scale where each whole number is a threshold
 * from the brief: 0-1 is Low, 1-2 Moderate, up to 4-5 No Travel. All heatmap
 * layers share this scale, so a colour always means the same level of danger.
 */
export function severity(layer: HeatLayer, value: number, edges: number[]): number {
  if (layer === 'risk') return value + 0.5
  const bounds = [0, ...edges, edges[3] * 1.25]
  const level = bounds.findIndex((_, i) => value < bounds[i + 1])
  if (level === -1) return 5
  return level + (value - bounds[level]) / (bounds[level + 1] - bounds[level])
}

/** Heatmap colours along the 0 to 5 scale: [position, r, g, b, opacity]. */
const STOPS = [
  [0, 43, 181, 131, 0],
  [0.9, 43, 181, 131, 0.26],
  [1.3, 255, 212, 71, 0.6],
  [2.4, 255, 132, 38, 0.72],
  [3.4, 240, 50, 90, 0.8],
  [4.4, 178, 107, 255, 0.86],
  [5, 178, 107, 255, 0.9],
]

export function heatColor(position: number): [number, number, number, number] {
  const p = Math.min(Math.max(position, 0), 5)
  const i = Math.max(STOPS.findIndex((stop) => p <= stop[0]), 1)
  const [a, b] = [STOPS[i - 1], STOPS[i]]
  const t = (p - a[0]) / (b[0] - a[0])
  return [1, 2, 3, 4].map((k) => a[k] + (b[k] - a[k]) * t) as [number, number, number, number]
}
