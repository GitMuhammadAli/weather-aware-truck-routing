import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { fetchHeatmap, fetchPlan } from './api'
import { ForecastDock } from './components/ForecastDock'
import { RouteList } from './components/RouteList'
import { TripForm } from './components/TripForm'
import type { HeatCell, HeatLayer, Plan, Trip } from './types'

const RouteMap = lazy(() => import('./components/RouteMap'))

const HEATMAP_RETRY_MS = 30_000

export interface Focus {
  route: number
  checkpoint: number
}

export default function App() {
  const [trip, setTrip] = useState<Trip | null>(null)
  const [plan, setPlan] = useState<Plan | null>(null)
  const [heat, setHeat] = useState<HeatCell[] | null>(null)
  const [heatDelayed, setHeatDelayed] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [selected, setSelected] = useState(0)
  const [focus, setFocus] = useState<Focus | null>(null)
  const [layer, setLayer] = useState<HeatLayer>('risk')
  const [hour, setHour] = useState(0)
  const request = useRef<AbortController>(null)

  const compare = useCallback(async (next: Trip) => {
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    setTrip(next)
    setLoading(true)
    setError(null)
    try {
      const result = await fetchPlan(next, controller.signal)
      setPlan(result)
      setHeat(null)
      setFocus(null)
      setHour(0)
      setSelected(result.recommended ?? 0)
    } catch (reason) {
      if (controller.signal.aborted) return
      setPlan(null)
      setError(reason instanceof Error ? reason.message : 'Something went wrong. Try again.')
    } finally {
      if (!controller.signal.aborted) setLoading(false)
    }
  }, [])

  // The heatmap loads after the routes, so the driver sees the answer first.
  const loadLb = trip?.loadLb ?? 0
  useEffect(() => {
    if (!plan) return
    const controller = new AbortController()
    let timer = 0
    const load = () =>
      fetchHeatmap(plan, loadLb, controller.signal).then(
        (cells) => {
          setHeat(cells)
          setHeatDelayed(false)
        },
        () => {
          if (controller.signal.aborted) return
          setHeatDelayed(true)
          timer = window.setTimeout(load, HEATMAP_RETRY_MS)
        },
      )
    load()
    return () => {
      controller.abort()
      clearTimeout(timer)
      setHeatDelayed(false)
    }
    // A plan always belongs to one load, so `loadLb` cannot change without a new plan.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plan])

  const selectRoute = useCallback((index: number) => {
    setSelected(index)
    setFocus(null)
  }, [])

  return (
    <div className="app">
      <div className="panel">
        <header className="brand">
          <h1>Weather-aware truck routing</h1>
        </header>
        <TripForm onSubmit={compare} loading={loading} hasPlan={plan !== null} />
        <div className="results" aria-live="polite" aria-busy={loading}>
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          {loading && (
            <div className="working">
              <span className="working-road" />
              Finding three truck routes and checking the weather at each arrival time.
            </div>
          )}
          {plan && trip && !loading && (
            <RouteList
              plan={plan}
              selected={selected}
              onSelect={selectRoute}
              onFocus={setFocus}
            />
          )}
        </div>
      </div>
      <div className="stage">
        <Suspense fallback={<div className="map" />}>
          <RouteMap
            plan={plan}
            heat={heat}
            layer={layer}
            hour={hour}
            selected={selected}
            focus={focus}
            onSelect={selectRoute}
          />
        </Suspense>
        {plan && (
          <ForecastDock
            plan={plan}
            route={plan.routes[selected]}
            ready={heat !== null}
            delayed={heatDelayed}
            layer={layer}
            onLayer={setLayer}
            hour={hour}
            onHour={setHour}
          />
        )}
      </div>
    </div>
  )
}
