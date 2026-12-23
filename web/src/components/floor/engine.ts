// Draws the floor with three.js. React owns the labels; this owns the canvas: it builds the model once a
// layout, moves people and parcels, and renders only while something changes.
import * as THREE from "three"
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js"
import { Crowd, blend, checking, ease, inducting, lookOf, newPose, P, pushing, sorting, stand, turnTo, unloading, walk, type Held, type Look, type Pose } from "./figures"
import { BELT_Y, block, building, CAGE_AT, cageGeometry, CHUTE, parcelGeometry, GAUGE, gaugeGeometry, place, TRACK_Y, truckGeometry, vacantGeometry, type Mat } from "./geometry"
import { CAP, makeLayout, onLoop, ROLES, route, STATIONS, variantFor, type Box, type Hit, type Layout, type Rect, type Role, type Spot, type Station } from "./layout"
import { headsAfter, shown, yardFor, type FloorState, type FloorTruck } from "./model"
import { PALETTE, type Palette, type Theme } from "./palette"
import { Robot } from "./robot"

export type Anchor = { x: number; y: number }
/** Slower than this is not motion any more; this many in a row is the machine, not a moment's work on the page. */
const LATE_MS = 80
const LATE_FRAMES = 12
const SOFTWARE = /swiftshader|llvmpipe|softpipe|software|basic render/i

function rendererName(gl: WebGLRenderingContext | WebGL2RenderingContext): string {
  const info = gl.getExtension("WEBGL_debug_renderer_info")
  return String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER))
}

type Options = { onHover: (h: Hit | null, at: Box | null) => void; onSelect: (h: Hit | null, at: Box | null) => void; onLost: () => void; reduced: boolean }

/** one drawn parcel or cage stands for this many real ones */
const PER_BOX = 250
const PER_CAGE = 4500
const UNLOAD_S = 7.2
const INDUCT_S = 2.7
const SORT_S = 4.2
const LOAD_S = 8.4
const BELT_V = 0.95
const LOOP_V = 1.5
/** from the back wall to the rear of the trucks in the yard */
const YARD = 0.5
const CARRIER = 0.98
/** the most trucks drawn, some of them driving off while others drive in */
const TRUCKS = 72

const hash = (a: number, b = 0) => {
  let h = (a * 374761393 + b * 668265263) | 0
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}
const frac = (v: number) => v - Math.floor(v)

type Figure = {
  id: number
  home: Role
  role: Role
  slot: number
  look: Look
  pose: Pose
  /** the pose it is leaving, while `t` runs from 0 to 1 */
  from: Pose
  t: number
  way: { x: number; z: number }[] | null
  len: number
  gone: number
  speed: number
  active: boolean
  /** where in the cycle of its work it started, once it has walked here */
  shift: number | null
  /** 0 to 1 as someone comes on or goes off shift */
  size: number
  leaving: boolean
}
/** `key` is the truck; `at` the place it stands at. Its rear is at x, z and it drives off towards `yaw`. */
type Vehicle = { key: string; at: string; x: number; z: number; tx: number; yaw: number; station: Station; off: number; to: number; tint: number; fill: number; full: number | null; lit: number; marker: FloorTruck["marker"] }
const LEFT = 0
const RIGHT = Math.PI
const BACK = -Math.PI / 2

/** Soft round-cornered pools of light or shade lying on the floor, all in one draw call. */
class Pools {
  readonly mesh: THREE.InstancedMesh
  private shape: THREE.InstancedBufferAttribute
  private tint: THREE.InstancedBufferAttribute
  private n = 0
  private m = new THREE.Matrix4()
  private q = new THREE.Quaternion()
  constructor(private max: number) {
    const g = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2)
    this.shape = new THREE.InstancedBufferAttribute(new Float32Array(max * 4), 4)
    this.tint = new THREE.InstancedBufferAttribute(new Float32Array(max * 4), 4)
    g.setAttribute("aShape", this.shape)
    g.setAttribute("aTint", this.tint)
    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      vertexShader: `attribute vec4 aShape; attribute vec4 aTint; varying vec2 vP; varying vec4 vS; varying vec4 vT;
        void main(){ vS=aShape; vT=aTint; vP=position.xz*2.0*(aShape.xy+aShape.z); gl_Position=projectionMatrix*modelViewMatrix*instanceMatrix*vec4(position,1.0); }`,
      fragmentShader: `varying vec2 vP; varying vec4 vS; varying vec4 vT;
        void main(){ vec2 q=abs(vP)-vS.xy+vS.w; float d=length(max(q,0.0))+min(max(q.x,q.y),0.0)-vS.w;
        float a=1.0-smoothstep(-vS.z,vS.z,d); gl_FragColor=vec4(vT.rgb,vT.a*a*a*(3.0-2.0*a));
        #include <colorspace_fragment>
        }`,
    })
    this.mesh = new THREE.InstancedMesh(g, mat, max)
    this.mesh.frustumCulled = false
  }
  begin() {
    this.n = 0
  }
  /** half sizes, blur, corner */
  add(x: number, y: number, z: number, hw: number, hd: number, blur: number, corner: number, c: THREE.Color, a: number, yaw = 0) {
    if (this.n >= this.max || a <= 0.001) return
    const i = this.n++
    this.q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw)
    this.mesh.setMatrixAt(i, this.m.compose(new THREE.Vector3(x, y, z), this.q, new THREE.Vector3(2 * (hw + blur), 1, 2 * (hd + blur))))
    this.shape.setXYZW(i, hw, hd, blur, corner)
    this.tint.setXYZW(i, c.r, c.g, c.b, a)
  }
  end() {
    this.mesh.count = this.n
    this.mesh.instanceMatrix.needsUpdate = true
    this.shape.needsUpdate = true
    this.tint.needsUpdate = true
  }
  dispose() {
    this.mesh.geometry.dispose()
    ;(this.mesh.material as THREE.Material).dispose()
    this.mesh.dispose()
  }
}

/** An instanced mesh refilled from scratch. */
class Batch {
  readonly mesh: THREE.InstancedMesh
  private n = 0
  private kept = 0
  private m = new THREE.Matrix4()
  private q = new THREE.Quaternion()
  private e = new THREE.Euler()
  private p = new THREE.Vector3()
  private s = new THREE.Vector3()
  private c = new THREE.Color()
  constructor(geo: THREE.BufferGeometry, mat: THREE.Material, private max: number, cast = false) {
    this.mesh = new THREE.InstancedMesh(geo, mat, max)
    this.mesh.setColorAt(0, this.c.set("#ffffff"))
    this.mesh.frustumCulled = false
    this.mesh.castShadow = cast
    this.mesh.receiveShadow = true
  }
  begin() {
    this.n = 0
  }
  /** Keeps what is in it now; `rewind` drops only what came after. */
  keep() {
    this.kept = this.n
  }
  rewind() {
    this.n = this.kept
  }
  get still() {
    return this.kept
  }
  add(x: number, y: number, z: number, yaw: number, sx: number, sy: number, sz: number, color: THREE.ColorRepresentation, fade?: THREE.Color, dim = 0, tilt = 0) {
    if (this.n >= this.max) return
    const i = this.n++
    this.q.setFromEuler(this.e.set(tilt, yaw, 0, "YXZ"))
    this.mesh.setMatrixAt(i, this.m.compose(this.p.set(x, y, z), this.q, this.s.set(sx, sy, sz)))
    this.c.set(color)
    if (fade && dim > 0) this.c.lerp(fade, dim)
    this.mesh.setColorAt(i, this.c)
  }
  end() {
    this.mesh.count = this.n
    this.mesh.visible = this.n > 0
    this.mesh.instanceMatrix.needsUpdate = true
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true
  }
}

