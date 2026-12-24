import { memo } from 'react'
import type { Focus } from '../App'
import { dayTime, duration, miles } from '../format'
import { RISKS, riskName, routeLetter } from '../risk'
import type { Checkpoint, Plan, Route } from '../types'
import { RiskBadge } from './RiskBadge'
import { Shield } from './Shield'

interface Props {
  plan: Plan
  selected: number
  onSelect: (index: number) => void
  onFocus: (focus: Focus) => void
}

/** Memoised: dragging the forecast slider re-renders the app many times a second. */
export const RouteList = memo(function RouteList({ plan, selected, onSelect, onFocus }: Props) {
  const { routes, recommended, reason } = plan
  const fastest = Math.min(...routes.map((r) => r.seconds))
  // Best first, then the others by travel time as the API sent them.
  const order = routes
    .map((_, i) => i)
    .sort((a, b) => Number(b === recommended) - Number(a === recommended))

  return (
    <>
      {recommended === null && (
        <p className="closed" role="alert">
          <strong>Do not travel.</strong> {reason} Try a later departure or a lighter load.
        </p>
      )}
      {!plan.truck_roads && (
        <p className="note">
          Trips this long use car roads. Check bridge heights and truck limits before you drive.
        </p>
      )}
      {routes.length < 3 && (
        <p className="note">Only {routes.length} different routes exist for this trip.</p>
      )}
      <ol className="routes">
        {order.map((index) => {
          const route = routes[index]
          const best = index === recommended
          const slower = route.seconds - fastest
          return (
            <li
              key={index}
              className={`route${best ? ' best' : ''}${index === selected ? ' selected' : ''}`}
            >
              <button
                className="route-main"
                aria-pressed={index === selected}
                onClick={() => onSelect(index)}
              >
                <span className="route-head">
                  <span className="letter">{routeLetter(index)}</span>
                  {route.highways.map((name) => (
                    <Shield key={name} name={name} />
                  ))}
                  {best && <span className="best-label">Recommended</span>}
                </span>
                <span className="route-time">{duration(route.seconds)}</span>
                <span className="route-facts">
                  <span>{miles(route.miles)}</span>
                  <span>
                    arrives {dayTime(route.arrival)} {route.arrival_zone}
                  </span>
                  <span>{slower < 60 ? 'fastest' : `${duration(slower)} slower`}</span>
                </span>
                <RiskStrip route={route} />
                <RiskSummary route={route} />
                {best && <span className="reason">{reason}</span>}
              </button>
              {index === selected && (
                <CheckpointTable
                  checkpoints={route.checkpoints}
                  onPick={(checkpoint) => onFocus({ route: index, checkpoint })}
                />
              )}
            </li>
          )
        })}
      </ol>
    </>
  )
})

/** The whole trip as one bar: where along the drive the risk sits. */
function RiskStrip({ route }: { route: Route }) {
  return (
    <span className="strip" aria-hidden="true">
      {route.checkpoints.map((c) => (
        <i key={c.mile} style={{ flexGrow: c.stretch, background: RISKS[c.risk].color }} />
      ))}
    </span>
  )
}

function RiskSummary({ route }: { route: Route }) {
  const parts = [
    { risk: 4 as const, value: route.no_travel_miles },
    { risk: 3 as const, value: route.severe_miles },
    { risk: 2 as const, value: route.high_miles },
  ].filter(({ value }) => value > 0)
  return (
    <span className="summary">
      {parts.map(({ risk, value }) => (
        <span className="risk" key={risk}>
          <i style={{ background: RISKS[risk].color }} />
          {miles(value)} {riskName(risk)}
        </span>
      ))}
      {parts.length === 0 && (
        <span className="risk">
          <i style={{ background: RISKS[route.worst].color }} />
          {route.worst === 0 ? 'Low risk all the way' : 'Nothing above Moderate'}
        </span>
      )}
      <span>average risk {route.average_risk.toFixed(2)} of 4</span>
    </span>
  )
}

function CheckpointTable({
  checkpoints,
  onPick,
}: {
  checkpoints: Checkpoint[]
  onPick: (index: number) => void
}) {
  return (
    <details className="checkpoints">
      <summary>{checkpoints.length} weather checkpoints</summary>
      <table>
        <thead>
          <tr>
            <th>Mile</th>
            <th>Local arrival</th>
            <th>Risk</th>
            <th>Wind</th>
            <th>Rain</th>
            <th>Snow</th>
          </tr>
        </thead>
        <tbody>
          {checkpoints.map((c, i) => (
            <tr key={c.mile} onClick={() => onPick(i)}>
              <td>
                <button aria-label={`Show mile ${Math.round(c.mile)} on the map`}>
                  {Math.round(c.mile)}
                </button>
              </td>
              <td>
                {dayTime(c.eta)} {c.zone}
              </td>
              <td>
                <RiskBadge risk={c.risk} />
              </td>
              <td>{Math.round(c.wind)}</td>
              <td>{c.rain.toFixed(2)}</td>
              <td>{c.snow.toFixed(1)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="units">Wind in mph. Rain and snow in inches per hour.</p>
    </details>
  )
}
