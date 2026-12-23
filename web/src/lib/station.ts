// The facts of one station, as its card and the labels on the 3D floor say them.
import type { Station } from "@/components/floor/layout"
import type { Overview } from "@/lib/api"
import { hhmm, minutesBetween, num } from "@/lib/format"
import { duration, type useI18n } from "@/lib/i18n"
import { bottleneck, ratePerMin } from "@/lib/pace"

type T = ReturnType<typeof useI18n>["t"]
/** `about` is the thing on the floor the fact belongs to. */
export type StationFact = { about: "people" | "queue" | "rate" | "machine" | "trucks"; label: string; value: string; bad?: boolean }

export function stationFacts(t: T, data: Overview, station: Station): StationFact[] {
  const { board, heads, summary } = data
  const rows: StationFact[] = []
  const stuck = bottleneck(data) === station
  if (station === "sorter") {
    // the pace is of the minutes it ran, so a stopped sorter has none to give
    if (!board.outages.some((o) => o.ongoing && o.state === "down"))
      rows.push({ about: "rate", label: t("st_rate"), value: t("st_per_min", { n: num(Math.round(ratePerMin(board, "sort"))) }) })
    for (const o of board.outages.slice(-3))
      rows.push({
        about: "machine",
        label: t(o.state === "slow" ? "st_slow" : "st_stop"),
        value: o.ongoing ? t("st_since", { at: hhmm(o.start), d: duration(t, minutesBetween(o.start, o.end)) }) : `${hhmm(o.start)}–${hhmm(o.end)}`,
        bad: o.ongoing,
      })
    if (!board.outages.length) rows.push({ about: "machine", label: t("st_stop"), value: t("st_never") })
    return rows
  }
  const have = heads[station] ?? 0
  const plan = board.planned_heads[station] ?? 0
  const queue = station === "load" ? board.to_load : (summary.queues[station] ?? 0)
  rows.push({ about: "people", label: t("st_people"), value: plan ? t("st_of_plan", { have, plan }) : t("people", { n: have }), bad: stuck && have < plan })
  rows.push({ about: "queue", label: t(station === "load" ? "plan_to_load" : "plan_waiting"), value: t("parcels_n", { n: num(queue) }) })
  if (station === "unload" || station === "induct") {
    const rate = ratePerMin(board, station)
    rows.push({ about: "rate", label: t("st_rate"), value: t("st_per_min", { n: num(Math.round(rate)) }) })
    // a queue with nothing moving has no finish time
    if (queue > 0 && rate > 0) rows.push({ about: "queue", label: t("st_clear"), value: duration(t, Math.max(1, Math.round(queue / rate))), bad: stuck })
  }
  if (station === "unload" && data.at_doors.trucks > 0) rows.push({ about: "trucks", label: t("st_doors"), value: t("st_trucks", { n: data.at_doors.trucks }) })
  if (station === "load" && data.loading.length > 0) rows.push({ about: "trucks", label: t("st_loading"), value: t("st_trucks", { n: data.loading.length }) })
  return rows
}
