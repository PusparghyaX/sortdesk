"use client"

// The shift's totals in one quiet row, in the order parcels go through. The words under each say how it
// is going, not whether it is bad: what is wrong is the briefing's job.
import { Count } from "@/components/Count"
import type { FlowPoint, Overview } from "@/lib/api"
import { hhmm, num } from "@/lib/format"
import { useI18n } from "@/lib/i18n"
import { sortPace } from "@/lib/pace"
import { useLive } from "@/lib/use-live"
import { cx } from "@/lib/utils"

/** the flow has a point every 5 minutes, so 12 back is an hour ago */
const HOUR = 12

export function Figures({ data, className }: { data: Overview | null; className?: string }) {
  const { t } = useI18n()
  const now = useLive(data)
  const list = data && figures(data, now, t)
  return (
    <dl id="cards" aria-label={t("fig_label")} className={cx("grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-4", className)}>
      {(list ?? [null, null, null, null]).map((c, i) =>
        c ? (
          <div key={c.label} className="min-w-0">
            <dt className="flex flex-wrap gap-x-2 text-xs leading-[18px] text-faint sm:flex-nowrap sm:whitespace-nowrap">
              {c.label}
              {c.next && <span className="num truncate text-mute">{c.next}</span>}
            </dt>
            <dd className="flex flex-wrap items-baseline gap-x-2">
              <span className="fig text-[26px] font-medium leading-8 text-ink">
                <Count value={c.value} />
              </span>
              <span className="num truncate text-xs leading-[18px] text-mute">{c.note}</span>
            </dd>
          </div>
        ) : (
          <div key={i} className="h-[50px] animate-pulse rounded-lg bg-grid motion-reduce:animate-none" />
        ),
      )}
    </dl>
  )
}

type T = ReturnType<typeof useI18n>["t"]

const first = (times: string[]) => times.sort((a, b) => Date.parse(a) - Date.parse(b))[0] as string | undefined

/** Parcels come and go by the truckload, so these two figures can stand still for an hour: say until when. */
function nextIn(d: Overview, t: T): string {
  const due = first(d.inbound.filter((x) => !x.arrived_at).map((x) => x.planned_arrival))
  return due ? t(Date.parse(due) < Date.parse(d.as_of) ? "fig_in_due" : "fig_in_next", { at: hhmm(due) }) : ""
}

function nextOut(d: Overview, t: T): string {
  const ahead = (at: string) => Date.parse(at) > Date.parse(d.as_of)
  const leaving = first(d.loading.map((x) => x.planned_departure).filter(ahead))
  if (leaving) return t("fig_out_next", { at: hhmm(leaving) })
  const cut = first(d.trips.map((x) => x.cutoff).filter(ahead))
  return cut ? t("fig_cut_next", { at: hhmm(cut) }) : ""
}

function figures(d: Overview, shown: FlowPoint | undefined, t: T): { label: string; value: number; note: string; next?: string }[] {
  const flow = d.board.flow
  const none = { received: 0, sorted: 0, dispatched: 0, waiting: 0 }
  const now = shown ?? none
  // the words are worked out on the figures as they were read, so they do not flicker with every parcel
  const read = flow.at(-1) ?? none
  const before = flow.at(-1 - HOUR)
  const { forecast } = d.board
  // the plan is by the hour and parcels come by the truckload, so the first hour says nothing about the plan
  const over = before && forecast > 0 ? Math.round((read.received / forecast - 1) * 100) : null
  const change = before ? read.waiting - before.waiting : 0
  const pace = sortPace(d.board)
  // these three start again from 0 at every shift change
  const at = hhmm(d.summary.shift_start)
  return [
    {
      label: t("fig_in", { at }),
      value: now.received,
      next: nextIn(d, t),
      note: over === null ? "" : over === 0 ? t("kd_even_plan") : t(over > 0 ? "kd_more_plan" : "kd_less_plan", { n: num(Math.abs(over)) }),
    },
    {
      label: t("kd_wait"),
      // not played like the others: the assistant and the floor say how much waits too, as it was read
      value: read.waiting,
      note: !before ? "" : change === 0 ? t("fig_hour_same") : t(change > 0 ? "fig_hour_up" : "fig_hour_down", { n: num(Math.abs(change)) }),
    },
    { label: t("fig_sorted", { at }), value: now.sorted, note: pace.down ? t("sorter_down").replace("● ", "") : t("fig_rate", { n: num(Math.round(pace.perMin)) }) },
    { label: t("fig_out", { at }), value: now.dispatched, next: nextOut(d, t), note: d.loading.length ? t("fig_loading", { n: d.loading.length }) : "" },
  ]
}
