"use client"

import { useEffect, useState } from "react"
import { Button } from "@/components/Button"
import { Card } from "@/components/Card"
import { LineChart } from "@/components/LineChart"
import { api, type HourPoint } from "@/lib/api"
import { useAsOf } from "@/lib/as-of"
import { hhmm, num, shiftLocal } from "@/lib/format"
import { useI18n } from "@/lib/i18n"

// null is the chosen shift, which the overview already carries; the others are hours to show
const ZOOMS = [3, 6, 12, 24, 48] as const
type Zoom = (typeof ZOOMS)[number] | null

/** The two hourly charts, with zoom (how many hours) and pan (how far back the window ends). */
export function HourlyCards({ hourly }: { hourly: HourPoint[] }) {
  const { t } = useI18n()
  const { asOf } = useAsOf()
  const [zoom, setZoom] = useState<Zoom>(null)
  const [back, setBack] = useState(0)
  const [fetched, setFetched] = useState<HourPoint[] | null>(null)
  const hours = zoom ?? hourly.length
  const end = shiftLocal(asOf, -back * 60)
  const custom = zoom !== null || back > 0

  useEffect(() => setBack(0), [asOf])
  useEffect(() => {
    if (!custom || !asOf) return setFetched(null)
    let current = true
    api
      .hourly(end, hours)
      .then((d) => current && setFetched(d))
      .catch(() => current && setFetched(null))
    return () => {
      current = false
    }
  }, [custom, asOf, end, hours])

  const points = custom ? (fetched ?? hourly) : hourly
  // across more than a day the label also carries the date, or 02:00 would repeat
  const label = (iso: string) => (hours > 24 ? `${iso.slice(8, 10)}/${iso.slice(5, 7)} ${hhmm(iso)}` : hhmm(iso))
  const rows = points.map((h) => ({
    hour: label(h.hour),
    [t("line_backlog")]: h.backlog,
    [t("line_in")]: h.received,
    [t("line_out")]: h.dispatched,
  }))
  const step = Math.max(1, Math.floor(hours / 2))
  const smaller = [...ZOOMS].reverse().find((z) => z < hours)
  const larger = ZOOMS.find((z) => z > hours)

  return (
    <>
      <div className="flex flex-wrap items-center gap-2 lg:col-span-2" role="group" aria-label={t("zoom_label")}>
        <span className="num mr-auto text-sm text-gray-500 dark:text-gray-400">
          {zoom === null && !back ? t("zoom_shift") : t("zoom_window", { n: hours, at: hhmm(`${end}:00+07:00`) })}
        </span>
        <Button variant="secondary" className="px-2.5 py-1 text-xs" onClick={() => setBack((b) => b + step)} aria-label={t("pan_back")}>
          ◀
        </Button>
        <Button variant="secondary" className="px-2.5 py-1 text-xs" disabled={back === 0} onClick={() => setBack((b) => Math.max(0, b - step))} aria-label={t("pan_forward")}>
          ▶
        </Button>
        <Button variant="secondary" className="px-2.5 py-1 text-xs" disabled={!smaller} onClick={() => setZoom(smaller ?? zoom)} aria-label={t("zoom_in")}>
          ＋
        </Button>
        <Button variant="secondary" className="px-2.5 py-1 text-xs" disabled={!larger} onClick={() => setZoom(larger ?? zoom)} aria-label={t("zoom_out")}>
          －
        </Button>
        <Button variant="secondary" className="px-2.5 py-1 text-xs" disabled={!custom} onClick={() => (setZoom(null), setBack(0))}>
          {t("zoom_reset")}
        </Button>
      </div>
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
