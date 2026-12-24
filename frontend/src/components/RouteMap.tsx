import {
  Map as MapLibre,
  Marker,
  NavigationControl,
  Popup,
  setWorkerUrl,
  type CanvasSource,
  type ExpressionSpecification,
  type GeoJSONSource,
} from 'maplibre-gl'
import 'maplibre-gl/dist/maplibre-gl.css'
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { Focus } from '../App'
import { dayTime } from '../format'
import { decodePolyline, labelPosition, pointAtMile, truckMile, type LonLat } from '../geo'
import { createHeatField } from '../heatField'
import { createParticles, type Particles } from '../particles'
import { riskName, RISKS, routeLetter } from '../risk'
import { skyAt } from '../sky'
import type { Feature, FeatureCollection } from 'geojson'
import type { Checkpoint, HeatCell, HeatLayer, Plan } from '../types'

setWorkerUrl(workerUrl)

const BASE_STYLE = 'https://tiles.openfreemap.org/styles/fiord'
const NORTH_AMERICA: [LonLat, LonLat] = [
  [-124, 25],
  [-67, 49],
]

const riskColor = [
  'match',
  ['get', 'risk'],
  ...RISKS.flatMap(({ color }, i) => [i, color]),
  RISKS[0].color,
] as unknown as ExpressionSpecification

interface Props {
  plan: Plan | null
  heat: HeatCell[] | null
  layer: HeatLayer
  hour: number
  selected: number
  focus: Focus | null
  onSelect: (route: number) => void
}

const collection = (features: Feature[]): FeatureCollection => ({
  type: 'FeatureCollection',
  features,
})

