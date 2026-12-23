// Where everything stands on the floor, in metres: x runs with the parcels, z towards the viewer.
// One topology in three widths, so a narrow screen gets a shorter line rather than a smaller one.

export type Station = "unload" | "induct" | "sorter" | "manual_sort" | "load"
export type Role = Exclude<Station, "sorter">
export const STATIONS: Station[] = ["unload", "induct", "sorter", "manual_sort", "load"]
export const ROLES: Role[] = ["unload", "induct", "manual_sort", "load"]
/** What a pointer can rest on: a truck, the people of a station, a place nobody stands at, what waits there,
 *  the machine, or just its floor. */
export type Hit = { kind: "truck"; key: string } | { kind: "people" | "gap" | "queue" | "machine" | "floor"; station: Station }
/** Where the thing is on the page, for its label. */
export type Box = { x: number; top: number; bottom: number }

/** the most figures drawn at one station */
export const CAP = 16

export type Rect = { x0: number; x1: number; z0: number; z1: number }
/** A place for one person; `lane` is the door, belt or side of the table they work at. */
export type Spot = { x: number; z: number; yaw: number; lane: number; kind: number }
export type Variant = "compact" | "normal" | "wide"

export type Loop = { cx0: number; cx1: number; cz: number; r: number; straight: number; length: number }
export type Chute = { x: number; side: 1 | -1; s: number }

export type Layout = {
  variant: Variant
  yaw: number
  pitch: number
  /** figures are drawn larger on a phone, so they stay people */
  figure: number
  slab: Rect
  zones: Record<Station, Rect>
  docks: number[]
  /** the places in the yard behind the building, left to right, for trucks that have no door yet */
  yard: number[]
  belts: { z: number; x0: number; x1: number }[]
  loop: Loop
  chutes: Chute[]
  /** the chute that feeds the manual table instead of a cage */
  reject: number
  table: { x: number; z: number; w: number; d: number }
  pallets: { x: number; z: number }[]
  piles: { x: number; z: number }[]
  staged: { x: number; z: number }[]
  spots: Record<Role, Spot[]>
  blocks: Rect[]
}

const WIDTHS: Record<Variant, { unload: number; induct: number; sorter: number; load: number; yaw: number; pitch: number; figure: number }> = {
  compact: { unload: 6.4, induct: 5.6, sorter: 10.2, load: 5.6, yaw: 33, pitch: 40, figure: 1.32 },
  normal: { unload: 8.2, induct: 7.4, sorter: 13, load: 7.4, yaw: 11, pitch: 33, figure: 1.12 },
  wide: { unload: 9.4, induct: 9.6, sorter: 18, load: 9, yaw: 9, pitch: 33, figure: 1.12 },
}

export const DOCKS = 8
export const DOCK_PITCH = 2.12
const HALF_DEPTH = 8.7
export const BELT_W = 0.92
export const TRACK = 0.5 // half width of the sorter track

export function variantFor(w: number, h: number): Variant {
  if (w < 620) return "compact"
  return w / Math.max(1, h) > 3 ? "wide" : "normal"
}

const face = (x: number, z: number) => Math.atan2(x, z)

