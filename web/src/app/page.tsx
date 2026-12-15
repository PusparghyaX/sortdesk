"use client"


import { FloorMap } from "@/components/FloorMap"
import { HourlyCards } from "@/components/HourlyCards"
import { Kpi } from "@/components/Kpi"
import { Outbox } from "@/components/Outbox"
import { PageHeader } from "@/components/PageHeader"
import { TrucksCard } from "@/components/TrucksCard"
import { hhmm, num } from "@/lib/format"
import { useI18n } from "@/lib/i18n"
import { useOverview } from "@/lib/use-overview"
import { Loading } from "@/components/Illustrations"

export default function Desk() {
  const { t } = useI18n()
  const { data, error, loading } = useOverview()

  const hourly = data?.hourly ?? []
  const points = (pick: "received" | "dispatched" | "backlog") =>
    hourly.map((h) => ({ label: hhmm(h.hour), value: h[pick] }))
  const last = hourly.at(-1)
  const before = hourly.at(-2)
  const delta = last && before ? last.backlog - before.backlog : 0
  const s = data?.summary
  const first = data?.first_departure ? hhmm(data.first_departure) : null
  const nothingLeft = s?.dispatched === 0 && first

  const delta_text = delta ? `${delta > 0 ? "+" : "−"}${num(Math.abs(delta))}` : undefined
  return (
    <div className="flex flex-col gap-6">
      <PageHeader summary={s} trips={data?.trips} />
      {error && (
        <p role="alert" className="text-[13px] text-danger">
          {t("failed", { why: error })}
        </p>
      )}

      <section aria-label="KPI" id="cards" className={loading ? "opacity-60 transition" : "transition"}>
        <dl className="grid grid-cols-2 gap-x-6 gap-y-6 xl:grid-cols-4 xl:gap-x-0 xl:divide-x xl:divide-gray-200 xl:dark:divide-gray-800">
          <Kpi id="in" label={t("k_in")} value={s?.received} info={t("k_in_note")} series={points("received")} />
          <Kpi
            id="out"
            label={t("k_out")}
            value={s?.dispatched}
            info={nothingLeft ? `${t("k_out_note")}. ${t("none_left", { at: first })}` : t("k_out_note")}
            series={hourly.some((h) => h.dispatched > 0) ? points("dispatched") : undefined}
          />
          <Kpi id="backlog" label={t("k_backlog")} value={s?.backlog} info={t("k_backlog_note")} delta={delta_text} series={points("backlog")} />
          <Kpi
            id="late"
            label={t("k_late")}
            value={s?.late_trucks.length}
            info={nothingLeft ? `${t("k_late_note")}. ${t("none_late", { at: first })}` : t("k_late_note")}
            extra={
              s?.late_trucks.length ? (
                <ul className="space-y-0.5">
                  {s.late_trucks.slice(0, 3).map((l) => (
                    <li key={l.trip_id} className="flex justify-between gap-2">
                      <span className="text-gray-900 dark:text-gray-50">{l.destination}</span>
                      <span className="num">{t("minutes_short", { n: l.late_minutes })}</span>
                    </li>
                  ))}
                </ul>
              ) : null
            }
          />
        </dl>
      </section>

      {data && <FloorMap queues={data.summary.queues} heads={data.heads} />}

      {data ? <TrucksCard trips={data.trips} asOf={data.as_of} /> : <Placeholder />}

      <Outbox version={0} />

      <section className="grid grid-cols-1 gap-x-8 gap-y-6 lg:grid-cols-2">
        <HourlyCards hourly={hourly} shiftEnd={s?.shift_end} asOfIso={s?.as_of} />
      </section>
    </div>
  )
}

function Placeholder() {
  const { t } = useI18n()
  return (
    <div className="border-t border-gray-200 pt-4 dark:border-gray-800">
      <Loading label={t("loading")} />
    </div>
  )
}
