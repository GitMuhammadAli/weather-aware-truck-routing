import { heatColor, severity } from './risk'
import type { HeatCell, HeatLayer, Plan } from './types'

const LOOKUP_SIZE = 500 // colour steps along the 0 to 5 severity scale
const BLEND = 0.45 // blur radius, in grid cells
const PIXELS_PER_CELL = 14
const MAX_PIXELS = 90_000

const mercatorY = (lat: number) => Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360))
const latitude = (y: number) => ((2 * Math.atan(Math.exp(y)) - Math.PI / 2) * 180) / Math.PI

const LOOKUP = new Uint8ClampedArray((LOOKUP_SIZE + 1) * 4)
for (let i = 0; i <= LOOKUP_SIZE; i++) {
  const [r, g, b, a] = heatColor((i / LOOKUP_SIZE) * 5)
  LOOKUP.set([r, g, b, a * 255], i * 4)
}

/**
 * Paints the forecast grid as a smooth image.
 *
 * Which cells each pixel blends, and how much, only depends on the grid. That is
 * computed once here, so drawing a new hour is one cheap pass over the pixels and
 * the slider stays smooth.
 */
export function createHeatField({ heatmap: { step, cells } }: Plan) {
  const lats = cells.map((c) => c[0])
  const lons = cells.map((c) => c[1])
  const west = Math.min(...lons) - step
  const east = Math.max(...lons) + step
  const south = Math.min(...lats) - step
  const north = Math.max(...lats) + step
  const top = mercatorY(north)
  const bottom = mercatorY(south)

  const columns = (east - west) / step
  const rows = (((top - bottom) * 180) / Math.PI) / step
  const scale = Math.min(PIXELS_PER_CELL, Math.sqrt(MAX_PIXELS / (columns * rows)))
  const canvas = document.createElement('canvas')
  canvas.width = Math.ceil(columns * scale)
  canvas.height = Math.ceil(rows * scale)
  const context = canvas.getContext('2d')!
  const image = context.createImageData(canvas.width, canvas.height)

  const cellAt = new Map(
    cells.map(([lat, lon], i) => [`${Math.round(lat / step)}:${Math.round(lon / step)}`, i]),
  )
  // For pixel k (at offset pixel[k] in the image), blend entries start[k] to start[k + 1].
  const pixel: number[] = []
  const start: number[] = [0]
  const source: number[] = []
  const weight: number[] = []
  const cover: number[] = []

  for (let y = 0; y < canvas.height; y++) {
    const row = latitude(top + ((bottom - top) * (y + 0.5)) / canvas.height) / step
    for (let x = 0; x < canvas.width; x++) {
      const column = (west + ((east - west) * (x + 0.5)) / canvas.width) / step
      const first = source.length
      let known = 0
      let possible = 0
      for (let r = Math.round(row) - 1; r <= Math.round(row) + 1; r++) {
        for (let c = Math.round(column) - 1; c <= Math.round(column) + 1; c++) {
          const w = Math.exp(-((r - row) ** 2 + (c - column) ** 2) / (2 * BLEND ** 2))
          possible += w
          const cell = cellAt.get(`${r}:${c}`)
          if (cell === undefined) continue
          known += w
          source.push(cell)
          weight.push(w)
        }
      }
      const share = known / possible
      if (share < 0.02) {
        source.length = weight.length = first
        continue
      }
      for (let i = first; i < weight.length; i++) weight[i] /= known
      pixel.push((y * canvas.width + x) * 4)
      start.push(source.length)
      cover.push(share * share * (3 - 2 * share)) // soft outer edge
    }
  }
  const pixels = Uint32Array.from(pixel)
  const starts = Uint32Array.from(start)
  const sources = Uint16Array.from(source)
  const weights = Float32Array.from(weight)
  const covers = Float32Array.from(cover)
  const levels = new Float32Array(cells.length)

  /** Draws the weather at a (fractional) hour, blended between the two forecast hours around it. */
  function draw(data: HeatCell[], layer: HeatLayer, hour: number, thresholds: Plan['thresholds']) {
    const edges = layer === 'risk' ? [] : thresholds[layer]
    const h = Math.min(Math.floor(hour), data[0][layer].length - 2)
    const t = hour - h
    data.forEach((cell, i) => {
      const values = cell[layer]
      levels[i] = severity(layer, values[h] + (values[h + 1] - values[h]) * t, edges)
    })
    const out = image.data
    for (let k = 0; k < pixels.length; k++) {
      let level = 0
      for (let i = starts[k]; i < starts[k + 1]; i++) level += levels[sources[i]] * weights[i]
      const color = Math.round((level / 5) * LOOKUP_SIZE) * 4
      const at = pixels[k]
      out[at] = LOOKUP[color]
      out[at + 1] = LOOKUP[color + 1]
      out[at + 2] = LOOKUP[color + 2]
      out[at + 3] = LOOKUP[color + 3] * covers[k]
    }
    context.putImageData(image, 0, 0)
  }

  const corners: [[number, number], [number, number], [number, number], [number, number]] = [
    [west, north],
    [east, north],
    [east, south],
    [west, south],
  ]
  return { canvas, corners, draw }
}

export type HeatField = ReturnType<typeof createHeatField>
