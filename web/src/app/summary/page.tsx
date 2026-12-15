"use client"

import { useState } from "react"
import { Badge } from "@/components/Badge"
import { Button } from "@/components/Button"
import { Card } from "@/components/Card"
import { Notice } from "@/components/Notice"
import { PageHeader } from "@/components/PageHeader"
import { Table, TableBody, TableCell, TableHead, TableHeaderCell, TableRoot, TableRow } from "@/components/Table"
import { hhmm, num } from "@/lib/format"
import { useI18n, type Key } from "@/lib/i18n"
import { useOverview } from "@/lib/use-overview"
import { Loading } from "@/components/Illustrations"
import { FloorMap } from "@/components/FloorMap"

const stages = ["unload", "induct", "manual_sort"] as const

export default function SummaryPage() {
  const { t } = useI18n()
  const { data, error, loading } = useOverview()
  const [copied, setCopied] = useState<string | null>(null)
  const s = data?.summary
  const role = (r: string) => t(`stage_${r}` as Key)

  return (
    <div className="flex flex-col gap-8">
      <PageHeader title={t("summary_title")} summary={s} />
      <Notice message={copied} />
      {error && (
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">
          {t("failed", { why: error })}
        </p>
      )}
      {!s && !error && (
        <Loading label={t("loading")} />
      )}
      {s && (
        <div id="result" className={loading ? "flex flex-col gap-8 opacity-60 transition" : "flex flex-col gap-8 transition"}>
          <dl id="cards" className="grid grid-cols-2 gap-x-14 gap-y-8 xl:grid-cols-4">
            {[
              [t("k_in"), s.received, t("k_in_note")],
              [t("k_out"), s.dispatched, t("k_out_note")],
              [t("k_backlog"), s.backlog, t("k_backlog_note")],
              [t("k_late"), s.late_trucks.length, t("k_late_note")],
            ].map(([label, value, note]) => (
              <div key={label as string}>
                <dt className="font-bold text-gray-900 sm:text-sm dark:text-gray-50">{label}</dt>
                <dd className="num mt-2 text-3xl font-semibold leading-tight tracking-tight text-gray-900 dark:text-gray-50">{num(value as number)}</dd>
                <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">{note}</p>
              </div>
            ))}
          </dl>

          <Card>
            <h2 className="font-semibold text-gray-900 dark:text-gray-50">{t("backlog_by_stage")}</h2>
            <FloorMap queues={s.queues} heads={data?.heads ?? {}} compact />
            <p id="answer" className="sr-only">
              {stages.map((r) => (
                <span key={r}>
                  {role(r)} <b className="num">{num(s.queues[r] ?? 0)}</b> {t("parcels")}
                </span>
              ))}
            </p>
          </Card>

          <Card className="p-0">
            <h2 className="px-6 pt-6 font-semibold text-gray-900 dark:text-gray-50">{t("late_title")}</h2>
            {s.late_trucks.length === 0 ? (
              <p className="px-6 py-6 text-sm text-gray-500 dark:text-gray-400">{t("no_late")}</p>
            ) : (
              <TableRoot className="mt-4">
                <Table>
                  <TableHead>
                    <TableRow>
                      <TableHeaderCell className="pl-6">{t("col_dest")}</TableHeaderCell>
                      <TableHeaderCell>{t("col_planned")}</TableHeaderCell>
                      <TableHeaderCell>{t("col_departed")}</TableHeaderCell>
                      <TableHeaderCell className="text-right">{t("col_late")}</TableHeaderCell>
                      <TableHeaderCell className="pr-6">{t("col_causes")}</TableHeaderCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {s.late_trucks.map((l) => (
                      <TableRow key={l.trip_id}>
                        <TableCell className="pl-6 font-medium text-gray-900 dark:text-gray-50">{l.destination}</TableCell>
                        <TableCell className="num">{hhmm(l.planned_departure)}</TableCell>
                        <TableCell className="num">{l.departed_at ? hhmm(l.departed_at) : t("not_left")}</TableCell>
                        <TableCell className="num text-right">
                          <Badge variant="error">{num(l.late_minutes)}</Badge>
                        </TableCell>
                        <TableCell className="whitespace-normal pr-6">
                          <ul className="space-y-1">
                            {l.causes.length ? (
                              l.causes.map((c, i) => <li key={i}>{c.text}</li>)
                            ) : (
                              <li className="text-gray-500 dark:text-gray-400">{t("no_cause")}</li>
                            )}
                          </ul>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableRoot>
            )}
          </Card>

          <section className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <Card>
              <h2 className="font-semibold text-gray-900 dark:text-gray-50">{t("staffing_title")}</h2>
              <p className="mt-3 text-sm text-gray-900 dark:text-gray-50">
                {s.staffing_gaps.length ? s.staffing_gaps.join(" · ") : "—"}
              </p>
            </Card>
            <Card>
              <h2 className="font-semibold text-gray-900 dark:text-gray-50">
                {t("moves_title")}{" "}
                {s.confirmations > 0 && (
                  <span className="text-sm font-normal text-gray-500 dark:text-gray-400">{t("moves_count", { n: s.confirmations })}</span>
                )}
              </h2>
              {s.moves.length === 0 ? (
                <p className="mt-3 text-sm text-gray-500 dark:text-gray-400">{t("moves_none")}</p>
              ) : (
                <ul className="mt-3 space-y-1 text-sm text-gray-900 dark:text-gray-50">
                  {s.moves.map((m, i) => (
                    <li key={i}>
                      {role(m.from_role)} → {role(m.to_role)} · <span className="num">{t("people", { n: m.people })}</span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </section>

          <Card>
            <div className="flex items-center justify-between gap-3">
              <h2 className="font-semibold text-gray-900 dark:text-gray-50">{t("full_text")}</h2>
              <Button
                variant="secondary"
                onClick={() => navigator.clipboard.writeText(s.text).then(() => setCopied(t("copied")))}
              >
                {t("copy")}
              </Button>
            </div>
            <pre className="mt-3 whitespace-pre-wrap font-sans text-sm text-gray-600 dark:text-gray-400">{s.text}</pre>
          </Card>

          <p id="source" className="text-xs text-gray-500 dark:text-gray-400">
            {t("sources")}: <span className="font-mono">{s.sources.join(", ")}</span>
          </p>
        </div>
      )}
    </div>
  )
}
