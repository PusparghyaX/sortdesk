// The people. A figure is posed by numbers (where the hands and feet are, how the body leans); two-bone
// joints fill in elbows and knees. Work is a function of time, so a paused clock is a still photograph.
import * as THREE from "three"
import { block, merge, mergeShaded, place, shade } from "./geometry"
import type { Palette } from "./palette"

type G = THREE.BufferGeometry

// --- pose -------------------------------------------------------------------------------------------
/** x z yaw | hip lean twist nod turn | left foot, right foot, left hand, right hand (x y z each) */
export type Pose = Float32Array
export const P = { X: 0, Z: 1, YAW: 2, HIP: 3, LEAN: 4, TWIST: 5, NOD: 6, TURN: 7, LF: 8, RF: 11, LH: 14, RH: 17, SIZE: 20 } as const
export const newPose = (): Pose => new Float32Array(P.SIZE)

const HIP = 1.0
const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v))
export const ease = (v: number) => {
  const t = clamp(v)
  return t * t * (3 - 2 * t)
}
/** 0 before a, 1 after b, smooth between */
export const step = (t: number, a: number, b: number) => ease((t - a) / (b - a))
export const mix = (a: number, b: number, t: number) => a + (b - a) * t
export const turnTo = (a: number, b: number, t: number) => {
  let d = (b - a) % (2 * Math.PI)
  if (d > Math.PI) d -= 2 * Math.PI
  if (d < -Math.PI) d += 2 * Math.PI
  return a + d * t
}

const set3 = (p: Pose, i: number, x: number, y: number, z: number) => {
  p[i] = x
  p[i + 1] = y
  p[i + 2] = z
}
export const hands = (p: Pose, lx: number, ly: number, lz: number, rx = -lx, ry = ly, rz = lz) => {
  set3(p, P.LH, lx, ly, lz)
  set3(p, P.RH, rx, ry, rz)
}

export function blend(out: Pose, a: Pose, b: Pose, t: number) {
  for (let i = 0; i < P.SIZE; i++) out[i] = i === P.YAW ? turnTo(a[i], b[i], t) : mix(a[i], b[i], t)
}

/** Standing at ease; each person their own way. */
export function stand(p: Pose, seed: number, t = 0) {
  const s = seed % 3
  const side = seed % 2 ? 1 : -1
  const sway = Math.sin(t * 0.9 + seed * 2.1) * 0.012
  p[P.HIP] = HIP - 0.015
  p[P.LEAN] = 0.02
  p[P.TWIST] = side * 0.08 + sway
  p[P.NOD] = 0.06
  p[P.TURN] = side * 0.3
  set3(p, P.LF, 0.15, 0, side > 0 ? 0.08 : -0.03)
  set3(p, P.RF, -0.15, 0, side > 0 ? -0.03 : 0.08)
  if (s === 0) hands(p, 0.38, 0.93, 0.08) // arms at the sides
  else if (s === 1) {
    // one hand on the hip
    hands(p, 0.38, 0.93, 0.08, -0.29, 1.08, 0.08)
    if (side > 0) hands(p, 0.29, 1.08, 0.08, -0.38, 0.93, 0.08)
  } else hands(p, 0.07, 1.06, 0.3, -0.07, 1.04, 0.31) // hands together in front
}

