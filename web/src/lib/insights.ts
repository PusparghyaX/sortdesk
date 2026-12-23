// What the figures, the board and the briefing do not say by themselves: where the shift is heading, and what
// to do about it. Every line is worked out here from the overview on screen, so its numbers are the page's own.
import type { Overview, Plan, Trip } from "@/lib/api"
import { behind } from "@/components/board/shared"
import { minutesBetween } from "@/lib/format"
import { ratePerMin, RISKY, sortPace, type Stage } from "@/lib/pace"

/** Where a line leads when it is clicked. */
export type Go = { to: "truck"; id: number } | { to: "stage"; stage: Stage | "sorter" } | { to: "moves" } | { to: "arrivals" }

type Found =
  | { kind: "stopped"; grows: number }
  | { kind: "wait"; minutes: number; until: string }
  | { kind: "wait_soon"; at: string; now: number }
  | { kind: "slowing"; pct: number; perMin: number }
  | { kind: "over"; coming: number; can: number }
  | { kind: "slack"; coming: number; can: number }
  | { kind: "close"; trip: Trip; spare: number }
  | { kind: "room"; trip: Trip; left: number }
  | { kind: "faster"; people: number; from: string; to: string; before: number; after: number }
  | { kind: "peak"; at: string; waiting: number; minutes: number }
  | { kind: "yesterday"; pct: number }
  | { kind: "together"; n: number; from: string; to: string }
export type Insight = Found & {
  /** the more urgent, the higher; lines are shown in this order */
  rank: number
  /** stays on screen instead of making room for the next */
  urgent: boolean
  go: Go | null
}

const HOUR = 60
/** the flow has a point every 5 minutes */
const HALF_HOUR = 6
const plus = (iso: string, minutes: number) => new Date(Date.parse(iso) + minutes * 60_000).toISOString()

/** The API lists at most this many inbound trucks, so a longer hour ahead can't be added up. */
const INBOUND_LISTED = 8

