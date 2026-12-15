"use client"

// The time the whole page is asked about, as a small control: a big clock, steps, a slider over the shift.
import { RiArrowDownSLine } from "@remixicon/react"
import { useState } from "react"
import { Button } from "@/components/Button"
import { Input } from "@/components/Input"
import { Label } from "@/components/Label"
import { localInput, shiftLocal } from "@/lib/format"
import { ShiftTimeline } from "@/components/ShiftTimeline"
import { useAsOf } from "@/lib/as-of"
import { useI18n } from "@/lib/i18n"
import type { Summary, Trip } from "@/lib/api"

const STEPS = [
  { minutes: -60, label: "−1h" },
  { minutes: -15, label: "−15m" },
  { minutes: 15, label: "+15m" },
  { minutes: 60, label: "+1h" },
]

export function TimeControl({ summary, trips }: { summary?: Summary; trips?: Trip[] }) {
  const { t, lang } = useI18n()
  const { asOf, setAsOf } = useAsOf()
  // on a narrow screen the controls fold away behind the one-line summary; from sm up they are always shown
  const [open, setOpen] = useState(false)
  const ready = asOf.length === 16
  const [day, time] = ready ? asOf.split("T") : ["", "--:--"]
  const [hh, mm] = time.split(":")
  const end = summary ? localInput(summary.shift_end) : null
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
    <div className="rounded-lg border border-gray-200 bg-white px-4 pb-1 pt-3 shadow-sm dark:border-gray-900 dark:bg-[#090E1A]">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
      <div className="mr-auto flex w-full items-center justify-between gap-3 sm:w-auto sm:justify-start">
      <div className="flex items-baseline gap-3">
        <Label htmlFor="as_of" className="sr-only">
          {t("as_of")}
        </Label>
        <p className="num text-3xl font-semibold leading-none tracking-tight text-gray-900 dark:text-gray-50" aria-hidden="true">
          {hh}
          <span className="mx-0.5 inline-block text-indigo-500 motion-safe:animate-pulse">:</span>
          {mm}
        </p>
        <p className="num text-xs leading-tight text-gray-500 dark:text-gray-400">
          <span className="block font-medium uppercase tracking-wide">{t("as_of")}</span>
          {date}
        </p>
      </div>
      <Button
        variant="secondary"
        className="p-1.5 sm:hidden"
        aria-expanded={open}
        aria-controls="time-controls"
        aria-label={t("time_adjust")}
        onClick={() => setOpen((o) => !o)}
      >
        <RiArrowDownSLine className={`size-4 transition-transform ${open ? "rotate-180" : ""}`} aria-hidden="true" />
      </Button>
      </div>
      <div id="time-controls" className={`${open ? "flex" : "hidden"} w-full flex-wrap items-center gap-x-5 gap-y-3 sm:flex sm:w-auto`}>

      <div className="flex flex-wrap items-center gap-1.5">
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
        <Button variant="secondary" className="px-2 py-1 text-xs" disabled={!end} onClick={() => end && setAsOf(end)}>
          {t("jump_end")}
        </Button>
        <Button variant="secondary" className="px-2 py-1 text-xs" disabled={!ready} onClick={() => setAsOf(`${day}T20:40`)}>
          {t("jump_demo")}
        </Button>
      </div>

      <Input
        id="as_of"
        type="datetime-local"
        value={asOf}
        onChange={(e) => setAsOf(e.target.value)}
        required
        title={t("as_of_hint")}
        className="num w-full sm:w-52"
      />
      </div>
      </div>
      {summary && <ShiftTimeline summary={summary} trips={trips} />}
    </div>
  )
}