const STRIDE = 0.86
/** Legs and body of a walk after `dist` metres; `w` fades it to standing. */
export function walk(p: Pose, dist: number, w = 1, arms = true) {
  const phase = dist / (STRIDE / 0.58)
  const foot = (i: number, x: number, off: number) => {
    const f = (((phase + off) % 1) + 1) % 1
    let z: number
    let y = 0
    if (f < 0.58) z = STRIDE * (0.5 - f / 0.58)
    else {
      const k = (f - 0.58) / 0.42
      z = STRIDE * (ease(k) - 0.5)
      y = Math.sin(k * Math.PI) * 0.15
    }
    set3(p, i, mix(p[i], x, w), mix(p[i + 1], y, w), mix(p[i + 2], z, w))
  }
  foot(P.LF, 0.1, 0)
  foot(P.RF, -0.1, 0.5)
  const a = phase * 2 * Math.PI
  p[P.HIP] = mix(p[P.HIP], HIP - 0.045 + Math.cos(a * 2) * 0.018, w)
  p[P.LEAN] = mix(p[P.LEAN], 0.07, w)
  p[P.TWIST] = mix(p[P.TWIST], -Math.cos(a) * 0.12, w)
  if (arms) {
    const swing = Math.cos(a) * 0.27
    hands(p, 0.36, 0.98, 0.06 - swing, -0.36, 0.98, 0.06 + swing)
  }
}

export type Held = { x: number; y: number; z: number; yaw: number; on: number }

/** Picks a parcel in the truck, turns, carries it `reach` metres to the pallet, sets it down, walks back. */
export function unloading(p: Pose, spot: { x: number; z: number }, reach: number, u: number, held: Held) {
  const out = Math.PI / 2
  const go = step(u, 0.22, 0.44)
  const back = step(u, 0.7, 0.92)
  const x = go - back
  const d = go * reach + back * reach
  p[P.X] = spot.x + x * reach
  p[P.Z] = spot.z
  p[P.YAW] = u < 0.6 ? mix(-out, out, step(u, 0.13, 0.25)) : mix(out, out + Math.PI, step(u, 0.62, 0.74))
  p[P.HIP] = HIP
  p[P.LEAN] = 0
  p[P.TWIST] = 0
  p[P.NOD] = 0.1
  p[P.TURN] = 0
  set3(p, P.LF, 0.15, 0, 0.05)
  set3(p, P.RF, -0.15, 0, -0.05)
  const moving = Math.max(step(u, 0.2, 0.25) * (1 - step(u, 0.41, 0.46)), step(u, 0.68, 0.73) * (1 - step(u, 0.89, 0.94)))
  walk(p, d, moving, true)
  if (!moving) hands(p, 0.36, 0.98, 0.06)
  // reach into the truck, then hold it against the chest, then bend to the pallet
  const grab = step(u, 0.0, 0.07) - step(u, 0.09, 0.15)
  const hold = step(u, 0.02, 0.09) * (1 - step(u, 0.57, 0.62))
  const down = step(u, 0.44, 0.52) - step(u, 0.58, 0.66)
  p[P.LEAN] = mix(p[P.LEAN], 0.32, grab) + down * 0.62 - hold * (1 - down) * 0.05
  p[P.HIP] -= down * 0.2 + grab * 0.03
  p[P.NOD] += down * 0.25
  const hy = 1.2 + grab * 0.12 - down * 0.55
  const hz = 0.42 + grab * 0.26 + down * 0.22
  hands(p, mix(p[P.LH], 0.27, hold), mix(p[P.LH + 1], hy, hold), mix(p[P.LH + 2], hz, hold), mix(p[P.RH], -0.27, hold), mix(p[P.RH + 1], hy, hold), mix(p[P.RH + 2], hz, hold))
  held.on = u > 0.05 && u < 0.6 ? 1 : 0
  held.y = hy
  held.z = hz + 0.05
  held.yaw = 0
}

