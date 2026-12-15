"use client";

import { useEffect, useState } from "react";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { AskPanel } from "@/components/ask-panel";
import { MovesPanel } from "@/components/moves-panel";
import { Outbox } from "@/components/outbox";
import { SiteHeader } from "@/components/site-header";
import { SummaryPanel } from "@/components/summary-panel";
import { ShiftEndIcon, StaffMoveIcon, TruckLateIcon } from "@/components/icons";
import { api } from "@/lib/api";
import { dayMonth } from "@/lib/format";
import { useI18n } from "@/lib/i18n";

export default function Home() {
  const { t, lang } = useI18n();
  const [asOf, setAsOf] = useState("");
  const [range, setRange] = useState<{ first: string; last: string } | null>(null);
  const [dbError, setDbError] = useState<string | null>(null);
  const [outboxVersion, setOutboxVersion] = useState(0);

  useEffect(() => {
    api
      .health()
      .then((h) => {
        setRange({ first: h.first_cutoff, last: h.last_cutoff });
        // the demo scene is 13 Dec at 20:40 when the data has it, else the evening before the last cut-off
        const demo = new Date("2026-12-13T20:40:00+07:00");
        const last = new Date(h.last_cutoff);
        const pick = demo >= new Date(h.first_cutoff) && demo <= last ? demo : new Date(last.getTime() - 86400000);
        setAsOf(`${pick.toLocaleDateString("sv-SE", { timeZone: "Asia/Bangkok" })}T20:40`);
      })
      .catch((e: Error) => setDbError(e.message));
  }, []);

  const status = dbError
    ? t("db_down", { why: dbError })
    : range
      ? t("data_range", { from: dayMonth(range.first, lang), to: dayMonth(range.last, lang) })
      : "…";

  return (
    <>
      <SiteHeader status={status} error={!!dbError} />
      <main className="mx-auto grid w-full max-w-6xl flex-1 grid-cols-1 gap-6 px-4 py-5 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <section className="flex min-w-0 flex-col gap-4">
          <div className="flex flex-wrap items-center gap-3">
            <label htmlFor="as_of" className="text-sm font-medium">{t("as_of")}</label>
            <Input id="as_of" type="datetime-local" value={asOf} onChange={(e) => setAsOf(e.target.value)} required className="h-9 w-56 num" />
            <span className="text-xs text-muted-foreground">{t("as_of_hint")}</span>
          </div>
          <Tabs defaultValue="ask">
            <TabsList variant="line" className="w-full justify-start border-b">
              <TabsTrigger value="ask" className="flex-none gap-1.5 px-3"><TruckLateIcon />{t("tab_ask")}</TabsTrigger>
              <TabsTrigger value="moves" className="flex-none gap-1.5 px-3"><StaffMoveIcon />{t("tab_moves")}</TabsTrigger>
              <TabsTrigger value="summary" className="flex-none gap-1.5 px-3"><ShiftEndIcon />{t("tab_summary")}</TabsTrigger>
            </TabsList>
            <TabsContent value="ask" className="pt-3">
              <AskPanel asOf={asOf} onDecided={() => setOutboxVersion((v) => v + 1)} />
            </TabsContent>
            <TabsContent value="moves" className="pt-3">
              <MovesPanel asOf={asOf} onDecided={() => setOutboxVersion((v) => v + 1)} />
            </TabsContent>
            <TabsContent value="summary" className="pt-3">
              <SummaryPanel asOf={asOf} />
            </TabsContent>
          </Tabs>
        </section>
        <aside className="min-w-0">
          <Outbox version={outboxVersion} />
        </aside>
      </main>
    </>
  );
}