export default function RouteMap(props: Props) {
  const { plan, heat, layer, hour, selected, focus, onSelect } = props
  const container = useRef<HTMLDivElement>(null)
  const [map, setMap] = useState<MapLibre | null>(null)

  // Decoding the road geometry once per plan keeps the slider cheap.
  const paths = useMemo(
    () => plan?.routes.map((r) => r.checkpoints.map((c) => decodePolyline(c.path))) ?? [],
    [plan],
  )
  const field = useMemo(() => (plan ? createHeatField(plan) : null), [plan])

  // One map for the life of the page.
  useEffect(() => {
    const instance = new MapLibre({
      container: container.current!,
      style: BASE_STYLE,
      bounds: NORTH_AMERICA,
      attributionControl: { compact: true, customAttribution: 'Weather by Open-Meteo.com | Terrain by Mapzen' },
    })
    instance.addControl(new NavigationControl({ showCompass: false }), 'top-right')
    // The base style asks for a town dot that its own icon set does not include.
    instance.setMissingStyleImageResolver((id) => {
      instance.addImage(id, { width: 1, height: 1, data: new Uint8Array(4) })
    })
    instance.dragRotate.disable()
    instance.touchZoomRotate.disableRotation()
    instance.on('load', () => {
      paintBaseMap(instance)
      addRouteLayers(instance)
      // On phones the open credits cover the map. They stay one tap away.
      if (instance.getContainer().clientWidth < 700) {
        const credits = instance.getContainer().querySelector('.maplibregl-compact-show')
        credits?.classList.remove('maplibregl-compact-show')
      }
      setMap(instance)
    })
    return () => {
      setMap(null)
      instance.remove()
    }
  }, [])

  // Clicks on a road pick that route. Checkpoints explain themselves.
  useEffect(() => {
    if (!map || !plan) return
    const popup = new Popup({ closeButton: false, offset: 12, maxWidth: '260px' })
    const pointer = (on: boolean) => () => (map.getCanvas().style.cursor = on ? 'pointer' : '')
    const show = (index: number, checkpoint: number) => {
      const c = plan.routes[index].checkpoints[checkpoint]
      popup.setLngLat([c.lon, c.lat]).setDOMContent(checkpointCard(c)).addTo(map)
    }
    const subscriptions = [
      map.on('click', 'roads-hit', (event) => {
        const route = event.features?.[0].properties.route
        if (route !== undefined) onSelect(route)
      }),
      map.on('mouseenter', 'roads-hit', pointer(true)),
      map.on('mouseleave', 'roads-hit', pointer(false)),
      map.on('mousemove', 'checkpoints-active', (event) => {
        const { route, index } = event.features![0].properties
        show(route, index)
      }),
      map.on('click', 'checkpoints-active', (event) => {
        const { route, index } = event.features![0].properties
        show(route, index)
      }),
      map.on('mouseleave', 'checkpoints-active', () => popup.remove()),
    ]
    if (focus) {
      const c = plan.routes[focus.route].checkpoints[focus.checkpoint]
      map.easeTo({ center: [c.lon, c.lat], zoom: Math.max(map.getZoom(), 7) })
      show(focus.route, focus.checkpoint)
    }
    return () => {
      subscriptions.forEach((s) => s.unsubscribe())
      popup.remove()
    }
  }, [map, plan, focus, onSelect])

  // Roads, checkpoints and the start and end of the trip.
  useEffect(() => {
    if (!map) return
    const routes = plan?.routes ?? []
    ;(map.getSource('roads') as GeoJSONSource).setData(
      collection(
        routes.flatMap((r, route) =>
          r.checkpoints.map((c, i) => ({
            type: 'Feature',
            properties: { route, risk: c.risk },
            geometry: { type: 'LineString', coordinates: paths[route][i] },
          })),
        ),
      ),
    )
    ;(map.getSource('checkpoints') as GeoJSONSource).setData(
      collection(
        routes.flatMap((r, route) =>
          r.checkpoints.map((c, index) => ({
            type: 'Feature',
            properties: { route, index, risk: c.risk },
            geometry: { type: 'Point', coordinates: [c.lon, c.lat] },
          })),
        ),
      ),
    )
    if (!plan) return

    const points = paths.flat(2)
    const lons = points.map((p) => p[0])
    const lats = points.map((p) => p[1])
    map.resize() // the forecast bar has just taken some of the height
    map.fitBounds(
      [
        [min(lons), min(lats)],
        [max(lons), max(lats)],
      ],
      { padding: 45, duration: 900 },
    )
    const ends = [paths[0][0][0], paths[0].at(-1)!.at(-1)!]
    const markers = ends.map((at, i) => addMarker(map, at, `end ${i ? 'finish' : 'start'}`, ''))
    return () => markers.forEach((m) => m.remove())
  }, [map, plan, paths])

  // The selected route is drawn wide and on top.
  useEffect(() => {
    if (!map) return
    const chosen: ExpressionSpecification = ['==', ['get', 'route'], selected]
    for (const id of ['roads-active-glow', 'roads-active-edge', 'roads-active', 'checkpoints-active']) {
      map.setFilter(id, chosen)
    }
    for (const id of ['roads-idle-edge', 'roads-idle', 'checkpoints-idle']) {
      map.setFilter(id, ['!', chosen])
    }
    if (!plan) return
    const labels = plan.routes.map((_, i) => {
      const active = i === selected ? ' active' : ''
      const marker = addMarker(map, labelPosition(plan.routes, i), `tag${active}`, routeLetter(i))
      marker.getElement().addEventListener('click', () => onSelect(i))
      return marker
    })
    return () => labels.forEach((m) => m.remove())
  }, [map, plan, selected, onSelect])

  // Truck position at the chosen hour, facing down the road.
  const truck = useRef<Marker>(null)
  useEffect(() => {
    if (!map || !plan) return
    truck.current = addMarker(map, paths[0][0][0], 'truck', '').setRotationAlignment('map')
    truck.current.getElement().innerHTML = TRUCK_FROM_ABOVE
    return () => {
      truck.current?.remove()
    }
  }, [map, plan, paths])
  useEffect(() => {
    if (map && plan) {
      const route = plan.routes[selected]
      const mile = truckMile(route, hour * 3600)
      const here = pointAtMile(route, paths[selected], mile)
      truck.current?.setLngLat(here).setRotation(heading(route, paths[selected], mile))
      truck.current?.getElement().classList.toggle('lights-on', skyAt(plan, route, hour).dark)
    }
  }, [map, plan, paths, selected, hour])

  // The heatmap image sits under the roads and the place names.
  useEffect(() => {
    if (!map || !field || !heat) return
    map.addSource('heat', {
      type: 'canvas',
      canvas: field.canvas,
      coordinates: field.corners,
      animate: false,
    })
    map.addLayer(
      { id: 'heat', type: 'raster', source: 'heat', paint: { 'raster-fade-duration': 0 } },
      map.getStyle().layers.find((l) => l.type === 'symbol')?.id ?? 'roads-idle-edge',
    )
    return () => {
      map.removeLayer('heat')
      map.removeSource('heat')
    }
  }, [map, field, heat])
  useEffect(() => {
    if (!map || !field || !heat || !plan) return
    field.draw(heat, layer, hour, plan.thresholds)
    // play then pause copies the canvas to the GPU once, without a permanent render loop.
    const source = map.getSource<CanvasSource>('heat')
    source?.play()
    source?.pause()
    map.triggerRepaint()
  }, [map, field, heat, layer, hour, plan])

  // Moving wind, rain or snow on top of the heatmap.
  const particles = useRef<Particles>(null)
  useEffect(() => {
    if (!map || !plan || !heat) return
    const instance = createParticles(map, plan.heatmap, heat)
    particles.current = instance
    return () => {
      particles.current = null
      instance.remove()
    }
  }, [map, plan, heat])
  useEffect(() => particles.current?.show(layer, hour), [map, plan, heat, layer, hour])

  return <div className="map" ref={container} role="region" aria-label="Route map" />
}

// Spreading thousands of coordinates into Math.min can overflow the call stack.
const min = (values: number[]) => values.reduce((a, b) => Math.min(a, b))
const max = (values: number[]) => values.reduce((a, b) => Math.max(a, b))

