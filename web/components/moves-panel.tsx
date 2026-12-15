"use client";

import { Button } from "@/components/ui/button";
import { Stat } from "@/components/stat";
import { AnswerCard } from "@/components/answer-card";
import { Approval } from "@/components/approval";
import { api, type Moves } from "@/lib/api";
import { num } from "@/lib/format";
import { useI18n, type Key } from "@/lib/i18n";
import { useRequest } from "@/lib/use-request";

const stages = ["unload", "induct", "manual_sort"] as const;

export function MovesPanel({ asOf, onDecided }: { asOf: string; onDecided: () => void }) {
  const { t } = useI18n();
  const req = useRequest<Moves>();
  const m = req.data;
  const moved = (role: string) => (m?.moves ?? []).reduce((n, x) => n + (x.to_role === role ? x.people : 0) - (x.from_role === role ? x.people : 0), 0);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <Button id="plan" disabled={req.loading} className="h-9 px-5" onClick={() => req.run(() => api.moves(asOf))}>
          {t("suggest_moves")}
        </Button>
        <p className="text-sm text-muted-foreground">{t("suggest_hint")}</p>
      </div>

      <AnswerCard text={m?.text} source={m?.source} model={m?.model} loading={req.loading} error={req.error} />

      {m && (
        <div id="cards" className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          {stages.map((role) => (
            <Stat
              key={role}
              label={t("queue_of", { stage: t(`stage_${role}` as Key) })}
              value={num(m.queues[role] ?? 0)}
              note={moved(role) ? `${t("heads_now", { n: num(m.heads[role] ?? 0) })} · ${t("after_move", { n: (moved(role) > 0 ? "+" : "") + moved(role) })}` : t("heads_now", { n: num(m.heads[role] ?? 0) })}
            />
          ))}
        </div>
      )}
      {m?.draft && <Approval key={m.thread_id} threadId={m.thread_id} draft={m.draft} onDone={() => { req.clear(); onDecided(); }} />}
    </div>
  );
}
