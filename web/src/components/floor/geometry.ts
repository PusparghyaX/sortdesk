// The shapes of the model. Everything static is merged by station and material, everything that
// repeats is one geometry drawn many times.
import * as THREE from "three"
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js"
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js"
import { BELT_W, onLoop, TRACK, type Layout, type Loop, type Rect, type Station } from "./layout"

/** the materials of the model; their colours for each theme are in palette.ts */
export type Mat = "slab" | "zone" | "mark" | "body" | "steel" | "dark" | "belt" | "light" | "kraft" | "glass"

type G = THREE.BufferGeometry
const m4 = new THREE.Matrix4()

function plain(g: G): G {
  const out = g.index ? g.toNonIndexed() : g
  for (const k of Object.keys(out.attributes)) if (k !== "position" && k !== "normal") out.deleteAttribute(k)
  return out
}

export const place = (g: G, x = 0, y = 0, z = 0, ry = 0, rz = 0): G => {
  const out = plain(g)
  out.applyMatrix4(m4.compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, ry, rz, "YZX")), new THREE.Vector3(1, 1, 1)))
  return out
}
/** a box with softened edges, standing on y */
export function block(w: number, h: number, d: number, r = 0.04, seg = 1): G {
  const c = Math.min(r, w / 2.01, h / 2.01, d / 2.01)
  return seg > 1 ? new RoundedBoxGeometry(w, h, d, seg, c) : chamfer(w / 2, h / 2, d / 2, c)
}

/** A box with one bevel round every edge, its normals blended over the bevel: 44 triangles. */
function chamfer(a: number, b: number, c: number, r: number): G {
  type V = [number, number, number]
  const half: V = [a, b, c]
  const pos: number[] = []
  const nor: number[] = []
  // the point of a corner that lies on the face across `axis`
  const pt = (s: V, axis: number): V => half.map((h, i) => s[i] * (i === axis ? h : h - r)) as V
  const n = (s: V, axis: number): V => [0, 1, 2].map((i) => (i === axis ? s[i] : 0)) as V
  const tri = (...p: [V, number][]) => {
    const [A, B, C] = p.map(([s, x]) => pt(s, x))
    const u = B.map((v, i) => v - A[i])
    const v = C.map((q, i) => q - A[i])
    const g = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]
    // the box is round its own middle, so outwards is away from it
    const out = g[0] * (A[0] + B[0] + C[0]) + g[1] * (A[1] + B[1] + C[1]) + g[2] * (A[2] + B[2] + C[2]) > 0
    for (const [s, x] of out ? p : [p[0], p[2], p[1]]) {
      pos.push(...pt(s, x))
      nor.push(...n(s, x))
    }
  }
  const E = [-1, 1]
  for (let x = 0; x < 3; x++) {
    const y = (x + 1) % 3
    const z = (x + 2) % 3
    const at = (i: number, j: number, k: number): V => {
      const s: V = [0, 0, 0]
      s[x] = i
      s[y] = j
      s[z] = k
      return s
    }
    for (const i of E) {
      tri([at(i, -1, -1), x], [at(i, 1, -1), x], [at(i, 1, 1), x])
      tri([at(i, -1, -1), x], [at(i, 1, 1), x], [at(i, -1, 1), x])
      for (const j of E) {
        tri([at(i, j, -1), x], [at(i, j, -1), y], [at(i, j, 1), y])
        tri([at(i, j, -1), x], [at(i, j, 1), y], [at(i, j, 1), x])
      }
    }
  }
  for (const i of E) for (const j of E) for (const k of E) tri([[i, j, k], 0], [[i, j, k], 1], [[i, j, k], 2])
  const g = new THREE.BufferGeometry()
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3))
  g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3))
  return g
}
export const bar = (w: number, h: number, d: number) => new THREE.BoxGeometry(w, h, d)
export const merge = (list: G[]): G => mergeGeometries(list.map(plain))!

/** Paints a geometry with one shade, multiplied with the instance's colour. */
export function shade(g: G, v: number | [number, number, number]): G {
  const out = plain(g)
  const c = typeof v === "number" ? [v, v, v] : v
  const n = out.attributes.position.count
  const a = new Float32Array(n * 3)
  for (let i = 0; i < n; i++) a.set(c, i * 3)
  out.setAttribute("color", new THREE.BufferAttribute(a, 3))
  return out
}
export const mergeShaded = (list: G[]): G => mergeGeometries(list)!

