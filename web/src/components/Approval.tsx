"use client"

import { useState } from "react"
import { Button } from "@/components/Button"
import { Card } from "@/components/Card"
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
    <Card id={id} className="p-3">
      <h3 className="text-[13px] font-medium">{t("draft_title")}</h3>
      <p className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">{t("waiting_confirm")}</p>
      <p className="mt-3 text-[13px] leading-5">{draft}</p>
      <div className="mt-3 flex gap-2">
        <Button disabled={busy} onClick={() => decide(true)}>
          {t("confirm")}
        </Button>
        <Button variant="secondary" disabled={busy} onClick={() => decide(false)}>
          {t("cancel")}
        </Button>
      </div>
    </Card>
  )
}
