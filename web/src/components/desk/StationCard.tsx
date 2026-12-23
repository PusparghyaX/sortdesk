"use client"

// One station opened from the floor: who is there against the plan, what waits, how fast it goes, and how
// long the queue takes at that speed.
import { X } from "lucide-react"
import { useEffect, useRef } from "react"
import { Button } from "@/components/Button"
import type { Station } from "@/components/floor/FloorScene"
import type { Overview } from "@/lib/api"
import { useI18n, type Key } from "@/lib/i18n"
import { bottleneck } from "@/lib/pace"
import { stationFacts } from "@/lib/station"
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

  const stuck = bottleneck(data) === station
  const rows = stationFacts(t, data, station)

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
        {rows.map(({ label, value, bad }, i) => (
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
