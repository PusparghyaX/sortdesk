"use client"

// The time the whole page is asked about, as a small control: a big clock, steps, a slider over the shift.
import { Button } from "@/components/Button"
import { Input } from "@/components/Input"
import { Label } from "@/components/Label"
import { clockMinutes, hhmm, localInput, shiftLocal } from "@/lib/format"
import { useAsOf } from "@/lib/as-of"
import { useI18n } from "@/lib/i18n"
import type { Summary } from "@/lib/api"

const STEPS = [
  { minutes: -60, label: "−1h" },
  { minutes: -15, label: "−15m" },
  { minutes: 15, label: "+15m" },
  { minutes: 60, label: "+1h" },
]

export function TimeControl({ summary }: { summary?: Summary }) {
  const { t, lang } = useI18n()
  const { asOf, setAsOf } = useAsOf()
  const ready = asOf.length === 16
  const [day, time] = ready ? asOf.split("T") : ["", "--:--"]
  const [hh, mm] = time.split(":")
  const start = summary ? localInput(summary.shift_start) : null
  const end = summary ? localInput(summary.shift_end) : null
  const span = start && end ? clockMinutes(end) - clockMinutes(start) : 0
  const at = start && ready ? Math.min(span, Math.max(0, clockMinutes(asOf) - clockMinutes(start))) : 0
  const date = ready
    ? new Date(`${day}T12:00:00Z`).toLocaleDateString(lang === "th" ? "th-TH" : "en-GB", {
        weekday: "short",
        day: "numeric",
        month: "short",
        year: "numeric",
        timeZone: "UTC",
      })
    : ""

  return (
    <div className="w-full rounded-lg border border-gray-200 bg-white p-4 shadow-sm sm:w-80 dark:border-gray-900 dark:bg-[#090E1A]">
      <div className="flex items-end justify-between gap-3">
        <div>
          <Label htmlFor="as_of">{t("as_of")}</Label>
          <p className="num mt-1 text-4xl font-semibold leading-none text-gray-900 dark:text-gray-50" aria-hidden="true">
            {hh}
            <span className="mx-0.5 inline-block motion-safe:animate-pulse text-indigo-500">:</span>
            {mm}
          </p>
        </div>
        <p className="num pb-0.5 text-right text-xs text-gray-500 dark:text-gray-400">{date}</p>
      </div>

      <div className="mt-4">
        <input
          type="range"
          aria-label={t("scrub")}
          min={0}
          max={span || 1}
          step={5}
          value={at}
          disabled={!start}
          onChange={(e) => start && setAsOf(shiftLocal(start, Number(e.target.value)))}
          className="h-2 w-full cursor-pointer appearance-none rounded-full accent-indigo-500 disabled:opacity-40"
          style={{
            background: `linear-gradient(to right, rgb(99 102 241) ${span ? (at / span) * 100 : 0}%, rgb(156 163 175 / 0.3) 0)`,
          }}
        />
        <div className="num mt-1 flex justify-between text-[11px] text-gray-500 dark:text-gray-400">
          <span>{summary ? hhmm(summary.shift_start) : ""}</span>
          <span>{summary ? hhmm(summary.shift_end) : ""}</span>
        </div>
      </div>

      <div className="mt-3 flex flex-wrap gap-1.5">
        {STEPS.map(({ minutes, label }) => (
          <Button
            key={label}
            variant="secondary"
            className="num px-2 py-1 text-xs"
            disabled={!ready}
            onClick={() => setAsOf(shiftLocal(asOf, minutes))}
            aria-label={t(minutes < 0 ? "step_back" : "step_forward", { n: label.slice(1) })}
          >
            {label}
          </Button>
        ))}
        <Button
          variant="secondary"
          className="px-2 py-1 text-xs"
          disabled={!end}
          onClick={() => end && setAsOf(end)}
        >
          {t("jump_end")}
        </Button>
        <Button
          variant="secondary"
          className="px-2 py-1 text-xs"
          disabled={!ready}
          onClick={() => setAsOf(`${day}T20:40`)}
        >
          {t("jump_demo")}
        </Button>
      </div>

      <Input
        id="as_of"
        type="datetime-local"
        value={asOf}
        onChange={(e) => setAsOf(e.target.value)}
        required
        className="num mt-3 w-full"
      />
      <p className="mt-1.5 text-xs text-gray-500 dark:text-gray-400">{t("as_of_hint")}</p>
    </div>
  )
}
