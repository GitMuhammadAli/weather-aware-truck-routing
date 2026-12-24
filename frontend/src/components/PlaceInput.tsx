import { useEffect, useId, useState } from 'react'
import { searchPlaces } from '../api'
import type { Place } from '../types'

interface Props {
  label: string
  value: Place | null
  onChange: (place: Place | null) => void
}

export function PlaceInput({ label, value, onChange }: Props) {
  const id = useId()
  const [text, setText] = useState(value?.label ?? '')
  const [options, setOptions] = useState<Place[]>([])
  const [active, setActive] = useState(0)
  const [open, setOpen] = useState(false)
  const [message, setMessage] = useState('')

  // Search only while the text is not a chosen place.
  const query = value ? '' : text.trim()
  useEffect(() => {
    if (query.length < 2) return
    const controller = new AbortController()
    const timer = setTimeout(async () => {
      try {
        const places = await searchPlaces(query, controller.signal)
        setOptions(places)
        setActive(0)
        setOpen(true)
        setMessage(places.length ? '' : 'No place found in the US, Canada or Mexico.')
      } catch (reason) {
        if (!controller.signal.aborted) setMessage((reason as Error).message)
      }
    }, 250)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [query])

  function choose(place: Place) {
    setText(place.label)
    setOpen(false)
    setOptions([])
    onChange(place)
  }

  const showing = open && options.length > 0
  return (
    <div className="field place">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        role="combobox"
        aria-expanded={showing}
        aria-controls={`${id}-list`}
        aria-activedescendant={showing ? `${id}-${active}` : undefined}
        aria-autocomplete="list"
        autoComplete="off"
        placeholder="City or ZIP code"
        required
        value={text}
        onChange={(event) => {
          setText(event.target.value)
          setMessage('')
          onChange(null)
        }}
        onFocus={(event) => event.target.select()}
        onBlur={() => {
          // Leaving the field accepts the best match, like most map apps do.
          if (!value && options[active]) choose(options[active])
          setOpen(false)
        }}
        onKeyDown={(event) => {
          if (!showing) return
          if (event.key === 'ArrowDown') setActive((active + 1) % options.length)
          else if (event.key === 'ArrowUp') setActive((active || options.length) - 1)
          else if (event.key === 'Enter') choose(options[active])
          else if (event.key === 'Escape') setOpen(false)
          else return
          event.preventDefault()
        }}
      />
      <ul id={`${id}-list`} role="listbox" aria-label={`${label} matches`} hidden={!showing}>
        {options.map((place, i) => (
          <li
            key={place.label}
            id={`${id}-${i}`}
            role="option"
            aria-selected={i === active}
            // Keeps focus in the input, so blur does not close the list before the click.
            onMouseDown={(event) => event.preventDefault()}
            onMouseEnter={() => setActive(i)}
            onClick={() => choose(place)}
          >
            {place.label}
          </li>
        ))}
      </ul>
      {message && !value && <p className="hint-error">{message}</p>}
    </div>
  )
}