export function makeLayout(variant: Variant): Layout {
  const w = WIDTHS[variant]
  const total = w.unload + w.induct + w.sorter + w.load
  const left = -total / 2
  const xI = left + w.unload
  const xS = xI + w.induct
  const xL = xS + w.sorter
  const right = -left
  const slab = { x0: left, x1: right, z0: -HALF_DEPTH, z1: HALF_DEPTH }
  const docks = Array.from({ length: DOCKS }, (_, i) => (i - (DOCKS - 1) / 2) * DOCK_PITCH)

  const places = Math.floor((total - 0.6) / DOCK_PITCH)
  const yard = Array.from({ length: places }, (_, i) => (i - (places - 1) / 2) * DOCK_PITCH)

  const r = 2.9
  const cz = -1.9
  const cx0 = xS + r + 0.3
  const cx1 = xL - r - 0.75
  const straight = cx1 - cx0
  const loop: Loop = { cx0, cx1, cz, r, straight, length: 2 * straight + 2 * Math.PI * r }

  const belts = [-2.35, 0, 2.35].map((dz) => ({ z: cz + dz, x0: xI + 1.5, x1: cx0 - Math.sqrt((r + TRACK) ** 2 - dz * dz) + 0.04 }))

  const n = Math.max(3, Math.floor(straight / 1.34) + 1)
  const gap = straight / (n - 1)
  const quarter = (Math.PI * r) / 2
  const chutes: Chute[] = []
  for (let i = 0; i < n; i++) chutes.push({ x: cx0 + i * gap, side: -1, s: quarter + i * gap })
  for (let i = 0; i < n; i++) chutes.push({ x: cx1 - i * gap, side: 1, s: quarter + straight + Math.PI * r + i * gap })
  const reject = n

  const table = { x: cx1 - 0.1, z: 6.35, w: 3.1, d: 0.95 }
  const zones: Record<Station, Rect> = {
    unload: { x0: left, x1: xI, z0: -HALF_DEPTH, z1: HALF_DEPTH },
    induct: { x0: xI, x1: xS, z0: -HALF_DEPTH, z1: HALF_DEPTH },
    sorter: { x0: xS, x1: xL, z0: -HALF_DEPTH, z1: 4.15 },
    manual_sort: { x0: table.x - 2.7, x1: xL, z0: 4.15, z1: HALF_DEPTH },
    load: { x0: xL, x1: right, z0: -HALF_DEPTH, z1: HALF_DEPTH },
  }

  // pallets stand at the inner side of the unloading area, one row a door, filled from the middle out
  const columns = variant === "compact" ? [xI - 1.5] : [xI - 1.55, xI - 3.0]
  const order = [3, 4, 2, 5, 1, 6, 0, 7]
  const pallets = columns.flatMap((x) => order.map((d) => ({ x, z: docks[d] })))
  const px = xI + 0.68
  const piles = [
    ...belts.map((b) => ({ x: px, z: b.z })),
    { x: px, z: cz + 4.75 },
    { x: px + 1.5, z: cz + 4.75 },
    { x: px, z: cz - 4.75 },
    { x: px, z: cz + 6.3 },
  ]
  const cols = variant === "wide" ? 3 : 2
  const staged = Array.from({ length: cols }, (_, c) => Array.from({ length: 10 }, (_, k) => ({ x: xL + 0.85 + c * 1.12, z: -7.3 + k * 1.62 }))).flat()

  const near = left + 1.1
  const spots: Record<Role, Spot[]> = {
    unload: [0, 1].flatMap((k) => order.map((d) => ({ x: near + k * 0.55, z: docks[d] + (k ? 0.5 : -0.42), yaw: -Math.PI / 2, lane: d, kind: k }))),
    induct: inductSpots(),
    manual_sort: tableSpots(),
    load: loadSpots(),
  }

  function inductSpots(): Spot[] {
    const out: Spot[] = []
    const xs = variant === "compact" ? [0.55, 1.65, 2.75] : [0.75, 2.25, 3.75]
    // behind the belts first, facing the viewer; the places in front of the last belt come late, so a
    // place left empty is one that can be seen
    const order: [number, 1 | -1, number][] = [[0, -1, 0], [1, -1, 0], [2, -1, 0], [0, 1, 0], [2, 1, 0], [2, 1, 1], [1, 1, 0], [0, -1, 1], [1, -1, 1], [2, -1, 1], [0, 1, 1], [1, 1, 1], [2, 1, 2], [0, -1, 2], [1, -1, 2], [2, -1, 2]]
    for (const [b, side, c] of order) {
      // the two sides of a belt are staggered, so nobody stands behind anybody
      const x = belts[b].x0 + xs[c] + (side < 0 ? 0.62 : 0)
      out.push({ x, z: belts[b].z + side * (BELT_W / 2 + 0.4), yaw: side > 0 ? Math.PI : 0, lane: b, kind: side })
    }
    return out
  }

  function tableSpots(): Spot[] {
    const out: Spot[] = []
    const add = (dx: number, dz: number) => out.push({ x: table.x + dx, z: table.z + dz, yaw: face(0, -dz), lane: out.length, kind: dz > 0 ? 1 : -1 })
    // behind the table, facing the viewer, then its two ends, then the rest
    add(-0.95, -0.88)
    out.push({ x: table.x - 1.98, z: table.z, yaw: Math.PI / 2, lane: 1, kind: 0 })
    out.push({ x: table.x + 1.98, z: table.z, yaw: -Math.PI / 2, lane: 2, kind: 0 })
    add(1, -0.88)
    for (const dx of [0, -1.05, 1.05]) add(dx, 0.9)
    for (const dx of [-2, -1, 0, 1, 2]) out.push({ x: table.x + dx, z: table.z + 1.75, yaw: Math.PI, lane: out.length, kind: 2 })
    for (const dx of [-3, -3.9, -4.8, -5.7]) out.push({ x: table.x + dx, z: table.z + 0.9, yaw: Math.PI / 2, lane: out.length, kind: 2 })
    return out
  }

  function loadSpots(): Spot[] {
    const x = xL + 0.85 + cols * 1.12
    const lanes = order.map((d) => ({ x: x + 0.1, z: docks[d], yaw: Math.PI / 2, lane: d, kind: 0 }))
    // the rest check the staged cages, standing between the lanes
    const others = order.map((d) => ({ x: x - 0.12, z: docks[d] + DOCK_PITCH / 2 - 0.05, yaw: -Math.PI / 2, lane: d, kind: 1 }))
    return [...lanes, ...others]
  }

  const box = (x: number, z: number, hw: number, hd: number): Rect => ({ x0: x - hw, x1: x + hw, z0: z - hd, z1: z + hd })
  const blocks: Rect[] = [
    ...pallets.map((p) => box(p.x, p.z, 0.62, 0.62)),
    ...piles.slice(0, 5).map((p) => box(p.x, p.z, 0.6, 0.6)),
    ...belts.map((b) => ({ x0: b.x0, x1: b.x1, z0: b.z - BELT_W / 2, z1: b.z + BELT_W / 2 })),
    { x0: cx0 - r - TRACK, x1: cx1 + r + TRACK, z0: cz - r - 2.4, z1: cz + r + 2.4 },
    box(table.x, table.z, table.w / 2, table.d / 2),
    ...staged.map((p) => box(p.x, p.z, 0.5, 0.46)),
  ]

  return { variant, yaw: (w.yaw * Math.PI) / 180, pitch: (w.pitch * Math.PI) / 180, figure: w.figure, slab, zones, docks, yard, belts, loop, chutes, reject, table, pallets, piles, staged, spots, blocks }
}