/** Turns to the pile, lifts a parcel over and lays it on the belt in front. `side` is where the pile is. */
export function inducting(p: Pose, side: number, u: number, held: Held) {
  const away = step(u, 0.0, 0.16) - step(u, 0.34, 0.54)
  const put = step(u, 0.52, 0.64) - step(u, 0.7, 0.86)
  const has = step(u, 0.12, 0.2) * (1 - step(u, 0.66, 0.74))
  p[P.HIP] = HIP - 0.03 - away * 0.05
  p[P.LEAN] = 0.04 + put * 0.26 + away * 0.16
  p[P.TWIST] = side * away * 1.15
  p[P.NOD] = 0.18
  p[P.TURN] = side * away * 0.25
  set3(p, P.LF, 0.17, 0, side > 0 ? -0.06 : 0.1)
  set3(p, P.RF, -0.17, 0, side > 0 ? 0.1 : -0.06)
  const hy = 1.17 + (1 - put) * 0.08 - away * 0.06
  const hz = 0.4 + put * 0.22 + away * 0.06
  hands(p, mix(0.3, 0.22, has), hy, hz)
  held.on = u > 0.15 && u < 0.68 ? 1 : 0
  held.y = hy
  held.z = hz + 0.04
  held.yaw = 0
}

/** Scans the parcel on the table and slides it to one side. */
export function sorting(p: Pose, u: number, hand: number, held: Held) {
  const scan = step(u, 0.12, 0.26) - step(u, 0.5, 0.62)
  const slide = step(u, 0.62, 0.8) - step(u, 0.9, 1.0)
  p[P.HIP] = HIP - 0.01
  p[P.LEAN] = 0.15 + scan * 0.06
  p[P.TWIST] = hand * (slide * 0.35 - 0.04)
  p[P.NOD] = 0.34
  p[P.TURN] = hand * slide * 0.2
  set3(p, P.LF, 0.16, 0, 0.05)
  set3(p, P.RF, -0.16, 0, -0.06)
  const hx = 0.17
  // the scanner hand comes over the parcel; the other keeps it still
  const tool: [number, number, number] = [mix(0.24, 0.05, scan), mix(1.16, 1.42, scan), mix(0.36, 0.46, scan)]
  const keep: [number, number, number] = [-hx, 1.16, 0.46]
  if (hand > 0) hands(p, ...tool, ...keep)
  else hands(p, -keep[0], keep[1], keep[2], -tool[0], tool[1], tool[2])
  held.on = 1
  held.y = 1.17
  held.z = 0.5
  held.x = hand * slide * 0.42
  held.yaw = 0.18
}

/** Pushes a roll cage `reach` metres into the truck and comes back for the next. Returns the cage's way. */
export function pushing(p: Pose, spot: { x: number; z: number }, reach: number, u: number): number {
  const out = Math.PI / 2
  const go = step(u, 0.04, 0.42)
  const back = step(u, 0.58, 0.9)
  const x = go - back
  p[P.X] = spot.x + x * reach
  // back past the next cage, which is rolled up meanwhile
  p[P.Z] = spot.z + 0.78 * (step(u, 0.52, 0.66) - step(u, 0.84, 0.97))
  p[P.YAW] = u < 0.7 ? mix(out, -out, step(u, 0.48, 0.6)) : mix(-out, -out - Math.PI, step(u, 0.9, 1))
  p[P.HIP] = HIP
  p[P.LEAN] = 0.02
  p[P.TWIST] = 0
  p[P.NOD] = 0.05
  p[P.TURN] = 0
  set3(p, P.LF, 0.15, 0, 0.2)
  set3(p, P.RF, -0.15, 0, -0.22)
  const moving = Math.max(step(u, 0.03, 0.09) * (1 - step(u, 0.38, 0.44)), step(u, 0.57, 0.62) * (1 - step(u, 0.86, 0.92)))
  walk(p, (go + back) * reach, moving)
  if (!moving) hands(p, 0.36, 0.98, 0.06)
  const on = 1 - step(u, 0.44, 0.52) + step(u, 0.96, 1)
  p[P.LEAN] += on * 0.24
  hands(p, mix(p[P.LH], 0.3, on), mix(p[P.LH + 1], 1.2, on), mix(p[P.LH + 2], 0.56, on), mix(p[P.RH], -0.3, on), mix(p[P.RH + 1], 1.2, on), mix(p[P.RH + 2], 0.56, on))
  return go * reach + step(u, 0.4, 0.52) * 1.6
}

