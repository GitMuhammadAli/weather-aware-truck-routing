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

interface PhotonFeature {
  geometry: { coordinates: [number, number] }
  properties: Partial<
    Record<'type' | 'name' | 'housenumber' | 'street' | 'city' | 'state' | 'countrycode', string>
  >
}

/** Place search. Called from the browser so each user has their own rate limit. */
export async function searchPlaces(query: string, signal: AbortSignal): Promise<Place[]> {
  const params = new URLSearchParams({
    q: query,
    limit: '8',
    lang: 'en',
    bbox: '-170,14,-52,72',
  })
  const response = await fetch(`https://photon.komoot.io/api/?${params}`, { signal })
  if (!response.ok) throw new Error('Place search is not available right now.')
  const { features } = (await response.json()) as { features: PhotonFeature[] }
  const places = features
    .filter(({ properties }) => ['US', 'CA', 'MX'].includes(properties.countrycode ?? ''))
    // Cities first: "Cheyenne" should not start with a shop in Cheyenne.
    .sort((a, b) => Number(b.properties.type === 'city') - Number(a.properties.type === 'city'))
    .map(({ geometry, properties: p }) => {
      const name = p.name ?? [p.housenumber, p.street].filter(Boolean).join(' ')
      const label = [...new Set([name, p.city, p.state].filter(Boolean))].join(', ')
      return { label, lat: geometry.coordinates[1], lon: geometry.coordinates[0] }
    })
  return places.filter((p, i) => places.findIndex((q) => q.label === p.label) === i).slice(0, 5)
}
