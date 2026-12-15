"use client"

import { ChevronLeft, ChevronRight, Minus, Plus, RotateCcw } from "lucide-react"
import { useEffect, useState } from "react"
import { Section } from "@/components/Section"
import { FlowChart, LevelChart, type Row } from "@/components/Charts"
import { api, type HourPoint } from "@/lib/api"
import { useAsOf } from "@/lib/as-of"
import { hhmm, shiftLocal } from "@/lib/format"
import { useI18n } from "@/lib/i18n"

const zoomButton =
  "grid size-7 place-items-center rounded-md text-gray-500 hover:bg-gray-100 hover:text-gray-900 disabled:pointer-events-none disabled:opacity-30 dark:text-gray-400 dark:hover:bg-gray-900 dark:hover:text-gray-50"

// null is the chosen shift, which the overview already carries; the others are hours to show
const ZOOMS = [3, 6, 12, 24, 48] as const
type Zoom = (typeof ZOOMS)[number] | null

function ChartSkeleton() {
  return <div className="h-56 animate-pulse rounded bg-gray-100 dark:bg-gray-900" aria-hidden="true" />
}

const HOUR = 3600000
const at = (h: HourPoint) => new Date(h.hour).getTime()

/** `level` points sit at the end of their hour (the last one at "now"); `flow` bars sit in the middle of theirs. */
function toRows(points: HourPoint[], prev: HourPoint[] | null, kind: "level" | "flow", nowMs: number): Row[] {
  const pickers = {
    level: (h?: HourPoint) => (h ? h.backlog : null),
    flow: (h?: HourPoint) => (h ? h.received : null),
  }
  return points.map((h, i) => ({
    x: kind === "level" ? Math.min(at(h) + HOUR, nowMs) : at(h) + HOUR / 2,
    value: pickers[kind](h),
    prev: prev?.length === points.length ? pickers[kind](prev[i]) : null,
    value2: kind === "flow" ? h.dispatched : null,
    prev2: kind === "flow" && prev?.length === points.length ? prev[i].dispatched : null,
  }))
}

/** The two hourly charts, with zoom (how many hours) and pan (how far back the window ends). */
export function HourlyCards({ hourly, shiftEnd, asOfIso }: { hourly: HourPoint[]; shiftEnd?: string; asOfIso?: string }) {
  const { t } = useI18n()
  const { asOf } = useAsOf()
  const [zoom, setZoom] = useState<Zoom>(null)
  const [back, setBack] = useState(0)
  const [fetched, setFetched] = useState<HourPoint[] | null>(null)
  const [yesterday, setYesterday] = useState<HourPoint[] | null>(null)
  const hours = zoom ?? hourly.length
  const end = shiftLocal(asOf, -back * 60)
  const custom = zoom !== null || back > 0

  useEffect(() => setBack(0), [asOf])
  useEffect(() => {
    if (!custom || !asOf) return setFetched(null)
    let current = true
    api
      .hourly(end, hours)
      .then((d) => current && setFetched(d))
      .catch(() => current && setFetched(null))
    return () => {
      current = false
    }
  }, [custom, asOf, end, hours])
  // the same hours a day earlier, to judge whether the level is good or bad
  useEffect(() => {
    if (!asOf || hours === 0) return
    let current = true
    api
      .hourly(shiftLocal(end, -1440), hours)
      .then((d) => current && setYesterday(d))
      .catch(() => current && setYesterday(null))
    return () => {
      current = false
    }
  }, [asOf, end, hours])

  const points = custom ? (fetched ?? hourly) : hourly
  const nowMs = asOfIso ? new Date(asOfIso).getTime() : points.length ? at(points[points.length - 1]) + HOUR : 0
  const start = points.length ? at(points[0]) : 0
  const stop = points.length ? at(points[points.length - 1]) + HOUR : 0
  const frame = {
    start,
    end: !custom && shiftEnd ? Math.max(stop, new Date(shiftEnd).getTime()) : stop,
    now: back === 0 ? Math.min(nowMs, stop) : null,
  }
  const level = toRows(points, yesterday, "level", nowMs)
  const flow = toRows(points, yesterday, "flow", nowMs)
  const noneOut = points.every((h) => h.dispatched === 0)
  const step = Math.max(1, Math.floor(hours / 2))
  const smaller = [...ZOOMS].reverse().find((z) => z < hours)
  const larger = ZOOMS.find((z) => z > hours)
  const ready = points.length > 0

  return (
    <>
      <div className="flex flex-wrap items-center gap-1 lg:col-span-2" role="group" aria-label={t("zoom_label")}>
        <h2 className="mr-auto text-[13px] font-medium">
          {t("zoom_label")}
          <span className="num ml-2 font-normal text-gray-500 dark:text-gray-400">
            {zoom === null && !back ? t("zoom_shift") : t("zoom_window", { n: hours, at: hhmm(`${end}:00+07:00`) })}
          </span>
        </h2>
        <button type="button" className={zoomButton} onClick={() => setBack((b) => b + step)} aria-label={t("pan_back")}>
          <ChevronLeft className="size-4" aria-hidden="true" />
        </button>
        <button type="button" className={zoomButton} disabled={back === 0} onClick={() => setBack((b) => Math.max(0, b - step))} aria-label={t("pan_forward")}>
          <ChevronRight className="size-4" aria-hidden="true" />
        </button>
        <button type="button" className={zoomButton} disabled={!smaller} onClick={() => setZoom(smaller ?? zoom)} aria-label={t("zoom_in")}>
          <Plus className="size-4" aria-hidden="true" />
        </button>
        <button type="button" className={zoomButton} disabled={!larger} onClick={() => setZoom(larger ?? zoom)} aria-label={t("zoom_out")}>
          <Minus className="size-4" aria-hidden="true" />
        </button>
        <button type="button" className={zoomButton} disabled={!custom} onClick={() => (setZoom(null), setBack(0))} aria-label={t("zoom_reset")}>
          <RotateCcw className="size-4" aria-hidden="true" />
        </button>
      </div>
      <Section id="backlog-chart" title={t("flow_title")} info={t("flow_hint")} actions={<Legend items={[[t("line_backlog"), swatch.accent], [t("vs_yesterday"), swatch.dashed]]} />}>
        {ready ? <LevelChart className="h-56" rows={level} frame={frame} name={t("line_backlog")} /> : <ChartSkeleton />}
      </Section>
      <Section
        id="flow-chart"
        title={t("flow2_title")}
        info={t("flow2_hint")}
        actions={
          <Legend items={[[t("line_in"), swatch.accent], [noneOut ? t("no_out_yet") : t("line_out"), swatch.grey], [t("vs_yesterday"), swatch.dashed]]} />
        }
      >
        {ready ? <FlowChart className="h-56" rows={flow} frame={frame} names={[t("line_in"), t("line_out")]} hideSecond={noneOut} /> : <ChartSkeleton />}
      </Section>
    </>
  )
}

const swatch = {
  accent: "size-2 rounded-sm bg-accent-500 dark:bg-accent-400",
  grey: "size-2 rounded-sm bg-gray-400 dark:bg-gray-500",
  dashed: "h-0 w-3 border-t border-dashed border-gray-400 dark:border-gray-500",
}

function Legend({ items }: { items: [string, string][] }) {
  return (
    <ul className="flex items-center gap-3 text-xs text-gray-500 dark:text-gray-400">
      {items.map(([label, dot]) => (
        <li key={label} className="flex items-center gap-1.5">
          <span className={dot} aria-hidden="true" />
          {label}
        </li>
      ))}
    </ul>
  )
}