/** A flat plate with round corners and a bevelled top edge; its top is at y. */
export function plate(r: Rect, y: number, h: number, corner: number, bevel = 0.05): G {
  const x0 = r.x0 + bevel, x1 = r.x1 - bevel, z0 = r.z0 + bevel, z1 = r.z1 - bevel
  const s = new THREE.Shape()
  s.moveTo(x0 + corner, z0)
  s.lineTo(x1 - corner, z0)
  s.absarc(x1 - corner, z0 + corner, corner, -Math.PI / 2, 0, false)
  s.lineTo(x1, z1 - corner)
  s.absarc(x1 - corner, z1 - corner, corner, 0, Math.PI / 2, false)
  s.lineTo(x0 + corner, z1)
  s.absarc(x0 + corner, z1 - corner, corner, Math.PI / 2, Math.PI, false)
  s.lineTo(x0, z0 + corner)
  s.absarc(x0 + corner, z0 + corner, corner, Math.PI, Math.PI * 1.5, false)
  const g = new THREE.ExtrudeGeometry(s, { depth: Math.max(0.001, h - 2 * bevel), bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 2, curveSegments: 6 })
  g.rotateX(Math.PI / 2)
  g.translate(0, y - bevel, 0)
  return plain(g)
}

/** Sweeps a cross-section [offset, height] along the whole sorter loop. */
function sweep(l: Loop, profile: [number, number][], steps = 60): G {
  const pos: number[] = []
  const nor: number[] = []
  const ring = Array.from({ length: steps + 1 }, (_, i) => (i / steps) * l.length)
  for (let k = 0; k < profile.length; k++) {
    const [o0, y0] = profile[k]
    const [o1, y1] = profile[(k + 1) % profile.length]
    const len = Math.hypot(o1 - o0, y1 - y0) || 1
    const no = (y0 - y1) / len
    const ny = (o1 - o0) / len
    for (let i = 0; i < steps; i++) {
      const v = (s: number, o: number, y: number) => {
        const p = onLoop(l, s, o)
        const c = onLoop(l, s, 0)
        const u = onLoop(l, s, 1)
        pos.push(p.x, y, p.z)
        nor.push((u.x - c.x) * no, ny, (u.z - c.z) * no)
      }
      const a = ring[i], b = ring[i + 1]
      v(a, o0, y0); v(a, o1, y1); v(b, o1, y1)
      v(a, o0, y0); v(b, o1, y1); v(b, o0, y0)
    }
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3))
  g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3))
  return g
}

export const TRACK_Y = 1.12
export const BELT_Y = 1.0
export const CHUTE = { from: TRACK + 0.04, to: 1.62, y0: 1.02, y1: 0.62 }
export const CAGE_AT = 2.02 // from the middle of the track

