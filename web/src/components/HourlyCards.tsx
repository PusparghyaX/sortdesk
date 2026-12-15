"use client"

import { Card } from "@/components/Card"
import { LineChart } from "@/components/LineChart"
import { hhmm, num } from "@/lib/format"
import { useI18n } from "@/lib/i18n"
import type { HourPoint } from "@/lib/api"

export function HourlyCards({ hourly }: { hourly: HourPoint[] }) {
  const { t } = useI18n()
  const rows = hourly.map((h) => ({
    hour: hhmm(h.hour),
    [t("line_backlog")]: h.backlog,
    [t("line_in")]: h.received,
    [t("line_out")]: h.dispatched,
  }))
  return (
    <>
      <Card id="backlog-chart">
        <h2 className="font-semibold text-gray-900 dark:text-gray-50">{t("flow_title")}</h2>
        <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">{t("flow_hint")}</p>
        <LineChart
          className="mt-6 h-56"
          data={rows}
          index="hour"
          categories={[t("line_backlog")]}
          colors={["indigo"]}
          showLegend={false}
          autoMinValue
          yAxisWidth={56}
          valueFormatter={(v) => num(v)}
        />
      </Card>
      <Card id="flow-chart">
        <h2 className="font-semibold text-gray-900 dark:text-gray-50">{t("flow2_title")}</h2>
        <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">{t("flow2_hint")}</p>
        <LineChart
          className="mt-6 h-56"
          data={rows}
          index="hour"
          categories={[t("line_in"), t("line_out")]}
          colors={["emerald", "amber"]}
          yAxisWidth={56}
          valueFormatter={(v) => num(v)}
        />
      </Card>
    </>
  )
}
