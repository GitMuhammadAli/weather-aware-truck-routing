import type { Condition, HeatLayer, Risk } from './types'

export const RISKS: { name: string; color: string }[] = [
  { name: 'Low', color: '#1f9d6b' },
  { name: 'Moderate', color: '#f5c93a' },
  { name: 'High', color: '#e8690b' },
  { name: 'Severe', color: '#ad0f35' },
  { name: 'No Travel', color: '#3a1458' },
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
  [0, 31, 157, 107, 0.06],
  [0.9, 31, 157, 107, 0.4],
  [1.3, 245, 201, 58, 0.68],
  [2.4, 232, 105, 11, 0.76],
  [3.4, 173, 15, 53, 0.8],
  [4.4, 58, 20, 88, 0.86],
  [5, 58, 20, 88, 0.9],
]

export function heatColor(position: number): [number, number, number, number] {
  const p = Math.min(Math.max(position, 0), 5)
  const i = Math.max(STOPS.findIndex((stop) => p <= stop[0]), 1)
  const [a, b] = [STOPS[i - 1], STOPS[i]]
  const t = (p - a[0]) / (b[0] - a[0])
  return [1, 2, 3, 4].map((k) => a[k] + (b[k] - a[k]) * t) as [number, number, number, number]
}

export const legendGradient = `linear-gradient(90deg, ${STOPS.map(
  ([at, r, g, b, alpha]) => `rgb(${r} ${g} ${b} / ${alpha}) ${at * 20}%`,
).join(', ')})`
