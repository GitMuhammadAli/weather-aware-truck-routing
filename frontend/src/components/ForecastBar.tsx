import { useEffect, useMemo, useRef, useState } from 'react'
import { afterDeparture, dayTime, tickLabel } from '../format'
import { truckMile } from '../geo'
import { skyAt } from '../sky'
import { RISKS, UNITS } from '../risk'
import type { HeatLayer, Plan, Route } from '../types'

const HOURS = 48
const TICK_HOURS = 6
const PLAY_HOURS_PER_SECOND = 4
const LAYERS: { id: HeatLayer; name: string }[] = [
  { id: 'risk', name: 'Risk' },
  { id: 'wind', name: 'Wind' },
  { id: 'rain', name: 'Rain' },
  { id: 'snow', name: 'Snow' },
]

interface Props {
  plan: Plan
  route: Route
  ready: boolean
  delayed: boolean
  layer: HeatLayer
  onLayer: (layer: HeatLayer) => void
  hour: number
  onHour: (hour: number) => void
}

export function ForecastBar(props: Props) {
  const { plan, route, ready, delayed, layer, onLayer, hour, onHour } = props
  const [playing, setPlaying] = useState(false)
  const current = useRef(hour)
  useEffect(() => {
    current.current = hour
  }, [hour])

  useEffect(() => {
    if (!playing) return
    let last = performance.now()
    let frame = requestAnimationFrame(function step(now) {
      const next = Math.min(current.current + ((now - last) / 1000) * PLAY_HOURS_PER_SECOND, HOURS)
      last = now
      current.current = next
      onHour(next)
      if (next < HOURS) frame = requestAnimationFrame(step)
      else setPlaying(false)
    })
    return () => cancelAnimationFrame(frame)
  }, [playing, onHour])

  const trip = useMemo(() => tripTrack(route), [route])
  const sky = useMemo(() => skyTrack(plan, route), [plan, route])
  const now = dayTime(afterDeparture(plan.departure, Math.round(hour)))
  const arrived = hour * 3600 >= route.seconds
  const truck = arrived
    ? 'Truck has arrived'
    : `Truck at mile ${Math.round(truckMile(route, hour * 3600))}`
  const status = delayed
    ? 'Weather service is busy, trying again'
    : ready
      ? truck
      : 'Loading the forecast'

  return (
    <section className="forecast" aria-label="Weather forecast on the map">
      <div className="forecast-head">
        <div className="layers" role="group" aria-label="Weather shown on the map">
          {LAYERS.map(({ id, name }) => (
            <button key={id} type="button" aria-pressed={layer === id} onClick={() => onLayer(id)}>
              {name}
            </button>
          ))}
        </div>
        <Legend layer={layer} edges={layer === 'risk' ? null : plan.thresholds[layer]} />
        <p className="now">
          <strong>{now}</strong> {status}
        </p>
      </div>
      <div className="timeline">
        <button
          type="button"
          className="play"
          disabled={!ready}
          aria-label={playing ? 'Pause forecast' : 'Play forecast'}
          onClick={() => {
            if (!playing && hour >= HOURS) {
              current.current = 0
              onHour(0)
            }
            setPlaying(!playing)
          }}
        >
          <svg viewBox="0 0 20 20" aria-hidden="true">
            <path d={playing ? 'M5 3h4v14H5zM11 3h4v14h-4z' : 'M5 3l12 7-12 7z'} />
          </svg>
        </button>
        <div className="slider">
          <input
            type="range"
            min={0}
            max={HOURS}
            step={0.25}
            value={hour}
            aria-label="Hours after departure"
            aria-valuetext={`${now}, ${Math.round(hour)} hours after departure. ${status}`}
            onChange={(event) => {
              setPlaying(false)
              onHour(Number(event.target.value))
            }}
            style={{ '--trip': trip, '--sky': sky } as React.CSSProperties}
          />
          <div className="ticks" aria-hidden="true">
            {Array.from({ length: HOURS / TICK_HOURS + 1 }, (_, i) => (
              <span key={i}>{tickLabel(plan.departure, i * TICK_HOURS)}</span>
            ))}
          </div>
        </div>
      </div>
    </section>
  )
}

/** Daylight along the drive, one colour per hour. */
function skyTrack(plan: Plan, route: Route): string {
  const colors = Array.from({ length: HOURS + 1 }, (_, h) => skyAt(plan, route, h).horizon)
  return `linear-gradient(90deg, ${colors.join(', ')})`
}

/** The chosen route's risk while driving, then nothing after arrival. */
function tripTrack({ checkpoints, seconds }: Route): string {
  const at = (s: number) => `${Math.min((s / 3600 / HOURS) * 100, 100).toFixed(2)}%`
  const stops = checkpoints.map((c, i) => {
    const from = i ? (checkpoints[i - 1].seconds + c.seconds) / 2 : 0
    const to = i < checkpoints.length - 1 ? (c.seconds + checkpoints[i + 1].seconds) / 2 : seconds
    return `${RISKS[c.risk].color} ${at(from)} ${at(to)}`
  })
  return `linear-gradient(90deg, ${stops.join(', ')}, transparent ${at(seconds)})`
}

function Legend({ layer, edges }: { layer: HeatLayer; edges: number[] | null }) {
  const unit = layer === 'risk' ? '' : UNITS[layer]
  return (
    <ul className="legend" aria-label="Map colours">
      {RISKS.map(({ name, color }, i) => (
        <li key={name}>
          <i style={{ background: color }} />
          {name}
          {edges && <span>{i ? `${edges[i - 1]}+` : `<${edges[0]} ${unit}`}</span>}
        </li>
      ))}
    </ul>
  )
}
