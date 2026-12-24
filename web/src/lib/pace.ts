import type { Board, OnTime, Outage, Overview, Trip } from "@/lib/api"

/** Look back over this much running time for the sort rate. */
const LOOK_BACK = 15 * 60

/** What is wrong with the sorter now. Stops overlap, so any that goes on counts: a full stop before a slow run,
 *  then the one that began first. */
export function trouble(board: Board): Outage | undefined {
  const now = board.outages.filter((o) => o.ongoing)
  return now.find((o) => o.state === "down") ?? now[0]
}

/**
 * How fast the line is sorting now: parcels per minute over the last 15 minutes it was running.
 * Minutes inside a sorter stop are skipped, so a stop that just ended doesn't drag the rate down.
 * What moved people should add (`board.boost`) is not in it: nobody has measured that yet.
 * `down` is true when the sorter is stopped right now.
 */
export function sortPace(board: Board): { perMin: number; down: boolean } {
  const down = board.outages.some((o) => o.ongoing && o.state === "down")
  return { perMin: ratePerMin(board, "sort"), down }
}

/** Parcels per minute through one stage over the last 15 minutes the sorter was running. */
export function ratePerMin(board: Board, stage: "unload" | "induct" | "sort"): number {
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

const STAGES = ["unload", "induct", "manual_sort"] as const
export type Stage = (typeof STAGES)[number]
/** A queue shorter than this much work at the stage's own rate is only parcels passing through. */
const REAL_QUEUE_MIN = 5
/** The same for manual sort, in parcels, since the data has no rate for it. */
const REAL_MANUAL_QUEUE = 100

/** The stage that holds the line back now and has to be looked at: trucks lose parcels to it, or it has fewer
 *  people than planned. With neither, a slowest stage is only how a line works. */
export function bottleneck(d: Overview): Stage | null {
  const s = slowest(d)
  return s && (atRisk(d).length > 0 || (d.heads[s] ?? 0) < (d.board.planned_heads[s] ?? 0)) ? s : null
}

/**
 * The stage that holds the line back now, or null when none does. Unloading and the belt are
 * compared by their rate over the last 15 running minutes: the slower one with a real queue is the
 * bottleneck, however long the queue in front of the other is. Manual sort has no rate of its own
 * in the data, so it is named only when it has the most parcels per person. While the sorter is
 * stopped or slow the sorter itself is the problem, so no stage is named.
 */
function slowest(d: Overview): Stage | null {
  const { board, heads } = d
  if (trouble(board)) return null
  const q = d.summary.queues
  const perHead = (s: Stage) => (q[s] ?? 0) / Math.max(1, heads[s] ?? 0)
  if ((q.manual_sort ?? 0) >= REAL_MANUAL_QUEUE && perHead("manual_sort") > Math.max(perHead("unload"), perHead("induct"))) return "manual_sort"
  const held = (["unload", "induct"] as const)
    .map((s) => ({ s, rate: ratePerMin(board, s), queue: q[s] ?? 0 }))
    .filter((x) => x.queue > 0 && x.queue >= x.rate * REAL_QUEUE_MIN)
  if (!held.length) return null
  return held.reduce((a, b) => (b.rate < a.rate ? b : a)).s
}

/** The trucks that will leave parcels behind, most at risk first, as the API ranks them for the assistant too. */
export function atRisk(d: Overview): Trip[] {
  return d.trips.filter((x) => RISKY.has(x.on_time))
}
export const RISKY: ReadonlySet<OnTime> = new Set<OnTime>(["late", "stopped", "full"])