export function insights(d: Overview, plan: Plan | null): Insight[] {
  const out: Insight[] = []
  const add = (rank: number, found: Found, go: Go | null = null, urgent = false) => out.push({ ...found, rank, go, urgent })
  const { board, as_of: now } = d
  const flow = board.flow
  const last = flow.at(-1)
  if (!last) return out
  const pace = sortPace(board)
  const waiting = last.waiting
  const stop = board.outages.at(-1)
  const stopped = !!stop?.ongoing

  // --- the queue: how long it is in time, and where it is going
  if (pace.down) {
    const grows = Math.round((pace.perMin * 10) / 10) * 10
    if (grows > 0) add(100, { kind: "stopped", grows }, { to: "stage", stage: "sorter" }, true)
  } else if (pace.perMin > 0) {
    const minutes = Math.round(waiting / pace.perMin)
    const before = flow.at(-1 - HALF_HOUR)
    const perMin = before ? (waiting - before.waiting) / minutesBetween(before.at, last.at) : 0
    if (minutes >= HOUR) add(80, { kind: "wait", minutes, until: plus(now, minutes) }, { to: "stage", stage: "sorter" })
    else if (perMin > 0) {
      const till = (HOUR * pace.perMin - waiting) / perMin
      if (till <= HOUR) add(72, { kind: "wait_soon", at: plus(now, till), now: minutes }, { to: "stage", stage: "sorter" })
    }
  }

  // --- the pace against the hour before, when nothing stopped in it and there was work to do
  const quarter = flow.at(-4)
  const hour = flow.at(-13)
  if (quarter && hour && !stopped && !board.outages.some((o) => o.end > hour.at)) {
    const fast = (quarter.sorted - hour.sorted) / minutesBetween(hour.at, quarter.at)
    const lately = ratePerMin(board, "sort") + (board.boost ?? 0)
    const pct = Math.round((1 - lately / fast) * 100)
    if (fast > 0 && pct >= 20 && waiting > lately * 10) add(pct >= 40 ? 85 : 66, { kind: "slowing", pct, perMin: Math.round(lately) }, { to: "stage", stage: "sorter" })
  }

  // --- the hour ahead: what comes in against what the line can take, by its best quarter of an hour this shift,
  // since a line with nothing to do is not a slow one
  const best = Math.max(0, ...flow.slice(3).map((p, i) => (p.sorted - flow[i].sorted) / Math.max(1, minutesBetween(flow[i].at, p.at))))
  if (!pace.down && best > 0 && d.inbound.length < INBOUND_LISTED) {
    const due = d.inbound.filter((x) => !x.arrived_at && minutesBetween(now, x.planned_arrival) <= HOUR)
    const coming = due.reduce((n, x) => n + x.parcel_count, 0)
    const can = Math.round((best * HOUR) / 100) * 100
    if (coming > can) add(60, { kind: "over", coming, can }, { to: "arrivals" })
    else if (coming > 0 && waiting + coming < can * 0.8) add(20, { kind: "slack", coming, can }, { to: "arrivals" })
  }

  // --- trucks that look fine on the board but have little to spare
  const fine = d.trips.filter((x) => !RISKY.has(x.on_time) && minutesBetween(now, x.cutoff) >= 0)
  const close = fine
    .filter((x) => x.on_time === "ok" && x.sorted_by && x.waiting_sort > 0)
    .map((trip) => ({ trip, spare: -behind(trip) }))
    .filter((x) => x.spare >= 0 && x.spare <= 15)
    .sort((a, b) => a.spare - b.spare)[0]
  if (close) add(close.spare <= 5 ? 74 : 62, { kind: "close", ...close }, { to: "truck", id: close.trip.trip_id })
  const room = fine
    .filter((x) => x.capacity && x.promised >= x.capacity * 0.92 && x.promised < x.capacity)
    .map((trip) => ({ trip, left: trip.capacity! - trip.promised }))
    .sort((a, b) => a.left - b.left)[0]
  if (room) add(58, { kind: "room", ...room }, { to: "truck", id: room.trip.trip_id })

  // --- a move the briefing leaves out because no truck is lost without it
  const move = plan?.moves[0]
  if (plan && move && plan.missed_after >= plan.missed_before && move.hours_before !== null && move.hours_before - move.hours_after >= 0.2)
    add(40, { kind: "faster", people: move.people, from: move.from_role, to: move.to_role, before: Math.round(move.hours_before * 60), after: Math.round(move.hours_after * 60) }, { to: "moves" })

  // --- the same shift yesterday, as a hint of what comes
  const line = board.yesterday ?? []
  const start = flow[0].at
  if (line.length > flow.length) {
    const ahead = line.slice(flow.length, flow.length + 24)
    const top = Math.max(...ahead)
    const at = plus(start, (flow.length + ahead.indexOf(top)) * 5)
    const minutes = minutesBetween(now, at)
    if (minutes >= 15 && top >= 500 && top > waiting && top >= line[flow.length - 1] * 1.3) add(minutes <= 45 ? 50 : 34, { kind: "peak", at, waiting: top, minutes })
  }
  if (waiting > 0 && board.waiting_yesterday >= 300 && Math.abs(waiting - board.waiting_yesterday) >= 300) {
    const pct = Math.round((waiting / board.waiting_yesterday - 1) * 100)
    if (Math.abs(pct) >= 25) add(pct > 0 ? 45 : 18, { kind: "yesterday", pct })
  }

  // --- many doors at once
  const soon = d.trips.filter((x) => minutesBetween(now, x.cutoff) >= 0 && minutesBetween(now, x.cutoff) <= 90).sort((a, b) => a.cutoff.localeCompare(b.cutoff))
  let most: Trip[] = []
  soon.forEach((x, i) => {
    const group = soon.slice(i).filter((y) => minutesBetween(x.cutoff, y.cutoff) <= 15)
    if (group.length > most.length) most = group
  })
  if (most.length >= 5) add(30, { kind: "together", n: most.length, from: most[0].cutoff, to: most.at(-1)!.cutoff })

  return out.sort((a, b) => b.rank - a.rank).slice(0, 6)
}
