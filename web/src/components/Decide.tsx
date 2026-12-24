"use client"

// The message that goes out and the two buttons, the same for a staffing plan and for an order about one
// truck. Nothing leaves until the lead confirms, and each draft is decided once.
import { Check, Copy, X } from "lucide-react"
import { useEffect, useState } from "react"
import { Button } from "@/components/Button"
import { MascotFigure } from "@/components/Mascot"
import { api, ApiError, type Seen } from "@/lib/api"
import { useAsOf } from "@/lib/as-of"
import { hhmm } from "@/lib/format"
import { useI18n } from "@/lib/i18n"
import { useOutbox } from "@/lib/outbox"
import { cx, focusRing } from "@/lib/utils"
import { why } from "@/lib/why"

export type Decision = "confirmed" | "cancelled" | "refused"

export function Decide(p: {
  threadId: string
  seen: Seen
  /** what the lead decided; sessions saved before 24 Dec 2026 hold the sentence itself */
  decided?: string
  /** the message in the outbox once it is confirmed */
  outboxId?: number
  onDecided: (decision: Decision, outboxId?: number) => void
  /** the clock has moved on since it was worked out, or a newer one was asked for */
  stale: boolean
  onAgain: () => void
  refused: string
  busy?: boolean
}) {
  const { t } = useI18n()
  const { behind, toNow } = useAsOf()
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const busy = sending || p.busy

  async function decide(approve: boolean) {
    setSending(true)
    setError(null)
    try {
      const r = await api.decide(p.threadId, approve, p.seen)
      p.onDecided(approve ? "confirmed" : "cancelled", r.outbox_id ?? undefined)
    } catch (e) {
      // the server can no longer confirm it: it is closed, and a new one is offered
      if (e instanceof ApiError && (e.status === 409 || e.status === 404)) p.onDecided(approve ? "refused" : "cancelled")
      // still open: a lost connection can be tried again
      else setError(why(e, t))
    } finally {
      setSending(false)
    }
  }

  if (p.decided === "refused")
    return (
      <div role="alert" className="flex items-center gap-3 rounded-xl bg-raise px-3.5 py-2.5 text-[13px] leading-5 dark:bg-grid text-ink">
        <p className="min-w-0 flex-1">{p.refused}</p>
        <Button onClick={p.onAgain}>{t("plan_again")}</Button>
      </div>
    )
  if (p.decided === "confirmed")
    return (
      <div id="order-done" className="rounded-2xl bg-raise px-4 pb-4 pt-6">
        <div className="flex items-center gap-3.5">
          <MascotFigure state="done" className="size-[60px]" />
          <Sent id={p.outboxId} message={p.seen.draft} className="min-w-0 flex-1 !bg-transparent !p-0" />
        </div>
        <Tell id={p.outboxId} message={p.seen.draft} />
      </div>
    )
  if (p.decided)
    return (
      <p className="flex items-start gap-2 rounded-xl bg-raise px-3.5 py-2.5 text-[13px] leading-5 dark:bg-grid text-ink">
        <X className="mt-0.5 size-4 shrink-0 text-faint" aria-hidden="true" />
        {p.decided === "cancelled" ? t("cancelled_msg") : p.decided}
      </p>
    )
  return (
    <section id="ask-approval" aria-label={t("draft_title")} className="rounded-2xl bg-raise p-4">
      <h3 className="text-[13px] font-medium leading-5 text-ink">{t("draft_title")}</h3>
      <p className="num mt-1 text-[13px] leading-5 text-mute">{p.seen.draft}</p>
      {error && (
        <div role="alert" className="mt-3 flex items-center gap-3 text-[13px] leading-5 text-ink">
          <p className="min-w-0 flex-1">{t("failed", { why: error })}</p>
          <button type="button" className={cx("shrink-0 rounded-md font-medium underline underline-offset-4", focusRing)} onClick={p.onAgain}>
            {t("plan_again")}
          </button>
        </div>
      )}
      {behind > 0 ? (
        <div className="mt-3 flex items-center gap-3">
          <p className="min-w-0 flex-1 text-[13px] leading-5 text-mute">{t("past_note")}</p>
          <Button onClick={toNow}>{t("time_now")}</Button>
        </div>
      ) : p.stale ? (
        <div className="mt-3 flex items-center gap-3">
          <p className="num min-w-0 flex-1 text-[13px] text-mute">{t("plan_old", { at: hhmm(p.seen.as_of) })}</p>
          <Button onClick={p.onAgain}>{t("plan_again")}</Button>
        </div>
      ) : (
        <div className="mt-3 flex gap-2">
          <Button className="flex-1" disabled={busy} onClick={() => decide(true)}>
            {t("confirm")}
          </Button>
          <Button variant="secondary" disabled={busy} onClick={() => decide(false)}>
            {t("cancel")}
          </Button>
        </div>
      )}
      {!p.stale && behind === 0 && <p className="mt-2.5 text-xs leading-[18px] text-faint">{t("confirm_means")}</p>}
    </section>
  )
}

/** Where a confirmed order went, and how it reaches the team while nothing has sent it for the lead. */
function Tell({ id, message }: { id?: number; message: string }) {
  const { t } = useI18n()
  const row = useOutbox().find((r) => r.outbox_id === id)
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), 2500)
    return () => clearTimeout(timer)
  }, [copied])
  if (row?.sent_at) return <p className="mt-3 text-[13px] leading-5 text-mute">{t("tell_sent")}</p>
  return (
    <div className="mt-3">
      <p className="text-[13px] leading-5 text-mute">{t("tell_kept")}</p>
      <div className="mt-3 flex gap-2">
        <Button className="flex-1" onClick={() => navigator.clipboard.writeText(message).then(() => setCopied(true), () => {})}>
          {copied ? <Check className="mr-1.5 size-4" aria-hidden="true" /> : <Copy className="mr-1.5 size-4" aria-hidden="true" />}
          <span aria-live="polite">{t(copied ? "tell_copied" : "tell_copy")}</span>
        </Button>
        {/* LINE opens its own list of chats to pick from; its app for computers does not know this address */}
        <Button asChild variant="secondary" className="flex-1 lg:hidden">
          <a href={`https://line.me/R/share?text=${encodeURIComponent(message)}`} target="_blank" rel="noreferrer">
            {t("tell_line")}
          </a>
        </Button>
      </div>
    </div>
  )
}

/** A confirmed message: when it was confirmed, and when it went out on LINE once it has. Where nothing is
 *  connected to LINE it stays at confirmed, so the page does not promise a sending. */
export function Sent({ id, message, className }: { id?: number; message: string; className?: string }) {
  const { t } = useI18n()
  // a page set to another moment has its own time, which these real ones would contradict
  const { live } = useAsOf()
  const row = useOutbox().find((r) => r.outbox_id === id)
  return (
    <div className={cx("num flex items-start gap-2.5 rounded-xl bg-raise px-3.5 py-2.5 text-[13px] leading-5 dark:bg-grid", className)}>
      <Check className={cx("mt-0.5 size-4 shrink-0", row?.sent_at ? "text-good" : "text-faint")} aria-hidden="true" />
      <div className="min-w-0">
        <p role="status" className="text-ink">
          {row?.sent_at ? t(live ? "sent_done" : "sent_done_now", { at: hhmm(row.sent_at) }) : row && live ? t("sent_wait_at", { at: hhmm(row.approved_at) }) : t("sent_wait")}
          {row?.ordered_by && <span className="text-mute"> {t("sent_by", { name: row.ordered_by })}</span>}
        </p>
        <p className="text-mute">{message}</p>
      </div>
    </div>
  )
}