/** Checks a staged cage: one hand on it, the other holding the scanner. */
export function checking(p: Pose, u: number) {
  const up = Math.sin(u * 2 * Math.PI) * 0.5 + 0.5
  p[P.HIP] = HIP - 0.01
  p[P.LEAN] = 0.1
  p[P.TWIST] = 0.1
  p[P.NOD] = 0.1 + up * 0.15
  p[P.TURN] = 0
  set3(p, P.LF, 0.15, 0, 0.1)
  set3(p, P.RF, -0.15, 0, -0.08)
  hands(p, 0.24, 1.2 + up * 0.1, 0.42, -0.2, 1.5 - up * 0.35, 0.44)
}

// --- body -------------------------------------------------------------------------------------------
const THIGH = 0.47
const SHIN = 0.45
const UPPER = 0.35
const FORE = 0.33
const ANKLE = 0.1
const SHOULDER = 0.56 // above the hip
const NECK = 0.67

type Part =
  | "torso" | "vest" | "band" | "pelvis" | "thigh" | "shin" | "shoe" | "upper" | "fore" | "hand"
  | "head" | "crown" | "hairShort" | "hairBob" | "hairBun" | "cap" | "helmet" | "tool"

/** A limb along -y from the origin, tapering, with round ends. */
function limb(len: number, r0: number, r1: number, seg = 12): G {
  const pts: THREE.Vector2[] = [new THREE.Vector2(0.0001, r0)]
  for (const a of [1.1, 0.55, 0]) pts.push(new THREE.Vector2(r0 * Math.cos(a), r0 * Math.sin(a)))
  for (const a of [0, 0.55, 1.1]) pts.push(new THREE.Vector2(r1 * Math.cos(a), -len - r1 * Math.sin(a)))
  pts.push(new THREE.Vector2(0.0001, -len - r1))
  return new THREE.LatheGeometry(pts.reverse(), seg)
}
const lathe = (pts: [number, number][], seg: number, depth: number) => {
  const g = new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(Math.max(0.0001, r), y)), seg)
  g.scale(1, 1, depth)
  return g
}
const dome = (r: number, seg: number, rings: number, from = 0, to = Math.PI / 2) => new THREE.SphereGeometry(r, seg, rings, 0, Math.PI * 2, from, to)

