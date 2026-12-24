import { useState, type SubmitEvent } from 'react'
import { localInput } from '../format'
import type { Interval, Place, Trip } from '../types'
import { PlaceInput } from './PlaceInput'

const INTERVALS: Interval[] = [10, 25, 50]

const EXAMPLE: Record<'origin' | 'destination', Place> = {
  origin: { label: 'Chicago, Illinois', lat: 41.87556, lon: -87.62442 },
  destination: { label: 'Denver, Colorado', lat: 39.73924, lon: -104.98486 },
}

interface Props {
  onSubmit: (trip: Trip) => void
  loading: boolean
  hasPlan: boolean
}

export function TripForm({ onSubmit, loading, hasPlan }: Props) {
  const [origin, setOrigin] = useState<Place | null>(EXAMPLE.origin)
  const [destination, setDestination] = useState<Place | null>(EXAMPLE.destination)
  const [departure, setDeparture] = useState(() => localInput(1, 6))
  const [load, setLoad] = useState('42000')
  const [interval, setInterval] = useState<Interval>(25)
  const [message, setMessage] = useState('')

  function submit(chosen: Interval) {
    if (!origin || !destination) {
      setMessage('Choose the origin and destination from the list of matches.')
      return
    }
    setMessage('')
    onSubmit({ origin, destination, departure, loadLb: Number(load), interval: chosen })
  }

  return (
    <form
      className="trip"
      onSubmit={(event: SubmitEvent) => {
        event.preventDefault()
        submit(interval)
      }}
    >
      <PlaceInput label="Origin" value={origin} onChange={setOrigin} />
      <PlaceInput label="Destination" value={destination} onChange={setDestination} />
      <div className="field">
        <label htmlFor="departure">Departure, origin local time</label>
        <input
          id="departure"
          type="datetime-local"
          required
          min={localInput(-1)}
          max={localInput(10)}
          value={departure}
          onChange={(event) => setDeparture(event.target.value)}
        />
      </div>
      <div className="field">
        <label htmlFor="load">Load weight, lb</label>
        <input
          id="load"
          type="number"
          inputMode="numeric"
          required
          min={0}
          max={80000}
          step="any"
          value={load}
          onChange={(event) => setLoad(event.target.value)}
        />
      </div>
      <fieldset className="segmented">
        <legend>Check the weather every</legend>
        {INTERVALS.map((value) => (
          <label key={value}>
            <input
              type="radio"
              name="interval"
              checked={interval === value}
              onChange={() => {
                setInterval(value)
                if (hasPlan) submit(value)
              }}
            />
            <span>{value} mi</span>
          </label>
        ))}
      </fieldset>
      <button className="primary" disabled={loading}>
        {loading ? 'Comparing routes' : 'Compare routes'}
      </button>
      {message && <p className="hint-error">{message}</p>}
    </form>
  )
}
