"use client"

import { Card } from "@/components/Card"
import { ProgressBar } from "@/components/ProgressBar"
import { num } from "@/lib/format"
import { useI18n, type Key } from "@/lib/i18n"

const stages = ["unload", "induct", "manual_sort"] as const

/** Queue at each station with the people there now. The bars follow the progress-bar card of Tremor's Dashboard template. */
export function FloorCard({ queues, heads }: { queues: Record<string, number>; heads: Record<string, number> }) {
  const { t } = useI18n()
  const biggest = Math.max(1, ...stages.map((s) => queues[s] ?? 0))
  return (
    <Card>
      <h2 className="font-semibold text-gray-900 dark:text-gray-50">{t("floor_title")}</h2>
      <ul role="list" className="mt-4 space-y-5">
        {stages.map((s) => (
          <li key={s}>
            <p className="flex justify-between text-sm">
              <span className="font-medium text-gray-900 dark:text-gray-50">{t(`stage_${s}` as Key)}</span>
              <span className="num font-medium text-gray-900 dark:text-gray-50">
                {num(queues[s] ?? 0)}
                <span className="font-normal text-gray-500 dark:text-gray-400"> {t("parcels")}</span>
              </span>
            </p>
            <ProgressBar value={((queues[s] ?? 0) / biggest) * 100} className="mt-2 [&>*]:h-1.5" aria-hidden />
            <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">{t("heads_now", { n: num(heads[s] ?? 0) })}</p>
          </li>
        ))}
      </ul>
    </Card>
  )
}
