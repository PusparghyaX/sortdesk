"use client"

// The shift's totals in one quiet row, in the order parcels go through. The words under each say how it
// is going, not whether it is bad: what is wrong is the briefing's job.
import { Count } from "@/components/Count"
import type { Overview } from "@/lib/api"
import { num } from "@/lib/format"
import { useI18n } from "@/lib/i18n"
import { sortPace } from "@/lib/pace"
import { cx } from "@/lib/utils"

/** the flow has a point every 5 minutes, so 12 back is an hour ago */
const HOUR = 12

export function Figures({ data, className }: { data: Overview | null; className?: string }) {
  const { t } = useI18n()
  const list = data && figures(data, t)
  return (
    <dl id="cards" aria-label={t("fig_label")} className={cx("grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-4", className)}>
      {(list ?? [null, null, null, null]).map((c, i) =>
        c ? (
          <div key={c.label} className="min-w-0">
            <dt className="truncate text-xs leading-[18px] text-faint">{c.label}</dt>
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

function figures(d: Overview, t: ReturnType<typeof useI18n>["t"]) {
  const flow = d.board.flow
  const now = flow.at(-1) ?? { received: 0, sorted: 0, dispatched: 0, waiting: 0 }
  const before = flow.at(-1 - HOUR)
  const { forecast } = d.board
  // the plan is by the hour and parcels come by the truckload, so the first hour says nothing about the plan
  const over = before && forecast > 0 ? Math.round((now.received / forecast - 1) * 100) : null
  const change = before ? now.waiting - before.waiting : 0
  const pace = sortPace(d.board)
  return [
    {
      label: t("kd_in"),
      value: now.received,
      note: over === null ? "" : over === 0 ? t("kd_even_plan") : t(over > 0 ? "kd_more_plan" : "kd_less_plan", { n: num(Math.abs(over)) }),
    },
    {
      label: t("kd_wait"),
      value: now.waiting,
      note: !before ? "" : change === 0 ? t("fig_hour_same") : t(change > 0 ? "fig_hour_up" : "fig_hour_down", { n: num(Math.abs(change)) }),
    },
    { label: t("kd_sorted"), value: now.sorted, note: pace.down ? t("sorter_down").replace("● ", "") : t("fig_rate", { n: num(Math.round(pace.perMin)) }) },
    { label: t("kd_out"), value: now.dispatched, note: d.loading.length ? t("fig_loading", { n: d.loading.length }) : "" },
  ]
}
