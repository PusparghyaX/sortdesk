import { Badge } from "@/components/Badge"
import { LineChart } from "@/components/LineChart"
import type { AvailableChartColorsKeys } from "@/lib/chartUtils"
import { num } from "@/lib/format"

type Variant = "default" | "neutral" | "success" | "error" | "warning"

/** A figure with its trend over the last hours. The block follows the chart cards of Tremor's Dashboard template. */
export function Kpi({
  label,
  value,
  note,
  badge,
  badgeVariant = "neutral",
  series,
  color = "indigo",
  seriesLabel,
  extra,
  hint,
}: {
  label: string
  value?: number
  note: string
  badge?: string
  badgeVariant?: Variant
  series?: { label: string; value: number }[]
  extra?: React.ReactNode
  hint?: string
  color?: AvailableChartColorsKeys
  seriesLabel: string
}) {
  return (
    <div className="flex flex-col">
      <div className="flex items-center gap-x-2">
        <dt className="font-bold text-gray-900 sm:text-sm dark:text-gray-50">{label}</dt>
        {badge && <Badge variant={badgeVariant}>{badge}</Badge>}
      </div>
      <dd className="mt-2 flex flex-col sm:flex-row sm:items-baseline sm:justify-between sm:gap-2">
        {value === undefined ? (
          <span className="h-8 w-24 animate-pulse rounded bg-gray-200 dark:bg-gray-800" aria-hidden="true" />
        ) : (
          <span className="num text-3xl font-semibold leading-tight tracking-tight text-gray-900 dark:text-gray-50">
            {num(value)}
          </span>
        )}
        <span className="text-sm text-gray-500 dark:text-gray-400">{note}</span>
      </dd>
      {value === undefined ? (
        <div className="mt-4 h-24 animate-pulse rounded bg-gray-100 dark:bg-gray-900" aria-hidden="true" />
      ) : series ? (
        <LineChart
          className="mt-4 h-20 sm:h-24"
          data={series.map((p) => ({ label: p.label, [seriesLabel]: p.value }))}
          index="label"
          categories={[seriesLabel]}
          colors={[color]}
          showYAxis={false}
          showLegend={false}
          startEndOnly
          autoMinValue
          valueFormatter={(v) => num(v)}
        />
      ) : (
        <div className="mt-4 h-24 text-sm text-gray-500 dark:text-gray-400">{extra}</div>
      )}
      {hint && <p className="mt-2 text-xs text-gray-500 dark:text-gray-400">{hint}</p>}
    </div>
  )
}
