import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  DirectionalLight,
  Fog,
  Group,
  HemisphereLight,
  InstancedMesh,
  LineBasicMaterial,
  LineSegments,
  MathUtils,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PerspectiveCamera,
  PlaneGeometry,
  Scene,
  SpotLight,
  Vector3,
  WebGLRenderer,
} from 'three'
import type { Sky } from './sky'

export interface Drive {
  sky: Sky
  /** mph */
  wind: number
  /** in/hr */
  rain: number
  snow: number
  /** Cloud cover, 0 to 1 */
  clouds: number
  moving: boolean
}

// The truck stays at the origin and faces +x. The land is one tile, repeated, sliding past it.
const TILE = 200
const ROAD_HALF_WIDTH = 5
const CRUISE = 26 // units per second

export type DriveWorld = ReturnType<typeof createDriveWorld>

export function createDriveWorld(container: HTMLElement) {
  const renderer = new WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'low-power' })
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
  container.append(renderer.domElement)

  const scene = new Scene()
  const fog = new Fog(0xffffff, 45, 190)
  scene.fog = fog
  const camera = new PerspectiveCamera(30, 2, 1, 260)
  camera.position.set(15, 5.2, 27)
  camera.lookAt(-3.5, 5.4, 0)

  const ambient = new HemisphereLight(0xffffff, 0x1b2a3d, 1)
  const sunlight = new DirectionalLight(0xffffff, 2)
  scene.add(ambient, sunlight)

  const land = new Group()
  const tile = createTile()
  const nextTile = tile.clone()
  nextTile.position.x = TILE
  land.add(tile, nextTile)
  scene.add(land)

  const truck = createTruck()
  scene.add(truck.body)

  const weather = {
    rain: createStreaks(700, 0x9fd0ff, 0.6),
    snow: createStreaks(700, 0xffffff, 0.9),
    wind: createStreaks(70, 0xffffff, 0.35),
  }
  scene.add(weather.rain.lines, weather.snow.lines, weather.wind.lines)

  let drive: Drive | null = null
  let speed = 0
  let travelled = 60
  let clock = 0

  function update(next: Drive) {
    const first = drive === null
    drive = next
    const { sun, dark, zenith, horizon } = next.sky
    fog.color.set(horizon).multiplyScalar(dark ? 0.55 : 0.8)
    fog.color.lerp(new Color(dark ? 0x141d2e : 0x6d7c91), next.clouds * 0.8)
    ambient.color.set(zenith).lerp(new Color(0xffffff), 0.45)
    const daylight = MathUtils.smoothstep(sun, -8, 14)
    ambient.intensity = MathUtils.lerp(0.75, 1.7, daylight)
    sunlight.color.set(dark ? 0x9db8ff : 0xffc58a).lerp(new Color(0xfff6e6), daylight)
    sunlight.intensity = MathUtils.lerp(0.7, 2.8, daylight) * (1 - next.clouds * 0.7)
    sunlight.position.set(30, MathUtils.clamp(sun, 9, 50), 24)
    truck.setLights(dark)
    weather.rain.show(next.rain > 0 ? 0.15 + next.rain * 2 : 0)
    weather.snow.show(next.snow > 0 ? 0.15 + next.snow : 0)
    weather.wind.show(MathUtils.smoothstep(next.wind, 10, 45))
    if (first) {
      speed = next.moving ? CRUISE : 0
      renderer.domElement.classList.add('ready')
    }
    if (still) render(0)
  }

  function render(seconds: number) {
    if (!drive) return
    clock += seconds
    speed = MathUtils.damp(speed, drive.moving ? CRUISE : 0, 1.6, seconds)
    travelled += speed * seconds
    land.position.x = -(travelled % TILE) - TILE / 2
    truck.roll((speed * seconds) / 0.55)
    // Road hum, plus the trailer leaning in strong wind.
    truck.body.position.y = Math.sin(clock * 21) * 0.012 * (speed / CRUISE)
    truck.body.rotation.x = Math.sin(clock * 1.7) * Math.min(drive.wind / 45, 1) * 0.028

    const push = -speed - drive.wind * 0.4
    weather.rain.fall(seconds, new Vector3(push * 0.55, -38, 0), 0.03)
    weather.snow.fall(seconds, new Vector3(push * 0.7, -5, Math.sin(clock) * 2), 0.012)
    weather.wind.fall(seconds, new Vector3(push * 1.7, 0, 0), 0.07)
    renderer.render(scene, camera)
  }

  function resize() {
    const { clientWidth, clientHeight } = container
    renderer.setSize(clientWidth, clientHeight)
    camera.aspect = clientWidth / clientHeight
    camera.updateProjectionMatrix()
    render(0)
  }
  const sizes = new ResizeObserver(resize)
  sizes.observe(container)

  // Draw only while the scene is on screen, and hold still for people who ask for less motion.
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches
  let last = 0
  const visibility = new IntersectionObserver(([entry]) => {
    last = 0
    renderer.setAnimationLoop(
      entry.isIntersecting && !still
        ? (now: number) => {
            render(last ? Math.min((now - last) / 1000, 0.1) : 0)
            last = now
          }
        : null,
    )
  })
  visibility.observe(container)

  return {
    update,
    remove() {
      sizes.disconnect()
      visibility.disconnect()
      renderer.setAnimationLoop(null)
      scene.traverse((object) => {
        if (object instanceof Mesh || object instanceof LineSegments) object.geometry.dispose()
      })
      renderer.dispose()
      renderer.domElement.remove()
    },
  }
}

