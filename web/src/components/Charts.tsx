"use client"

// Small chart set on Recharts (MIT): a smooth area for a level, grouped bars for counts per hour,
// and a spark area for the KPI tiles. The pattern follows shadcn/ui charts (gradient area, dot tooltip,
// tabular numbers) and Vercel Analytics (dashed "not finished yet" tail, three quiet gridlines, short ticks).
import { useEffect, useRef, useState } from "react"
import { Area, AreaChart, Bar, CartesianGrid, ComposedChart, Line, ReferenceArea, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts"
import { hhmm, num } from "@/lib/format"
import { useI18n } from "@/lib/i18n"

export type Row = { x: number; value: number | null; prev: number | null; value2?: number | null; prev2?: number | null }
type Frame = { start: number; end: number; now: number | null }

const HOUR = 3600000
const ACCENT = "var(--chart-accent)"
const MUTED = "var(--chart-muted)"
const axisText = { fontSize: 11, fill: "var(--chart-muted)" }

/** 1,200 → 1.2k, 75,000 → 75k: a tick should read at a glance */
export const compact = (n: number) => (Math.abs(n) >= 1000 ? `${+(n / 1000).toFixed(1)}k` : String(n))

/** 0 and three round steps up to the data: 0, 50k, 100k, 150k rather than 0, 45k, 90k, 135k */
function niceTicks(max: number) {
  const raw = Math.max(1, max) / 3
  const base = 10 ** Math.floor(Math.log10(raw))
  const step = [1, 2, 2.5, 5, 10].map((m) => m * base).find((s) => s >= raw) ?? raw
  return [0, 1, 2, 3].map((i) => i * step)
}

function useWidth() {
  const ref = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const watch = new ResizeObserver(() => setWidth(el.clientWidth))
    watch.observe(el)
    return () => watch.disconnect()
  }, [])
  return [ref, width] as const
}

/** Whole hours across the frame, thinned so labels keep about 56 px apart. */
function hourTicks({ start, end }: Frame, width: number) {
  const hours: number[] = []
  for (let h = Math.ceil(start / HOUR) * HOUR; h <= end; h += HOUR) hours.push(h)
  const every = Math.max(1, Math.ceil((56 * hours.length) / Math.max(1, width - 40)))
  return hours.filter((_, i) => i % every === 0)
}

type TipProps = { active?: boolean; payload?: { payload: Row }[]; labels: [string, string?]; asLabel: (x: number) => string }

function Tip({ active, payload, labels, asLabel }: TipProps) {
  const { t } = useI18n()
  const row = payload?.[0]?.payload
  if (!active || !row || row.value === null) return null
  const line = (name: string, value: number | null | undefined, prev: number | null | undefined) =>
    value == null ? null : (
      <div className="flex flex-col gap-0.5">
        <div className="flex items-center justify-between gap-4">
          <span className="text-gray-500 dark:text-gray-400">{name}</span>
          <span className="num font-medium">{num(value)}</span>
        </div>
        {prev != null && (
          <div className="flex items-center justify-between gap-4 text-gray-500 dark:text-gray-400">
            <span>{t("vs_yesterday")}</span>
            <span className="num">
              {num(prev)} · {value - prev >= 0 ? "+" : "−"}{num(Math.abs(value - prev))}
            </span>
          </div>
        )}
      </div>
    )
  return (
    <div className="flex min-w-40 flex-col gap-2 rounded-md border border-gray-200 bg-white px-3 py-2 text-xs shadow-md dark:border-gray-800 dark:bg-gray-950">
      <span className="num text-gray-500 dark:text-gray-400">{asLabel(row.x)}</span>
      {line(labels[0], row.value, row.prev)}
      {labels[1] && line(labels[1], row.value2, row.prev2)}
    </div>
  )
}

// These return arrays of elements, not components: Recharts only recognises its own elements as direct children.
function context(frame: Frame) {
  if (frame.now === null) return []
  const label = hhmm(new Date(frame.now).toISOString())
  return [
    frame.now < frame.end && <ReferenceArea key="future" x1={frame.now} x2={frame.end} fill="var(--chart-future)" stroke="none" ifOverflow="hidden" />,
    <ReferenceLine key="now" x={frame.now} stroke={MUTED} strokeDasharray="3 3" label={{ value: label, position: "insideTopLeft", fontSize: 11, fill: "var(--chart-muted)", dy: -2, dx: 4 }} />,
  ]
}

function axes(frame: Frame, width: number, max: number) {
  const ticks = niceTicks(max)
  return [
    <CartesianGrid key="grid" vertical={false} stroke="var(--chart-grid)" />,
    <XAxis key="x" type="number" dataKey="x" scale="time" domain={[frame.start, frame.end]} ticks={hourTicks(frame, width)} tickFormatter={(x: number) => hhmm(new Date(x).toISOString())} tickLine={false} axisLine={false} tick={axisText} tickMargin={8} />,
    <YAxis key="y" width={36} ticks={ticks} domain={[0, ticks[ticks.length - 1]]} allowDecimals={false} tickFormatter={compact} tickLine={false} axisLine={false} tick={axisText} />,
  ]
}

const maxOf = (rows: Row[]) => Math.max(1, ...rows.flatMap((r) => [r.value ?? 0, r.prev ?? 0, r.value2 ?? 0, r.prev2 ?? 0]))