function shapes(): Record<Part, G> {
  // heights here are above the hip joint
  const chest: [number, number][] = [[0.0, -0.05], [0.2, -0.04], [0.222, 0.06], [0.216, 0.16], [0.25, 0.32], [0.272, 0.46], [0.24, 0.57], [0.15, 0.635], [0.075, 0.66], [0.07, 0.74], [0, 0.74]]
  const over = 0.022
  const vest: [number, number][] = [[0.226 + over, 0.0], [0.236 + over, 0.02], [0.23 + over, 0.16], [0.254 + over, 0.32], [0.274 + over, 0.46], [0.246 + over, 0.57], [0.165 + over, 0.63], [0.14, 0.645]]
  const strip = (y: number, r0: number, r1: number): [number, number][] => [[r0 + 0.028, y], [r0 + 0.036, y + 0.006], [r1 + 0.036, y + 0.056], [r1 + 0.028, y + 0.062]]
  const D = 0.72

  const cap = merge([
    place(dome(0.274, 20, 7).scale(1, 0.98, 1.06), 0, 0.035, -0.005),
    place(new THREE.CylinderGeometry(0.274, 0.274, 0.06, 20, 1, true).scale(1, 1, 1.06), 0, 0.012, -0.005),
    // the peak: a flat half disc in front
    place(new THREE.CylinderGeometry(0.205, 0.205, 0.028, 12, 1, false, -Math.PI / 2, Math.PI).scale(1, 1, 0.95), 0, 0.005, 0.2),
  ])
  const helmet = merge([
    place(dome(0.282, 20, 8).scale(1, 0.98, 1.08), 0, 0.035, 0),
    place(new THREE.CylinderGeometry(0.31, 0.315, 0.032, 24).scale(1, 1, 1.14), 0, 0.03, 0.015),
  ])
  // hair is a shell a little larger than the head, open at the face
  const shell = (r: number, drop: number, back: number) => {
    const g = new THREE.SphereGeometry(r, 18, 8, Math.PI * 0.86, Math.PI * 1.28, 1.15, drop - 1.15)
    g.scale(0.98, 1.04, 1.02)
    g.translate(0, 0.01, back)
    return g
  }

  return {
    torso: lathe(chest, 16, D),
    vest: lathe(vest, 20, D + 0.02),
    band: mergeShaded([shade(lathe(strip(0.1, 0.232, 0.231), 20, D + 0.02), 1), shade(lathe(strip(0.3, 0.254, 0.264), 20, D + 0.02), 1)]),
    pelvis: lathe([[0, -0.13], [0.12, -0.12], [0.2, -0.06], [0.222, 0.02], [0.215, 0.08]], 16, 0.76),
    thigh: limb(THIGH, 0.118, 0.092),
    shin: limb(SHIN, 0.094, 0.074),
    shoe: place(block(0.155, 0.13, 0.32, 0.06, 1), 0, -0.035, 0.05),
    upper: limb(UPPER, 0.086, 0.07),
    fore: limb(FORE, 0.068, 0.052),
    hand: new THREE.SphereGeometry(0.066, 10, 8).scale(0.85, 1.1, 0.95),
    head: merge([
      new THREE.SphereGeometry(0.228, 20, 14).scale(0.94, 1.1, 0.98),
      place(new THREE.SphereGeometry(0.045, 5, 4).scale(0.6, 1, 0.8), 0.214, -0.01, 0),
      place(new THREE.SphereGeometry(0.045, 5, 4).scale(0.6, 1, 0.8), -0.214, -0.01, 0),
      place(new THREE.SphereGeometry(0.032, 6, 5).scale(0.8, 1, 0.8), 0, -0.02, 0.222),
    ]),
    // the crown is left out under a hat
    crown: place(dome(0.25, 20, 6, 0, 1.2).scale(0.98, 1.05, 1.02), 0, 0.01, -0.012),
    hairShort: shell(0.24, 1.85, -0.008),
    hairBob: shell(0.262, 2.3, -0.012),
    hairBun: merge([shell(0.244, 1.95, -0.008), place(new THREE.SphereGeometry(0.1, 9, 7), 0, 0.06, -0.27)]),
    cap,
    helmet,
    tool: merge([place(block(0.07, 0.17, 0.07, 0.02), 0, -0.02, 0.05), place(block(0.09, 0.08, 0.18, 0.025), 0, 0.08, 0.1)]),
  }
}

export type Look = { skin: string; hair: string; shirt: string; trousers: string; vest: string; cap: string; hat: "cap" | "helmet" | null; style: "hairShort" | "hairBob" | "hairBun"; tall: number; wide: number; sleeves: boolean }

const pick = <T,>(list: T[], n: number) => list[((n % list.length) + list.length) % list.length]
/** The same person always looks the same; neighbours look different. */
export function lookOf(id: number, c: Palette): Look {
  const h = (id * 2654435761) >>> 0
  const style = pick(["hairShort", "hairBob", "hairShort", "hairBun", "hairShort"] as const as Look["style"][], id)
  const woman = style !== "hairShort"
  return {
    skin: pick(c.skin, id * 3 + (h >>> 28)),
    hair: pick(c.hair, h >>> 9),
    shirt: pick(c.shirt, id * 2 + (h >>> 30)),
    trousers: pick(c.trousers, h >>> 14),
    vest: pick(c.vest, h >>> 5),
    cap: pick(c.cap, id + (h >>> 29)),
    hat: pick(["helmet", "helmet", "cap", "helmet", null, "helmet", "cap"] as Look["hat"][], id),
    style,
    tall: (woman ? 0.965 : 1.0) + ((h >>> 20) % 5) * 0.011,
    wide: woman ? 0.92 : 1.02,
    sleeves: (h >>> 17) % 3 !== 0,
  }
}

