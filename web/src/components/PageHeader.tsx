"use client"

import { Badge } from "@/components/Badge"
import { TimeControl } from "@/components/TimeControl"
import { hhmm } from "@/lib/format"
import { useI18n } from "@/lib/i18n"
import type { Summary } from "@/lib/api"

/** Page title with the time the whole page is asked about, and the shift that time falls in. */
export function PageHeader({ title, summary }: { title: string; summary?: Summary }) {
  const { t } = useI18n()
  const partial = summary ? new Date(summary.as_of) < new Date(summary.shift_end) : false
  return (
    <header className="flex flex-col gap-4 border-b border-gray-200 pb-6 sm:flex-row sm:items-start sm:justify-between dark:border-gray-800">
      <div>
        <h1 className="text-lg font-semibold text-gray-900 sm:text-xl dark:text-gray-50">{title}</h1>
        <div className="mt-1.5 flex flex-wrap items-center gap-2 text-sm text-gray-500 dark:text-gray-400">
          {summary ? (
            <>
              <span id="shift" className="num">
                {t("shift", { from: hhmm(summary.shift_start), to: hhmm(summary.shift_end) })}
              </span>
              {partial && <Badge variant="warning">{t("shift_partial", { at: hhmm(summary.as_of) })}</Badge>}
            </>
          ) : (
            <span>…</span>
          )}
        </div>
      </div>
      <TimeControl summary={summary} />
    </header>
  )
}
