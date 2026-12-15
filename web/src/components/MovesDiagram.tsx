"use client"

// The suggested moves as plain lines: who goes from where to where, the people at each station
// before and after, and how long its queue takes to clear before and after, as two thin bars.
import { ArrowRight } from "lucide-react"
import { num } from "@/lib/format"
import { useI18n, type Key } from "@/lib/i18n"
import type { Move } from "@/lib/api"

const stations = ["unload", "induct", "manual_sort"] as const

export function MovesDiagram({ moves, heads }: { moves: Move[]; heads: Record<string, number> }) {
  const { t } = useI18n()
  const delta = (s: string) => moves.reduce((n, m) => n + (m.to_role === s ? m.people : 0) - (m.from_role === s ? m.people : 0), 0)
  if (!moves.length) return null
  const longest = Math.max(1, ...moves.map((m) => Math.max(m.hours_before ?? 0, m.hours_after)))
  const stage = (s: string) => t(`stage_${s}` as Key)

  return (
    <div id="moves-diagram" className="mt-4 flex flex-col gap-4 border-t border-gray-200 pt-4 dark:border-gray-800">
      <p className="text-[13px] font-medium">{t("moves_viz_title")}</p>
      <ul className="grid grid-cols-3 gap-4 text-xs text-gray-500 dark:text-gray-400">
        {stations.map((s) => (
          <li key={s} className="flex flex-col gap-0.5">
            <span>{stage(s)}</span>
            <span className="num flex items-center gap-1.5 text-[13px] text-gray-900 dark:text-gray-50">
              {num(heads[s] ?? 0)} <ArrowRight className="size-3 text-gray-400" aria-hidden="true" /> {num((heads[s] ?? 0) + delta(s))}
              <span className="text-xs text-gray-500 dark:text-gray-400">{t("people", { n: "" }).trim()}</span>
            </span>
          </li>
        ))}
      </ul>
      <ul className="flex flex-col gap-3">
        {moves.map((m, i) => (
          <li key={i} className="text-[13px]">
            <p>
              {t("move_line", { from: stage(m.from_role), to: stage(m.to_role), n: m.people })}
              <span className="text-gray-500 dark:text-gray-400"> · {t("clear_queue", { stage: stage(m.to_role) })}</span>
            </p>
            <div className="mt-1.5 grid grid-cols-[4.5rem_1fr] items-center gap-x-3 gap-y-1 text-xs text-gray-500 dark:text-gray-400">
              <span>{t("before")}</span>
              <span className="flex items-center gap-2">
                <span className="h-0.5 rounded-full bg-gray-400 dark:bg-gray-500" style={{ width: `${((m.hours_before ?? 0) / longest) * 80}%` }} />
                <span className="num whitespace-nowrap">{m.hours_before === null ? "–" : t("hours", { n: m.hours_before.toFixed(1) })}</span>
              </span>
              <span>{t("after")}</span>
              <span className="flex items-center gap-2">
                <span className="h-0.5 rounded-full bg-accent-500 dark:bg-accent-400" style={{ width: `${(m.hours_after / longest) * 80}%` }} />
                <span className="num whitespace-nowrap font-medium text-gray-900 dark:text-gray-50">{t("hours", { n: m.hours_after.toFixed(1) })}</span>
              </span>
            </div>
          </li>
        ))}
      </ul>
    </div>
  )
}
