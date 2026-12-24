"use client"

// The shift as one strip that is also the way to move through it: the parcels waiting to be sorted so far,
// yesterday's as a faint line running on to the end, the stops of the sorter, and how many trucks cut off
// when. Click, drag or use the arrow keys to go to a moment; point at one to read it.
import { useEffect, useMemo, useRef, useState } from "react"
import { Transport } from "@/components/TimeControl"
import type { Overview } from "@/lib/api"
import { useAsOf } from "@/lib/as-of"
import { hhmm, localInput, minutesBetween, num, shiftLocal } from "@/lib/format"
import { useI18n } from "@/lib/i18n"
import { smooth } from "@/lib/smooth"
import { cx } from "@/lib/utils"

const POINT_MIN = 5
/** every second point: calmer, and nothing you can see is lost */
const EVERY = 2
const LABEL_STOP_MIN = 15
const TIP = 176
const TOP = 16
const AXIS = 20

export function ShiftStrip({ data, className }: { data: Overview; className?: string }) {
  const { t } = useI18n()
  const { asOf, setAsOf } = useAsOf()
  const { board, summary } = data
  const { flow, outages, yesterday = [] } = board
  const box = useRef<HTMLDivElement>(null)
  const [{ w, h }, setSize] = useState({ w: 0, h: 0 })
  const [hover, setHover] = useState<number | null>(null)
  useEffect(() => {
    const el = box.current
    if (!el) return
    const watch = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }))
    watch.observe(el)
    return () => watch.disconnect()
  }, [])

  const start = summary.shift_start
  const span = Math.max(1, minutesBetween(start, summary.shift_end))
  const now = Math.min(span, Math.max(0, minutesBetween(start, data.as_of)))
  // the marker follows the hand at once; the figures come when the new time has been read
  const chosen = asOf ? minutesBetween(start, `${asOf}:00+07:00`) : now
  const inShift = chosen >= 0 && chosen <= span
  const head = inShift ? chosen : now
  const points = useMemo(() => flow.map((p) => ({ ...p, min: minutesBetween(start, p.at) })), [flow, start])
  const past = useMemo(() => yesterday.map((v, i) => ({ v, min: i * POINT_MIN })).filter((p) => p.min <= span), [yesterday, span])
  const waves = useMemo(() => {
    const by = new Map<number, number>()
    for (const x of data.trips) {
      const m = minutesBetween(start, x.cutoff)
      if (m > now && m <= span) by.set(m, (by.get(m) ?? 0) + 1)
    }
    return Array.from(by).sort((a, b) => a[0] - b[0])
  }, [data.trips, start, now, span])

  const top = Math.max(100, ...points.map((p) => p.waiting), ...past.map((p) => p.v))
  const floor = h - AXIS
  const X = (min: number) => (min / span) * w
  const Y = (v: number) => TOP + (1 - v / top) * Math.max(1, floor - TOP - 2)
  const thin = <P,>(all: P[]) => all.filter((_, i) => i % EVERY === 0 || i === all.length - 1)
  const line = smooth(thin(points).map((p) => [X(p.min), Y(p.waiting)]))
  const last = points.at(-1)
  const clock = (min: number) => hhmm(new Date(new Date(start).getTime() + min * 60000).toISOString())
  const every = w / (span / 60) < 52 ? 120 : 60
  const hours = Array.from({ length: Math.floor(span / every) + 1 }, (_, k) => k * every)

  // the label starts over the first coming cut-off, or ends at the edge when there is no room for it
  const first = waves.length ? X(waves[0][0]) : 0
  const cutLabel = w - first > 130 ? { x: first, end: false } : { x: w, end: true }

  const cur = hover === null || hover > now ? null : points.reduce((a, b) => (Math.abs(b.min - hover) < Math.abs(a.min - hover) ? b : a), points[0])
  const was = hover === null ? null : (yesterday[Math.round(hover / POINT_MIN)] ?? null)
  const stopAt = hover === null ? null : outages.find((o) => hover >= minutesBetween(start, o.start) && hover <= minutesBetween(start, o.end))

  return (
    <section id="flow-chart" aria-label={t("strip_label")} className={cx("flex min-w-0 gap-5 max-md:flex-col max-md:gap-2", className)}>
      <div className="flex w-[148px] shrink-0 flex-col justify-between max-md:w-full max-md:flex-row max-md:items-center">
        <div>
          <h2 className="text-[13px] font-medium leading-5 text-ink">{t("chart_title")}</h2>
          <p id="shift" className="num text-xs leading-[18px] text-faint">
            {t("shift", { from: hhmm(start), to: hhmm(summary.shift_end) })}
          </p>
        </div>
        <Transport summary={summary} />
      </div>

      <div
        ref={box}
        className="relative min-w-0 flex-1 max-md:h-28 max-md:flex-none"
        onPointerMove={(e) => {
          const r = e.currentTarget.getBoundingClientRect()
          setHover(Math.min(span, Math.max(0, Math.round((((e.clientX - r.left) / r.width) * span) / POINT_MIN) * POINT_MIN)))
        }}
        onPointerLeave={() => setHover(null)}
      >
        {w > 0 && (
          <svg width={w} height={h} role="img" aria-label={t("chart_label", { from: clock(0), to: clock(now) })} className="absolute inset-0 overflow-visible">
            <defs>
              <pattern id="strip-stop" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                <line x1="0" x2="0" y1="0" y2="6" stroke="var(--faint)" strokeOpacity=".45" strokeWidth="1.5" />
              </pattern>
              <linearGradient id="strip-area" x1="0" x2="0" y1="0" y2="1">
                <stop offset="0" stopColor="var(--ink)" stopOpacity=".16" />
                <stop offset="1" stopColor="var(--ink)" stopOpacity=".02" />
              </linearGradient>
            </defs>
            <line x1={0} x2={w} y1={floor} y2={floor} stroke="var(--line)" />
            {outages.map((o) => {
              const a = minutesBetween(start, o.start)
              const b = minutesBetween(start, o.end)
              return (
                <g key={o.start}>
                  <rect x={X(a)} y={TOP} width={Math.max(2, X(b) - X(a))} height={Math.max(0, floor - TOP)} fill="url(#strip-stop)" />
                  {b - a >= LABEL_STOP_MIN && w > 420 && (
                    <text x={X(a) - 6} y={TOP + 8} textAnchor="end" fontSize={12} fill="var(--mute)" stroke="var(--bg)" strokeWidth={4} paintOrder="stroke" className="num">
                      {t(o.state === "slow" ? "fc_slow" : "fc_stop", { n: b - a })}
                    </text>
                  )}
                </g>
              )
            })}
            <path data-series="yesterday" d={smooth(thin(past).map((p) => [X(p.min), Y(p.v)]))} fill="none" stroke="var(--past)" strokeWidth={1.25} />
            {line && last && <path d={`${line}L${X(last.min)},${floor}L0,${floor}Z`} fill="url(#strip-area)" />}
            <path data-series="now" d={line} fill="none" stroke="var(--ink)" strokeWidth={2} strokeLinecap="round" />
            {waves.map(([m]) => (
              <line key={m} x1={X(m)} x2={X(m)} y1={floor - 5} y2={floor} stroke="var(--mute)" strokeWidth={1.5} />
            ))}
            {waves.length > 0 && w > 420 && w - X(head) > 140 && (
              <text x={cutLabel.x} y={TOP + 8} textAnchor={cutLabel.end ? "end" : "start"} fontSize={12} fill="var(--mute)" stroke="var(--bg)" strokeWidth={4} paintOrder="stroke" className="num">
                {t("strip_cut", { n: waves.reduce((sum, [, n]) => sum + n, 0) })}
              </text>
            )}
            {hours.map((m, i) => (
              <text
                key={m}
                x={X(m)}
                y={h - 3}
                fontSize={12}
                fill="var(--faint)"
                textAnchor={i === 0 ? "start" : m === span ? "end" : "middle"}
                className="num"
              >
                {clock(m)}
              </text>
            ))}
            {hover !== null && <line x1={X(hover)} x2={X(hover)} y1={TOP} y2={floor} stroke="var(--faint)" />}
            <line x1={X(head)} x2={X(head)} y1={4} y2={floor} stroke="var(--acc)" strokeWidth={2} />
            <circle cx={X(head)} cy={4} r={4} fill="var(--acc)" />
          </svg>
        )}
        <input
          type="range"
          aria-label={t("scrub")}
          min={0}
          max={span}
          step={5}
          value={head}
          aria-valuetext={`${clock(head)} ${last && head === now ? t("parcels_n", { n: num(last.waiting) }) : ""}`}
          // drawn for another shift until the new data arrives; scrubbing from it would jump to the wrong day
          disabled={!inShift}
          onChange={(e) => setAsOf(shiftLocal(localInput(start), Number(e.target.value)))}
          className="peer absolute inset-0 h-full w-full cursor-pointer opacity-0 disabled:cursor-default"
        />
        <span aria-hidden="true" className="pointer-events-none absolute -inset-1.5 rounded-lg peer-focus-visible:ring-2 peer-focus-visible:ring-[var(--acc)]" />
        {hover !== null && (
          <div
            role="tooltip"
            style={{ width: TIP, left: Math.min(Math.max(0, X(hover) - TIP / 2), Math.max(0, w - TIP)) }}
            className="num pointer-events-none absolute bottom-full z-20 mb-1 rounded-[10px] border border-line bg-pop p-2.5 text-xs leading-5 text-mute shadow-[var(--tip-shadow)]"
          >
            <p className="font-medium text-ink">{clock(hover)}</p>
            {cur && <Line label={t("fc_today")} value={t("parcels_n", { n: num(cur.waiting) })} strong />}
            {was !== null && <Line label={t("vs_yesterday")} value={t("parcels_n", { n: num(was) })} />}
            {stopAt && <p className="text-ink">{t(stopAt.state === "slow" ? "fc_slow" : "fc_stop", { n: minutesBetween(stopAt.start, stopAt.end) })}</p>}
            {waves
              .filter(([m]) => m === hover)
              .map(([m, n]) => (
                <p key={m} className="text-ink">{t("strip_cut", { n })}</p>
              ))}
          </div>
        )}
      </div>
    </section>
  )
}

const Line = ({ label, value, strong }: { label: string; value: string; strong?: boolean }) => (
  <p className="flex justify-between gap-3">
    <span>{label}</span>
    <span className={strong ? "font-medium text-ink" : ""}>{value}</span>
  </p>
)

