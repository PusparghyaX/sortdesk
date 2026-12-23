// What the floor shows, taken from the overview. Everything countable here is a real figure: people,
// trucks at a door, parcels waiting at each stage, the sorter's state.
import type { Move, Overview } from "@/lib/api"
import { atRisk, bottleneck, RISKY, sortPace } from "@/lib/pace"
import { CAP, DOCKS, ROLES, type Role, type Station } from "./layout"

export type FloorTruck = { id: number; active: boolean; behind: boolean }
export type FloorState = {
  inbound: (FloorTruck | null)[]
  /** arrived, waiting for a door */
  queued: FloorTruck[]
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
  /** the truck most at risk, the only one marked in red */
  worst: number | null
}

const isRole = (r: string): r is Role => (ROLES as string[]).includes(r)
const roles = (f: (r: Role) => number) => Object.fromEntries(ROLES.map((r) => [r, f(r)])) as Record<Role, number>
const QUEUED = 3

export function floorState(d: Overview, moves: Move[] | null): FloorState {
  const { queues } = d.summary
  const stop = d.board.outages.at(-1)

  const inbound: (FloorTruck | null)[] = Array(DOCKS).fill(null)
  const queued: FloorTruck[] = []
  const here = d.inbound
    .filter((x) => x.arrived_at)
    .sort((a, b) => Number(!a.unload_start) - Number(!b.unload_start) || a.arrived_at!.localeCompare(b.arrived_at!))
  for (const x of here) {
    const i = Number(x.dock?.match(/\d+/)?.[0] ?? 0) - 1
    const truck = { id: x.trip_id, active: !!x.unload_start, behind: false }
    if (i >= 0 && i < DOCKS && !inbound[i]) inbound[i] = truck
    else if (queued.length < QUEUED) queued.push(truck)
  }

  const outbound: (FloorTruck | null)[] = Array(DOCKS).fill(null)
  const next = [...d.trips].sort((a, b) => a.cutoff.localeCompare(b.cutoff))
  const leaving = [
    ...d.loading.map((x) => ({ id: x.trip_id, active: true, behind: x.unsorted > 0 })),
    ...next.map((x) => ({ id: x.trip_id, active: false, behind: RISKY.has(x.on_time) })),
  ]
  leaving.slice(0, DOCKS).forEach((x, i) => (outbound[i] = x))

  return {
    inbound,
    queued,
    outbound,
    waiting: { unload: queues.unload ?? 0, induct: queues.induct ?? 0, manual_sort: queues.manual_sort ?? 0, load: d.board.to_load },
    heads: roles((r) => d.heads[r] ?? 0),
    planned: roles((r) => d.board.planned_heads[r] ?? 0),
    preview: (moves ?? []).flatMap((m) => (isRole(m.from_role) && isRole(m.to_role) ? [{ from: m.from_role, to: m.to_role, people: m.people }] : [])),
    sorter: stop?.ongoing ? stop.state : "run",
    since: stop?.ongoing ? stop.start : null,
    perMin: sortPace(d.board).perMin,
    stuck: bottleneck(d),
    worst: atRisk(d)[0]?.trip_id ?? null,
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