/** Everything that never moves, by station and material. */
export function building(l: Layout): { station: Station | null; mat: Mat; geo: G }[] {
  const parts = new Map<string, G[]>()
  const add = (station: Station | null, mat: Mat, g: G) => {
    const k = `${station ?? ""}|${mat}`
    parts.set(k, [...(parts.get(k) ?? []), plain(g)])
  }
  const { slab, zones, loop } = l

  add(null, "slab", plate(slab, 0, 0.5, 0.5, 0.06))

  // the areas are felt as a second, thinner layer on the floor
  const inset = (r: Rect, a: number): Rect => ({ x0: r.x0 + a, x1: r.x1 - a, z0: r.z0 + a, z1: r.z1 - a })
  const gutter = 0.16
  add("unload", "zone", plate(inset(zones.unload, gutter), 0.03, 0.03, 0.36, 0.01))
  add("induct", "zone", plate(inset(zones.induct, gutter), 0.03, 0.03, 0.36, 0.01))
  add("sorter", "zone", plate(inset(zones.sorter, gutter), 0.03, 0.03, 0.36, 0.01))
  add("manual_sort", "zone", plate(inset(zones.manual_sort, gutter), 0.03, 0.03, 0.36, 0.01))
  add("load", "zone", plate(inset(zones.load, gutter), 0.03, 0.03, 0.36, 0.01))

  // dock doors on both ends, cut away above the frame
  for (const side of [-1, 1] as const) {
    const st: Station = side < 0 ? "unload" : "load"
    const x = side < 0 ? slab.x0 + 0.1 : slab.x1 - 0.1
    for (const z of l.docks) {
      for (const e of [-1, 1]) add(st, "body", place(block(0.16, 2.3, 0.14, 0.03), x, 1.15, z + e * 0.92))
      add(st, "body", place(block(0.2, 0.24, 1.98, 0.04), x, 2.3, z))
      add(st, "dark", place(bar(0.5, 0.02, 1.5), x - side * 0.28, 0.045, z))
      for (const e of [-1, 1]) add(st, "dark", place(bar(0.1, 0.3, 0.16), x + side * 0.12, -0.2, z + e * 0.72))
    }
  }

  // the walkway along the front, painted on the floor
  const wx0 = zones.unload.x0 + 1.2
  const wx1 = zones.load.x1 - 1.2
  for (let x = wx0; x < wx1 - 0.5; x += 1.15) add(null, "mark", place(bar(0.62, 0.012, 0.055), x + 0.31, 0.033, slab.z1 - 0.62))

  // pallets
  for (const p of l.pallets) add("unload", "steel", pallet(p.x, p.z))
  for (const p of l.piles.slice(0, 5)) add("induct", "steel", pallet(p.x, p.z))

  // induct belts: a slim body on legs, dark belt, end drum
  for (const b of l.belts) {
    const len = b.x1 - b.x0
    const mid = (b.x0 + b.x1) / 2
    for (const e of [-1, 1]) add("induct", "body", place(block(len, 0.2, 0.07, 0.03), mid, BELT_Y - 0.06, b.z + e * (BELT_W / 2)))
    add("induct", "belt", place(block(len - 0.04, 0.12, BELT_W - 0.08, 0.05), mid, BELT_Y - 0.06, b.z))
    add("induct", "dark", place(bar(len - 0.3, 0.12, BELT_W - 0.3), mid, BELT_Y - 0.2, b.z))
    const legs = Math.max(2, Math.round(len / 1.8))
    for (let i = 0; i < legs; i++)
      for (const e of [-1, 1]) add("induct", "steel", place(bar(0.08, BELT_Y - 0.14, 0.08), b.x0 + 0.25 + (i * (len - 0.9)) / (legs - 1), (BELT_Y - 0.14) / 2, b.z + e * 0.34))
  }

  // the cross-belt loop
  add("sorter", "dark", sweep(loop, [[-0.34, 0.8], [-0.34, 1.0], [0.34, 1.0], [0.34, 0.8]]))
  for (const e of [-1, 1]) {
    const a = e * TRACK
    add("sorter", "body", sweep(loop, [[a - 0.05, 0.84], [a - 0.05, 1.13], [a - 0.03, 1.15], [a + 0.03, 1.15], [a + 0.05, 1.13], [a + 0.05, 0.84]]))
  }
  const feet = Math.round(loop.length / 2.1)
  for (let i = 0; i < feet; i++)
    for (const e of [-1, 1]) {
      const p = onLoop(loop, ((i + 0.5) * loop.length) / feet, e * 0.4)
      add("sorter", "steel", place(bar(0.09, 0.84, 0.09), p.x, 0.42, p.z, p.yaw))
    }

  // chutes, each ending over a cage; one goes on to the manual table by a short belt
  l.chutes.forEach((c, i) => {
    const zAt = (off: number) => loop.cz + c.side * (loop.r + off)
    const run = CHUTE.to - CHUTE.from
    const tilt = Math.atan2(CHUTE.y0 - CHUTE.y1, run)
    const chute = merge([
      place(block(0.84, 0.05, Math.hypot(run, CHUTE.y0 - CHUTE.y1), 0.02)),
      ...[-1, 1].map((e) => place(block(0.04, 0.2, Math.hypot(run, CHUTE.y0 - CHUTE.y1), 0.015), e * 0.42, 0.08)),
    ])
    chute.applyMatrix4(new THREE.Matrix4().makeRotationX(c.side * tilt))
    add("sorter", "steel", place(chute, c.x, (CHUTE.y0 + CHUTE.y1) / 2, zAt((CHUTE.from + CHUTE.to) / 2)))
    if (i === l.reject) {
      const z0 = zAt(CHUTE.to - 0.05)
      const z1 = l.table.z - l.table.d / 2 - 0.05
      const len = z1 - z0
      for (const e of [-1, 1]) add("manual_sort", "body", place(block(0.05, 0.14, len, 0.02), c.x + e * 0.4, 0.58, (z0 + z1) / 2))
      add("manual_sort", "belt", place(block(0.74, 0.09, len, 0.03), c.x, 0.56, (z0 + z1) / 2))
      for (const e of [-1, 1]) add("manual_sort", "steel", place(bar(0.07, 0.52, 0.07), c.x + e * 0.34, 0.26, z1 - 0.3))
    }
  })

  // a slim control cabinet inside the loop, and the mast that carries the sorter's light
  add("sorter", "body", place(block(1.5, 1.0, 0.6, 0.06, 2), (loop.cx0 + loop.cx1) / 2 + 0.9, 0.53, loop.cz - 0.4))
  add("sorter", "glass", place(block(0.5, 0.3, 0.03, 0.01), (loop.cx0 + loop.cx1) / 2 + 0.6, 0.76, loop.cz - 0.09))

  // the manual table
  const t = l.table
  add("manual_sort", "light", place(block(t.w, 0.09, t.d, 0.04, 2), t.x, 1.0, t.z))
  add("manual_sort", "steel", place(bar(t.w - 0.3, 0.05, t.d - 0.25), t.x, 0.4, t.z))
  for (const ex of [-1, 1]) for (const ez of [-1, 1]) add("manual_sort", "steel", place(bar(0.08, 0.96, 0.08), t.x + ex * (t.w / 2 - 0.14), 0.48, t.z + ez * (t.d / 2 - 0.12)))

  // the back wall, cut low so it only closes the room
  add(null, "slab", place(block(slab.x1 - slab.x0 - 1, 0.7, 0.16, 0.05), 0, 0.33, slab.z0 + 0.14))

  return Array.from(parts, ([k, list]) => {
    const [st, mat] = k.split("|")
    return { station: (st || null) as Station | null, mat: mat as Mat, geo: merge(list) }
  })
}