const UP = new THREE.Vector3(0, 1, 0)
const TWO: Part[] = ["thigh", "shin", "shoe", "upper", "fore", "hand"]

/** Draws any number of figures with one draw call a body part. */
export class Crowd {
  readonly meshes: Record<Part, THREE.InstancedMesh>
  private n = {} as Record<Part, number>
  private root = new THREE.Matrix4()
  private body = new THREE.Matrix4()
  private m = new THREE.Matrix4()
  private q = new THREE.Quaternion()
  private e = new THREE.Euler()
  private one = new THREE.Vector3(1, 1, 1)
  private v = Array.from({ length: 10 }, () => new THREE.Vector3())
  private col = new THREE.Color()

  constructor(max: number, material: THREE.Material) {
    const g = shapes()
    this.meshes = {} as Record<Part, THREE.InstancedMesh>
    for (const k of Object.keys(g) as Part[]) {
      const mesh = new THREE.InstancedMesh(merge([g[k]]), material, TWO.includes(k) ? max * 2 : max)
      mesh.setColorAt(0, this.col.set("#ffffff")) // makes the colour buffer
      mesh.frustumCulled = false
      mesh.receiveShadow = true
      this.meshes[k] = mesh
    }
  }
  begin() {
    for (const k of Object.keys(this.meshes) as Part[]) this.n[k] = 0
  }
  end() {
    for (const k of Object.keys(this.meshes) as Part[]) {
      const mesh = this.meshes[k]
      mesh.count = this.n[k]
      mesh.visible = mesh.count > 0
      mesh.instanceMatrix.needsUpdate = true
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
    }
  }
  private put(k: Part, m: THREE.Matrix4, color: string, fade: THREE.Color | null, dim: number) {
    const i = this.n[k]++
    const mesh = this.meshes[k]
    mesh.setMatrixAt(i, m)
    this.col.set(color)
    if (fade && dim > 0) this.col.lerp(fade, dim)
    mesh.setColorAt(i, this.col)
  }
  /** The matrix that lays a limb from a towards b. */
  private along(a: THREE.Vector3, b: THREE.Vector3): THREE.Matrix4 {
    const d = this.v[9].subVectors(a, b).normalize()
    this.q.setFromUnitVectors(UP, d)
    return this.m.compose(a, this.q, this.one)
  }
  /** Where the elbow or knee goes, bending towards `pole`; pulls `end` in if it is out of reach. */
  private joint(a: THREE.Vector3, end: THREE.Vector3, l1: number, l2: number, pole: THREE.Vector3, out: THREE.Vector3) {
    const dir = this.v[8].subVectors(end, a)
    let d = dir.length()
    dir.divideScalar(d || 1)
    if (d > (l1 + l2) * 0.997) {
      d = (l1 + l2) * 0.997
      end.copy(a).addScaledVector(dir, d)
    }
    const x = (l1 * l1 - l2 * l2 + d * d) / (2 * d)
    const h = Math.sqrt(Math.max(0, l1 * l1 - x * x))
    pole.addScaledVector(dir, -pole.dot(dir)).normalize()
    out.copy(a).addScaledVector(dir, x).addScaledVector(pole, h)
  }

