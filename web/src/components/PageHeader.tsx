"use client"

import { Badge } from "@/components/Badge"
import { TimeControl } from "@/components/TimeControl"
import { hhmm } from "@/lib/format"
import { useI18n } from "@/lib/i18n"
import type { Summary, Trip } from "@/lib/api"

/** Page title with the time the whole page is asked about, and the shift that time falls in. */
export function PageHeader({ title, summary, trips }: { title: string; summary?: Summary; trips?: Trip[] }) {
  const { t } = useI18n()
  const partial = summary ? new Date(summary.as_of) < new Date(summary.shift_end) : false
  return (
    <header className="flex flex-col gap-5">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-gray-900 dark:text-gray-50">{title}</h1>
        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm text-gray-500 dark:text-gray-400">
          {summary ? (
            <>
              <span id="shift" className="num">
                {t("shift", { from: hhmm(summary.shift_start), to: hhmm(summary.shift_end) })}
              </span>
              {partial && <Badge variant="warning">{t("shift_partial", { at: hhmm(summary.as_of) })}</Badge>}
              <span className="hidden sm:inline">{t("as_of_hint")}</span>
            </>
          ) : (
            <span className="inline-block h-4 w-40 animate-pulse rounded bg-gray-200 dark:bg-gray-800" />
          )}
        </div>
      </div>
      <TimeControl summary={summary} trips={trips} />
    </header>
  )
}
