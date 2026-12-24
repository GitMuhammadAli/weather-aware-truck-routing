import { memo } from 'react'
import type { Focus } from '../App'
import { dayTime, duration, miles } from '../format'
import { RISKS, routeLetter } from '../risk'
import type { Checkpoint, Plan, Route } from '../types'
import { Shield } from './Shield'
import { TruckSide } from './TruckSide'

interface Props {
  plan: Plan
  selected: number
  onSelect: (index: number) => void
  onFocus: (focus: Focus) => void
}

/** Memoised: dragging the forecast slider re-renders the app many times a second. */
export const RouteList = memo(function RouteList({ plan, selected, onSelect, onFocus }: Props) {
  const { routes, recommended, reason } = plan
  const extra =
    recommended === null
      ? 0
      : routes[recommended].seconds - Math.min(...routes.map((r) => r.seconds))
  const slowest = Math.max(...routes.map((r) => r.seconds))
  const anyClosed = routes.some((r) => r.no_travel_miles > 0)

  return (
    <>
      <p className="reason" role={recommended === null ? 'alert' : undefined}>
        {reason}
        {recommended === null && ' Try a later departure or a lighter load.'}
        {extra >= 60 && ` It takes ${duration(extra)} longer than the fastest route.`}
      </p>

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
                <Lane route={route} slowest={slowest} />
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

/**
 * The drive as a lane of road, coloured by risk. All lanes share one time scale, so
 * the shortest lane is the fastest route and its truck gets there first.
 */
function Lane({ route, slowest }: { route: Route; slowest: number }) {
  const { checkpoints, seconds } = route
  const middle = (i: number) =>
    i < 0 ? 0 : i >= checkpoints.length - 1 ? seconds : (checkpoints[i].seconds + checkpoints[i + 1].seconds) / 2
  return (
    <span className="lane" aria-hidden="true">
      <span
        className="road"
        style={{ width: `${(seconds / slowest) * 100}%`, '--duration': seconds } as React.CSSProperties}
      >
        {checkpoints.map((c, i) => (
          <i
            key={c.mile}
            style={{ flexGrow: middle(i) - middle(i - 1), background: RISKS[c.risk].color }}
          />
        ))}
        <TruckSide />
      </span>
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
