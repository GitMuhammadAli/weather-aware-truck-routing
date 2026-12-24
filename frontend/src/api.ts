import type { HeatCell, Place, Plan, Trip } from './types'

/** First readable message in a Django REST error body. */
function firstMessage(body: unknown): string | null {
  if (typeof body === 'string') return body
  if (body && typeof body === 'object') {
    for (const value of Object.values(body)) {
      const message = firstMessage(value)
      if (message) return message
    }
  }
  return null
}

async function post<T>(path: string, body: unknown, signal: AbortSignal): Promise<T> {
  const response = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  })
  const data = await response.json().catch(() => null)
  if (!response.ok) {
    throw new Error(firstMessage(data) ?? 'The server did not answer. Try again in a minute.')
  }
  return data as T
}

export function fetchPlan(trip: Trip, signal: AbortSignal): Promise<Plan> {
  const point = ({ lat, lon }: Place) => ({ lat, lon })
  return post(
    '/api/plan',
    {
      origin: point(trip.origin),
      destination: point(trip.destination),
      departure: trip.departure,
      load_lb: trip.loadLb,
      interval: trip.interval,
    },
    signal,
  )
}

export async function fetchHeatmap(plan: Plan, loadLb: number, signal: AbortSignal) {
  const cells = plan.heatmap.cells.map(([lat, lon]) => ({ lat, lon }))
  const body = { cells, start: plan.departure, load_lb: loadLb }
  return (await post<{ cells: HeatCell[] }>('/api/heatmap', body, signal)).cells
}

interface GeocodingResult {
  name: string
  admin1?: string
  country_code?: string
  feature_code?: string
  latitude: number
  longitude: number
}

/** City and ZIP code search. Called from the browser so each user has their own rate limit. */
export async function searchPlaces(query: string, signal: AbortSignal): Promise<Place[]> {
  const params = new URLSearchParams({ name: query, count: '50', language: 'en' })
  const url = `https://geocoding-api.open-meteo.com/v1/search?${params}`
  const response = await fetch(url, { signal }).catch(() => null)
  if (!response?.ok) throw new Error('Place search is not available right now. Try again soon.')
  const { results = [] } = (await response.json()) as { results?: GeocodingResult[] }
  const places = results
    // Towns and cities only (feature codes PPL...), not airports or lakes.
    .filter((r) => ['US', 'CA', 'MX'].includes(r.country_code ?? '') && r.feature_code?.startsWith('PPL'))
    .map((r) => ({
      label: [r.name.replace(' Metropolitan Area', ''), r.admin1].filter(Boolean).join(', '),
      lat: r.latitude,
      lon: r.longitude,
    }))
  return places.filter((p, i) => places.findIndex((q) => q.label === p.label) === i).slice(0, 5)
}