/** Ground height. Built from whole waves per tile, so the tile repeats without a seam. */
function ground(x: number, z: number): number {
  const wave = (count: number, shift: number) =>
    1 - Math.abs(Math.sin((Math.PI * count * x) / TILE + shift))
  if (z > 0) return -MathUtils.smoothstep(z, ROAD_HALF_WIDTH, 16) * 1.6
  const rise = MathUtils.smoothstep(-z, ROAD_HALF_WIDTH + 3, 95)
  const peaks =
    17 * wave(3, z * 0.03) + 10 * wave(7, 1.3 - z * 0.06) + 4 * wave(16, 0.4 + z * 0.17)
  return rise * peaks - 0.05
}

function createTile(): Group {
  const tile = new Group()

  const land = new PlaneGeometry(TILE, 130, 90, 46)
  land.rotateX(-Math.PI / 2)
  land.translate(0, 0, -45)
  const positions = land.attributes.position
  const colors = new Float32Array(positions.count * 3)
  const [grass, rock, snow] = [new Color(0x3d5b46), new Color(0x5d6b82), new Color(0xf2f6ff)]
  const color = new Color()
  for (let i = 0; i < positions.count; i++) {
    const y = ground(positions.getX(i), positions.getZ(i))
    positions.setY(i, y)
    color.copy(grass).lerp(rock, MathUtils.smoothstep(y, 3, 11))
    color.lerp(snow, MathUtils.smoothstep(y, 14, 17)).toArray(colors, i * 3)
  }
  land.setAttribute('color', new BufferAttribute(colors, 3))
  tile.add(new Mesh(land, new MeshStandardMaterial({ vertexColors: true, flatShading: true })))

  const road = new Mesh(
    new BoxGeometry(TILE, 0.1, ROAD_HALF_WIDTH * 2),
    new MeshStandardMaterial({ color: 0x272d38 }),
  )
  tile.add(road)
  const paint = new MeshBasicMaterial({ color: 0xc9d2de })
  for (const z of [-ROAD_HALF_WIDTH + 0.5, ROAD_HALF_WIDTH - 0.5]) {
    const edge = new Mesh(new BoxGeometry(TILE, 0.02, 0.16), paint)
    edge.position.set(0, 0.07, z)
    tile.add(edge)
  }
  const at = new Matrix4()
  const dashes = new InstancedMesh(new BoxGeometry(3.4, 0.02, 0.2), paint, TILE / 8)
  for (let i = 0; i < dashes.count; i++) {
    dashes.setMatrixAt(i, at.makeTranslation(i * 8 - TILE / 2 + 4, 0.07, 2.4))
  }
  tile.add(dashes)

  const pines = new InstancedMesh(
    new ConeGeometry(1, 3.4, 6),
    new MeshStandardMaterial({ color: 0x24493c, flatShading: true }),
    230,
  )
  const size = new Vector3()
  for (let i = 0; i < pines.count; i++) {
    const x = (Math.random() - 0.5) * TILE
    const z = -(ROAD_HALF_WIDTH + 3 + Math.random() ** 1.6 * 48)
    const height = 0.6 + Math.random() * 0.9
    at.makeTranslation(x, ground(x, z) + 1.5 * height, z).scale(size.setScalar(height))
    pines.setMatrixAt(i, at)
  }
  tile.add(pines)
  // Every instance is spread over the tile, so culling by the first one's bounds is wrong.
  dashes.frustumCulled = pines.frustumCulled = false
  return tile
}

