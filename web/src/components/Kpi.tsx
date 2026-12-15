import { InfoTip } from "@/components/InfoTip"
import { Spark } from "@/components/Charts"
import { num } from "@/lib/format"
import { useI18n } from "@/lib/i18n"

/** A figure with a short label, a sparkline of the last hours, and its explanation in a tooltip. */
export function Kpi({
  id,
  label,
  value,
  info,
  delta,
  series,
  extra,
}: {
  id: string
  label: string
  value?: number
  info: string
  delta?: string
  /** left out when there is nothing to draw yet (no truck has left): the tile shows an empty baseline, not a flat line at 0 */
  series?: { label: string; value: number }[]
  extra?: React.ReactNode
}) {
  const { t } = useI18n()
  return (
    <div className="flex min-w-0 flex-col gap-1 xl:px-6 xl:first:pl-0 xl:last:pr-0">
      <div className="flex items-center gap-1.5">
        <dt className="text-xs text-gray-500 dark:text-gray-400">{label}</dt>
        <InfoTip text={info} />
      </div>
      <dd className="flex items-baseline gap-2">
        {value === undefined ? (
          <span className="h-7 w-20 animate-pulse rounded bg-gray-200 dark:bg-gray-800" aria-hidden="true" />
        ) : (
          <span className="num text-2xl font-medium tracking-tight">{num(value)}</span>
        )}
        {delta && <span className="num text-xs text-gray-500 dark:text-gray-400">{delta}</span>}
      </dd>
      <div className="mt-1 h-12">
        {value === undefined ? (
          <div className="h-full animate-pulse rounded bg-gray-100 dark:bg-gray-900" aria-hidden="true" />
        ) : series ? (
          <Spark id={id} name={label} values={series.map((p) => p.value)} labels={series.map((p) => p.label)} />
        ) : extra ? (
          <div className="text-xs text-gray-500 dark:text-gray-400">{extra}</div>
        ) : (
          <div className="flex h-full flex-col justify-end pb-1">
            <div className="border-t border-dashed border-gray-300 dark:border-gray-700" />
            <span className="mt-1 text-[11px] text-gray-400 dark:text-gray-600">{t("spark_empty")}</span>
          </div>
        )}
      </div>
    </div>
  )
}
