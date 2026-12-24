const DAY_TIME = new Intl.DateTimeFormat('en-US', {
  weekday: 'short',
  hour: 'numeric',
  minute: '2-digit',
  timeZone: 'UTC',
})

/** "Fri 2:05 PM" from a wall-clock string. The time zone was already applied by the API. */
export const dayTime = (wallClock: string) => DAY_TIME.format(new Date(`${wallClock}Z`)).replace(',', '')

export function duration(seconds: number): string {
  const minutes = Math.round(seconds / 60)
  const hours = Math.floor(minutes / 60)
  return hours ? `${hours} h ${minutes % 60} min` : `${minutes} min`
}

export const miles = (value: number) => `${Math.round(value).toLocaleString('en-US')} mi`

/** Wall-clock string at the origin, some hours after an ISO departure like 2026-12-25T06:00:00-06:00. */
export function afterDeparture(departure: string, hours: number): string {
  const wallClock = Date.parse(`${departure.slice(0, 16)}Z`)
  return new Date(wallClock + hours * 3_600_000).toISOString().slice(0, 16)
}

/** Value for a datetime-local input, `days` from now at the given hour (or the current time). */
export function localInput(days: number, hour?: number): string {
  const date = new Date()
  date.setDate(date.getDate() + days)
  if (hour !== undefined) date.setHours(hour, 0, 0, 0)
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
}

const HOUR = new Intl.DateTimeFormat('en-US', { hour: 'numeric', timeZone: 'UTC' })
const DAY = new Intl.DateTimeFormat('en-US', { weekday: 'short', timeZone: 'UTC' })

/** "Fri 6 AM" for the first tick and on every new day, otherwise just "12 PM". */
export function tickLabel(departure: string, hours: number): string {
  const [now, before] = [hours, hours - 6].map(
    (h) => new Date(`${afterDeparture(departure, Math.max(h, 0))}Z`),
  )
  const newDay = hours === 0 || DAY.format(now) !== DAY.format(before)
  return newDay ? `${DAY.format(now)} ${HOUR.format(now)}` : HOUR.format(now)
}
