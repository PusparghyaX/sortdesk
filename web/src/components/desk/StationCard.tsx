"use client"

// One station opened from the floor: who is there against the plan, what waits, how fast it goes, and how
// long the queue takes at that speed.
import { X } from "lucide-react"
import { useEffect, useRef } from "react"
import { Button } from "@/components/Button"
import type { Station } from "@/components/floor/FloorScene"
import type { Overview } from "@/lib/api"
import { hhmm, minutesBetween, num } from "@/lib/format"
import { duration, useI18n, type Key } from "@/lib/i18n"
import { bottleneck, ratePerMin } from "@/lib/pace"
import { cx, focusRing } from "@/lib/utils"

export function StationCard({ station, data, onClose, onPlan }: { station: Station; data: Overview; onClose: () => void; onPlan: (() => void) | null }) {
  const { t } = useI18n()
  const self = useRef<HTMLElement>(null)
  useEffect(() => self.current?.focus({ preventScroll: true }), [station])
  useEffect(() => {
    // an open popover takes the first Escape
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !e.defaultPrevented && onClose()
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [onClose])

  const { board, heads, summary } = data
  const rows: [string, string, boolean?][] = []
  const stuck = bottleneck(data) === station
  if (station === "sorter") {
    const rate = Math.round(ratePerMin(board, "sort"))
    rows.push([t("st_rate"), t("st_per_min", { n: num(rate) })])
    for (const o of board.outages.slice(-3))
      rows.push([
        t(o.state === "slow" ? "st_slow" : "st_stop"),
        o.ongoing ? t("st_since", { at: hhmm(o.start), d: duration(t, minutesBetween(o.start, o.end)) }) : `${hhmm(o.start)}–${hhmm(o.end)}`,
        o.ongoing,
      ])
    if (!board.outages.length) rows.push([t("st_stop"), t("st_never")])
  } else {
    const have = heads[station] ?? 0
    const plan = board.planned_heads[station] ?? 0
    const queue = station === "load" ? board.to_load : (summary.queues[station] ?? 0)
    rows.push([t("st_people"), plan ? t("st_of_plan", { have, plan }) : t("people", { n: have }), stuck && have < plan])
    rows.push([t(station === "load" ? "plan_to_load" : "plan_waiting"), t("parcels_n", { n: num(queue) })])
    if (station === "unload" || station === "induct") {
      const rate = ratePerMin(board, station)
      rows.push([t("st_rate"), t("st_per_min", { n: num(Math.round(rate)) })])
      // a queue with nothing moving has no finish time
      if (queue > 0 && rate > 0) rows.push([t("st_clear"), duration(t, Math.max(1, Math.round(queue / rate))), stuck])
    }
    if (station === "unload" && data.at_doors.trucks > 0) rows.push([t("st_doors"), t("st_trucks", { n: data.at_doors.trucks })])
    if (station === "load" && data.loading.length > 0) rows.push([t("st_loading"), t("st_trucks", { n: data.loading.length })])
  }

  return (
    <section
      id="station"
      ref={self}
      tabIndex={-1}
      aria-label={t(station === "sorter" ? "sorter" : (`stage_${station}` as Key))}
      className="w-64 outline-none rounded-2xl border border-line bg-pop p-4 shadow-[var(--tip-shadow)] motion-safe:animate-slideUpAndFade"
    >
      <header className="flex items-center gap-2">
        <h2 className="text-[15px] font-semibold leading-6 text-ink">{t(station === "sorter" ? "sorter" : (`stage_${station}` as Key))}</h2>
        {stuck && <span className="text-xs font-medium text-crit">{t("bottleneck")}</span>}
        <button type="button" aria-label={t("close")} onClick={onClose} className={cx("-mr-1.5 ml-auto grid size-7 place-items-center rounded-md text-faint hover:bg-hover hover:text-ink", focusRing)}>
          <X className="size-4" aria-hidden="true" />
        </button>
      </header>
      <dl className="mt-2 flex flex-col gap-1.5 text-[13px] leading-5">
        {rows.map(([label, value, bad], i) => (
          <div key={i} className="flex items-baseline justify-between gap-4">
            <dt className="text-mute">{label}</dt>
            <dd className={cx("num text-right font-medium", bad ? "text-crit" : "text-ink")}>{value}</dd>
          </div>
        ))}
      </dl>
      {stuck && onPlan && (
        <Button className="mt-3 w-full" onClick={onPlan}>
          {t("br_plan_go")}
        </Button>
      )}
    </section>
  )
}
