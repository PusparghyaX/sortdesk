import type { LateTruck, LoadingTruck, Overview, Plan, Trip } from "@/lib/api"
import { stake } from "@/components/board/shared"
import { minutesBetween } from "@/lib/format"
import { ALARM, insights, type Insight } from "@/lib/insights"
import { bottleneck, trouble, type Stage } from "@/lib/pace"

/** Fewer trucks than this at the doors is a normal queue. */
const DOORS_BUSY = 3

/** Fewer parcels than this left out of a truck is no news (tools.FEW). */
const FEW = 10
/** A truck not gone an hour after its time is not just loading; after half a day its parcels are someone else's story. */
const STUCK = [60, 12 * 60] as const

/** What the desk knows is wrong. */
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
  /** trucks being loaded that go without parcels promised to them, the most left out first */
  left: LoadingTruck[]
  /** trucks that should have gone over an hour ago, with their parcels still here */
  stuck: LateTruck[]
  /** what the strip above the floor asks to look at */
  alarms: Insight[]
  doors: { trucks: number; parcels: number; minutes: number } | null
}

export function briefing(d: Overview, plan: Plan | null): Briefing {
  const stop = trouble(d.board)
  const slow = bottleneck(d)
  const doors = d.at_doors
  return {
    sorter: stop ? { state: stop.state, since: stop.start, minutes: minutesBetween(stop.start, d.as_of) } : null,
    late: d.trips.filter((x) => x.on_time === "late" || x.on_time === "stopped").sort((a, b) => stake(b) - stake(a)),
    full: d.trips.filter((x) => x.on_time === "full").sort((a, b) => stake(b) - stake(a)),
    stage: slow ? { name: slow, have: d.heads[slow] ?? 0, need: d.board.planned_heads[slow] ?? 0 } : null,
    moves: plan && plan.moves.length > 0 && plan.missed_after < plan.missed_before ? plan : null,
    left: d.loading.filter((x) => x.unsorted >= FEW).sort((a, b) => b.unsorted - a.unsorted),
    stuck: d.summary.late_trucks
      .filter((x) => !x.departed_at && x.still_here >= FEW && x.late_minutes >= STUCK[0] && x.late_minutes <= STUCK[1])
      .sort((a, b) => b.still_here - a.still_here),
    alarms: insights(d, plan).filter((x) => x.rank >= ALARM),
    doors:
      doors.trucks >= DOORS_BUSY && doors.since
        ? { trucks: doors.trucks, parcels: doors.parcels, minutes: minutesBetween(doors.since, d.as_of) }
        : null,
  }
}

/** Nothing on the page asks for the lead: not the trucks, not a move that would save parcels, not the strip. */
export const isCalm = (b: Briefing) => !b.sorter && !b.late.length && !b.full.length && !b.left.length && !b.stuck.length && !b.moves && !b.alarms.length