const pallet = (x: number, z: number) =>
  merge([place(bar(1.24, 0.05, 1.2), x, 0.17, z), ...[-0.5, 0, 0.5].map((dz) => place(bar(1.24, 0.12, 0.12), x, 0.09, z + dz))])

/** A parcel of unit size: rounded, with a strip of tape. */
export function parcelGeometry(): G {
  return mergeShaded([
    shade(block(1, 1, 1, 0.07, 1), 1),
    shade(place(new THREE.PlaneGeometry(0.2, 0.9).rotateX(-Math.PI / 2), 0, 0.504, 0), [0.8, 0.74, 0.66]),
    shade(place(new THREE.PlaneGeometry(0.2, 0.26), 0, 0.32, 0.504), [0.8, 0.74, 0.66]),
  ])
}

/** A roll cage, its rear towards -x. Frame only; the load is a second geometry. */
export const CAGE = { w: 0.98, d: 0.8, h: 1.62 }
export function cageGeometry(): { frame: G; load: G } {
  const { w, d, h } = CAGE
  const f: G[] = [place(bar(w, 0.07, d), 0, 0.22, 0)]
  for (const x of [-1, 1]) for (const z of [-1, 1]) {
    f.push(place(bar(0.05, h - 0.2, 0.05), (x * (w - 0.05)) / 2, 0.2 + (h - 0.2) / 2, (z * (d - 0.05)) / 2))
    f.push(place(new THREE.CylinderGeometry(0.09, 0.09, 0.06, 6).rotateX(Math.PI / 2), x * (w / 2 - 0.13), 0.09, z * (d / 2 - 0.1)))
  }
  for (const y of [0.62, 1.1, h]) {
    for (const z of [-1, 1]) f.push(place(bar(w, 0.035, 0.035), 0, y, (z * (d - 0.05)) / 2))
    for (const x of [-1, 1]) f.push(place(bar(0.035, 0.035, d), (x * (w - 0.05)) / 2, y, 0))
  }
  for (const z of [-1, 1]) for (const x of [-0.2, 0.2]) f.push(place(bar(0.025, h - 0.3, 0.025), x, 0.25 + (h - 0.3) / 2, (z * (d - 0.05)) / 2))
  const b = (bw: number, bh: number, bd: number, x: number, y: number, z: number, v: number) => shade(place(bar(bw, bh, bd), x, y, z), v)
  return {
    frame: merge(f),
    load: mergeShaded([
      b(0.44, 0.4, 0.66, -0.23, 0.46, 0, 0.94), b(0.42, 0.34, 0.66, 0.22, 0.43, 0, 1.04),
      b(0.5, 0.36, 0.66, -0.19, 0.85, 0, 1.06), b(0.36, 0.44, 0.66, 0.25, 0.83, 0, 0.9),
      b(0.4, 0.3, 0.6, -0.22, 1.19, 0.02, 0.98), b(0.4, 0.22, 0.56, 0.21, 1.17, -0.02, 1.08),
    ]),
  }
}

