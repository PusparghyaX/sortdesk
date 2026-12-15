"use client"

import { useState } from "react"
import { AskCard } from "@/components/AskCard"
import { FloorMap } from "@/components/FloorMap"
import { ShiftTimeline } from "@/components/ShiftTimeline"
import { HourlyCards } from "@/components/HourlyCards"
import { Kpi } from "@/components/Kpi"
import { Notice } from "@/components/Notice"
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
  const [notice, setNotice] = useState<string | null>(null)
  const [outboxVersion, setOutboxVersion] = useState(0)

  const hourly = data?.hourly ?? []
  const points = (pick: "received" | "dispatched" | "backlog") =>
    hourly.map((h) => ({ label: hhmm(h.hour), value: h[pick] }))
  const last = hourly.at(-1)
  const before = hourly.at(-2)
  const delta = last && before ? last.backlog - before.backlog : 0
  const s = data?.summary

  return (
    <div className="flex flex-col gap-8">
      <PageHeader title={t("nav_desk")} summary={s} />
      {s && <ShiftTimeline summary={s} trips={data?.trips} />}
      <Notice message={notice} />
      {error && (
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">
          {t("failed", { why: error })}
        </p>
      )}

      <section aria-label="KPI" id="cards" className={loading ? "opacity-60 transition" : "transition"}>
        <dl className="grid grid-cols-2 gap-x-6 gap-y-8 sm:gap-x-14 sm:gap-y-10 xl:grid-cols-4">
          <Kpi
            label={t("k_in")}
            value={s?.received ?? 0}
            note={t("k_in_note")}
            series={points("received")}
            seriesLabel={t("line_in")}
            color="emerald"
          />
          <Kpi
            label={t("k_out")}
            value={s?.dispatched ?? 0}
            note={t("k_out_note")}
            series={points("dispatched")}
            seriesLabel={t("line_out")}
            color="indigo"
          />
          <Kpi
            label={t("k_backlog")}
            value={s?.backlog ?? 0}
            note={t("k_backlog_note")}
            badge={delta ? `${delta > 0 ? "+" : "−"}${num(Math.abs(delta))}` : undefined}
            badgeVariant={delta > 0 ? "warning" : "success"}
            series={points("backlog")}
            seriesLabel={t("line_backlog")}
            color="amber"
          />
          <Kpi
            label={t("k_late")}
            value={s?.late_trucks.length ?? 0}
            note={t("k_late_note")}
            badge={s?.late_trucks.length ? t("trips") : undefined}
            badgeVariant="error"
            seriesLabel={t("k_late")}
            extra={
              s?.late_trucks.length ? (
                <ul className="space-y-1">
                  {s.late_trucks.slice(0, 3).map((l) => (
                    <li key={l.trip_id} className="flex justify-between gap-2">
                      <span className="text-gray-900 dark:text-gray-50">{l.destination}</span>
                      <span className="num">{t("minutes_short", { n: l.late_minutes })}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                t("no_late")
              )
            }
          />
        </dl>
      </section>

      {data && <FloorMap queues={data.summary.queues} heads={data.heads} trips={data.trips} />}

      <section className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="min-w-0">{data ? <TrucksCard trips={data.trips} asOf={data.as_of} /> : <Placeholder />}</div>
        <div className="flex flex-col gap-6">
          <AskCard
            onDecided={(m) => {
              setNotice(m)
              setOutboxVersion((v) => v + 1)
            }}
          />
          <Outbox version={outboxVersion} />
        </div>
      </section>

      <section className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <HourlyCards hourly={hourly} />
      </section>
    </div>
  )
}

function Placeholder() {
  const { t } = useI18n()
  return (
    <div className="rounded-lg border border-gray-200 p-6 dark:border-gray-900">
      <Loading label={t("loading")} />
    </div>
  )
}
