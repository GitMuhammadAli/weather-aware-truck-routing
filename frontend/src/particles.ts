import type { Map as MapLibre } from 'maplibre-gl'
import type { HeatCell, HeatLayer, Plan } from './types'

const COUNT = 900
const LIFE = 90 // frames

export type Particles = ReturnType<typeof createParticles>

/**
 * Weather that moves: streaks along the forecast wind, falling rain, drifting snow.
 * Particles live in screen pixels and look up the forecast cell below them.
 */
export function createParticles(map: MapLibre, grid: Plan['heatmap'], data: HeatCell[]) {
  const canvas = document.createElement('canvas')
  canvas.className = 'particles'
  map.getCanvas().after(canvas) // above the map, below the markers
  const context = canvas.getContext('2d')!
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches

  const key = (lat: number, lon: number) =>
    `${Math.round(lat / grid.step)}:${Math.round(lon / grid.step)}`
  const cellAt = new Map(grid.cells.map(([lat, lon], i) => [key(lat, lon), i]))
  let layer: HeatLayer = 'risk'
  let hour = 0
  let width = 0
  let height = 0
  const xs = new Float32Array(COUNT)
  const ys = new Float32Array(COUNT)
  const ages = new Float32Array(COUNT)

  function spawn(i: number) {
    const [lat, lon] = grid.cells[Math.floor(Math.random() * grid.cells.length)]
    const jitter = () => (Math.random() - 0.5) * grid.step
    const { x, y } = map.project([lon + jitter(), lat + jitter()])
    xs[i] = x
    ys[i] = y
    ages[i] = Math.random() * LIFE
  }

  function reset() {
    const ratio = Math.min(devicePixelRatio, 2)
    width = map.getContainer().clientWidth
    height = map.getContainer().clientHeight
    canvas.width = width * ratio
    canvas.height = height * ratio
    context.scale(ratio, ratio)
    for (let i = 0; i < COUNT; i++) spawn(i)
  }

  /** Pixels moved per frame, and how visible the particle is. Null where there is nothing to show. */
  function motion(cell: HeatCell): [dx: number, dy: number, opacity: number] | null {
    const h = Math.min(Math.round(hour), cell.wind.length - 1)
    if (layer === 'rain') {
      return cell.rain[h] > 0.004 ? [-0.6, 5, Math.min(0.35 + cell.rain[h] * 2, 1)] : null
    }
    if (layer === 'snow') {
      return cell.snow[h] > 0.01 ? [0.4, 1.1, Math.min(0.45 + cell.snow[h], 1)] : null
    }
    const from = (cell.direction[h] * Math.PI) / 180
    const speed = 0.25 + cell.wind[h] * 0.06
    return [-Math.sin(from) * speed, Math.cos(from) * speed, Math.min(0.12 + cell.wind[h] / 60, 0.9)]
  }

  let frame = 0
  function step() {
    frame = requestAnimationFrame(step)
    // Fading the last frame instead of clearing it leaves a tail behind each particle.
    context.globalCompositeOperation = 'destination-out'
    context.fillStyle = layer === 'snow' ? 'rgb(0 0 0 / 0.4)' : 'rgb(0 0 0 / 0.12)'
    context.fillRect(0, 0, width, height)
    context.globalCompositeOperation = 'source-over'
    context.strokeStyle = layer === 'rain' ? '#9fd0ff' : '#fff'
    context.lineCap = 'round'
    context.lineWidth = layer === 'snow' ? 2.6 : 1.2
    for (let i = 0; i < COUNT; i++) {
      if (ages[i]++ > LIFE) spawn(i)
      const { lat, lng } = map.unproject([xs[i], ys[i]])
      const index = cellAt.get(key(lat, lng))
      const move = index === undefined ? null : motion(data[index])
      if (!move) {
        ages[i] = LIFE // outside the corridor: start again somewhere useful
        continue
      }
      const [dx, dy, opacity] = move
      context.globalAlpha = opacity * Math.sin((Math.min(ages[i], LIFE) / LIFE) * Math.PI)
      context.beginPath()
      context.moveTo(xs[i], ys[i])
      context.lineTo((xs[i] += dx), (ys[i] += dy))
      context.stroke()
    }
    context.globalAlpha = 1
  }

  reset()
  map.on('move', reset)
  map.on('resize', reset)
  if (!still) step()

  return {
    show(nextLayer: HeatLayer, nextHour: number) {
      if (nextLayer !== layer) context.clearRect(0, 0, width, height)
      layer = nextLayer
      hour = nextHour
    },
    remove() {
      cancelAnimationFrame(frame)
      map.off('move', reset)
      map.off('resize', reset)
      canvas.remove()
    },
  }
}
