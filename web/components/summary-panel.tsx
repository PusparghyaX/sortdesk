"use client";

import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { BeltLoader } from "@/components/illustrations";
import { Stat } from "@/components/stat";
import { api, type Summary } from "@/lib/api";
import { hhmm, num } from "@/lib/format";
import { useI18n, type Key } from "@/lib/i18n";
import { useRequest } from "@/lib/use-request";
import { toast } from "sonner";

const stages = ["unload", "induct", "manual_sort"] as const;

export function SummaryPanel({ asOf }: { asOf: string }) {
  const { t } = useI18n();
  const req = useRequest<Summary>();
  const s = req.data;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <Button id="wrap" disabled={req.loading} className="h-9 px-5" onClick={() => req.run(() => api.summary(asOf))}>
          {t("load_summary")}
        </Button>
        <p className="text-sm text-muted-foreground">{t("summary_hint")}</p>
      </div>
      {req.loading && (
        <div className="flex items-center gap-3 rounded-lg border border-dashed px-4 py-6 text-sm text-muted-foreground" role="status">
          <BeltLoader className="w-24 shrink-0" />
          {t("asking")}
        </div>
      )}
      {req.error && <p className="text-sm text-crit" role="alert">{t("failed", { why: req.error })}</p>}
      {s && <SummaryBody s={s} />}
    </div>
  );
}

function SummaryBody({ s }: { s: Summary }) {
  const { t } = useI18n();
  const partial = new Date(s.as_of) < new Date(s.shift_end);
  const roleName = (r: string) => t(`stage_${r}` as Key);
  return (
    <>
      <div id="result" className="flex flex-wrap items-center gap-2 text-sm">
        <span id="answer" className="font-medium">{t("shift", { from: hhmm(s.shift_start), to: hhmm(s.shift_end) })}</span>
        {partial && <Badge variant="outline" className="border-warn text-warn">{t("shift_partial", { at: hhmm(s.as_of) })}</Badge>}
        <Badge variant="secondary">{t("simulated")}</Badge>
      </div>

      <div id="cards" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label={t("s_in")} value={num(s.received)} note={t("s_in_note")} />
        <Stat label={t("s_out")} value={num(s.dispatched)} note={t("s_out_note")} />
        <Stat label={t("s_backlog")} value={num(s.backlog)} note={t("s_backlog_note")} tone={s.backlog > s.received ? "warn" : "none"} />
        <Stat label={t("s_late")} value={`${num(s.late_trucks.length)}`} note={t("s_late_note")} tone={s.late_trucks.length ? "crit" : "ok"} />
      </div>

      <Card size="sm">
        <CardHeader><CardTitle>{t("backlog_by_stage")}</CardTitle></CardHeader>
        <CardContent className="flex flex-wrap gap-x-8 gap-y-2 text-sm">
          {stages.map((r) => (
            <span key={r}>
              {roleName(r)} <b className="num">{num(s.queues[r] ?? 0)}</b> {t("parcels")}
            </span>
          ))}
        </CardContent>
      </Card>

      <Card size="sm">
        <CardHeader><CardTitle>{t("late_title")}</CardTitle></CardHeader>
        <CardContent className="overflow-x-auto">
          {s.late_trucks.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t("no_late")}</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("col_dest")}</TableHead>
                  <TableHead>{t("col_planned")}</TableHead>
                  <TableHead>{t("col_left")}</TableHead>
                  <TableHead className="text-right">{t("col_late")}</TableHead>
                  <TableHead>{t("col_causes")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {s.late_trucks.map((l) => (
                  <TableRow key={l.trip_id}>
                    <TableCell className="font-medium">{l.destination}</TableCell>
                    <TableCell className="num">{hhmm(l.planned_departure)}</TableCell>
                    <TableCell className="num">{l.departed_at ? hhmm(l.departed_at) : t("not_left")}</TableCell>
                    <TableCell className="num text-right font-semibold text-crit">{num(l.late_minutes)}</TableCell>
                    <TableCell className="whitespace-normal">
                      <ul className="flex flex-col gap-1">
                        {l.causes.length ? l.causes.map((c, i) => <li key={i}>{c.text}</li>) : <li className="text-muted-foreground">{t("no_cause")}</li>}
                      </ul>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      {s.staffing_gaps.length > 0 && (
        <Card size="sm">
          <CardHeader><CardTitle>{t("staffing_title")}</CardTitle></CardHeader>
          <CardContent className="text-sm">{s.staffing_gaps.join(" · ")}</CardContent>
        </Card>
      )}

      <Card size="sm">
        <CardHeader>
          <CardTitle>{t("moves_title")} {s.confirmations > 0 && <span className="text-xs font-normal text-muted-foreground">{t("moves_count", { n: s.confirmations })}</span>}</CardTitle>
        </CardHeader>
        <CardContent className="text-sm">
          {s.moves.length === 0 ? (
            <span className="text-muted-foreground">{t("moves_none")}</span>
          ) : (
            <ul className="flex flex-col gap-1">
              {s.moves.map((m, i) => (
                <li key={i}>
                  {roleName(m.from_role)} → {roleName(m.to_role)} · <span className="num">{t("people", { n: m.people })}</span>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <Card size="sm">
        <CardHeader>
          <CardTitle className="flex items-center justify-between">
            {t("full_text")}
            <Button
              variant="outline"
              size="sm"
              onClick={() => navigator.clipboard.writeText(s.text).then(() => toast.success(t("copied")))}
            >
              {t("copy")}
            </Button>
          </CardTitle>
        </CardHeader>
        <CardContent>
          <pre className="whitespace-pre-wrap font-sans text-sm text-muted-foreground">{s.text}</pre>
        </CardContent>
      </Card>

      <p id="source" className="text-xs text-muted-foreground">
        {t("sources")}: <span className="font-mono">{s.sources.join(", ")}</span>
      </p>
    </>
  );
}
