"use client"

import { useState } from "react"
import { Button } from "@/components/Button"
import { api } from "@/lib/api"
import { useI18n } from "@/lib/i18n"

/** Nothing leaves until the lead presses confirm; the paused answer is decided once. */
export function Approval({
  threadId,
  draft,
  onDone,
  id = "approval",
}: {
  id?: string
  threadId: string
  draft: string
  onDone: (message: string) => void
}) {
  const { t } = useI18n()
  const [busy, setBusy] = useState(false)

  async function decide(approve: boolean) {
    setBusy(true)
    let message: string
    try {
      await api.decide(threadId, approve)
      message = approve ? t("confirmed_msg") : t("cancelled_msg")
    } catch (e) {
      message = t("failed", { why: e instanceof Error ? e.message : String(e) })
    }
    setBusy(false)
    onDone(message)
  }

  return (
    <section id={id} aria-label={t("draft_title")} className="rounded-xl border border-[var(--acc)] bg-raise p-3">
      <header className="flex flex-wrap items-baseline justify-between gap-x-2">
        <h3 className="text-[13px] font-medium text-ink">{t("draft_title")}</h3>
        <p className="shrink-0 text-xs text-[var(--acc-ink)]">{t("waiting_confirm")}</p>
      </header>
      <p className="mt-2 text-[13px] leading-5 text-mute">{draft}</p>
      <div className="mt-3 flex gap-2">
        <Button className="flex-1" disabled={busy} onClick={() => decide(true)}>
          {t("confirm")}
        </Button>
        <Button variant="secondary" disabled={busy} onClick={() => decide(false)}>
          {t("cancel")}
        </Button>
      </div>
    </section>
  )
}
