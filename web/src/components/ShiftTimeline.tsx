"use client"

// The shift as a line from start to end: how much of it has gone, where "now" is, and
// the cut-offs of the next trucks as pins coloured like the trucks table. Names are written only
// where they fit: the riskiest trucks first, the rest show their name on hover.
import { useEffect, useRef, useState } from "react"
import { useAsOf } from "@/lib/as-of"
import { hhmm, localInput, shiftLocal } from "@/lib/format"
import { useI18n } from "@/lib/i18n"
import type { Summary, Trip } from "@/lib/api"
import { cx } from "@/lib/utils"

const LABEL_GAP_PX = 70

export function ShiftTimeline({ summary, trips = [] }: { summary: Summary; trips?: Trip[] }) {
  const { t } = useI18n()
  const { asOf, setAsOf } = useAsOf()
  const start = new Date(summary.shift_start).getTime()
  const end = Math.max(new Date(summary.shift_end).getTime(), ...trips.map((x) => new Date(x.cutoff).getTime()))
  const at = (iso: string) => ((new Date(iso).getTime() - start) / (end - start)) * 100
  const now = Math.min(100, Math.max(0, at(summary.as_of)))
  const shiftEnd = at(summary.shift_end)
  const worst = Math.max(1, ...trips.map((x) => x.waiting_sort))
  const pins = trips
    .map((trip, i) => ({ trip, i, pos: at(trip.cutoff) }))
    .filter((p) => p.pos >= 0 && p.pos <= 100)
    .sort((a, b) => a.pos - b.pos)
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
  const labelled = new Set<Trip["trip_id"]>()
  const taken: number[] = []
  const byRisk = [...pins].sort((a, b) => b.trip.waiting_sort - a.trip.waiting_sort)
  for (const { trip, pos } of byRisk) {
    const px = (pos / 100) * width
    if (taken.every((x) => Math.abs(x - px) >= LABEL_GAP_PX)) {
      taken.push(px)
      labelled.add(trip.trip_id)
    }
  }
  const hours: number[] = []
  for (let h = Math.ceil(start / 3600000) * 3600000; h <= end; h += 3600000) hours.push(h)

  // an hour label needs about 60 px; on a narrow screen every second or third hour is written
  const every = Math.max(1, Math.ceil((60 * Math.max(1, hours.length - 1)) / Math.max(1, width)))
  return (
    <div ref={box} className="relative pb-1 pt-7" aria-label={t("timeline_title")} role="img">
      {pins
        .filter(({ trip }) => labelled.has(trip.trip_id))
        .map(({ trip, i, pos }) => {
          const tone = i === 0 ? "high" : trip.waiting_sort >= worst * 0.7 ? "mid" : "ok"
          return (
            <span
              key={trip.trip_id}
              className={cx(
                "absolute top-0 -translate-x-1/2 whitespace-nowrap text-[11px] font-medium",
                tone === "high"
                  ? "text-red-600 dark:text-red-400"
                  : tone === "mid"
                    ? "text-amber-700 dark:text-amber-400"
                    : "text-gray-500 dark:text-gray-400",
              )}
              style={{ left: `${pos}%` }}
            >
              {trip.hub_th}
            </span>
          )
        })}
      <div className="relative h-3 rounded-full bg-gray-100 dark:bg-gray-900">
        {/* the whole line is the scrubber: drag or click anywhere on it to move the time */}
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
          className="absolute -inset-y-2 z-0 h-7 w-full cursor-pointer opacity-0 focus-visible:opacity-100"
        />
        <div className="pointer-events-none absolute inset-y-0 left-0 rounded-full bg-gradient-to-r from-indigo-200 to-indigo-500 dark:from-indigo-950 dark:to-indigo-500" style={{ width: `${now}%` }} />
        {shiftEnd < 100 && (
          <div className="pointer-events-none absolute inset-y-0 right-0 rounded-r-full bg-[repeating-linear-gradient(135deg,transparent_0_4px,rgb(0_0_0/0.06)_4px_8px)] dark:bg-[repeating-linear-gradient(135deg,transparent_0_4px,rgb(255_255_255/0.07)_4px_8px)]" style={{ left: `${shiftEnd}%` }} />
        )}
        {pins.map(({ trip, i, pos }) => {
          const tone = i === 0 ? "bg-red-500" : trip.waiting_sort >= worst * 0.7 ? "bg-amber-500" : "bg-emerald-500"
          return (
            <span
              key={trip.trip_id}
              title={`${hhmm(trip.cutoff)} ${trip.hub_th}`}
              className={cx("absolute top-1/2 z-10 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-white dark:ring-gray-950", tone)}
              style={{ left: `${pos}%` }}
            />
          )
        })}
        <span className="pointer-events-none absolute -top-1.5 z-10 h-6 w-0.5 -translate-x-1/2 rounded bg-gray-900 dark:bg-gray-50" style={{ left: `${now}%` }} />
      </div>
      <div className="relative mt-1.5 h-9 text-[11px] text-gray-500 dark:text-gray-400">
        {hours.map((h, k) => (
          k % every ? null : <span
            key={h}
            className={cx("num absolute", k === 0 ? "" : k === hours.length - 1 && h === end ? "-translate-x-full" : "-translate-x-1/2")}
            style={{ left: `${((h - start) / (end - start)) * 100}%` }}
          >
            {hhmm(new Date(h).toISOString())}
          </span>
        ))}
        <span
          className="num absolute top-4 -translate-x-1/2 whitespace-nowrap font-semibold text-gray-900 dark:text-gray-50"
          style={{ left: `${now}%` }}
        >
          {t("timeline_now", { at: hhmm(summary.as_of) })}
        </span>
      </div>
    </div>
  )
}
