// The assistant on the floor: the same robot as in the panel, standing at the place it is talking about. It
// waits by the sorter while nothing holds the line back, and walks along the front when the trouble moves.
import * as THREE from "three"
import { block, merge, place } from "./geometry"
import type { Palette } from "./palette"

type G = THREE.BufferGeometry
/** Half sizes of the head and how square it is. */
const HEAD = { x: 0.7, y: 0.56, z: 0.6, e: 3.1 }
/** The model is 3.6 high; people here are about 1.8, and it stands out a little. */
const SIZE = 0.66
const SPEED = 2.4

/** A box with every edge rounded away: |x|^e + |y|^e + |z|^e = 1. */
function soft(a: number, b: number, c: number, e: number, seg: number): G {
  const g = new THREE.BoxGeometry(2, 2, 2, seg, seg, seg)
  const p = g.attributes.position
  for (let i = 0; i < p.count; i++) {
    const [x, y, z] = [p.getX(i), p.getY(i), p.getZ(i)]
    const k = (Math.abs(x) ** e + Math.abs(y) ** e + Math.abs(z) ** e) ** (-1 / e)
    p.setXYZ(i, x * k * a, y * k * b, z * k * c)
  }
  // the normal of the shape itself, so the faces of the box don't show
  const n = g.attributes.normal
  const v = new THREE.Vector3()
  const part = (t: number, size: number) => (Math.sign(t) * Math.abs(t / size) ** (e - 1)) / size
  for (let i = 0; i < p.count; i++) {
    v.set(part(p.getX(i), a), part(p.getY(i), b), part(p.getZ(i), c)).normalize()
    n.setXYZ(i, v.x, v.y, v.z)
  }
  return g
}

/** A flat shape laid on the front of the head: `w` by `h` round (cx, cy), squarer with a higher `e`. */
function onFace(cx: number, cy: number, w: number, h: number, e: number, lift: number): G {
  const RINGS = 5
  const AROUND = 36
  const pos: number[] = []
  const index: number[] = []
  for (let r = 0; r <= RINGS; r++)
    for (let i = 0; i < AROUND; i++) {
      const a = (i / AROUND) * Math.PI * 2
      const [c, s] = [Math.cos(a), Math.sin(a)]
      const k = ((Math.abs(c) ** e + Math.abs(s) ** e) ** (-1 / e) * r) / RINGS
      const x = cx + c * k * w
      const y = cy + s * k * h
      const z = HEAD.z * Math.max(0, 1 - Math.abs(x / HEAD.x) ** HEAD.e - Math.abs(y / HEAD.y) ** HEAD.e) ** (1 / HEAD.e)
      pos.push(x, y, z + lift)
      if (r < RINGS) {
        const at = (rr: number, ii: number) => rr * AROUND + (ii % AROUND)
        index.push(at(r, i), at(r + 1, i), at(r + 1, i + 1), at(r, i), at(r + 1, i + 1), at(r, i + 1))
      }
    }
  const g = new THREE.BufferGeometry()
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3))
  g.setAttribute("uv", new THREE.Float32BufferAttribute(new Float32Array((pos.length / 3) * 2), 2))
  g.setIndex(index)
  g.computeVertexNormals()
  return g
}

/** A limb between two points, thicker in the middle of its length than at its ends. */
function bone(a: [number, number, number], b: [number, number, number], r: number): G {
  const from = new THREE.Vector3(...a)
  const way = new THREE.Vector3(...b).sub(from)
  const g = new THREE.CapsuleGeometry(r, Math.max(0.01, way.length() - 2 * r), 5, 14)
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), way.clone().normalize()))
  g.translate(from.x + way.x / 2, from.y + way.y / 2, from.z + way.z / 2)
  return g
}
const ball = (r: number, x: number, y: number, z: number) => place(new THREE.SphereGeometry(r, 16, 12), x, y, z)
const turned = (points: [number, number][], depth: number) =>
  new THREE.LatheGeometry(points.map(([r, y]) => new THREE.Vector2(Math.max(0.0001, r), y)), 28).scale(1, 1, depth)

export class Robot {
  readonly group = new THREE.Group()
  private body = new THREE.Group()
  private head = new THREE.Group()
  private legs = [new THREE.Group(), new THREE.Group()]
  private open: THREE.Mesh
  private flat: THREE.Mesh
  private shell = new THREE.MeshStandardMaterial({ roughness: 0.24 })
  private joint = new THREE.MeshStandardMaterial({ roughness: 0.45 })
  private visor = new THREE.MeshStandardMaterial({ roughness: 0.12 })
  private orange = new THREE.MeshStandardMaterial({ roughness: 0.34 })
  private light = new THREE.MeshBasicMaterial()
  private x: number | null = null
  private gone = 0
  private yaw = 0