/** Direction of travel in degrees, measured over the mile ahead (or behind, at the end). */
function heading(route: Plan['routes'][number], paths: LonLat[][], mile: number): number {
  const from = Math.min(mile, route.miles - 1)
  const [a, b] = [from, from + 1].map((m) => pointAtMile(route, paths, Math.max(m, 0)))
  const east = (b[0] - a[0]) * Math.cos((a[1] * Math.PI) / 180)
  return (Math.atan2(east, b[1] - a[1]) * 180) / Math.PI
}

const TRUCK_FROM_ABOVE = `<svg viewBox="0 0 60 120" width="45" height="90" aria-hidden="true">
  <defs><linearGradient id="beam" x1="0" y1="1" x2="0" y2="0">
    <stop offset="0" stop-color="#fff3c4" stop-opacity=".85"/><stop offset="1" stop-color="#fff3c4" stop-opacity="0"/>
  </linearGradient></defs>
  <path class="beam" d="M25 42L8 0h44L35 42z" fill="url(#beam)"/>
  <rect x="21" y="39" width="18" height="12" rx="3" fill="#fff" stroke="#0c1626" stroke-width="2"/>
  <rect x="20" y="53" width="20" height="30" rx="1.5" fill="#fff" stroke="#0c1626" stroke-width="2"/>
  <rect x="24" y="43" width="12" height="4" fill="#0c1626"/>
</svg>`

/** Deep blue land with real relief, so mountain passes are visible before you drive them. */
function paintBaseMap(map: MapLibre) {
  map.setPaintProperty('background', 'background-color', '#16243a')
  for (const { id, type } of map.getStyle().layers) {
    if (type !== 'symbol') continue
    map.setPaintProperty(id, 'text-color', '#c3d1e6')
    map.setPaintProperty(id, 'text-halo-color', '#0e1a2d')
  }
  map.addSource('terrain', {
    type: 'raster-dem',
    tiles: ['https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'],
    encoding: 'terrarium',
    tileSize: 256,
    maxzoom: 11,
  })
  map.addLayer(
    {
      id: 'relief',
      type: 'hillshade',
      source: 'terrain',
      paint: {
        'hillshade-exaggeration': 0.55,
        'hillshade-shadow-color': '#070d18',
        'hillshade-highlight-color': '#5b7fae',
        'hillshade-accent-color': '#0e1a2d',
      },
    },
    map.getStyle().layers.find((l) => l.type === 'line')?.id,
  )
}

function addRouteLayers(map: MapLibre) {
  map.addSource('roads', { type: 'geojson', data: collection([]) })
  map.addSource('checkpoints', { type: 'geojson', data: collection([]) })
  const layout = { 'line-cap': 'round', 'line-join': 'round' } as const
  const line = (id: string, color: string | ExpressionSpecification, width: number, opacity = 1) =>
    map.addLayer({
      id,
      type: 'line',
      source: 'roads',
      layout,
      paint: { 'line-color': color, 'line-width': width, 'line-opacity': opacity },
    })
  const dots = (id: string, radius: number, stroke: number) =>
    map.addLayer({
      id,
      type: 'circle',
      source: 'checkpoints',
      paint: {
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 4, radius * 0.45, 8, radius],
        'circle-color': riskColor,
        'circle-stroke-color': '#0a1322',
        'circle-stroke-width': stroke,
      },
    })
  line('roads-idle-edge', '#0a1322', 7)
  line('roads-idle', riskColor, 3, 0.8)
  dots('checkpoints-idle', 3.5, 1)
  line('roads-active-glow', riskColor, 22, 0.45)
  map.setPaintProperty('roads-active-glow', 'line-blur', 18)
  line('roads-active-edge', '#fff', 8)
  line('roads-active', riskColor, 5)
  dots('checkpoints-active', 6, 1.5)
  line('roads-hit', '#000', 18, 0)
}

function addMarker(map: MapLibre, at: LonLat, className: string, text: string) {
  const element = document.createElement('div')
  element.className = `marker ${className}`
  element.textContent = text
  return new Marker({ element }).setLngLat(at).addTo(map)
}

function checkpointCard(c: Checkpoint): HTMLElement {
  const card = document.createElement('div')
  card.className = 'card'
  const row = (tag: string, text: string) => {
    const element = document.createElement(tag)
    element.textContent = text
    card.append(element)
    return element
  }
  const title = row('strong', c.risk ? `${riskName(c.risk)} risk from ${c.cause}` : 'Low risk')
  title.style.setProperty('--risk', RISKS[c.risk].color)
  row('span', `Mile ${Math.round(c.mile)}, arriving ${dayTime(c.eta)} ${c.zone}`)
  row('span', `Wind ${Math.round(c.wind)} mph, gusts ${Math.round(c.gust)}`)
  row('span', `Rain ${c.rain.toFixed(2)} in/hr, snow ${c.snow.toFixed(1)} in/hr`)
  return card
}