/** A short box truck backed onto a door on its right: the body ends at x = 0, the cab points to -x. */
export function truckGeometry(): { box: G; cab: G; dark: G; lamp: G } {
  const y0 = -0.5
  const wheel = (x: number, z: number) => place(new THREE.CylinderGeometry(0.34, 0.34, 0.24, 11).rotateX(Math.PI / 2), x, y0 + 0.34, z)
  const W = 1.7
  return {
    box: merge([
      place(block(2.7, 2.0, W, 0.06, 1), -1.42, 1.11, 0),
      // ribs along the sides, one of the things that makes it a truck and not a brick
      ...[-1, 1].flatMap((e) => [place(bar(2.6, 0.05, 0.03), -1.42, 0.32, e * (W / 2 + 0.005)), place(bar(2.6, 0.05, 0.03), -1.42, 1.9, e * (W / 2 + 0.005))]),
    ]),
    cab: merge([place(block(1.12, 1.45, W - 0.08, 0.2, 2), -3.44, 0.57, 0), place(block(0.7, 0.3, W - 0.3, 0.12, 1), -3.28, 1.36, 0)]),
    dark: merge([
      place(bar(3.7, 0.16, W - 0.5), -2.0, 0.02, 0),
      ...[-0.7, -1.42, -3.45].flatMap((x) => [wheel(x, W / 2 - 0.13), wheel(x, -W / 2 + 0.13)]),
      place(bar(0.05, 0.52, W - 0.36), -3.995, 0.9, 0),
      ...[-1, 1].map((e) => place(bar(0.52, 0.46, 0.04), -3.46, 0.92, e * (W / 2 - 0.045))),
      place(block(0.1, 0.18, W - 0.12, 0.04), -3.99, -0.12, 0),
      place(bar(0.03, 1.7, W - 0.2), -0.055, 1.1, 0),
    ]),
    lamp: merge([-1, 1].map((e) => place(bar(0.04, 0.11, 0.26), -4.005, 0.24, e * 0.58))),
  }
}

/** Lying on the roof of a truck: how full it is. One metre long from its start, stretched to the share. */
export const GAUGE = { from: -0.3, length: 2.26, w: 0.34, y: 2.115 }
export const gaugeGeometry = (): G => place(bar(1, 0.02, GAUGE.w), -0.5, 0, 0)

/** The mark of an unmanned place: a thin ring round two shoe prints. */
export function vacantGeometry(): G {
  const ring = new THREE.RingGeometry(0.34, 0.385, 40).rotateX(-Math.PI / 2)
  const sole = (e: number) => {
    const s = new THREE.CircleGeometry(0.075, 12)
    s.scale(1, 1.9, 1)
    s.rotateX(-Math.PI / 2)
    s.translate(e * 0.115, 0, 0)
    return s
  }
  return merge([ring, sole(1), sole(-1)])
}
