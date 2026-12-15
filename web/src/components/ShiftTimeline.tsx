"use client"

// The shift as a line from start to end: how much of it has gone, where "now" is, and
// the cut-offs of the next trucks as pins coloured like the trucks table.
import { hhmm } from "@/lib/format"
import { useI18n } from "@/lib/i18n"
import type { Summary, Trip } from "@/lib/api"
import { cx } from "@/lib/utils"

export function ShiftTimeline({ summary, trips = [] }: { summary: Summary; trips?: Trip[] }) {
  const { t } = useI18n()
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
  const hours: number[] = []
  for (let h = Math.ceil(start / 3600000) * 3600000; h <= end; h += 3600000) hours.push(h)

  return (
    <div className="relative pb-1 pt-9" aria-label={t("timeline_title")} role="img">
      {/* truck cut-off pins, labels alternate above so neighbours do not overlap */}
      {pins.map(({ trip, i, pos }, k) => {
        const tone = i === 0 ? "high" : trip.waiting_sort >= worst * 0.7 ? "mid" : "ok"
        return (
          <div key={trip.trip_id} className="absolute top-0 -translate-x-1/2" style={{ left: `${pos}%` }}>
            <span
              className={cx(
                "absolute left-1/2 -translate-x-1/2 whitespace-nowrap rounded px-1 text-[11px] font-medium",
                k % 2 ? "top-3.5" : "top-0",
                tone === "high"
                  ? "text-red-600 dark:text-red-400"
                  : tone === "mid"
                    ? "text-amber-700 dark:text-amber-400"
                    : "text-gray-500 dark:text-gray-400",
              )}
            >
              {trip.hub_th}
            </span>
          </div>
        )
      })}
      <div className="relative h-3 rounded-full bg-gray-100 dark:bg-gray-900">
        <div className="absolute inset-y-0 left-0 rounded-full bg-gradient-to-r from-indigo-200 to-indigo-500 dark:from-indigo-950 dark:to-indigo-500" style={{ width: `${now}%` }} />
        {shiftEnd < 100 && (
          <div className="absolute inset-y-0 right-0 rounded-r-full bg-[repeating-linear-gradient(135deg,transparent_0_4px,rgb(0_0_0/0.06)_4px_8px)] dark:bg-[repeating-linear-gradient(135deg,transparent_0_4px,rgb(255_255_255/0.07)_4px_8px)]" style={{ left: `${shiftEnd}%` }} />
        )}
        {pins.map(({ trip, i, pos }) => {
          const tone = i === 0 ? "bg-red-500" : trip.waiting_sort >= worst * 0.7 ? "bg-amber-500" : "bg-emerald-500"
          return (
            <span
              key={trip.trip_id}
              title={`${hhmm(trip.cutoff)} ${trip.hub_th}`}
              className={cx("absolute top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-white dark:ring-gray-950", tone)}
              style={{ left: `${pos}%` }}
            />
          )
        })}
        <span className="absolute -top-1.5 h-6 w-0.5 -translate-x-1/2 rounded bg-gray-900 dark:bg-gray-50" style={{ left: `${now}%` }} />
      </div>
      <div className="relative mt-1.5 h-9 text-[11px] text-gray-500 dark:text-gray-400">
        {hours.map((h, k) => (
          <span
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
