import { InfoTip } from "@/components/InfoTip"
import { LineChart } from "@/components/LineChart"
import { num } from "@/lib/format"

/** A figure with a short label, a sparkline of the last hours, and its explanation in a tooltip. */
export function Kpi({
  label,
  value,
  info,
  delta,
  series,
  seriesLabel,
  extra,
}: {
  label: string
  value?: number
  info: string
  delta?: string
  series?: { label: string; value: number }[]
  extra?: React.ReactNode
  seriesLabel: string
}) {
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
      <div className="mt-1 h-10">
        {value === undefined ? (
          <div className="h-full animate-pulse rounded bg-gray-100 dark:bg-gray-900" aria-hidden="true" />
        ) : series ? (
          <LineChart
            className="h-10"
            data={series.map((p) => ({ label: p.label, [seriesLabel]: p.value }))}
            index="label"
            categories={[seriesLabel]}
            colors={["accent"]}
            showXAxis={false}
            showYAxis={false}
            showGridLines={false}
            showLegend={false}
            autoMinValue
            valueFormatter={(v) => num(v)}
          />
        ) : (
          <div className="text-xs text-gray-500 dark:text-gray-400">{extra}</div>
        )}
      </div>
    </div>
  )
}