  add(p: Pose, look: Look, c: Palette, scale: number, o: { vest?: string; tool?: number; fade?: THREE.Color; dim?: number } = {}) {
    const { v } = this
    const fade = o.fade ?? null
    const dim = o.dim ?? 0
    const s = scale * look.tall
    this.q.setFromAxisAngle(UP, p[P.YAW])
    this.root.compose(v[0].set(p[P.X], 0.03, p[P.Z]), this.q, v[1].set(s, s, s))
    // the upper body: from the hip, leaning in the direction it is turned
    this.e.set(p[P.LEAN], p[P.TWIST], 0, "YXZ")
    this.body.compose(v[0].set(0, p[P.HIP], 0), this.q.setFromEuler(this.e), v[1].set(look.wide, 1, 1))
    const upper = new THREE.Matrix4().multiplyMatrices(this.root, this.body)
    this.put("torso", upper, look.shirt, fade, dim)
    this.put("vest", upper, o.vest ?? look.vest, fade, dim)
    this.put("band", upper, c.band, fade, dim)
    this.e.set(p[P.LEAN] * 0.25, p[P.TWIST] * 0.3, 0, "YXZ")
    this.put("pelvis", this.m.compose(v[0].set(0, p[P.HIP], 0), this.q.setFromEuler(this.e), v[1].set(look.wide, 1, 1)).premultiply(this.root), look.trousers, fade, dim)

    // the head keeps some of its level when the body bends
    this.e.set(p[P.NOD] - p[P.LEAN] * 0.45, p[P.TURN], 0, "YXZ")
    const head = new THREE.Matrix4().compose(v[0].set(0, NECK + 0.24, 0.02), this.q.setFromEuler(this.e), v[1].set(1 / look.wide, 1, 1)).premultiply(upper)
    this.put("head", head, look.skin, fade, dim)
    this.put(look.style, head, look.hair, fade, dim)
    this.put(look.hat ?? "crown", head, look.hat ? look.cap : look.hair, fade, dim)

    const ct = Math.cos(p[P.TWIST])
    const st = Math.sin(p[P.TWIST])
    for (const side of [1, -1]) {
      const a = v[2]
      const end = v[3]
      const mid = v[4]
      const pole = v[5]
      // leg
      const f = side > 0 ? P.LF : P.RF
      a.set(side * 0.115 * look.wide, p[P.HIP] - 0.03, 0)
      end.set(p[f], p[f + 1] + ANKLE, p[f + 2])
      this.joint(a, end, THIGH, SHIN, pole.set(side * 0.12, 0, 1), mid)
      this.put("thigh", this.along(a, mid).premultiply(this.root), look.trousers, fade, dim)
      this.put("shin", this.along(mid, end).premultiply(this.root), look.trousers, fade, dim)
      this.e.set(Math.min(0.5, p[f + 1] * 2.4), side * 0.16, 0, "YXZ")
      this.put("shoe", this.m.compose(end, this.q.setFromEuler(this.e), this.one).premultiply(this.root), c.shoe, fade, dim)
      // arm: hands are given in the turned body's frame
      const h = side > 0 ? P.LH : P.RH
      a.set(side * 0.285, SHOULDER, 0).applyMatrix4(this.body)
      end.set(p[h] * ct + p[h + 2] * st, p[h + 1], -p[h] * st + p[h + 2] * ct)
      this.joint(a, end, UPPER, FORE, pole.set(side * 0.7 * ct, -0.75, -side * 0.7 * st - 0.35), mid)
      this.put("upper", this.along(a, mid).premultiply(this.root), look.shirt, fade, dim)
      this.put("fore", this.along(mid, end).premultiply(this.root), look.sleeves ? look.shirt : look.skin, fade, dim)
      const m = this.along(mid, end)
      m.setPosition(end)
      m.premultiply(this.root)
      this.put("hand", m, look.skin, fade, dim)
      if (o.tool === side) {
        this.e.set(0.5, p[P.TWIST], 0, "YXZ")
        this.put("tool", this.m.compose(end, this.q.setFromEuler(this.e), this.one).premultiply(this.root), c.tyre, fade, dim)
      }
    }
  }
  dispose() {
    for (const m of Object.values(this.meshes)) {
      m.geometry.dispose()
      m.dispose()
    }
  }
}