export class FloorEngine {
  private gl: THREE.WebGLRenderer
  private scene = new THREE.Scene()
  private cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 200)
  private hemi = new THREE.HemisphereLight()
  private sun = new THREE.DirectionalLight()
  private rim = new THREE.DirectionalLight()
  private c: Palette = PALETTE.dark
  private layout: Layout = makeLayout("normal")
  private built = false
  private model = new THREE.Group()
  private mats = new Map<string, THREE.MeshStandardMaterial>()
  private inst: THREE.MeshStandardMaterial
  private tinted: THREE.MeshStandardMaterial
  private flat: THREE.MeshBasicMaterial
  private lampMat: THREE.MeshBasicMaterial
  private gaugeMat: THREE.MeshBasicMaterial
  private shade = new Pools(260)
  private glow = new Pools(12)
  private crowd: Crowd
  private robot: Robot
  private env: THREE.WebGLRenderTarget
  private paint: THREE.MeshStandardMaterial
  private piles: Batch
  private moving: Batch
  private cages: Batch
  private loads: Batch
  private carriers: Batch
  private truckBox: Batch
  private truckCab: Batch
  private truckDark: Batch
  private truckLamp: Batch
  private vacant: Batch
  private pins: Batch
  private gauges: Batch
  private lampBulb: THREE.Mesh
  private mast: THREE.Mesh

  private state: FloorState | null = null
  private figures: Figure[] = []
  private nextId = 1
  private vehicles: Vehicle[] = []
  /** the empty places and cages as drawn, so they can be pointed at */
  private gaps: { x: number; z: number; role: Role }[] = []
  private stagedCages = 0
  private playing = false
  private onScreen = true
  private focus: Station | null = null
  private lit: string | null = null
  private over = ""
  private dim: Record<Station, number> = { unload: 0, induct: 0, sorter: 0, manual_sort: 0, load: 0 }
  private lift: Record<Station, number> = { unload: 0, induct: 0, sorter: 0, manual_sort: 0, load: 0 }
  private stuckGlow: Record<Station, number> = { unload: 0, induct: 0, sorter: 0, manual_sort: 0, load: 0 }
  // two clocks: the docks keep working while the sorter and its belts stand still
  private dockT = 40
  private lineT = 40
  private lineV = 0
  private w = 0
  private h = 0
  private inset = { top: 0, bottom: 0 }
  private raf = 0
  private last = 0
  private cost = 0
  /** frames in a row that came late, and what has been given up for speed: 1 the double resolution, 2 the motion */
  private late = 0
  private saving = 0
  private rest?: ReturnType<typeof setTimeout>
  private restFor = 10_000
  private stale = true
  private dead = false
  private fade = new THREE.Color()
  private held: Held = { x: 0, y: 0, z: 0, yaw: 0, on: 0 }
  private tmp = newPose()
  private mouse: { clientX: number; clientY: number } | null = null
  private driving = false
  private down: { x: number; y: number } | null = null

  constructor(private canvas: HTMLCanvasElement, private opt: Options) {
    this.gl = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: "low-power" })
    this.gl.setPixelRatio(this.sharpness())
    this.gl.setClearColor(0x000000, 0)
    // drawn by the processor, with no graphics card: a still picture that follows the numbers, and the page stays quick
    if (SOFTWARE.test(rendererName(this.gl.getContext()))) this.save(2)
    this.gl.shadowMap.enabled = true
    this.gl.shadowMap.type = THREE.PCFShadowMap
    this.gl.shadowMap.autoUpdate = false
    this.gl.info.autoReset = false

    this.inst = new THREE.MeshStandardMaterial({ roughness: 0.78, metalness: 0 })
    this.tinted = new THREE.MeshStandardMaterial({ roughness: 0.9, metalness: 0, vertexColors: true })
    this.flat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.85, depthWrite: false })
    this.lampMat = new THREE.MeshBasicMaterial()
    this.gaugeMat = new THREE.MeshBasicMaterial()

    // something for the glossy surfaces to reflect
    const pmrem = new THREE.PMREMGenerator(this.gl)
    const room = new RoomEnvironment()
    this.env = pmrem.fromScene(room, 0.04)
    room.dispose()
    pmrem.dispose()
    this.paint = new THREE.MeshStandardMaterial({ roughness: 0.42, metalness: 0, envMap: this.env.texture, envMapIntensity: 0.35 })
    this.robot = new Robot(this.env.texture)

    this.crowd = new Crowd(4 * CAP + 6, this.inst)
    const parcel = parcelGeometry()
    this.piles = new Batch(parcel, this.tinted, 420, true)
    this.moving = new Batch(parcel, this.tinted, 220)
    const cage = cageGeometry()
    this.cages = new Batch(cage.frame, this.inst, 80, true)
    this.loads = new Batch(cage.load, this.tinted, 80, true)
    this.carriers = new Batch(place(block(0.84, 0.08, 0.8, 0.03), 0, -0.035, 0), this.inst, 64)
    const truck = truckGeometry()
    this.truckBox = new Batch(truck.box, this.paint, TRUCKS, true)
    this.truckCab = new Batch(truck.cab, this.paint, TRUCKS, true)
    this.truckDark = new Batch(truck.dark, this.inst, TRUCKS, true)
    this.truckLamp = new Batch(truck.lamp, this.inst, TRUCKS)
    this.gauges = new Batch(gaugeGeometry(), this.gaugeMat, 2 * TRUCKS)
    this.vacant = new Batch(vacantGeometry(), this.flat, 40)
    this.pins = new Batch(new THREE.OctahedronGeometry(0.17, 0), new THREE.MeshBasicMaterial(), 12)
    this.mast = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.06, 1.7, 10), this.inst)
    this.lampBulb = new THREE.Mesh(new THREE.CapsuleGeometry(0.12, 0.12, 4, 12), this.lampMat)

    this.shade.mesh.renderOrder = 2
    this.glow.mesh.renderOrder = 1
    this.vacant.mesh.renderOrder = 3
    this.sun.castShadow = true
    this.sun.shadow.mapSize.set(2048, 2048)
    this.sun.shadow.radius = 3.2
    this.sun.shadow.intensity = 0.7
    this.sun.shadow.bias = -0.0006
    this.sun.shadow.normalBias = 0.03
    this.scene.add(this.hemi, this.sun, this.sun.target, this.rim, this.model, this.glow.mesh, this.shade.mesh, this.mast, this.lampBulb, this.robot.group)
    for (const b of this.batches()) this.scene.add(b.mesh)
    for (const m of Object.values(this.crowd.meshes)) this.scene.add(m)

    canvas.addEventListener("webglcontextlost", this.lost)
    canvas.addEventListener("pointermove", this.move)
    canvas.addEventListener("pointerleave", this.leave)
    canvas.addEventListener("pointerdown", this.press)
    canvas.addEventListener("click", this.click)
  }

  private batches() {
    return [this.piles, this.moving, this.cages, this.loads, this.carriers, this.truckBox, this.truckCab, this.truckDark, this.truckLamp, this.vacant, this.pins, this.gauges]
  }

  // --- what React tells it ---------------------------------------------------------------------------

  setSize(w: number, h: number, inset: { top: number; bottom: number }) {
    if (!w || !h) return
    if (w === this.w && h === this.h && inset.top === this.inset.top && inset.bottom === this.inset.bottom) return
    this.w = w
    this.h = h
    this.inset = inset
    this.gl.setPixelRatio(this.sharpness())
    this.gl.setSize(w, h, false)
    const v = variantFor(w, h)
    if (!this.built || v !== this.layout.variant) {
      this.layout = makeLayout(v)
      this.build()
      if (this.state) this.place(true)
    }
    this.fit()
    this.wake()
  }

  setTheme(t: Theme) {
    this.c = PALETTE[t]
    const { c } = this
    for (const [k, m] of Array.from(this.mats)) m.color.set(c.mats[k.split("|")[1] as Mat])
    this.fade.set(c.mats.zone)
    this.hemi.color.set(c.sky)
    this.hemi.groundColor.set(c.ground)
    this.hemi.intensity = c.ambient
    this.sun.intensity = c.key
    this.rim.intensity = c.fill
    this.flat.color.set("#ffffff")
    for (const f of this.figures) f.look = lookOf(f.id, c)
    this.stale = true
    this.wake()
  }

  setState(s: FloorState) {
    const first = !this.state
    this.state = s
    if (this.built) this.place(first)
    this.repick()
    this.wake()
  }

  setPlaying(v: boolean) {
    this.playing = v
    this.wake()
  }

  setFocus(s: Station | null) {
    if (s === this.focus) return
    this.focus = s
    this.wake()
  }

  /** The truck pointed at, here or on the board. */
  setLit(key: string | null) {
    if (key === this.lit) return
    this.lit = key
    this.wake()
  }

  /** Where a truck stands on the page, or is on its way to, or null when it is not in the picture. */
  truckAt(key: string): Box | null {
    const v = this.vehicles.find((o) => o.key === key && o.to === 0)
    return v ? this.frame(this.truckBounds({ ...v, x: v.tx })) : null
  }

  setVisible(v: boolean) {
    this.onScreen = v
    if (v) this.wake()
    else this.sleep()
  }

  /** Where a label belongs: the middle of the station at the front edge of the floor, and the floor behind it, in pixels. */
  anchors(): Record<Station, Anchor> {
    const { zones, slab, loop, table } = this.layout
    const mid = (r: Rect) => (r.x0 + r.x1) / 2
    const at = (x: number) => this.pixel(x, -0.3, slab.z1)
    return { unload: at(mid(zones.unload)), induct: at(mid(zones.induct)), sorter: at(Math.min(mid(zones.sorter) - 1.6, loop.cx0 + 1.2)), manual_sort: at(table.x), load: at(mid(zones.load) + 0.4) }
  }

  stats() {
    const { calls, triangles } = this.gl.info.render
    const parts = this.scene.children.map((o) => {
      const m = o as THREE.InstancedMesh
      return m.isInstancedMesh ? Math.round((m.count * m.geometry.attributes.position.count) / 3) : 0
    })
    return { calls, triangles, figures: this.figures.length, parts: parts.join() }
  }

  dispose() {
    this.dead = true
    clearTimeout(this.rest)
    this.sleep()
    const { canvas } = this
    canvas.removeEventListener("webglcontextlost", this.lost)
    canvas.removeEventListener("pointermove", this.move)
    canvas.removeEventListener("pointerleave", this.leave)
    canvas.removeEventListener("pointerdown", this.press)
    canvas.removeEventListener("click", this.click)
    this.clearModel()
    this.crowd.dispose()
    this.robot.dispose()
    this.env.dispose()
    this.paint.dispose()
    this.shade.dispose()
    this.glow.dispose()
    for (const b of this.batches()) {
      b.mesh.geometry.dispose()
      b.mesh.dispose()
    }
    ;(this.pins.mesh.material as THREE.Material).dispose()
    this.mast.geometry.dispose()
    this.lampBulb.geometry.dispose()
    for (const m of [this.inst, this.tinted, this.flat, this.lampMat, this.gaugeMat]) m.dispose()
    this.sun.shadow.dispose()
    this.gl.dispose()
  }

  // --- pointer ---------------------------------------------------------------------------------------

  private lost = (e: Event) => {
    e.preventDefault()
    if (!this.dead) this.opt.onLost()
  }
  private move = (e: PointerEvent) => {
    if (e.pointerType === "touch") return
    this.mouse = { clientX: e.clientX, clientY: e.clientY }
    this.repick()
  }
  /** What is under the pointer now: it may lie still while trucks come and go. */
  private repick() {
    if (!this.mouse) return
    const hit = this.pick(this.mouse)
    const over = hit ? (hit.h.kind === "truck" ? hit.h.key : `${hit.h.kind} ${hit.h.station}`) : ""
    // the label stays where it is while the pointer moves about on one thing
    if (over === this.over) return
    this.over = over
    this.canvas.style.cursor = hit ? "pointer" : ""
    this.opt.onHover(hit?.h ?? null, hit?.at ?? null)
  }
  private leave = () => {
    this.mouse = null
    this.over = ""
    this.opt.onHover(null, null)
  }
  private press = (e: PointerEvent) => (this.down = { x: e.clientX, y: e.clientY })
  private click = (e: MouseEvent) => {
    // a drag that ends here is a scroll or a selection, not a press
    if (this.down && Math.hypot(e.clientX - this.down.x, e.clientY - this.down.y) > 8) return
    const hit = this.pick(e)
    this.opt.onSelect(hit?.h ?? null, hit?.at ?? null)
  }

  private truckBounds(v: Vehicle): THREE.Box3 {
    const box = new THREE.Box3(new THREE.Vector3(v.x - 0.87, -0.5, v.z - 0.87), new THREE.Vector3(v.x + 0.87, 2.13, v.z + 0.87))
    if (v.yaw === LEFT) return (box.min.x = v.x - 4.05), (box.max.x = v.x), box
    if (v.yaw === RIGHT) return (box.min.x = v.x), (box.max.x = v.x + 4.05), box
    return (box.min.z = v.z - 4.05), (box.max.z = v.z), box
  }

  /** The space a box takes up on the page. */
  private frame(b: THREE.Box3): Box {
    let top = Infinity, bottom = -Infinity, x0 = Infinity, x1 = -Infinity
    for (const x of [b.min.x, b.max.x])
      for (const y of [b.min.y, b.max.y])
        for (const z of [b.min.z, b.max.z]) {
          const p = this.pixel(x, y, z)
          top = Math.min(top, p.y); bottom = Math.max(bottom, p.y); x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x)
        }
    return { x: (x0 + x1) / 2, top, bottom }
  }

  /** Everything that can be pointed at, as boxes in the room. */
  private things(): { h: Hit; box: THREE.Box3 }[] {
    const l = this.layout
    const s = this.state!
    const out: { h: Hit; box: THREE.Box3 }[] = []
    const add = (h: Hit, x: number, z: number, hw: number, hd: number, height: number) =>
      out.push({ h, box: new THREE.Box3(new THREE.Vector3(x - hw, 0, z - hd), new THREE.Vector3(x + hw, height, z + hd)) })
    for (const v of this.vehicles) if (v.to === 0 && v.off < 1) out.push({ h: { kind: "truck", key: v.key }, box: this.truckBounds(v) })
    for (const f of this.figures) if (!f.leaving) add({ kind: "people", station: f.role }, f.pose[P.X], f.pose[P.Z], 0.34 * l.figure, 0.3 * l.figure, 1.8 * l.figure)
    for (const p of this.gaps) add({ kind: "gap", station: p.role }, p.x, p.z, 0.45, 0.45, 0.1)
    if (s.waiting.unload > 0) for (const p of l.pallets) add({ kind: "queue", station: "unload" }, p.x, p.z, 0.62, 0.62, 1.4)
    if (s.waiting.induct > 0) for (const p of l.piles.slice(0, 5)) add({ kind: "queue", station: "induct" }, p.x, p.z, 0.62, 0.62, 1.4)
    for (const p of l.staged.slice(0, this.stagedCages)) add({ kind: "queue", station: "load" }, p.x, p.z, 0.5, 0.42, 1.65)
    add({ kind: "queue", station: "manual_sort" }, l.table.x, l.table.z, l.table.w / 2, l.table.d / 2, 1.2)
    const { cx0, cx1, cz, r } = l.loop
    add({ kind: "machine", station: "sorter" }, (cx0 + cx1) / 2, cz, (cx1 - cx0) / 2 + r + 0.6, r + 2.4, 1.2)
    return out
  }

  private pick(e: { clientX: number; clientY: number }): { h: Hit; at: Box } | null {
    if (!this.state || !this.built) return null
    const b = this.canvas.getBoundingClientRect()
    const caster = new THREE.Raycaster()
    caster.setFromCamera(new THREE.Vector2(((e.clientX - b.left) / b.width) * 2 - 1, 1 - ((e.clientY - b.top) / b.height) * 2), this.cam)
    const { ray } = caster
    const point = new THREE.Vector3()
    let best: { h: Hit; box: THREE.Box3 } | null = null
    let far = Infinity
    for (const o of this.things()) {
      if (!ray.intersectBox(o.box, point)) continue
      const d = ray.origin.distanceTo(point)
      if (d < far) {
        far = d
        best = o
      }
    }
    if (best) return { h: best.h, at: this.frame(best.box) }
    const { zones } = this.layout
    const k = -ray.origin.y / ray.direction.y
    const x = ray.origin.x + ray.direction.x * k
    const z = ray.origin.z + ray.direction.z * k
    const station = STATIONS.find((s) => x >= zones[s].x0 && x <= zones[s].x1 && z >= zones[s].z0 && z <= zones[s].z1)
    return station ? { h: { kind: "floor", station }, at: { x: e.clientX - b.left, top: e.clientY - b.top - 10, bottom: e.clientY - b.top + 10 } } : null
  }

  // --- building --------------------------------------------------------------------------------------

  private clearModel() {
    for (const o of [...this.model.children]) {
      ;(o as THREE.Mesh).geometry.dispose()
      this.model.remove(o)
    }
    for (const m of Array.from(this.mats.values())) m.dispose()
    this.mats.clear()
  }

  private build() {
    this.clearModel()
    for (const { station, mat, geo } of building(this.layout)) {
      const key = `${station ?? ""}|${mat}`
      const m = new THREE.MeshStandardMaterial({ color: this.c.mats[mat], roughness: mat === "glass" ? 0.35 : mat === "steel" || mat === "body" ? 0.62 : 0.92, metalness: 0 })
      this.mats.set(key, m)
      const mesh = new THREE.Mesh(geo, m)
      mesh.castShadow = mat !== "zone"
      mesh.receiveShadow = true
      this.model.add(mesh)
    }
    const { slab, loop } = this.layout
    this.sun.position.set(-9, 17, 9)
    this.rim.position.set(12, 8, -10)
    const half = slab.x1 + 4.6
    const sh = this.sun.shadow.camera
    sh.left = -half
    sh.right = half
    sh.top = 18
    sh.bottom = -14
    sh.near = 1
    sh.far = 60
    sh.updateProjectionMatrix()
    const mx = (loop.cx0 + loop.cx1) / 2 + 1.35
    this.mast.position.set(mx, 1.85, loop.cz - 0.5)
    this.lampBulb.position.set(mx, 2.8, loop.cz - 0.5)
    this.built = true
    this.stale = true
  }

  private fit() {
    const { yaw, pitch, slab } = this.layout
    const dir = new THREE.Vector3(-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch))
    this.cam.position.copy(dir).multiplyScalar(70)
    this.cam.lookAt(0, 0, 0)
    this.cam.updateMatrixWorld()
    const inv = this.cam.matrixWorldInverse
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity
    const v = new THREE.Vector3()
    for (const x of [slab.x0 - 4.05, slab.x1 + 4.05])
      for (const z of [this.layout.docks[0] - 0.9, this.layout.docks[7] + 0.9])
        for (const y of [-0.5, 2.12]) {
          v.set(x, y, z).applyMatrix4(inv)
          x0 = Math.min(x0, v.x); x1 = Math.max(x1, v.x); y0 = Math.min(y0, v.y); y1 = Math.max(y1, v.y)
        }
    // the trucks in the yard behind
    for (const x of [this.layout.yard[0] - 0.9, this.layout.yard[this.layout.yard.length - 1] + 0.9])
      for (const y of [-0.5, 2.12]) y1 = Math.max(y1, v.set(x, y, slab.z0 - YARD - 4.05).applyMatrix4(inv).y)
    for (const x of [slab.x0, slab.x1])
      for (const z of [slab.z0, slab.z1])
        for (const y of [-0.5, z > 0 ? 0 : 2.55]) {
          v.set(x, y, z).applyMatrix4(inv)
          y0 = Math.min(y0, v.y); y1 = Math.max(y1, v.y)
        }
    const W = this.w
    const H = this.h - this.inset.top - this.inset.bottom
    const pad = 4
    const px = Math.min((W - 2 * pad) / (x1 - x0), (H - 2 * pad) / (y1 - y0))
    const cx = (x0 + x1) / 2
    // the free height, if any, goes above the model: it stands just over its labels
    const bottom = y0 - (pad + Math.min(18, Math.max(0, H - 2 * pad - (y1 - y0) * px) / 2) + this.inset.bottom) / px
    this.cam.left = cx - W / 2 / px
    this.cam.right = cx + W / 2 / px
    this.cam.bottom = bottom
    this.cam.top = bottom + this.h / px
    this.cam.updateProjectionMatrix()
  }

  private pixel(x: number, y: number, z: number): Anchor {
    const v = new THREE.Vector3(x, y, z).project(this.cam)
    return { x: ((v.x + 1) / 2) * this.w, y: ((1 - v.y) / 2) * this.h }
  }

  // --- people ----------------------------------------------------------------------------------------

  /** The places of a station in the order they fill: those with a truck at work first. */
  private spots(role: Role): Spot[] {
    const all = this.layout.spots[role]
    const s = this.state
    if (!s || (role !== "unload" && role !== "load")) return all
    const trucks = role === "unload" ? s.inbound : s.outbound
    const rank = (p: Spot) => {
      const t = trucks[p.lane]
      const busy = t?.active ? 0 : t ? 2 : 4
      return role === "unload" ? busy + (busy ? p.kind : p.kind * 0.5) : p.kind * 10 + busy
    }
    return all.map((p, i) => ({ p, k: rank(p) * 100 + i })).sort((a, b) => a.k - b.k).map((o) => o.p)
  }

  /** Brings people and trucks in line with the state. `now` puts them there without walking. */
  private place(now: boolean) {
    const s = this.state!
    const jump = now || this.quiet
    this.stale = true
    // who works where, by the real figures
    const here = this.figures.filter((f) => !f.leaving)
    const count = (r: Role) => here.filter((f) => f.home === r).length
    const want = Object.fromEntries(ROLES.map((r) => [r, shown(s.heads[r])])) as Record<Role, number>
    const spare = ROLES.flatMap((r) => here.filter((f) => f.home === r).sort((a, b) => Number(a.role === r) - Number(b.role === r) || b.slot - a.slot).slice(0, Math.max(0, count(r) - want[r])))
    for (const r of ROLES) {
      while (count(r) < want[r]) {
        // someone already standing there for a preview stays there
        const i = Math.max(0, spare.findIndex((f) => f.role === r))
        const [f] = spare.splice(i, 1)
        if (f) f.home = r
        else here.push(this.hire(r, jump))
      }
    }
    for (const f of spare) f.leaving = true
    const staff = here.filter((f) => !f.leaving)
    this.figures = jump ? staff : [...staff, ...this.figures.filter((f) => f.leaving)]

    // the preview moves some of them on top
    const role = new Map<Figure, Role>(staff.map((f) => [f, f.home]))
    for (const m of s.preview) {
      const pool = staff.filter((f) => f.home === m.from && role.get(f) === m.from)
      pool.sort((a, b) => Number(b.role === m.to) - Number(a.role === m.to) || b.slot - a.slot)
      for (const f of pool.slice(0, m.people)) role.set(f, m.to)
    }
    const after = headsAfter(s)
    for (const r of ROLES) {
      const team = staff.filter((f) => role.get(f) === r)
      const spots = this.spots(r)
      const limit = Math.min(spots.length, Math.max(shown(after[r]), shown(s.planned[r]), team.length))
      const taken = new Set<number>()
      const loose: Figure[] = []
      // they keep the place they have, as long as it is still one of the station's places
      for (const f of team) {
        const i = f.role === r ? spots.findIndex((p) => p === this.at(f)) : -1
        if (i >= 0 && i < limit && !taken.has(i)) {
          taken.add(i)
          f.slot = this.layout.spots[r].indexOf(spots[i])
        } else loose.push(f)
      }
      for (const f of loose) {
        let i = 0
        while (taken.has(i)) i++
        taken.add(i)
        const slot = this.layout.spots[r].indexOf(spots[Math.min(i, spots.length - 1)])
        const fresh = f.slot < 0
        f.role = r
        f.slot = slot
        if (jump || fresh) this.settle(f)
        else this.send(f)
      }
      if (now) for (const f of team) this.settle(f)
    }

    this.park(jump)
  }

  private at(f: Figure): Spot | undefined {
    return this.layout.spots[f.role][f.slot]
  }

  private hire(r: Role, jump: boolean): Figure {
    const id = this.nextId++
    return { id, home: r, role: r, slot: -1, look: lookOf(id, this.c), pose: newPose(), from: newPose(), t: 1, way: null, len: 0, gone: 0, speed: 1, active: false, shift: null, size: jump ? 1 : 0, leaving: false }
  }

  /** Where they stand: at their place, or a little into the room while there is nothing to unload. */
  private post(f: Figure): { x: number; z: number } {
    const p = this.at(f)!
    if (f.active || f.role !== "unload") return p
    return { x: p.x + 0.1 + hash(f.id, 17) * 2.1, z: p.z + (hash(f.id, 19) - 0.5) * 0.7 }
  }

  /** How far through its round of work a figure is. */
  private round(f: Figure, spot: Spot, seconds: number) {
    const lane = f.role === "unload" ? (spot.kind ? 0.47 : 0) + spot.lane * 0.31 : spot.lane * 0.383
    return frac(this.dockT / seconds + (f.shift ?? lane))
  }

  private settle(f: Figure) {
    f.way = null
    f.shift = null
    f.t = 1
    f.active = this.working(f)
    this.work(f, f.pose)
  }

  private send(f: Figure) {
    f.active = this.working(f)
    const to = this.post(f)
    f.way = route(this.layout, { x: f.pose[P.X], z: f.pose[P.Z] }, to)
    f.len = 0
    for (let i = 1; i < f.way.length; i++) f.len += Math.hypot(f.way[i].x - f.way[i - 1].x, f.way[i].z - f.way[i - 1].z)
    f.gone = 0
    f.speed = Math.min(4.6, Math.max(2.4, f.len / 3))
    f.from.set(f.pose)
    f.t = 0
  }

  private working(f: Figure): boolean {
    const s = this.state!
    const p = this.at(f)
    if (!p) return false
    if (f.role === "unload") return s.waiting.unload > 0 && !!s.inbound[p.lane]?.active
    if (f.role === "load") return s.waiting.load > 0 && (p.kind === 1 || !!s.outbound[p.lane])
    if (f.role === "induct") return s.sorter !== "down" && (s.waiting.induct > 0 || s.perMin > 5)
    return s.waiting.manual_sort > 0 && p.kind !== 2
  }

  private phase(f: Figure) {
    return hash(f.slot + 1, ROLES.indexOf(f.role) + 7)
  }

  /** The working pose of a figure at its place, at this moment. Also leaves in `held` what is in its hands. */
  private work(f: Figure, p: Pose): number {
    const spot = this.at(f)!
    const l = this.layout
    const { held } = this
    held.on = 0
    held.x = held.yaw = 0
    p[P.X] = spot.x
    p[P.Z] = spot.z
    p[P.YAW] = spot.yaw
    if (!f.active) {
      stand(p, f.id, this.dockT)
      const post = this.post(f)
      p[P.X] = post.x
      p[P.Z] = post.z
      // nobody waits with their back to the room
      p[P.YAW] = f.role === "induct" ? spot.yaw + (hash(f.id, 3) - 0.5) * 0.7 : (hash(f.id, 5) - 0.5) * 1.8
      return 0
    }
    if (f.role === "unload") {
      const reach = Math.min(...l.pallets.map((q) => q.x)) - 1.05 - spot.x
      unloading(p, spot, reach, this.round(f, spot, UNLOAD_S), held)
      return 0
    }
    if (f.role === "load") {
      if (spot.kind === 1) {
        checking(p, frac(this.dockT / 3.4 + this.phase(f)))
        return 0
      }
      return pushing(p, spot, l.slab.x1 - 1.75 - spot.x, this.round(f, spot, LOAD_S))
    }
    if (f.role === "induct") {
      // the pile is upstream: on the right hand of those behind the belt, on the left of those in front
      inducting(p, spot.kind > 0 ? 1 : -1, this.inductU(spot), held)
      return 0
    }
    sorting(p, frac(this.dockT / SORT_S + f.slot * 0.37), spot.kind < 0 ? 1 : -1, held)
    return 0
  }

  private inductU(spot: Spot) {
    return frac(this.lineT / INDUCT_S + this.inductOff(spot))
  }
  private inductOff(spot: Spot) {
    return frac(spot.lane * 0.37 + spot.x * 0.21 + (spot.kind > 0 ? 0 : 0.5))
  }

  // --- trucks ----------------------------------------------------------------------------------------

  private park(jump: boolean) {
    const s = this.state!
    const { slab, docks, yard } = this.layout
    const next: Vehicle[] = []
    const add = (t: FloorTruck, at: string, x: number, z: number, yaw: number, station: Station) => {
      const old = this.vehicles.find((v) => v.key === t.key && v.at === at)
      const v: Vehicle = old ?? { key: t.key, at, x, z, tx: x, yaw, station, off: jump ? 0 : 7, to: 0, tint: t.id, fill: t.fill ?? 0, full: t.fill, lit: 0, marker: "none" }
      v.tx = x
      v.z = z
      if (jump) {
        v.x = x
        v.fill = t.fill ?? 0
      }
      v.to = 0
      v.full = t.fill
      v.marker = t.marker
      next.push(v)
    }
    s.inbound.forEach((t, i) => t && add(t, `in${i}`, slab.x0 - 0.04, docks[i], LEFT, "unload"))
    s.outbound.forEach((t, i) => t && add(t, `out${i}`, slab.x1 + 0.04, docks[i], RIGHT, "load"))
    // one place for the whole yard, so a truck moves up in it instead of leaving and coming back
    const back = yardFor(s, yard.length)
    back.queued.forEach((t, i) => add(t, "yard", yard[i], slab.z0 - YARD, BACK, "unload"))
    back.next.forEach((t, i) => add(t, "yard", yard[yard.length - back.next.length + i], slab.z0 - YARD, BACK, "load"))
    if (!jump) for (const v of this.vehicles) if (!next.includes(v)) next.push({ ...v, to: 9, marker: "none" })
    this.vehicles = next
  }

  // --- drawing ---------------------------------------------------------------------------------------

  private parcelColor(n: number) {
    return this.c.parcels[Math.floor(hash(n, 11) * this.c.parcels.length)]
  }

  /** Things that only change with the data: piles, staged cages, empty places. */
  private drawStill() {
    const s = this.state!
    const l = this.layout
    const { c, fade } = this
    const { piles, cages, loads, vacant } = this
    piles.begin()
    const stack = (spots: { x: number; z: number }[], total: number, per: number, dim: number, seed: number) => {
      const used = Math.min(spots.length, Math.max(1, Math.ceil(total / (per * 0.78))))
      let left = Math.min(total, spots.length * per)
      for (let k = 0; k < used; k++) {
        const n = Math.min(per, Math.round(left / (used - k)) + (k % 2 && left > per ? 1 : 0))
        left -= n
        for (let i = 0; i < n; i++) {
          const layer = Math.floor(i / 4)
          const q = [0, 3, 1, 2][i % 4]
          const j = hash(seed + k * 16 + i, 3)
          const y = 0.2 + layer * 0.47
          piles.add(spots[k].x + ((q % 2) - 0.5) * 0.6 + (j - 0.5) * 0.05, y + 0.23, spots[k].z + (Math.floor(q / 2) - 0.5) * 0.58 + (hash(i, k) - 0.5) * 0.05, (j - 0.5) * 0.16 + (j > 0.5 ? Math.PI / 2 : 0), 0.55, 0.455, 0.53, this.parcelColor(seed + k * 16 + i), fade, dim)
        }
      }
    }
    const amount = (n: number) => (n > 0 ? Math.max(1, Math.round(n / PER_BOX)) : 0)
    stack(l.pallets, amount(s.waiting.unload), 12, this.dim.unload, 100)
    stack(l.piles.slice(0, 5), amount(s.waiting.induct), 12, this.dim.induct, 700)
    piles.end()

    cages.begin()
    loads.begin()
    const cage = (x: number, z: number, yaw: number, fill: number, dim: number, seed: number) => {
      cages.add(x, 0.03, z, yaw, 1, 1, 1, c.frame, fade, dim)
      if (fill > 0) loads.add(x, 0.03 + 0.26 * (1 - fill), z, yaw, 1, fill, 1, this.parcelColor(seed), fade, dim)
    }
    l.chutes.forEach((ch, i) => {
      if (i === l.reject) return
      cage(ch.x, l.loop.cz + ch.side * (l.loop.r + CAGE_AT), Math.PI / 2, s.waiting.load > 0 ? 0.35 + hash(i, 21) * 0.6 : 0, this.dim.sorter, i + 40)
    })
    const n = s.waiting.load > 0 ? Math.min(l.staged.length, Math.max(1, Math.round(s.waiting.load / PER_CAGE))) : 0
    this.stagedCages = n
    for (let i = 0; i < n; i++) cage(l.staged[i].x, l.staged[i].z, 0, 0.8 + hash(i, 5) * 0.2, this.dim.load, i + 80)
    // the rest of the batch is for the cages being pushed
    cages.keep()
    loads.keep()

    vacant.begin()
    this.gaps = []
    const after = headsAfter(s)
    for (const r of ROLES) {
      const taken = new Set(this.figures.filter((f) => f.role === r && !f.leaving).map((f) => this.at(f)))
      let free = shown(s.planned[r]) - shown(after[r])
      for (const p of this.spots(r)) {
        if (free <= 0) break
        if (taken.has(p)) continue
        free--
        this.gaps.push({ x: p.x, z: p.z, role: r })
        vacant.add(p.x, 0.05, p.z, p.yaw, l.figure, 1, l.figure, c.vacant, fade, this.dim[r])
      }
    }
    vacant.end()
  }

  private draw(dt: number): boolean {
    const s = this.state!
    const l = this.layout
    const { c, fade, moving, cages, loads, held } = this
    let busy = false

    // light and dimming of the stations
    const near = (v: number, to: number, rate: number) => {
      const d = to - v
      if (Math.abs(d) < 0.004) return to
      busy = true
      return v + d * (1 - Math.exp(-dt * rate))
    }
    for (const st of STATIONS) {
      const dim = near(this.dim[st], this.focus && this.focus !== st ? 0.5 : 0, 14)
      if (dim !== this.dim[st]) this.stale = true
      this.dim[st] = dim
      this.lift[st] = near(this.lift[st], this.focus === st ? 1 : 0, 14)
      this.stuckGlow[st] = near(this.stuckGlow[st], s.stuck === st ? 1 : 0, 6)
    }
    if (this.stale) {
      this.stale = false
      for (const [k, m] of Array.from(this.mats)) {
        const [st, mat] = k.split("|") as [Station | "", Mat]
        m.color.set(c.mats[mat])
        if (st) m.color.lerp(fade, this.dim[st])
      }
      this.drawStill()
      this.gl.shadowMap.needsUpdate = true
    }

    // the two clocks
    const still = this.quiet || !this.playing
    const pace = Math.min(1.35, Math.max(0.55, s.perMin / 130)) * (s.sorter === "slow" ? 0.45 : 1)
    const target = still || s.sorter === "down" ? 0 : pace
    this.lineV = still ? 0 : near(this.lineV, target, 2.2)
    this.lineT += dt * this.lineV
    if (!still) this.dockT += dt
    if (!still) busy = true

    this.shade.begin()
    const dark = new THREE.Color("#000000")
    const k = c.shadow
    this.shade.add(0, -0.505, 0.35, l.slab.x1 + 0.1, l.slab.z1 + 0.1, 1.1, 0.5, dark, k * 0.8)

    // trucks
    const { truckBox, truckCab, truckDark, truckLamp, pins, gauges } = this
    for (const b of [truckBox, truckCab, truckDark, truckLamp, pins, gauges]) b.begin()
    let parked = false
    const accent = new THREE.Color(c.accent)
    const paint = new THREE.Color()
    for (const v of this.vehicles) {
      const off = near(v.off, v.to, 2.6)
      const along = near(v.x, v.tx, 3)
      if (off !== v.off || along !== v.x) parked = true
      v.off = off
      v.x = along
      v.fill = near(v.fill, v.full ?? 0, 3)
      v.lit = near(v.lit, v.key === this.lit ? 1 : 0, 14)
      // the way it points, away from its door
      const dx = -Math.cos(v.yaw)
      const dz = Math.sin(v.yaw)
      const x = v.x + dx * off
      const z = v.z + dz * off
      const size = 1 - ease((off - 4) / 4)
      if (size <= 0.01) continue
      const { yaw } = v
      const dim = Math.max(this.dim[v.station], this.lit ? 0.4 * (1 - v.lit) : 0)
      const put = (b: Batch, color: THREE.ColorRepresentation) => b.add(x, 0, z, yaw, size, size, size, color, fade, dim)
      // the truck pointed at takes the accent
      put(truckBox, paint.set(c.box[v.tint % c.box.length]).lerp(accent, 0.8 * v.lit))
      put(truckCab, paint.set(c.cab[(v.tint * 7) % c.cab.length]).lerp(accent, 0.6 * v.lit))
      put(truckDark, c.tyre)
      put(truckLamp, c.lamp)
      if (v.full !== null) {
        const at = GAUGE.from * size
        const color = v.marker === "worst" ? c.red : c.gauge
        gauges.add(x - dx * at, GAUGE.y * size, z - dz * at, yaw, GAUGE.length * size, 1, size, c.room, fade, dim)
        if (v.fill > 0.01) gauges.add(x - dx * at, GAUGE.y * size + 0.012, z - dz * at, yaw, GAUGE.length * v.fill * size, 1, size, color, fade, dim)
      }
      const mid = 2 * size
      const across = v.yaw === BACK
      this.shade.add(x + dx * mid, -0.495, z + dz * mid, across ? 0.8 : 1.95 * size, across ? 1.95 * size : 0.8, 0.5, 0.2, dark, k * size)
      // over the cab, or over the rear in the yard, where the cab is out of the picture
      const [out, up] = across ? [0.1, 2.5] : [3.4, 2.35]
      if (v.marker !== "none") pins.add(x + dx * out, up, z + dz * out, 0.6, 1, 1.25, 1, v.marker === "worst" ? c.red : c.marker, fade, dim)
    }
    for (const b of [truckBox, truckCab, truckDark, truckLamp, pins, gauges]) b.end()
    if (parked) this.gl.shadowMap.needsUpdate = true
    // the last truck has just come to a stop
    if (this.driving && !parked) this.repick()
    this.driving = parked
    this.vehicles = this.vehicles.filter((v) => !(v.to > 0 && v.off >= v.to))

    // soft contact shade under the equipment
    const floor = 0.036
    for (const p of l.pallets) this.shade.add(p.x, floor, p.z, 0.6, 0.58, 0.22, 0.1, dark, k * 0.6)
    for (const p of l.piles.slice(0, 5)) this.shade.add(p.x, floor, p.z, 0.6, 0.58, 0.22, 0.1, dark, k * 0.6)
    for (const b of l.belts) this.shade.add((b.x0 + b.x1) / 2, floor, b.z, (b.x1 - b.x0) / 2, 0.42, 0.4, 0.1, dark, k * 0.75)
    this.shade.add(l.table.x, floor, l.table.z, l.table.w / 2, 0.4, 0.35, 0.1, dark, k * 0.6)
    const seg = Math.round(l.loop.length / 1.2)
    for (let i = 0; i < seg; i++) {
      const p = onLoop(l.loop, (i * l.loop.length) / seg)
      this.shade.add(p.x, floor, p.z, 0.6, 0.35, 0.4, 0.2, dark, k * 0.4, p.yaw)
    }

    // carriers go round; a loaded one tips into its chute
    moving.begin()
    this.carriers.begin()
    const n = Math.floor(l.loop.length / CARRIER)
    const pitch = l.loop.length / n
    const run = this.lineT * LOOP_V
    const density = s.perMin < 5 && !s.waiting.induct ? 0 : Math.min(0.85, 0.3 + s.perMin / 260)
    const dimS = this.dim.sorter
    for (let i = 0; i < n; i++) {
      const d = run + i * pitch
      const lap = Math.floor(d / l.loop.length)
      const at = d - lap * l.loop.length
      const p = onLoop(l.loop, at)
      this.carriers.add(p.x, TRACK_Y, p.z, p.yaw, 1, 1, 1, c.carrier, fade, dimS)
      const id = i * 131 + lap * 977
      if (hash(id, 1) > density) continue
      const chute = l.chutes[Math.floor(hash(id, 2) * l.chutes.length)]
      const over = at - chute.s
      const w = 0.42 + hash(id, 4) * 0.2
      const h = 0.28 + hash(id, 6) * 0.18
      const color = this.parcelColor(id)
      if (over < 0) moving.add(p.x, TRACK_Y + h / 2, p.z, p.yaw + (hash(id, 8) - 0.5) * 0.4, w, h, 0.5, color, fade, dimS)
      else if (over < 1.5) {
        const q = over / 1.5
        const off = q < 0.25 ? q * 4 * CHUTE.from : CHUTE.from + ((q - 0.25) / 0.75) * (CHUTE.to - CHUTE.from)
        const y = q < 0.25 ? TRACK_Y : CHUTE.y0 + ((off - CHUTE.from) / (CHUTE.to - CHUTE.from)) * (CHUTE.y1 - CHUTE.y0) + 0.04
        moving.add(chute.x + Math.min(0.25, over) * (chute.side < 0 ? 1 : -1) * 0.3, y + h / 2, l.loop.cz + chute.side * (l.loop.r + off), 0, w, h, 0.5, color, fade, dimS, q < 0.25 ? 0 : chute.side * 0.35)
      }
    }
    this.carriers.end()

    // people
    cages.rewind()
    loads.rewind()
    this.crowd.begin()
    for (const f of this.figures) {
      const spot = this.at(f)
      if (!spot) continue
      f.size = near(f.size, f.leaving ? 0 : 1, 6)
      const walking = !!f.way
      let push = 0
      held.on = 0
      if (f.way) {
        busy = true
        f.gone = Math.min(f.len, f.gone + dt * f.speed)
        const p = f.pose
        let d = f.gone
        let i = 1
        let seg = 0
        while (i < f.way.length - 1 && d > (seg = Math.hypot(f.way[i].x - f.way[i - 1].x, f.way[i].z - f.way[i - 1].z))) {
          d -= seg
          i++
        }
        const a = f.way[i - 1]
        const b = f.way[i]
        seg = Math.hypot(b.x - a.x, b.z - a.z) || 1
        const h = Math.atan2(b.x - a.x, b.z - a.z)
        const yaw = turnTo(p[P.YAW], h, 1 - Math.exp(-dt * 9))
        const { tmp } = this
        stand(tmp, 0)
        tmp[P.NOD] = tmp[P.TURN] = 0
        walk(tmp, f.gone, Math.min(1, f.gone / 0.4, (f.len - f.gone) / 0.4 + 0.2))
        tmp[P.X] = a.x + ((b.x - a.x) * Math.min(d, seg)) / seg
        tmp[P.Z] = a.z + ((b.z - a.z) * Math.min(d, seg)) / seg
        tmp[P.YAW] = yaw
        f.t = Math.min(1, f.t + dt / 0.3)
        blend(p, f.from, tmp, ease(f.t))
        p[P.X] = tmp[P.X]
        p[P.Z] = tmp[P.Z]
        p[P.YAW] = yaw
        if (f.gone >= f.len) {
          f.way = null
          f.active = this.working(f)
          // they begin at the beginning, where they stand
          const seconds = f.role === "unload" ? UNLOAD_S : LOAD_S
          f.shift = 1 - frac(this.dockT / seconds)
          f.from.set(p)
          f.t = 0
          this.stale = true
        }
      } else {
        const active = this.working(f)
        if (active !== f.active && f.role === "unload" && !this.quiet) this.send(f)
        else if (active !== f.active) {
          f.active = active
          f.from.set(f.pose)
          f.t = 0
        }
        push = this.work(f, this.tmp)
        if (f.t < 1) {
          busy = true
          f.t = Math.min(1, f.t + dt / 0.5)
          blend(f.pose, f.from, this.tmp, ease(f.t))
          if (f.t < 0.9) held.on = 0
        } else f.pose.set(this.tmp)
      }
      const p = f.pose
      const dim = this.dim[f.role]
      const scale = l.figure * ease(f.size)
      const moved = f.role !== f.home
      this.crowd.add(p, f.look, c, scale, { vest: moved ? c.accent : undefined, fade, dim, tool: f.active && !walking && (f.role === "manual_sort" || (f.role === "load" && spot.kind === 1)) ? (f.role === "load" || spot.kind >= 0 ? -1 : 1) : 0 })
      this.shade.add(p[P.X] + 0.05, floor + 0.004, p[P.Z] - 0.02, 0.2 * scale, 0.13 * scale, 0.24, 0.13, dark, k * 0.95, p[P.YAW])

      if (held.on && !walking) {
        const a = p[P.YAW] + p[P.TWIST]
        const id = f.id * 31 + (f.role === "unload" ? Math.floor(this.dockT / UNLOAD_S) : 0)
        const hx = p[P.X] + scale * (Math.sin(a) * held.z + Math.cos(a) * held.x)
        const hz = p[P.Z] + scale * (Math.cos(a) * held.z - Math.sin(a) * held.x)
        const big = f.role === "unload" ? 0.5 : 0.42
        if (f.role === "induct") this.inductParcel(f, spot, 0, hx, 0.03 + held.y * scale, hz, a)
        else moving.add(hx, 0.03 + held.y * scale, hz, a + held.yaw, big * scale, (f.role === "unload" ? 0.4 : 0.24) * scale, 0.38 * scale, this.parcelColor(id), fade, dim)
      }
      if (f.role === "induct" && !walking && f.t > 0.5 && (s.waiting.induct > 0 || s.perMin > 5)) this.inductRide(f, spot)
      if (f.role === "load" && spot.kind === 0 && !walking) {
        const inside = spot.x + push > l.slab.x1 - 0.9
        const z = spot.z
        const reach = 0.56 * scale + 0.52
        const fill = 0.75 + hash(spot.lane, 9) * 0.25
        const tint = this.parcelColor(spot.lane + 60)
        const cage = (x: number, size: number) => {
          cages.add(x, 0.03, z, 0, size, size, size, c.frame, fade, dim)
          loads.add(x, 0.03, z, 0, size, size * fill, size, tint, fade, dim)
          this.shade.add(x, floor, z, 0.46 * size, 0.38 * size, 0.2, 0.1, dark, k * 0.5)
        }
        if (!inside) cage(spot.x + push + reach, 1)
        // the next one is rolled up while the first goes into the truck
        const u = this.round(f, spot, LOAD_S)
        const from = l.staged[l.staged.length - 1].x
        if (f.active && u > 0.6) cage(from + (spot.x + reach - from) * ease((u - 0.6) / 0.15), Math.min(1, 0.7 + (u - 0.6) * 12))
      }
    }
    this.figures = this.figures.filter((f) => !(f.leaving && f.size <= 0.01))
    this.crowd.end()

    // the assistant, at the front of the station it is talking about
    const where = s.sorter !== "run" || !s.stuck ? "sorter" : s.stuck
    const middle = (l.zones[where].x0 + l.zones[where].x1) / 2
    // clear of the table that the sorter's reject lane ends at
    const post = { x: where === "sorter" ? Math.min(middle - 1.6, l.loop.cx0 + 1.2) : middle, z: l.slab.z1 - 0.95 }
    if (this.robot.draw({ to: post, facing: -l.yaw + 0.25, scale: l.figure, dt, t: still ? 1 : this.dockT, stopped: s.sorter === "down", jump: this.quiet, c })) {
      busy = true
      this.gl.shadowMap.needsUpdate = true
    }
    const at = this.robot.group.position
    this.shade.add(at.x, floor + 0.004, at.z, 0.26 * l.figure, 0.2 * l.figure, 0.3, 0.16, dark, k, 0)
    moving.end()
    cages.end()
    loads.end()
    for (const p of l.staged.slice(0, Math.max(0, cages.still - l.chutes.length + 1))) this.shade.add(p.x, floor, p.z, 0.46, 0.38, 0.2, 0.1, dark, k * 0.5)
    this.shade.end()

    // pools of light: the station in focus, and the one that holds the line back
    this.glow.begin()
    const warm = new THREE.Color(c.pool)
    const red = new THREE.Color(c.red)
    for (const st of STATIONS) {
      const z = l.zones[st]
      const mid = { x: (z.x0 + z.x1) / 2, z: (z.z0 + z.z1) / 2, w: (z.x1 - z.x0) / 2, d: (z.z1 - z.z0) / 2 }
      this.glow.add(mid.x, floor - 0.003, mid.z, mid.w - 0.16, mid.d - 0.16, 0.05, 0.36, warm, this.lift[st] * c.poolAlpha)
      // the belts take only the back part of their area
      const back = st === "induct" ? 1.9 : 0
      this.glow.add(mid.x, floor - 0.002, mid.z - back, mid.w - 1.1, mid.d - 1.1 - back, 1.0, 1.2, red, this.stuckGlow[st] * c.stuckAlpha)
    }
    const lamp = s.sorter === "run" ? c.accent : c.red
    this.lampMat.color.set(lamp).lerp(fade, dimS)
    if (s.sorter !== "run") this.glow.add(this.lampBulb.position.x, floor - 0.001, l.loop.cz, l.loop.straight / 2, 0.9, 1.4, 1, red, 0.14 * (1 - dimS))
    this.glow.end()
    return busy
  }

  private inductParcel(f: Figure, spot: Spot, back: number, x: number, y: number, z: number, yaw: number) {
    const id = f.slot * 57 + Math.floor(this.lineT / INDUCT_S + this.inductOff(spot)) - back
    this.moving.add(x, y, z, yaw, 0.44 + hash(id, 4) * 0.12, 0.28 + hash(id, 6) * 0.14, 0.42, this.parcelColor(id), this.fade, this.dim.induct)
  }

  /** The parcels this person has laid on the belt, still on their way to the sorter. */
  private inductRide(f: Figure, spot: Spot) {
    const belt = this.layout.belts[spot.lane]
    const u = this.inductU(spot)
    for (let back = 0; back < 6; back++) {
      const age = (u - 0.68 + back) * INDUCT_S
      if (age < 0) continue
      const x = spot.x + age * BELT_V
      if (x > belt.x1 - 0.1) break
      const id = f.slot * 57 + Math.floor(this.lineT / INDUCT_S + this.inductOff(spot)) - back
      const h = 0.28 + hash(id, 6) * 0.14
      this.inductParcel(f, spot, back, x, BELT_Y + h / 2, belt.z - spot.kind * -0.12, (hash(id, 12) - 0.5) * 0.3)
    }
  }

  /** No motion: asked for less of it, or the machine can't keep up. */
  private get quiet() {
    return this.opt.reduced || this.saving > 1
  }

  private sharpness() {
    return this.saving ? 1 : Math.min(2, window.devicePixelRatio || 1)
  }
  private save(level: number) {
    this.saving = level
    this.late = 0
    this.gl.setPixelRatio(this.sharpness())
    if (this.w) this.gl.setSize(this.w, this.h, false)
  }

  // --- the loop --------------------------------------------------------------------------------------

  private wake() {
    if (this.raf || this.dead || !this.onScreen || !this.state || !this.built) return
    this.last = 0
    this.raf = requestAnimationFrame(this.tick)
  }
  private sleep() {
    cancelAnimationFrame(this.raf)
    this.raf = 0
  }

  private tick = (now: number) => {
    this.raf = 0
    if (this.dead) return
    // 60 frames a second at most, 30 where drawing one is slow
    const gap = this.cost > 14 ? 32 : 15
    if (this.last && now - this.last < gap) {
      this.raf = requestAnimationFrame(this.tick)
      return
    }
    this.late = this.last && now - this.last > LATE_MS ? this.late + 1 : 0
    if (this.late > LATE_FRAMES && this.saving < 2) {
      this.save(this.saving + 1)
      // a covered window or a busy moment looks the same as a slow machine, so motion is tried again later
      if (this.saving > 1) {
        this.rest = setTimeout(() => {
          this.save(1)
          this.wake()
        }, this.restFor)
        this.restFor *= 3
      }
    }
    const dt = this.last ? Math.min(0.1, (now - this.last) / 1000) : 0.016
    this.last = now
    const t0 = performance.now()
    this.gl.info.reset()
    const busy = this.draw(dt)
    this.gl.render(this.scene, this.cam)
    this.cost = this.cost * 0.8 + (performance.now() - t0) * 0.2
    if (busy || this.stale) this.raf = requestAnimationFrame(this.tick)
  }
}