/** A point on the sorter track, `s` metres from its leftmost point, parcels going round clockwise. */
export function onLoop(l: Loop, s: number, off = 0): { x: number; z: number; yaw: number } {
  const q = (Math.PI * l.r) / 2
  let d = ((s % l.length) + l.length) % l.length
  const arc = (cx: number, a: number) => ({ x: cx + (l.r + off) * Math.cos(a), z: l.cz + (l.r + off) * Math.sin(a), yaw: -a - Math.PI / 2 })
  if (d < q) return arc(l.cx0, Math.PI + d / l.r)
  d -= q
  if (d < l.straight) return { x: l.cx0 + d, z: l.cz - l.r - off, yaw: 0 }
  d -= l.straight
  if (d < 2 * q) return arc(l.cx1, -Math.PI / 2 + d / l.r)
  d -= 2 * q
  if (d < l.straight) return { x: l.cx1 - d, z: l.cz + l.r + off, yaw: Math.PI }
  d -= l.straight
  return arc(l.cx0, Math.PI / 2 + d / l.r)
}

const CELL = 0.4

/** A walking route round the equipment: a grid search, then straightened. */
export function route(l: Layout, from: { x: number; z: number }, to: { x: number; z: number }): { x: number; z: number }[] {
  const { slab } = l
  const cols = Math.ceil((slab.x1 - slab.x0) / CELL)
  const rows = Math.ceil((slab.z1 - slab.z0) / CELL)
  const PAD = 0.28
  const hit = (x: number, z: number) => l.blocks.some((b) => x > b.x0 - PAD && x < b.x1 + PAD && z > b.z0 - PAD && z < b.z1 + PAD)
  const at = (c: number, r: number) => ({ x: slab.x0 + (c + 0.5) * CELL, z: slab.z0 + (r + 0.5) * CELL })
  const solid = new Uint8Array(cols * rows)
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) solid[r * cols + c] = hit(at(c, r).x, at(c, r).z) ? 1 : 0
  const cell = (p: { x: number; z: number }) => {
    const c0 = Math.min(cols - 1, Math.max(0, Math.floor((p.x - slab.x0) / CELL)))
    const r0 = Math.min(rows - 1, Math.max(0, Math.floor((p.z - slab.z0) / CELL)))
    let best = r0 * cols + c0
    let far = Infinity
    for (let r = Math.max(0, r0 - 4); r < Math.min(rows, r0 + 5); r++)
      for (let c = Math.max(0, c0 - 4); c < Math.min(cols, c0 + 5); c++) {
        const d = Math.hypot(at(c, r).x - p.x, at(c, r).z - p.z)
        if (!solid[r * cols + c] && d < far) {
          far = d
          best = r * cols + c
        }
      }
    return best
  }
  const a = cell(from)
  const b = cell(to)
  const dist = new Float32Array(cols * rows).fill(Infinity)
  const prev = new Int32Array(cols * rows).fill(-1)
  const goal = at(b % cols, Math.floor(b / cols))
  const guess = (i: number) => Math.hypot(at(i % cols, 0).x - goal.x, at(0, Math.floor(i / cols)).z - goal.z)
  const open = new Set([a])
  dist[a] = 0
  while (open.size) {
    let i = -1
    let low = Infinity
    open.forEach((k) => {
      const f = dist[k] + guess(k)
      if (f < low) {
        low = f
        i = k
      }
    })
    if (i === b) break
    open.delete(i)
    const c = i % cols
    const r = Math.floor(i / cols)
    for (let dr = -1; dr <= 1; dr++)
      for (let dc = -1; dc <= 1; dc++) {
        const nc = c + dc
        const nr = r + dr
        if ((!dr && !dc) || nc < 0 || nr < 0 || nc >= cols || nr >= rows) continue
        const j = nr * cols + nc
        if (solid[j] || (dr && dc && (solid[r * cols + nc] || solid[nr * cols + c]))) continue
        const d = dist[i] + Math.hypot(dr, dc) * CELL
        if (d < dist[j] - 1e-4) {
          dist[j] = d
          prev[j] = i
          open.add(j)
        }
      }
  }
  const cells: { x: number; z: number }[] = []
  for (let i = b; i >= 0; i = prev[i]) cells.unshift(at(i % cols, Math.floor(i / cols)))
  const pts = [{ ...from }, ...cells, { x: to.x, z: to.z }]
  const clear = (p: { x: number; z: number }, q: { x: number; z: number }) => {
    const n = Math.ceil(Math.hypot(q.x - p.x, q.z - p.z) / 0.15)
    for (let i = 1; i < n; i++) if (hit(p.x + ((q.x - p.x) * i) / n, p.z + ((q.z - p.z) * i) / n)) return false
    return true
  }
  const out = [pts[0]]
  let i = 0
  while (i < pts.length - 1) {
    let j = pts.length - 1
    while (j > i + 1 && !clear(pts[i], pts[j])) j--
    out.push(pts[j])
    i = j
  }
  return out
}
