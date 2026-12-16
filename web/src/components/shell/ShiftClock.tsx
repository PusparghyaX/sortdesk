"use client"

// The time the page is showing, large enough to read from across the room, next to the logo.
// The dot is green and breathes while the clock plays, grey when it is paused; pressing the clock
// plays or pauses it, the same as the button in the status bar.
import { useAsOf } from "@/lib/as-of"
import { useI18n } from "@/lib/i18n"
import { cx, focusRing } from "@/lib/utils"

export function ShiftClock({ className }: { className?: string }) {
  const { t, lang } = useI18n()
  const { asOf, playing, setPlaying } = useAsOf()
  if (asOf.length !== 16) return null
  const [day, time] = asOf.split("T")
  const dayLabel = new Date(`${day}T12:00:00Z`).toLocaleDateString(lang === "th" ? "th-TH" : "en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  })
  return (
    <button
      type="button"
      onClick={() => setPlaying(!playing)}
      title={t(playing ? "time_pause" : "time_play")}
      aria-label={`${dayLabel} ${time}, ${t(playing ? "time_pause" : "time_play")}`}
      className={cx("flex shrink-0 items-center gap-2 rounded-md px-2 py-1 hover:bg-grid", focusRing, className)}
    >
      <span
        className={cx("size-2 rounded-full", playing ? "bg-[var(--good)] motion-safe:animate-pulse" : "bg-faint")}
        aria-hidden="true"
      />
      <span className="num text-[20px] font-semibold leading-none tracking-tight text-ink" aria-live="off">
        {time}
      </span>
      <span className="text-[12px] leading-none text-mute max-md:hidden">{dayLabel}</span>
    </button>
  )
}
