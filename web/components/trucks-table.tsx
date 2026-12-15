"use client";

import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { TruckOutIcon } from "@/components/icons";
import { useI18n } from "@/lib/i18n";
import { hhmm, num, risk } from "@/lib/format";
import type { Trip } from "@/lib/api";

const bar = { high: "bg-crit", mid: "bg-warn", ok: "bg-ok" };
const text = { high: "text-crit", mid: "text-warn", ok: "text-ok" };

export function TrucksTable({ trips }: { trips: Trip[] }) {
  const { t, lang } = useI18n();
  const level = { high: t("risk_high"), mid: t("risk_mid"), ok: t("risk_ok") };
  return (
    <Card size="sm" id="trips">
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><TruckOutIcon className="size-4 text-muted-foreground" />{t("trucks_title")}</CardTitle>
      </CardHeader>
      <CardContent className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t("col_dest")}</TableHead>
              <TableHead>{t("col_cutoff")}</TableHead>
              <TableHead className="text-right">{t("col_promised")}</TableHead>
              <TableHead className="text-right">{t("col_waiting")}</TableHead>
              <TableHead className="text-right">{t("col_not_arrived")}</TableHead>
              <TableHead className="text-right">{t("col_sorted")}</TableHead>
              <TableHead className="min-w-40">{t("col_share")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {trips.map((trip) => {
              const r = risk(trip);
              return (
                <TableRow key={trip.trip_id}>
                  <TableCell className="font-medium">{lang === "th" ? trip.hub_th : trip.hub_en}</TableCell>
                  <TableCell className="num">{hhmm(trip.cutoff)}</TableCell>
                  <TableCell className="num text-right">{num(trip.promised)}</TableCell>
                  <TableCell className={`num text-right font-semibold ${text[r.level]}`}>{num(trip.waiting_sort)}</TableCell>
                  <TableCell className="num text-right">{num(trip.not_arrived)}</TableCell>
                  <TableCell className="num text-right">{num(trip.sorted)}</TableCell>
                  <TableCell>
                    <div className="flex items-center gap-2">
                      <div className="h-1.5 w-20 rounded-full bg-muted" aria-hidden>
                        <div className={`h-full rounded-full ${bar[r.level]}`} style={{ width: `${Math.round(r.share * 100)}%` }} />
                      </div>
                      <Badge variant="outline" className={`num ${text[r.level]}`}>
                        {Math.round(r.share * 100)}% · {level[r.level]}
                      </Badge>
                    </div>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}
