import { useEffect, useRef, useState } from 'react'
import type { DriveWorld } from '../driveWorld'
import { dayTime, duration } from '../format'
import { RISKS, routeLetter } from '../risk'
import { checkpointAt, skyAt, skyFor } from '../sky'
import type { Plan } from '../types'
import { Shield } from './Shield'

const SUNRISE = skyFor(3)

/**
 * The recommended drive in 3D: the sky, light and weather the driver meets at the
 * chosen hour. Everything it shows comes from the plan.
 */
export function Scene({ plan, hour }: { plan: Plan | null; hour: number }) {
  const container = useRef<HTMLElement>(null)
  const [world, setWorld] = useState<DriveWorld | null>(null)

  const recommended = plan?.recommended ?? null
  const route = plan ? plan.routes[recommended ?? 0] : null
  const sky = plan && route ? skyAt(plan, route, hour) : SUNRISE
  const here = route && checkpointAt(route, hour)
  const arrived = route !== null && hour * 3600 >= route.seconds
  // Checkpoint weather is for the moment the truck passes, so it says nothing after arrival.
  const { wind, rain, snow } = here && !arrived ? here : { wind: 0, rain: 0, snow: 0 }
  const clouds = Math.min(rain * 4 + snow, 1)

  // Three.js loads after the page is usable. Without WebGL the painted sky stays.
  useEffect(() => {
    let created: DriveWorld | null = null
    let cancelled = false
    import('../driveWorld')
      .then(({ createDriveWorld }) => {
        if (cancelled) return
        created = createDriveWorld(container.current!)
        setWorld(created)
      })
      .catch((reason) => console.info('The 3D scene is not available:', reason))
    return () => {
      cancelled = true
      created?.remove()
      setWorld(null)
    }
  }, [])

  useEffect(() => {
    world?.update({
      sky,
      wind,
      rain,
      snow,
      clouds,
      moving: !arrived && !(plan && recommended === null),
    })
  })

  return (
    <header
      className="scene"
      ref={container}
      style={{ background: `linear-gradient(${sky.zenith}, ${sky.horizon} 75%)` }}
    >
      <i
        className={sky.dark ? 'moon' : 'sun'}
        style={{ top: `${sky.dark ? 14 : Math.max(46 - sky.sun * 1.6, 8)}%`, opacity: 1 - clouds }}
      />
      <i className="clouds" style={{ opacity: clouds * 0.8 }} />
      <div className="headline">
        <h1>Weather-aware truck routing</h1>
        {!route && <h2>Where is the load going?</h2>}
        {route && recommended === null && <h2>Do not travel</h2>}
        {route && recommended !== null && (
          <>
            <h2>
              Take route {routeLetter(recommended)}
              {route.highways.map((name) => (
                <Shield key={name} name={name} />
              ))}
            </h2>
            <p>
              {duration(route.seconds)}, arrives {dayTime(route.arrival)} {route.arrival_zone}
            </p>
          </>
        )}
      </div>
      {here && (
        <p className="scene-weather">
          {arrived
            ? 'Arrived'
            : `Mile ${Math.round(here.mile)}: ${RISKS[here.risk].name} risk, wind ${Math.round(wind)} mph`}
        </p>
      )}
    </header>
  )
}
