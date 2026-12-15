"use client"

import { useState } from "react"
import { Approval } from "@/components/Approval"
import { Button } from "@/components/Button"
import { Card } from "@/components/Card"
import { Notice } from "@/components/Notice"
import { Outbox } from "@/components/Outbox"
import { PageHeader } from "@/components/PageHeader"
import { api, type Moves } from "@/lib/api"
import { useAsOf } from "@/lib/as-of"
import { num } from "@/lib/format"
import { useI18n, type Key } from "@/lib/i18n"
import { useOverview } from "@/lib/use-overview"
import { useRequest } from "@/lib/use-request"
import { Loading } from "@/components/Illustrations"
import { MovesDiagram } from "@/components/MovesDiagram"

const stages = ["unload", "induct", "manual_sort", "load"] as const

export default function MovesPage() {
  const { t } = useI18n()
  const { asOf } = useAsOf()
  const { data } = useOverview()
  const req = useRequest<Moves>()
  const m = req.data
  const [notice, setNotice] = useState<string | null>(null)
  const [outboxVersion, setOutboxVersion] = useState(0)
  const queues = m?.queues ?? data?.summary.queues ?? {}
  const heads = m?.heads ?? data?.heads ?? {}
  const moved = (role: string) =>
    (m?.moves ?? []).reduce((n, x) => n + (x.to_role === role ? x.people : 0) - (x.from_role === role ? x.people : 0), 0)

  return (
    <div className="flex flex-col gap-8">
      <PageHeader title={t("moves_page_title")} summary={data?.summary} />
      <Notice message={notice} />

      <section aria-label={t("floor_title")}>
        <h2 className="text-lg font-semibold text-gray-900 sm:text-xl dark:text-gray-50">{t("floor_title")}</h2>
        <dl id="cards" className="mt-6 grid grid-cols-2 gap-x-14 gap-y-8 xl:grid-cols-4">
          {stages.map((role) => (
            <div key={role}>
              <dt className="font-bold text-gray-900 sm:text-sm dark:text-gray-50">
                {role === "load" ? t(`stage_${role}` as Key) : t("queue_of", { stage: t(`stage_${role}` as Key) })}
              </dt>
              <dd className="mt-2 flex items-baseline gap-2">
                <span className="num text-3xl font-semibold leading-tight tracking-tight text-gray-900 dark:text-gray-50">
                  {role === "load" ? num(heads[role] ?? 0) : num(queues[role] ?? 0)}
                </span>
                <span className="text-sm text-gray-500 dark:text-gray-400">
                  {role === "load" ? t("people", { n: "" }).trim() : t("parcels")}
                </span>
              </dd>
              {role !== "load" && (
                <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
                  {t("heads_now", { n: num(heads[role] ?? 0) })}
                  {moved(role) !== 0 && <span className="num"> ({moved(role) > 0 ? "+" : ""}{moved(role)})</span>}
                </p>
              )}
            </div>
          ))}
        </dl>
      </section>

      <section className="grid grid-cols-1 gap-6 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <h2 className="font-semibold text-gray-900 dark:text-gray-50">{t("suggest_moves")}</h2>
          <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">{t("suggest_hint")}</p>
          <Button id="plan" className="mt-4" disabled={req.loading || !asOf} onClick={() => req.run(() => api.moves(asOf))}>
            {t("suggest_moves")}
          </Button>
          {req.loading && (
            <Loading label={t("loading")} className="mt-4" />
          )}
          {req.error && (
            <p role="alert" className="mt-4 text-sm text-red-600 dark:text-red-400">
              {t("failed", { why: req.error })}
            </p>
          )}
          {m && (
            <div id="result" className="mt-5 border-t border-gray-200 pt-4 dark:border-gray-800">
              <p id="answer" aria-live="polite" className="whitespace-pre-line text-sm leading-relaxed text-gray-900 dark:text-gray-50">
                {m.text}
              </p>
              <p id="source" className="mt-2 text-xs text-gray-500 dark:text-gray-400">
                {t("figures_from")} <span className="font-mono">{m.source}</span>
              </p>
              <MovesDiagram moves={m.moves} heads={m.heads} />
              {m.draft && (
                <div className="mt-4">
                  <Approval
                    key={m.thread_id}
                    threadId={m.thread_id}
                    draft={m.draft}
                    onDone={(msg) => {
                      req.clear()
                      setNotice(msg)
                      setOutboxVersion((v) => v + 1)
                    }}
                  />
                </div>
              )}
            </div>
          )}
        </Card>
        <Outbox version={outboxVersion} />
      </section>
    </div>
  )
}
