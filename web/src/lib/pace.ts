import type { Board, Overview, Trip } from "@/lib/api"

/** Look back over this much running time for the sort rate. */
const LOOK_BACK = 15 * 60

/**
 * How fast the line is sorting now: parcels per minute over the last 15 minutes it was running.
 * Minutes inside a sorter stop are skipped, so a stop that just ended doesn't drag the rate down.
 * `waiting` is what is waiting to be sorted at the last point of the shift.
 * `down` is true when the sorter is stopped right now.
 */
export function sortPace(board: Board): { perMin: number; waiting: number; down: boolean } {
  const down = board.outages.some((o) => o.ongoing && o.state === "down")
  return { perMin: ratePerMin(board, "sort"), waiting: board.flow.at(-1)?.waiting ?? 0, down }
}

/** Parcels per minute through one stage over the last 15 minutes the sorter was running. */
function ratePerMin(board: Board, stage: "unload" | "induct" | "sort"): number {
  const flow = board.flow
  if (!flow.length) return 0
  const t0 = new Date(flow[0].at).getTime()
  const S = Math.round((new Date(flow[flow.length - 1].at).getTime() - t0) / 1000)
  const stops = board.outages
    .filter((o) => o.state === "down")
    .map((o) => [(new Date(o.start).getTime() - t0) / 1000, (new Date(o.end).getTime() - t0) / 1000] as const)
  const stopped = (sec: number) => stops.some(([a, b]) => sec > a && sec <= b)

  const perSec = new Map<number, number>()
  for (const [sec, n] of board.ticks?.[stage] ?? []) perSec.set(sec, (perSec.get(sec) ?? 0) + n)
  let run = 0
  let total = 0
  for (let sec = S; sec > 0 && run < LOOK_BACK; sec--) {
    if (stopped(sec)) continue
    run++
    total += perSec.get(sec) ?? 0
  }
  return run ? (total * 60) / run : 0
}

export type OnTime = "late" | "tight" | "ok" | "done" | "short" | "stopped"
/** A truck is tight when its parcels are estimated to be sorted less than this long before cut-off. */
const TIGHT_MIN = 10

/**
 * Whether a truck's parcels will be sorted before it cuts off, if the line keeps sorting as it does
 * now. Parcels go through roughly in the order they reached the centre, so the last of a truck's
 * waiting parcels is sorted once `ahead` parcels have been (from the API's queue_ahead; without it,
 * the whole waiting queue): `ahead / perMin` minutes from now. `done`: nothing left to sort.
 * `short`: everything here is sorted, but some of its parcels have not reached the centre yet.
 * `stopped`: parcels wait and the sorter isn't sorting, so there is no estimate.
 * `finish` is null when there is nothing to estimate.
 */
export function onTime(
  trip: { cutoff: string; waiting_sort: number; not_arrived: number },
  pace: { perMin: number; waiting: number; down: boolean },
  asOf: string,
  ahead?: number,
): { state: OnTime; finish: number | null } {
  if (trip.waiting_sort === 0) return { state: trip.not_arrived > 0 ? "short" : "done", finish: null }
  const cut = new Date(trip.cutoff).getTime()
  if (pace.down || pace.perMin <= 0) return { state: "stopped", finish: null }
  const finish = new Date(asOf).getTime() + ((ahead ?? pace.waiting) / pace.perMin) * 60000
  const state = finish > cut ? "late" : finish > cut - TIGHT_MIN * 60000 ? "tight" : "ok"
  return { state, finish }
}

const STAGES = ["unload", "induct", "manual_sort"] as const
export type Stage = (typeof STAGES)[number]
/** A queue shorter than this much work at the stage's own rate is only parcels passing through. */
const REAL_QUEUE_MIN = 5
/** The same for manual sort, in parcels, since the data has no rate for it. */
const REAL_MANUAL_QUEUE = 100

/**
 * The stage that holds the line back now, or null when none does. Unloading and the belt are
 * compared by their rate over the last 15 running minutes: the slower one with a real queue is the
 * bottleneck, however long the queue in front of the other is. Manual sort has no rate of its own
 * in the data, so it is named only when it has the most parcels per person. While the sorter is
 * stopped or slow the sorter itself is the problem, so no stage is named.
 */
export function bottleneck(d: Overview): Stage | null {
  const { board, heads } = d
  if (board.outages.at(-1)?.ongoing) return null
  const q = d.summary.queues
  const perHead = (s: Stage) => (q[s] ?? 0) / Math.max(1, heads[s] ?? 0)
  if ((q.manual_sort ?? 0) >= REAL_MANUAL_QUEUE && perHead("manual_sort") > Math.max(perHead("unload"), perHead("induct"))) return "manual_sort"
  const held = (["unload", "induct"] as const)
    .map((s) => ({ s, rate: ratePerMin(board, s), queue: q[s] ?? 0 }))
    .filter((x) => x.queue > 0 && x.queue >= x.rate * REAL_QUEUE_MIN)
  if (!held.length) return null
  return held.reduce((a, b) => (b.rate < a.rate ? b : a)).s
}

export type AtRisk = { trip: Trip; finish: number | null; state: OnTime }

/** The trucks whose parcels won't be sorted by their cut-off, most at risk first, as the assistant ranks them. */
export function atRisk(d: Overview): AtRisk[] {
  const pace = sortPace(d.board)
  return d.trips
    .map((trip) => ({ trip, ...onTime(trip, pace, d.as_of, d.queue_ahead?.[trip.trip_id]) }))
    .filter((x) => x.state === "late" || x.state === "stopped")
}
