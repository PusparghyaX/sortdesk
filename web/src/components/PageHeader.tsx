"use client"

import { InfoTip } from "@/components/InfoTip"
import { ShiftTimeline } from "@/components/ShiftTimeline"
import { TimeControl } from "@/components/TimeControl"
import { hhmm } from "@/lib/format"
import { useI18n } from "@/lib/i18n"
import type { Summary, Trip } from "@/lib/api"

/** The shift the chosen time falls in, the control to move that time, and the shift as a line. */
export function PageHeader({ summary, trips }: { summary?: Summary; trips?: Trip[] }) {
  const { t } = useI18n()
  const partial = summary ? new Date(summary.as_of) < new Date(summary.shift_end) : false
  return (
    <header className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="flex items-center gap-2 text-[13px] text-gray-500 dark:text-gray-400">
          {summary ? (
            <>
              <span id="shift" className="num">
                {t("shift", { from: hhmm(summary.shift_start), to: hhmm(summary.shift_end) })}
              </span>
              {partial && <span className="num">· {t("shift_partial", { at: hhmm(summary.as_of) })}</span>}
              <InfoTip text={t("as_of_hint")} />
            </>
          ) : (
            <span className="inline-block h-4 w-40 animate-pulse rounded bg-gray-200 dark:bg-gray-800" />
          )}
        </div>
        <TimeControl summary={summary} />
      </div>
      {summary && <ShiftTimeline summary={summary} trips={trips} />}
    </header>
  )
}
