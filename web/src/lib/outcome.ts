// The overview as the confirmed orders should leave it: an estimate laid over the recorded figures.
import type { LoadingTruck, Outcome, Overview, Trip } from "@/lib/api"
import type { Given } from "@/lib/given"

const minutes = (from: string, to: string) => Math.max(0, (Date.parse(to) - Date.parse(from)) / 60000)
const plus = (at: string, n: number) => new Date(Date.parse(at) + n * 60000).toISOString()
const FEW = 10

type Trucks = Pick<Overview, "as_of" | "trips" | "loading">

/** The trucks alone, for the handover page. */
export function trucksWithOutcome({ as_of, trips, loading: here }: Trucks, out: Outcome, given: Given): Pick<Overview, "trips" | "loading"> {
  const after = new Map(out.trucks.map((x) => [x.trip_id, x]))
  const extra = new Set(given.orders.filter((o) => o.kind === "extra").map((o) => o.trip_id))
  const held = new Map(given.orders.filter((o) => o.kind === "hold").map((o) => [o.trip_id, o.minutes]))
  const ordered = new Set(given.orders.map((o) => o.trip_id))

  const trip = (x: Trip): Trip => {
    const a = after.get(x.trip_id)
    if (!a) return x
    const was = x.on_time === "full" ? Math.max(x.left_behind ?? 0, x.will_miss ?? 0) : (x.will_miss ?? null)
    const missed = extra.has(x.trip_id) ? 0 : x.on_time === "full" ? was : a.missed
    if (missed === was && a.cutoff === x.cutoff && !ordered.has(x.trip_id)) return x
    const y: Trip = { ...x, cutoff: a.cutoff, will_miss: missed, outcome: { before: was, after: missed } }
    if (extra.has(x.trip_id)) return { ...y, left_behind: 0, on_time: x.waiting_sort ? "ok" : "done" }
    if (x.on_time === "late" || x.on_time === "tight") y.on_time = !missed ? "ok" : missed < FEW ? "tight" : "late"
    return y
  }

  // a truck that is held goes on being sorted for after the cut-off it had
  const waits = (x: LoadingTruck) => held.has(x.trip_id) && Date.parse(after.get(x.trip_id)?.cutoff ?? x.cutoff) > Date.parse(as_of)
  const back = here.filter(waits).map((x): Trip => {
    const missed = after.get(x.trip_id)?.missed ?? null
    return {
      trip_id: x.trip_id,
      hub_en: x.hub_en,
      hub_th: x.hub_th,
      cutoff: after.get(x.trip_id)!.cutoff,
      promised: x.promised,
      not_arrived: 0,
      waiting_sort: x.unsorted,
      sorted: x.promised - x.unsorted,
      will_miss: missed,
      on_time: missed === null ? "stopped" : missed >= FEW ? "late" : missed ? "tight" : x.unsorted ? "ok" : "done",
      sorted_by: null,
      capacity: x.capacity ?? undefined,
      outcome: { before: x.unsorted, after: missed },
    }
  })
  const loading = here
    .filter((x) => !waits(x))
    .map((x) => {
      const missed = after.get(x.trip_id)?.missed
      return {
        ...x,
        unsorted: missed == null ? x.unsorted : Math.min(x.unsorted, missed),
        planned_departure: held.has(x.trip_id) ? plus(x.planned_departure, held.get(x.trip_id)!) : x.planned_departure,
      }
    })

  return { trips: [...back, ...trips.map(trip)], loading }
}

export function withOutcome(d: Overview, out: Outcome, given: Given): Overview {
  // people moved: that many more sorted by each moment since
  const more = (at: string) => Math.round(out.boosts.reduce((n, b) => n + b.per_min * minutes(b.at, Date.parse(at) < Date.parse(b.until) ? at : b.until), 0))
  const now = Math.min(more(d.as_of), d.board.flow.at(-1)?.waiting ?? 0)
  const flow = d.board.flow.map((p) => {
    const n = Math.min(more(p.at), p.waiting)
    return n ? { ...p, waiting: p.waiting - n, sorted: p.sorted + n } : p
  })
  const queues = { ...d.summary.queues }
  let left = now
  for (const s of ["induct", "unload"]) {
    const n = Math.min(left, queues[s] ?? 0)
    queues[s] = (queues[s] ?? 0) - n
    left -= n
  }
  const boost = out.boosts.filter((b) => Date.parse(b.until) > Date.parse(d.as_of)).reduce((n, b) => n + b.per_min, 0)
  return {
    ...d,
    ...trucksWithOutcome(d, out, given),
    summary: { ...d.summary, queues },
    board: { ...d.board, flow, to_load: d.board.to_load + now, boost },
  }
}

/** Parcels the orders should get onto their truck, of the trucks still on the board. */
export const saved = (d: Overview) => d.trips.reduce((n, x) => n + Math.max(0, (x.outcome?.before ?? 0) - (x.outcome?.after ?? x.outcome?.before ?? 0)), 0)