  constructor(env: THREE.Texture) {
    for (const m of [this.shell, this.joint, this.visor, this.orange]) {
      m.envMap = env
      m.envMapIntensity = 0.5
    }
    const add = (to: THREE.Group, g: G, m: THREE.Material) => {
      const mesh = new THREE.Mesh(g, m)
      mesh.castShadow = m !== this.light
      to.add(mesh)
      return mesh
    }
    // legs swing from the hips
    this.legs.forEach((leg, i) => {
      const s = i ? 1 : -1
      leg.position.set(s * 0.2, 1.4, 0)
      add(leg, merge([bone([0, -0.06, 0], [s * 0.03, -0.62, 0.03], 0.145), bone([s * 0.03, -0.62, 0.02], [s * 0.05, -1.16, -0.03], 0.122), place(soft(0.15, 0.12, 0.27, 2.6, 6), s * 0.06, -1.25, 0.08)]), this.shell)
      add(leg, merge([ball(0.135, 0, 0, 0), ball(0.1, s * 0.03, -0.61, 0.03), place(block(0.3, 0.06, 0.54, 0.03, 1), s * 0.06, -1.37, 0.08)]), this.joint)
      this.group.add(leg)
    })
    add(this.body, merge([
      turned([[0, 1.29], [0.2, 1.32], [0.285, 1.4], [0.275, 1.49], [0.2, 1.54], [0, 1.56]], 0.74),
      turned([[0, 1.68], [0.24, 1.72], [0.3, 1.8], [0.37, 1.98], [0.41, 2.17], [0.375, 2.3], [0.26, 2.39], [0, 2.43]], 0.72),
      ...[-1, 1].flatMap((s) => [bone([s * 0.5, 2.16, 0.02], [s * 0.64, 1.76, 0.09], 0.115), bone([s * 0.64, 1.7, 0.12], [s * 0.48, 1.7, 0.46], 0.1)]),
    ]), this.shell)
    add(this.body, merge([
      place(new THREE.CylinderGeometry(0.2, 0.21, 0.2, 20), 0, 1.62, 0),
      place(new THREE.CylinderGeometry(0.12, 0.12, 0.2, 16), 0, 2.47, 0),
      ...[-1, 1].flatMap((s) => [ball(0.15, s * 0.45, 2.2, 0), ball(0.09, s * 0.65, 1.72, 0.1), ball(0.085, s * 0.44, 1.7, 0.54)]),
    ]), this.joint)
    add(this.body, place(soft(0.36, 0.3, 0.31, 5, 8), 0, 1.84, 0.68), this.orange)

    this.head.position.set(0, 3.02, 0)
    add(this.head, soft(HEAD.x, HEAD.y, HEAD.z, HEAD.e, 14), this.shell)
    // the band over the crown and the dials at the ears
    const band = soft(0.15, HEAD.y + 0.012, HEAD.z + 0.012, HEAD.e, 14)
    const keep = place(band, 0, 0, 0)
    const p = keep.attributes.position
    for (let i = 0; i < p.count; i++) if (p.getY(i) < 0.34) p.setXYZ(i, p.getX(i) * 0.9, Math.min(p.getY(i), 0.34), p.getZ(i) * 0.9)
    add(this.head, merge([keep, ...[-1, 1].map((s) => place(new THREE.CylinderGeometry(0.19, 0.19, 0.08, 24).rotateZ(Math.PI / 2), s * 0.72, -0.02, 0))]), this.orange)
    add(this.head, merge([-1, 1].map((s) => place(new THREE.CylinderGeometry(0.22, 0.22, 0.06, 24).rotateZ(Math.PI / 2), s * 0.69, -0.02, 0))), this.joint)
    add(this.head, onFace(0, -0.035, 0.555, 0.355, 3.4, 0.012), this.visor)
    this.open = add(this.head, merge([-1, 1].map((s) => onFace(s * 0.215, -0.03, 0.1, 0.175, 3, 0.03))), this.light)
    this.flat = add(this.head, merge([-1, 1].map((s) => onFace(s * 0.215, -0.03, 0.17, 0.08, 3, 0.03))), this.light)
    this.body.add(this.head)
    this.group.add(this.body)
  }

  /** Moves it towards `to` and draws it. Returns whether it is still on its way, and its place through `at`. */
  draw(o: { to: { x: number; z: number }; facing: number; scale: number; dt: number; t: number; stopped: boolean; jump: boolean; c: Palette }): boolean {
    const { to, c, dt, t } = o
    if (this.x === null || o.jump) this.x = to.x
    const left = to.x - this.x
    const step = Math.min(Math.abs(left), SPEED * dt * Math.min(1, 0.25 + Math.abs(left)))
    this.x += Math.sign(left) * step
    this.gone += step
    const walking = Math.abs(left) > 0.02
    const yaw = walking ? (Math.sign(left) * Math.PI) / 2.4 : o.facing
    this.yaw += (yaw - this.yaw) * (o.jump ? 1 : 1 - Math.exp(-dt * 8))
    const turning = Math.abs(yaw - this.yaw) > 0.01
    const swing = walking ? Math.sin(this.gone * 5.5) * 0.5 : 0
    this.legs[0].rotation.x = swing
    this.legs[1].rotation.x = -swing
    this.body.position.y = walking ? Math.abs(Math.cos(this.gone * 5.5)) * 0.05 : Math.sin(t * 1.6) * 0.012
    this.head.rotation.set(o.stopped ? 0.1 : 0.02, Math.sin(t * 0.7) * 0.12, Math.sin(t * 0.9) * 0.03)
    // a blink now and then
    const lid = !o.stopped && t % 4.2 < 0.13 ? 0.1 : 1
    this.open.visible = !o.stopped
    this.flat.visible = o.stopped
    this.open.scale.y = lid
    this.open.position.y = -0.03 * (1 - lid)
    this.group.position.set(this.x, 0.03, to.z)
    this.group.rotation.y = this.yaw
    this.group.scale.setScalar(SIZE * o.scale)
    this.shell.color.set(c.robot.shell)
    this.joint.color.set(c.robot.joint)
    this.visor.color.set("#050404")
    this.orange.color.set(c.robot.orange)
    this.light.color.set(o.stopped ? c.red : c.robot.eyes)
    return walking || turning
  }

  dispose() {
    this.group.traverse((o) => (o as THREE.Mesh).geometry?.dispose())
    for (const m of [this.shell, this.joint, this.visor, this.orange, this.light]) m.dispose()
  }
}
