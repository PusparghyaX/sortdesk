"use client"

// The shift as one thin line: how much of it has gone, where "now" is, and the cut-offs of the next
// trucks as small dots (only the truck most at risk, and the next in line, carry a colour).
// The whole line is also a slider: drag or click it to move the time.
import { useEffect, useRef, useState } from "react"
import { useAsOf } from "@/lib/as-of"
import { hhmm, localInput, shiftLocal } from "@/lib/format"
import { useI18n } from "@/lib/i18n"
import type { Summary, Trip } from "@/lib/api"
import { cx } from "@/lib/utils"

export function ShiftTimeline({ summary, trips = [] }: { summary: Summary; trips?: Trip[] }) {
  const { t } = useI18n()
  const { asOf, setAsOf } = useAsOf()
  const start = new Date(summary.shift_start).getTime()
  const end = Math.max(new Date(summary.shift_end).getTime(), ...trips.map((x) => new Date(x.cutoff).getTime()))
  const at = (iso: string) => ((new Date(iso).getTime() - start) / (end - start)) * 100
  const now = Math.min(100, Math.max(0, at(summary.as_of)))
  const worst = Math.max(1, ...trips.map((x) => x.waiting_sort))
  const pins = trips.map((trip, i) => ({ trip, i, pos: at(trip.cutoff) })).filter((p) => p.pos >= 0 && p.pos <= 100)
  const first = localInput(summary.shift_start)
  const spanMin = Math.round((end - start) / 60000)
  const atMin = Math.round(Math.min(end, Math.max(start, new Date(summary.as_of).getTime())) / 60000 - start / 60000)

  const box = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  useEffect(() => {
    const el = box.current
    if (!el) return
    const watch = new ResizeObserver(() => setWidth(el.clientWidth))
    watch.observe(el)
    return () => watch.disconnect()
  }, [])

  const hours: number[] = []
  for (let h = Math.ceil(start / 3600000) * 3600000; h <= end; h += 3600000) hours.push(h)
  // an hour label needs about 48 px; on a narrow screen every second or third hour is written
  const every = Math.max(1, Math.ceil((48 * Math.max(1, hours.length - 1)) / Math.max(1, width)))

  return (
    <div ref={box} className="relative pb-5 pt-2" aria-label={t("timeline_title")} role="group">
      <div className="relative h-1 rounded-full bg-gray-200 dark:bg-gray-800">
        <input
          type="range"
          aria-label={t("scrub")}
          min={0}
          max={spanMin}
          step={5}
          value={atMin}
          // the line was drawn for an earlier time until the new data arrives; scrubbing from it would jump to the wrong day
          disabled={localInput(summary.as_of) !== asOf}
          onChange={(e) => setAsOf(shiftLocal(first, Number(e.target.value)))}
          className="absolute -inset-y-3 z-20 h-7 w-full cursor-pointer opacity-0 disabled:cursor-default"
        />
        <div className="pointer-events-none absolute inset-y-0 left-0 rounded-full bg-accent-500 dark:bg-accent-400" style={{ width: `${now}%` }} />
        {pins.map(({ trip, i, pos }) => {
          const tone = i === 0 ? "bg-danger" : trip.waiting_sort >= worst * 0.7 ? "bg-caution" : "bg-gray-400 dark:bg-gray-500"
          return (
            <span
              key={trip.trip_id}
              title={`${hhmm(trip.cutoff)} ${trip.hub_th}`}
              className={cx("pointer-events-none absolute top-1/2 z-10 size-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full", tone)}
              style={{ left: `${pos}%` }}
            />
          )
        })}
        <span className="pointer-events-none absolute top-1/2 z-10 h-3 w-0.5 -translate-x-1/2 -translate-y-1/2 rounded bg-gray-900 dark:bg-gray-50" style={{ left: `${now}%` }} />
      </div>
      <div className="relative mt-2 h-4 text-[11px] text-gray-500 dark:text-gray-400">
        {hours.map((h, k) =>
          k % every ? null : (
            <span
              key={h}
              className={cx("num absolute", k === 0 ? "" : k === hours.length - 1 && h === end ? "-translate-x-full" : "-translate-x-1/2")}
              style={{ left: `${((h - start) / (end - start)) * 100}%` }}
            >
              {hhmm(new Date(h).toISOString())}
            </span>
          ),
        )}
      </div>
    </div>
  )
}
