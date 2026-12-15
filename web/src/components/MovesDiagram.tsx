"use client"

// The suggested moves as arrows between stations, with the people at each station before
// and after, and how long each queue takes to clear before and after the move.
import { num } from "@/lib/format"
import { useI18n, type Key } from "@/lib/i18n"
import type { Move } from "@/lib/api"

const stations = ["unload", "induct", "manual_sort"] as const
const X: Record<string, number> = { unload: 90, induct: 300, manual_sort: 510 }

function Person({ x, y, moved }: { x: number; y: number; moved?: boolean }) {
  return (
    <g transform={`translate(${x} ${y})`} className={moved ? "fill-indigo-500" : "fill-gray-400 dark:fill-gray-600"}>
      <circle cx="5" cy="3" r="3" />
      <path d="M0 14a5 5 0 0 1 10 0z" />
    </g>
  )
}

export function MovesDiagram({ moves, heads }: { moves: Move[]; heads: Record<string, number> }) {
  const { t } = useI18n()
  const delta = (s: string) => moves.reduce((n, m) => n + (m.to_role === s ? m.people : 0) - (m.from_role === s ? m.people : 0), 0)
  const shown = moves.filter((m) => X[m.from_role] !== undefined && X[m.to_role] !== undefined)
  if (!shown.length) return null
  const longest = Math.max(1, ...shown.map((m) => Math.max(m.hours_before ?? 0, m.hours_after)))

  return (
    <div id="moves-diagram" className="mt-5 rounded-lg border border-gray-200 bg-gray-50/60 p-4 dark:border-gray-800 dark:bg-gray-900/40">
      <p className="text-sm font-medium text-gray-900 dark:text-gray-50">{t("moves_viz_title")}</p>
      <div className="overflow-x-auto">
        <svg viewBox="0 0 600 178" className="mt-2 w-full min-w-[480px]" role="img" aria-label={t("moves_viz_title")}>
          <defs>
            <marker id="mv-arrow" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="7" markerHeight="7" orient="auto">
              <path d="M1 1 9 5 1 9" fill="none" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="stroke-indigo-500" />
            </marker>
          </defs>
          {shown.map((m, i) => {
            const a = X[m.from_role]
            const b = X[m.to_role]
            const lift = 34 + i * 18
            const mid = (a + b) / 2
            return (
              <g key={i}>
                <path
                  d={`M${a} 96 C${a} ${96 - lift} ${b} ${96 - lift} ${b} 96`}
                  fill="none"
                  strokeWidth="2.5"
                  strokeDasharray="6 6"
                  markerEnd="url(#mv-arrow)"
                  className="animate-flow stroke-indigo-500 motion-reduce:animate-none"
                />
                <g transform={`translate(${mid} ${96 - lift * 0.75 - 4})`}>
                  <rect x="-26" y="-11" width="52" height="20" rx="10" className="fill-indigo-500" />
                  <text y="4" textAnchor="middle" className="fill-white text-[12px] font-semibold">
                    +{t("people", { n: m.people })}
                  </text>
                </g>
              </g>
            )
          })}
          {stations.map((s) => {
            const before = heads[s] ?? 0
            const after = before + delta(s)
            const d = delta(s)
            const x = X[s]
            const shownHeads = Math.min(after, 9)
            return (
              <g key={s}>
                <rect x={x - 80} y="100" width="160" height="70" rx="12" className="fill-white stroke-gray-200 dark:fill-gray-950 dark:stroke-gray-800" />
                <text x={x} y="121" textAnchor="middle" className="fill-gray-900 text-[13px] font-semibold dark:fill-gray-50">
                  {t(`stage_${s}` as Key)}
                </text>
                {Array.from({ length: shownHeads }, (_, k) => (
                  <Person key={k} x={x - (shownHeads * 13) / 2 + k * 13} y={130} moved={d > 0 && k >= shownHeads - d} />
                ))}
                <text x={x} y="163" textAnchor="middle" className="num fill-gray-500 text-[11px] dark:fill-gray-400">
                  {num(before)} → {num(after)} {t("people", { n: "" }).trim()}
                </text>
              </g>
            )
          })}
        </svg>
      </div>
      <ul className="mt-3 space-y-3">
        {shown.map((m, i) => (
          <li key={i} className="text-sm">
            <p className="text-gray-700 dark:text-gray-300">
              {t("move_line", { from: t(`stage_${m.from_role}` as Key), to: t(`stage_${m.to_role}` as Key), n: m.people })}
              <span className="text-gray-500 dark:text-gray-400"> · {t("clear_queue", { stage: t(`stage_${m.to_role}` as Key) })}</span>
            </p>
            <div className="mt-1.5 grid grid-cols-[4.5rem_1fr] items-center gap-x-3 gap-y-1 text-xs text-gray-500 dark:text-gray-400">
              <span>{t("before")}</span>
              <span className="flex items-center gap-2">
                <span className="h-2 rounded-full bg-gray-300 dark:bg-gray-700" style={{ width: `${((m.hours_before ?? 0) / longest) * 80}%` }} />
                <span className="num whitespace-nowrap">{m.hours_before === null ? "–" : t("hours", { n: m.hours_before.toFixed(1) })}</span>
              </span>
              <span>{t("after")}</span>
              <span className="flex items-center gap-2">
                <span className="h-2 rounded-full bg-indigo-500" style={{ width: `${(m.hours_after / longest) * 80}%` }} />
                <span className="num whitespace-nowrap font-semibold text-gray-900 dark:text-gray-50">{t("hours", { n: m.hours_after.toFixed(1) })}</span>
              </span>
            </div>
          </li>
        ))}
      </ul>
    </div>
  )
}