/** A level over time: smooth curve, faint gradient, yesterday as a dashed grey line. */
export function LevelChart({ rows, frame, name, className }: { rows: Row[]; frame: Frame; name: string; className?: string }) {
  const [ref, width] = useWidth()
  const hasPrev = rows.some((r) => r.prev !== null)
  return (
    <div ref={ref} className={className}>
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={rows} margin={{ top: 16, right: 8, bottom: 0, left: 0 }}>
          <defs>
            <linearGradient id="level-fill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={ACCENT} stopOpacity={0.22} />
              <stop offset="100%" stopColor={ACCENT} stopOpacity={0} />
            </linearGradient>
          </defs>
          {axes(frame, width, maxOf(rows))}
          {context(frame)}
          {hasPrev && <Area dataKey="prev" type="monotone" stroke={MUTED} strokeWidth={1.25} strokeDasharray="4 4" fill="none" dot={false} activeDot={false} isAnimationActive={false} connectNulls />}
          <Area dataKey="value" type="monotone" stroke={ACCENT} strokeWidth={1.75} fill="url(#level-fill)" dot={false} activeDot={{ r: 3.5, fill: ACCENT, stroke: "var(--chart-future)" }} isAnimationActive={false} connectNulls />
          <Tooltip cursor={{ stroke: MUTED, strokeDasharray: "3 3" }} content={<Tip labels={[name]} asLabel={(x) => hhmm(new Date(x).toISOString())} />} />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  )
}

/** Counts per hour, in and out side by side. `value2` is left out of the chart when no truck has left. */
export function FlowChart({ rows, frame, names, hideSecond, className }: { rows: Row[]; frame: Frame; names: [string, string]; hideSecond: boolean; className?: string }) {
  const [ref, width] = useWidth()
  // a bar is as wide as the hour it counts, less a gap; two bars share it
  const plotWidth = Math.max(1, width - 44)
  const barWidth = Math.max(4, Math.min(18, (plotWidth / Math.max(1, (frame.end - frame.start) / HOUR) / 2) * 0.62))
  return (
    <div ref={ref} className={className}>
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={rows} margin={{ top: 16, right: 8, bottom: 0, left: 0 }} barGap={2} barSize={barWidth}>
          {axes(frame, width, maxOf(rows))}
          {context(frame)}
          <Tooltip cursor={{ fill: "var(--chart-future)" }} content={<Tip labels={hideSecond ? [names[0]] : names} asLabel={(x) => `${hhmm(new Date(x - HOUR / 2).toISOString())}–${hhmm(new Date(x + HOUR / 2).toISOString())}`} />} />
          {/* yesterday's count of the same hour: a short grey tick across each bar */}
          <Line
            dataKey="prev"
            stroke="none"
            isAnimationActive={false}
            activeDot={false}
            dot={({ cx, cy, index }: { cx?: number; cy?: number; index?: number }) =>
              cx === undefined || cy === undefined || cy === 0 ? <g key={index} /> : <line key={index} x1={cx - barWidth} x2={cx + barWidth} y1={cy} y2={cy} stroke={MUTED} strokeWidth={1.5} strokeDasharray="3 2" />
            }
          />
          <Bar dataKey="value" fill={ACCENT} radius={[2, 2, 0, 0]} isAnimationActive={false} />
          {!hideSecond && <Bar dataKey="value2" fill={MUTED} radius={[2, 2, 0, 0]} isAnimationActive={false} />}
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  )
}

/** The KPI sparkline: the same height and margins in every tile, a dot on the last point. */
export function Spark({ values, labels, name, id }: { values: number[]; labels: string[]; name: string; id: string }) {
  const rows = values.map((v, i) => ({ label: labels[i], v }))
  const last = rows.length - 1
  return (
    <ResponsiveContainer width="100%" height="100%">
      <AreaChart data={rows} margin={{ top: 6, right: 6, bottom: 2, left: 2 }}>
        <defs>
          <linearGradient id={`spark-${id}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={ACCENT} stopOpacity={0.28} />
            <stop offset="100%" stopColor={ACCENT} stopOpacity={0} />
          </linearGradient>
        </defs>
        <YAxis hide domain={["dataMin", "dataMax"]} />
        <XAxis hide dataKey="label" />
        <Tooltip
          cursor={{ stroke: MUTED, strokeDasharray: "3 3" }}
          content={({ active, payload }) =>
            active && payload?.length ? (
              <div className="rounded-md border border-gray-200 bg-white px-2 py-1 text-xs shadow-md dark:border-gray-800 dark:bg-gray-950">
                <span className="num text-gray-500 dark:text-gray-400">{payload[0].payload.label}</span>{" "}
                <span className="num font-medium">{num(payload[0].payload.v)}</span> <span className="text-gray-500 dark:text-gray-400">{name}</span>
              </div>
            ) : null
          }
        />
        <Area
          dataKey="v"
          type="monotone"
          stroke={ACCENT}
          strokeWidth={1.5}
          fill={`url(#spark-${id})`}
          isAnimationActive={false}
          activeDot={{ r: 3, fill: ACCENT, stroke: "var(--chart-future)" }}
          dot={({ cx, cy, index }: { cx?: number; cy?: number; index?: number }) =>
            index === last && cx !== undefined && cy !== undefined ? <circle key="end" cx={cx} cy={cy} r={2.5} fill={ACCENT} /> : <g key={index} />
          }
        />
      </AreaChart>
    </ResponsiveContainer>
  )
}