function createTruck() {
  const body = new Group()
  const material = (color: number, metalness = 0) =>
    new MeshStandardMaterial({ color, metalness, roughness: 0.5 })
  const white = material(0xf4f7fb)
  const blue = material(0x2c66da)
  const dark = material(0x141b27)
  const chrome = material(0xc4cedb, 0.6)
  const box = (size: [number, number, number], at: [number, number, number], look = white) => {
    const mesh = new Mesh(new BoxGeometry(...size), look)
    mesh.position.set(...at)
    body.add(mesh)
    return mesh
  }

  box([10.4, 3.1, 2.7], [-4, 2.9, 0]) // trailer
  box([10.42, 0.42, 2.72], [-4, 1.75, 0], blue) // stripe
  box([10, 0.3, 1.2], [-3.8, 1.15, 0], dark) // frame
  box([2.4, 3, 2.5], [3, 2.45, 0], blue) // sleeper
  box([1.6, 0.9, 2.3], [2.5, 4.2, 0], blue).rotation.z = -0.22 // roof fairing
  box([1.5, 1.7, 2.3], [4.9, 1.75, 0], blue) // hood
  box([0.12, 1, 2.1], [4.25, 3.15, 0], dark).rotation.z = 0.12 // windshield
  box([1, 0.85, 2.54], [3.4, 3.1, 0], dark) // side windows
  box([0.14, 1.2, 1.5], [5.7, 1.75, 0], chrome) // grille
  box([0.3, 0.4, 2.6], [5.75, 0.8, 0], chrome) // bumper
  box([3.6, 0.5, 2.4], [3.3, 0.95, 0], dark)
  for (const z of [-1.05, 1.05]) {
    const stack = new Mesh(new CylinderGeometry(0.11, 0.11, 3.6, 8), chrome)
    stack.position.set(1.65, 3.4, z)
    body.add(stack)
  }

  const wheels: Mesh[] = []
  const tyre = new CylinderGeometry(0.55, 0.55, 0.42, 14)
  const hub = new BoxGeometry(0.5, 0.46, 0.14)
  tyre.rotateX(Math.PI / 2)
  hub.rotateX(Math.PI / 2)
  for (const x of [-8.2, -6.9, 1.4, 2.7, 4.9]) {
    for (const z of [-1.15, 1.15]) {
      const wheel = new Mesh(tyre, dark)
      wheel.add(new Mesh(hub, chrome)) // makes the rotation visible
      wheel.position.set(x, 0.6, z)
      wheels.push(wheel)
      body.add(wheel)
    }
  }

  const amber = new MeshBasicMaterial({ color: 0xffb03a })
  const markers = [-9, -6.5, -4, -1.5, 1]
  for (const x of markers) box([0.22, 0.12, 0.05], [x, 4.4, 1.37], white).material = white
  const lamps = body.children.slice(-markers.length) as Mesh[]

  const lens = new MeshBasicMaterial({ color: 0xfff3c4 })
  const beamLook = new MeshBasicMaterial({
    color: 0xfff0bd,
    transparent: true,
    opacity: 0.13,
    depthWrite: false,
  })
  const night = new Group()
  for (const z of [-0.9, 0.9]) {
    const lampFace = new Mesh(new BoxGeometry(0.1, 0.28, 0.4), lens)
    lampFace.position.set(5.83, 1.35, z)
    const beam = new Mesh(new ConeGeometry(2, 15, 20, 1, true), beamLook)
    beam.rotation.z = Math.PI / 2 // the tip points back at the lamp
    beam.position.set(13.3, 1.2, z)
    night.add(lampFace, beam)
  }
  const spot = new SpotLight(0xfff0c8, 420, 60, 0.42, 0.7)
  spot.position.set(5.8, 1.8, 0)
  spot.target.position.set(24, 0, 0)
  night.add(spot, spot.target)
  body.add(night)

  return {
    body,
    roll(angle: number) {
      for (const wheel of wheels) wheel.rotation.z -= angle
    },
    setLights(on: boolean) {
      night.visible = on
      for (const lamp of lamps) lamp.material = on ? amber : white
    },
  }
}

/** A box of short lines that move together and wrap around: rain, snow or wind. */
function createStreaks(count: number, color: number, opacity: number) {
  const [width, height, depth] = [60, 24, 26]
  const heads = Array.from(
    { length: count },
    () =>
      new Vector3(
        (Math.random() - 0.5) * width,
        Math.random() * height,
        (Math.random() - 0.6) * depth,
      ),
  )
  const points = new BufferAttribute(new Float32Array(count * 6), 3)
  const geometry = new BufferGeometry().setAttribute('position', points)
  const lines = new LineSegments(
    geometry,
    new LineBasicMaterial({ color, transparent: true, opacity, fog: false }),
  )
  lines.frustumCulled = false
  let shown = 0
  return {
    lines,
    /** How much of it is in the air, 0 to 1. */
    show(amount: number) {
      shown = Math.round(count * MathUtils.clamp(amount, 0, 1))
      lines.visible = shown > 0
      geometry.setDrawRange(0, shown * 2)
    },
    fall(seconds: number, velocity: Vector3, tail: number) {
      for (let i = 0; i < shown; i++) {
        const head = heads[i].addScaledVector(velocity, seconds)
        head.x = MathUtils.euclideanModulo(head.x + width / 2, width) - width / 2
        head.y = MathUtils.euclideanModulo(head.y, height)
        points.setXYZ(i * 2, head.x, head.y, head.z)
        points.setXYZ(
          i * 2 + 1,
          head.x - velocity.x * tail,
          head.y - velocity.y * tail,
          head.z - velocity.z * tail,
        )
      }
      points.needsUpdate = shown > 0
    },
  }
}
