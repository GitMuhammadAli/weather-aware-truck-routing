export type Risk = 0 | 1 | 2 | 3 | 4

export interface Place {
  label: string
  lat: number
  lon: number
}

export type Interval = 10 | 25 | 50

export interface Trip {
  origin: Place
  destination: Place
  /** Wall-clock time at the origin, YYYY-MM-DDTHH:MM */
  departure: string
  loadLb: number
  interval: Interval
}

export interface Checkpoint {
  mile: number
  stretch: number
  lat: number
  lon: number
  seconds: number
  /** Local time at the checkpoint, YYYY-MM-DDTHH:MM */
  eta: string
  zone: string
  risk: Risk
  cause: 'wind' | 'rain' | 'snow'
  wind: number
  gust: number
  rain: number
  snow: number
  /** Encoded polyline of the road this checkpoint stands for */
  path: string
}

export interface Route {
  highways: string[]
  miles: number
  seconds: number
  arrival: string
  arrival_zone: string
  no_travel_miles: number
  severe_miles: number
  high_miles: number
  average_risk: number
  worst: Risk
  checkpoints: Checkpoint[]
}

export type Condition = 'wind' | 'rain' | 'snow'
export type HeatLayer = 'risk' | Condition

export interface Plan {
  /** ISO time with the origin's UTC offset */
  departure: string
  truck_roads: boolean
  recommended: number | null
  reason: string
  routes: Route[]
  heatmap: { step: number; cells: [lat: number, lon: number][] }
  thresholds: Record<Condition, number[]>
}

/** Per grid cell, one value per hour from departure to +48 h */
export type HeatCell = Record<HeatLayer | 'direction', number[]>
