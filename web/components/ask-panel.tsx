"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Stat } from "@/components/stat";
import { Sources } from "@/components/sources";
import { TrucksTable } from "@/components/trucks-table";
import { AnswerCard } from "@/components/answer-card";
import { Approval } from "@/components/approval";
import { api, type Answer } from "@/lib/api";
import { hhmm, num, risk } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { useRequest } from "@/lib/use-request";

export function AskPanel({ asOf, onDecided }: { asOf: string; onDecided: () => void }) {
  const { t, lang } = useI18n();
  const [question, setQuestion] = useState<string | null>(null);
  const text = question ?? t("question_default");
  const req = useRequest<Answer>();
  const a = req.data;
  const top = a?.trips[0];
  const hub = top ? (lang === "th" ? top.hub_th : top.hub_en) : "";

  return (
    <div className="flex flex-col gap-4">
      <form
        className="flex flex-col gap-2 sm:flex-row"
        onSubmit={(e) => {
          e.preventDefault();
          req.run(() => api.ask(text, asOf));
        }}
      >
        <Input
          id="question"
          aria-label={t("question")}
          value={text}
          onChange={(e) => setQuestion(e.target.value)}
          maxLength={500}
          required
          className="h-9 flex-1"
        />
        <Button id="go" type="submit" disabled={req.loading} className="h-9 px-5">
          {t("ask")}
        </Button>
      </form>
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        {t("hint_try")}
        {(["q1", "q2", "q3"] as const).map((k) => (
          <button key={k} type="button" className="rounded-md border px-2 py-1 hover:bg-accent" onClick={() => setQuestion(t(k))}>
            {t(k)}
          </button>
        ))}
      </div>

      <AnswerCard text={a?.text} source={a?.source} model={a?.model} loading={req.loading} error={req.error} muted={!!a && a.kind !== "answer"} />

      {top && (
        <div id="cards" className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Stat
            label={t("waiting_for", { hub })}
            value={num(top.waiting_sort)}
            note={t("of_promised", { n: num(top.promised) })}
            tone={{ high: "crit", mid: "warn", ok: "ok" }[risk(top).level] as "crit" | "warn" | "ok"}
          />
          <Stat label={t("not_arrived_for", { hub })} value={num(top.not_arrived)} note={t("parcels")} />
          <Stat label={t("cutoff_for", { hub })} value={hhmm(top.cutoff)} />
        </div>
      )}
      {a && a.trips.length > 0 && <TrucksTable trips={a.trips} />}
      {a && <Sources numbers={a.numbers} />}
      {a?.draft && <Approval key={a.thread_id} threadId={a.thread_id} draft={a.draft} onDone={() => { req.clear(); onDecided(); }} />}
    </div>
  );
}
