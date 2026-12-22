"use client"

// What the suggested moves change: first the parcels expected to miss their truck, with and without
// the moves, then the people at each station before and after, how long the queue that gets help
// takes to clear, and the people the plan expects to need in the hours after.
import { ArrowRight } from "lucide-react"
import type { Moves } from "@/lib/api"
import { hhmm, num } from "@/lib/format"
import { useI18n, type Key } from "@/lib/i18n"
import { cx } from "@/lib/utils"

const stations = ["unload", "induct", "manual_sort"] as const

export function MovesDiagram({ answer }: { answer: Moves }) {
  const { moves, heads, steps, missed_before, missed_after, until } = answer
  const { t } = useI18n()
  if (!moves.length) return null
  const delta = (s: string) => moves.reduce((n, m) => n + (m.to_role === s ? m.people : 0) - (m.from_role === s ? m.people : 0), 0)
  const stage = (s: string) => t(`stage_${s}` as Key)
  // two moves to one station clear the same queue, so each station that gets help is shown once
  const helped = moves.filter((m, i) => moves.findIndex((x) => x.to_role === m.to_role) === i)
  const longest = Math.max(0.1, ...helped.map((m) => Math.max(m.hours_before ?? 0, m.hours_after)))
  const later = steps.filter((s, i) => i > 0 && stations.some((r) => s.heads[r] !== steps[i - 1].heads[r]))

  const bar = (label: string, hours: number | null, after: boolean) => (
    <div className="grid grid-cols-[4rem_1fr_3rem] items-center gap-2">
      <span className="text-faint">{label}</span>
      <span className="h-1.5 overflow-hidden rounded-full bg-grid" aria-hidden="true">
        <span
          className={cx("block h-full rounded-full", after ? "bg-[var(--acc)]" : "bg-faint")}
          style={{ width: `${((hours ?? 0) / longest) * 100}%` }}
        />
      </span>
      <span className={cx("num text-right", after ? "font-medium text-ink" : "text-mute")}>{hours === null ? "–" : t("hours", { n: hours.toFixed(1) })}</span>
    </div>
  )

  return (
    <div id="moves-diagram" className="divide-y divide-line rounded-xl border border-line bg-raise px-3 text-xs">
      {until && missed_before > 0 && (
        <div className="py-3">
          <p className="text-mute">{t("missed_line", { at: hhmm(until) })}</p>
          <p className="num mt-0.5 flex flex-wrap items-baseline gap-x-2">
            <span className="text-base text-faint line-through decoration-1">{num(missed_before)}</span>
            <span className="text-xl font-medium text-ink">{t("parcels_n", { n: num(missed_after) })}</span>
            {missed_after < missed_before && (
              <span className="ml-auto text-[13px] font-medium text-[var(--good)]">{t("missed_less", { n: num(missed_before - missed_after) })}</span>
            )}
          </p>
        </div>
      )}
      <ul className="grid grid-cols-3 gap-2 py-3">
        {stations.map((s) => {
          const d = delta(s)
          return (
            <li key={s} className="min-w-0">
              <span className="block truncate text-mute">{stage(s)}</span>
              <span className="num mt-0.5 flex items-center gap-1 text-[15px] text-ink">
                {num(heads[s] ?? 0)}
                {d !== 0 && (
                  <>
                    <ArrowRight className="size-3 text-faint" aria-hidden="true" />
                    <span className={cx("font-medium", d > 0 && "text-[var(--acc-ink)]")}>{num((heads[s] ?? 0) + d)}</span>
                  </>
                )}
                <span className="text-xs text-faint">{t("people", { n: "" }).trim()}</span>
              </span>
            </li>
          )
        })}
      </ul>
      {helped.map((m) => (
        <div key={m.to_role} className="flex flex-col gap-1.5 py-3">
          <p className="text-mute">{t("clear_queue", { stage: stage(m.to_role) })}</p>
          {bar(t("before"), m.hours_before, false)}
          {bar(t("after"), m.hours_after, true)}
        </div>
      ))}
      {later.length > 0 && (
        <div className="py-3 text-faint">
          <p>{t("later_title")}</p>
          <ul className="mt-1.5 flex flex-col gap-1 text-mute">
            {later.map((s) => (
              <li key={s.at} className="num flex flex-wrap gap-x-3">
                <span className="text-ink">{hhmm(s.at)}</span>
                {stations.map((r) => (
                  <span key={r}>
                    {stage(r)} {num(s.heads[r])}
                  </span>
                ))}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}
