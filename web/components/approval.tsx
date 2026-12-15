"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { api } from "@/lib/api";
import { useI18n } from "@/lib/i18n";

/** Nothing leaves until the lead presses confirm; the paused answer is decided once. */
export function Approval({ threadId, draft, onDone }: { threadId: string; draft: string; onDone: () => void }) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);

  async function decide(approve: boolean) {
    setBusy(true);
    try {
      await api.decide(threadId, approve);
      toast.success(approve ? t("confirmed_msg") : t("cancelled_msg"));
    } catch (e) {
      toast.error(t("failed", { why: e instanceof Error ? e.message : String(e) }));
    } finally {
      setBusy(false);
      onDone();
    }
  }

  return (
    <Card size="sm" id="approval" className="ring-2 ring-warn">
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2">
          {t("draft_title")}
          <Badge variant="outline" className="border-warn text-warn">
            {t("waiting_confirm")}
          </Badge>
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <p className="text-sm">{draft}</p>
        <div className="flex gap-2">
          <Button disabled={busy} onClick={() => decide(true)}>
            {t("confirm")}
          </Button>
          <Button variant="outline" disabled={busy} onClick={() => decide(false)}>
            {t("cancel")}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
