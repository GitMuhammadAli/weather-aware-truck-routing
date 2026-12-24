import { memo } from 'react'
import type { Focus } from '../App'
import { dayTime, duration, miles } from '../format'
import { RISKS, routeLetter } from '../risk'
import type { Checkpoint, Plan, Route } from '../types'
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
  const extra = recommended === null ? 0 : routes[recommended].seconds - fastest
  const anyClosed = routes.some((r) => r.no_travel_miles > 0)

  return (
    <>
      {recommended === null ? (
        <div className="verdict closed" role="alert">
          <h2>Do not travel</h2>
          <p>{reason} Try a later departure or a lighter load.</p>
        </div>
      ) : (
        <div className="verdict">
          <h2>Take route {routeLetter(recommended)}</h2>
          <p>
            {reason}
            {extra >= 60 && ` It takes ${duration(extra)} longer than the fastest route.`}
          </p>
        </div>
      )}

      {/* Columns are in the order that decides the recommendation. */}
      <table className="compare">
        <thead>
          <tr>
            <th>Route</th>
            {anyClosed && <th>No Travel</th>}
            <th>Severe</th>
            <th>High</th>
            <th>Avg risk</th>
            <th>Drive time</th>
          </tr>
        </thead>
        {routes.map((route, index) => (
          <tbody
            key={index}
            className={index === selected ? 'route selected' : 'route'}
            onClick={() => onSelect(index)}
          >
            <tr>
              <th scope="row">
                <button aria-pressed={index === selected} aria-label={`Route ${routeLetter(index)}`}>
                  {routeLetter(index)}
                </button>
                {route.highways.map((name) => (
                  <Shield key={name} name={name} />
                ))}
              </th>
              {anyClosed && <td>{miles(route.no_travel_miles)}</td>}
              <td>{miles(route.severe_miles)}</td>
              <td>{miles(route.high_miles)}</td>
              <td>{route.average_risk.toFixed(2)}</td>
              <td className="time">{duration(route.seconds)}</td>
            </tr>
            <tr>
              <td colSpan={anyClosed ? 6 : 5}>
                <RiskStrip route={route} />
                <span className="route-facts">
                  {miles(route.miles)}, arrives {dayTime(route.arrival)} {route.arrival_zone}
                  <span>{RISKS[route.worst].name} at worst</span>
                </span>
              </td>
            </tr>
          </tbody>
        ))}
      </table>

      {!plan.truck_roads && (
        <p className="note">
          Trips this long use car roads. Check bridge heights and truck limits before you drive.
        </p>
      )}
      {routes.length < 3 && (
        <p className="note">Only {routes.length} different routes were found for this trip.</p>
      )}

      <CheckpointTable
        letter={routeLetter(selected)}
        checkpoints={routes[selected].checkpoints}
        onPick={(checkpoint) => onFocus({ route: selected, checkpoint })}
      />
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

interface CheckpointTableProps {
  letter: string
  checkpoints: Checkpoint[]
  onPick: (index: number) => void
}

function CheckpointTable({ letter, checkpoints, onPick }: CheckpointTableProps) {
  return (
    <section className="checkpoints">
      <h3>Weather when you get there, route {letter}</h3>
      <table>
        <thead>
          <tr>
            <th>Mile</th>
            <th>Arrival</th>
            <th>Risk</th>
            <th>
              Wind <small>mph</small>
            </th>
            <th>
              Rain <small>in/hr</small>
            </th>
            <th>
              Snow <small>in/hr</small>
            </th>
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
              <td className="risk">
                <i style={{ background: RISKS[c.risk].color }} />
                {RISKS[c.risk].name}
              </td>
              <td>{Math.round(c.wind)}</td>
              <td>{c.rain.toFixed(2)}</td>
              <td>{c.snow.toFixed(1)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  )
}
