"use client";

import { useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { api, type OutboxRow } from "@/lib/api";
import { EmptyBin } from "@/components/illustrations";
import { useI18n } from "@/lib/i18n";

export function Outbox({ version }: { version: number }) {
  const { t } = useI18n();
  const [rows, setRows] = useState<OutboxRow[]>([]);
  useEffect(() => {
    api.outbox().then(setRows).catch(() => setRows([]));
  }, [version]);
  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle>
          {t("outbox_title")} <span className="text-xs font-normal text-muted-foreground">{t("outbox_note")}</span>
        </CardTitle>
      </CardHeader>
      <CardContent>
        <ul id="outbox" className="flex flex-col gap-2 text-sm">
          {rows.length ? rows.map((r, i) => <li key={i} className="border-l-2 border-border pl-3">{r.message}</li>) : (
            <li className="flex flex-col items-center gap-1 py-3 text-center text-muted-foreground">
              <EmptyBin className="mb-1 w-32" />
              <span className="font-medium">{t("none_yet")}</span>
              <span className="text-xs">{t("outbox_empty_hint")}</span>
            </li>
          )}
        </ul>
      </CardContent>
    </Card>
  );
}
