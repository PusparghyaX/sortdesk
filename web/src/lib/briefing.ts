import type { Overview, Plan, Trip } from "@/lib/api"
import { minutesBetween } from "@/lib/format"
import { bottleneck, type Stage } from "@/lib/pace"

/** Fewer trucks than this at the doors is a normal queue. */
const DOORS_BUSY = 3

/** What the desk knows is wrong, in the order the lead should take it. */
export type Briefing = {
  /** the sorter is stopped or slow now */
  sorter: { state: "down" | "slow"; since: string; minutes: number } | null
  /** trucks whose parcels won't be sorted by the cut-off, the most parcels at stake first */
  late: Trip[]
  /** trucks that fill up with parcels left over, the most left over first */
  full: Trip[]
  /** late trucks have no estimate while the sorter is stopped */
  stage: { name: Stage; have: number; need: number } | null
  /** moves worth making: only when they get more parcels onto their truck */
  moves: Plan | null
  doors: { trucks: number; parcels: number; minutes: number } | null
}

export function briefing(d: Overview, plan: Plan | null): Briefing {
  const stop = d.board.outages.at(-1)
  const slow = bottleneck(d)
  const doors = d.at_doors
  return {
    sorter: stop?.ongoing ? { state: stop.state, since: stop.start, minutes: minutesBetween(stop.start, d.as_of) } : null,
    late: d.trips.filter((x) => x.on_time === "late" || x.on_time === "stopped").sort((a, b) => b.waiting_sort - a.waiting_sort),
    full: d.trips.filter((x) => x.on_time === "full").sort((a, b) => (b.left_behind ?? 0) - (a.left_behind ?? 0)),
    stage: slow ? { name: slow, have: d.heads[slow] ?? 0, need: d.board.planned_heads[slow] ?? 0 } : null,
    moves: plan && plan.moves.length > 0 && plan.missed_after < plan.missed_before ? plan : null,
    doors:
      doors.trucks >= DOORS_BUSY && doors.since
        ? { trucks: doors.trucks, parcels: doors.parcels, minutes: minutesBetween(doors.since, d.as_of) }
        : null,
  }
}

export const isCalm = (b: Briefing) => !b.sorter && !b.late.length && !b.full.length
