// What the floor shows, taken from the overview. Everything countable here is a real figure: people,
// trucks at a door, parcels waiting at each stage, the sorter's state.
import type { Move, Overview, Trip } from "@/lib/api"
import { stake } from "@/components/board/shared"
import { bottleneck, sortPace } from "@/lib/pace"
import { truckKey } from "@/lib/truck"
import { CAP, DOCKS, ROLES, type Role, type Station } from "./layout"

/** `key` is the truck's name on the page (see truckKey); `fill` how full it is, 0 to 1, or null when nobody knows. */
export type FloorTruck = { key: string; id: number; active: boolean; fill: number | null; marker: "none" | "plain" | "worst" }
export type FloorState = {
  inbound: (FloorTruck | null)[]
  /** in the yard: arrived and waiting for a door, and the next to leave after those at the doors */
  queued: FloorTruck[]
  next: FloorTruck[]
  outbound: (FloorTruck | null)[]
  waiting: Record<Role, number>
  heads: Record<Role, number>
  planned: Record<Role, number>
  /** what the heads become with the previewed moves */
  preview: { from: Role; to: Role; people: number }[]
  sorter: "run" | "slow" | "down"
  since: string | null
  perMin: number
  stuck: Station | null
}

const isRole = (r: string): r is Role => (ROLES as string[]).includes(r)
const roles = (f: (r: Role) => number) => Object.fromEntries(ROLES.map((r) => [r, f(r)])) as Record<Role, number>

/** What the truck can take of what is sorted for it. */
export const outFill = (sorted: number, capacity: number | null | undefined) => (capacity ? Math.min(1, sorted / capacity) : null)
export const inFill = (x: { parcel_count: number; unloaded: number }) => (x.parcel_count ? 1 - x.unloaded / x.parcel_count : 0)
/** the trucks marked on the floor, the same ones the board makes loud */
const MARKED = 3

/** Which door each outbound truck stands at. One that has a door keeps it until it leaves. */
export type Doors = ReadonlyMap<number, number>
function doorsFor(ids: number[], before: Doors): Map<number, number> {
  const doors = new Map<number, number>()
  const at = ids.slice(0, DOCKS)
  for (const id of at) if (before.has(id)) doors.set(id, before.get(id)!)
  const used = new Set(doors.values())
  let d = 0
  for (const id of at) {
    if (doors.has(id)) continue
    while (used.has(d)) d++
    used.add(d)
    doors.set(id, d)
  }
  return doors
}

export function floorState(d: Overview, moves: Move[] | null, before: Doors = new Map()): { state: FloorState; doors: Doors } {
  const { queues } = d.summary
  const stop = d.board.outages.at(-1)

  const inbound: (FloorTruck | null)[] = Array(DOCKS).fill(null)
  const queued: FloorTruck[] = []
  const here = d.inbound
    .filter((x) => x.arrived_at)
    .sort((a, b) => Number(!a.unload_start) - Number(!b.unload_start) || a.arrived_at!.localeCompare(b.arrived_at!))
  for (const x of here) {
    const i = Number(x.dock?.match(/\d+/)?.[0] ?? 0) - 1
    const truck: FloorTruck = { key: truckKey("in", x.trip_id), id: x.trip_id, active: !!x.unload_start, fill: inFill(x), marker: "none" }
    if (i >= 0 && i < DOCKS && !inbound[i]) inbound[i] = truck
    else queued.push(truck)
  }

  const loud = d.trips.filter((x) => stake(x) > 0).sort((a, b) => stake(b) - stake(a)).slice(0, MARKED)
  const marker = (x: Trip) => (loud[0] === x && x.on_time !== "stopped" ? "worst" : loud.includes(x) ? "plain" : "none")
  const leaving: FloorTruck[] = [
    ...d.loading.map((x) => ({ key: truckKey("out", x.trip_id), id: x.trip_id, active: true, fill: outFill(x.promised - x.unsorted, x.capacity), marker: "none" as const })),
    ...[...d.trips]
      .sort((a, b) => Date.parse(a.cutoff) - Date.parse(b.cutoff))
      .map((x) => ({ key: truckKey("out", x.trip_id), id: x.trip_id, active: false, fill: outFill(x.sorted, x.capacity), marker: marker(x) as FloorTruck["marker"] })),
  ]
  const doors = doorsFor(leaving.map((x) => x.id), before)
  const outbound: (FloorTruck | null)[] = Array(DOCKS).fill(null)
  for (const x of leaving.slice(0, DOCKS)) outbound[doors.get(x.id)!] = x
  const next = leaving.slice(DOCKS)

  return {
    doors,
    state: {
      inbound,
      queued,
      next,
      outbound,
      waiting: { unload: queues.unload ?? 0, induct: queues.induct ?? 0, manual_sort: queues.manual_sort ?? 0, load: d.board.to_load },
      heads: roles((r) => d.heads[r] ?? 0),
      planned: roles((r) => d.board.planned_heads[r] ?? 0),
      preview: (moves ?? []).flatMap((m) => (isRole(m.from_role) && isRole(m.to_role) ? [{ from: m.from_role, to: m.to_role, people: m.people }] : [])),
      sorter: stop?.ongoing ? stop.state : "run",
      since: stop?.ongoing ? stop.start : null,
      perMin: sortPace(d.board).perMin,
      stuck: bottleneck(d),
    },
  }
}

/** People at each station once the previewed moves are done. */
export function headsAfter(s: FloorState): Record<Role, number> {
  const out = { ...s.heads }
  for (const m of s.preview) {
    const n = Math.min(m.people, out[m.from])
    out[m.from] -= n
    out[m.to] += n
  }
  return out
}

export const shown = (n: number) => Math.min(CAP, n)

/** Who stands where in the yard: arrivals from the left, departures from the right, an empty place between
 *  them. When there are more than places, the ones marked on the board are kept and the rest by time. */
export function yardFor(s: FloorState, places: number): { queued: FloorTruck[]; next: FloorTruck[] } {
  const room = places - (s.queued.length && s.next.length ? 1 : 0)
  const queued = s.queued.slice(0, Math.max(Math.floor(room * 0.4), room - s.next.length))
  const free = room - queued.length
  const keep = new Set([...s.next.filter((x) => x.marker !== "none"), ...s.next.filter((x) => x.marker === "none")].slice(0, free))
  return { queued, next: s.next.filter((x) => keep.has(x)) }
}
