import { useEffect, useRef, useState } from 'react'
import { afterDeparture, dayTime } from '../format'
import { legendGradient, RISKS, UNITS } from '../risk'
import type { HeatLayer, Plan, Route } from '../types'

const HOURS = 48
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

export function ForecastDock(props: Props) {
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

  const now = dayTime(afterDeparture(plan.departure, Math.round(hour)))
  const arrived = hour * 3600 >= route.seconds
  return (
    <section className="dock" aria-label="Weather forecast on the map">
      <div className="dock-top">
        <div className="segmented" role="group" aria-label="Weather shown on the map">
          {LAYERS.map(({ id, name }) => (
            <button key={id} type="button" aria-pressed={layer === id} onClick={() => onLayer(id)}>
              {name}
            </button>
          ))}
        </div>
        <p className="now">
          <strong>{now}</strong>
          <span>
            {delayed
              ? 'Weather service is busy, trying again'
              : !ready
                ? 'Loading the forecast'
                : arrived
                  ? 'truck has arrived'
                  : `${Math.round(hour)} h after departure`}
          </span>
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
            aria-valuetext={`${now}, ${Math.round(hour)} hours after departure`}
            onChange={(event) => {
              setPlaying(false)
              onHour(Number(event.target.value))
            }}
            style={{ '--done': `${(hour / HOURS) * 100}%` } as React.CSSProperties}
          />
          <div className="ticks" aria-hidden="true">
            {[0, 12, 24, 36, 48].map((h) => (
              <span key={h}>{h ? `+${h} h` : 'Departure'}</span>
            ))}
          </div>
        </div>
      </div>
      <Legend layer={layer} edges={layer === 'risk' ? null : plan.thresholds[layer]} />
    </section>
  )
}

function Legend({ layer, edges }: { layer: HeatLayer; edges: number[] | null }) {
  const unit = layer === 'risk' ? '' : UNITS[layer]
  return (
    <div className="legend">
      <div className="ramp" style={{ background: legendGradient }} />
      <div className="levels">
        {RISKS.map(({ name }, i) => (
          <span key={name}>
            <b>{name}</b>
            {edges && <small>{i ? `${edges[i - 1]}+` : `under ${edges[0]} ${unit}`}</small>}
          </span>
        ))}
      </div>
    </div>
  )
}
