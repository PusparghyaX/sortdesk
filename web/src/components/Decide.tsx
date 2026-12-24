"use client"

// The message that goes out and the two buttons, the same for a staffing plan and for an order about one
// truck. Nothing leaves until the lead confirms, and each draft is decided once.
import { Check, Copy, X } from "lucide-react"
import { useEffect, useRef, useState } from "react"
import { Button } from "@/components/Button"
import { CallOff } from "@/components/CallOff"
import { MascotFigure } from "@/components/Mascot"
import { api, ApiError, type Seen } from "@/lib/api"
import { useAsOf } from "@/lib/as-of"
import { hhmm } from "@/lib/format"
import { useI18n, type Key } from "@/lib/i18n"
import { useOrdered, type OrderLine } from "@/lib/outbox"
import { cx } from "@/lib/utils"
import { why } from "@/lib/why"

/** A refusal can say why: somebody confirmed the same order, or moved people, at that time. */
export type Decision = "confirmed" | "cancelled" | "refused" | `refused:${"given" | "moved"}:${string}`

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
  const line = useOrdered().find((x) => x.id === p.outboxId)
  const box = useRef<HTMLDivElement>(null)
  const acted = useRef(false)

  // the button that was pressed is gone: the keyboard goes on from the next one, not from the top of the page
  useEffect(() => {
    if (!p.decided || !acted.current) return
    acted.current = false
    ;(box.current?.querySelector<HTMLElement>("button:enabled") ?? box.current)?.focus()
  }, [p.decided])

  async function decide(approve: boolean) {
    setSending(true)
    setError(null)
    acted.current = true
    try {
      const r = await api.decide(p.threadId, approve, p.seen)
      p.onDecided(approve ? "confirmed" : "cancelled", r.outbox_id ?? undefined)
    } catch (e) {
      // the server can no longer confirm it: it is closed, and a new one is offered
      if (!approve) p.onDecided("cancelled")
      else if (e instanceof ApiError && e.at && (e.code === "given" || e.code === "moved")) p.onDecided(`refused:${e.code}:${e.at}`)
      else if (e instanceof ApiError && (e.status === 409 || e.status === 404)) p.onDecided("refused")
      // still open: the same button tries again
      else setError(e instanceof ApiError && e.status !== 429 ? t("not_saved") : `${t("not_saved")} (${why(e, t)})`)
    } finally {
      setSending(false)
    }
  }

  const said = p.decided === "confirmed" ? t("sent_wait_at", { at: hhmm(line?.at ?? p.seen.as_of) }) : p.decided === "cancelled" ? t("cancelled_msg") : ""
  return (
    <div ref={box} tabIndex={-1} className="outline-none">
      {/* always on the page: a reader does not speak a status that arrives together with its text */}
      <p role="status" className="sr-only">
        {said}
      </p>
      {view()}
    </div>
  )

  function view() {
    if (p.decided?.startsWith("refused")) {
      const [, code, ...at] = p.decided.split(":")
      return (
        <div role="alert" className="flex items-center gap-3 rounded-xl bg-raise px-3.5 py-2.5 text-[13px] leading-5 dark:bg-grid text-ink">
          <p className="num min-w-0 flex-1">{code === "given" || code === "moved" ? `${t(`err_${code}`, { at: hhmm(at.join(":")) })} ${t(`next_${code}`)}` : p.refused}</p>
          {code !== "given" && <Button onClick={p.onAgain}>{t(code === "moved" ? "plan_newest" : "plan_again")}</Button>}
        </div>
      )
    }
    if (p.decided === "confirmed")
      return (
        <div id="order-done" className="rounded-2xl bg-raise px-4 pb-4 pt-6">
          <div className="flex items-center gap-3.5">
            <MascotFigure state="done" className="size-[60px]" />
            <Sent line={line ?? { id: p.outboxId ?? 0, message: p.seen.draft, at: p.seen.as_of }} className="min-w-0 flex-1 !bg-transparent !p-0" />
          </div>
          {!line?.cancelled && <Tell sent={!!line?.sent_at} message={p.seen.draft} />}
          {line && <CallOff line={line} />}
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
          <p role="alert" className="mt-3 text-[13px] font-medium leading-5 text-ink">
            {error}
          </p>
        )}
        {behind > 0 ? (
          <div className="mt-3 flex items-center gap-3">
            <p className="min-w-0 flex-1 text-[13px] leading-5 text-mute">{t("past_note")}</p>
            <Button onClick={toNow}>{t("time_now")}</Button>
          </div>
        ) : p.stale ? (
          <div className="mt-3 flex items-center gap-3">
            <p className="num min-w-0 flex-1 text-[13px] text-mute">{t(p.seen.order ? "order_old" : "plan_old", { at: hhmm(p.seen.as_of) })}</p>
            <Button onClick={p.onAgain}>{t("plan_again")}</Button>
          </div>
        ) : (
          <div className="mt-3 flex gap-2">
            <Button className="flex-1" disabled={busy} onClick={() => decide(true)}>
              {t(error ? "confirm_again" : "confirm")}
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
}

/** Where a confirmed order went, and how it reaches the team while nothing has sent it for the lead. */
export function Tell({ sent, message, kept = "tell_kept" }: { sent?: boolean; message: string; kept?: Key }) {
  const { t } = useI18n()
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), 2500)
    return () => clearTimeout(timer)
  }, [copied])
  if (sent) return <p className="mt-3 text-[13px] leading-5 text-mute">{t("tell_sent")}</p>
  return (
    <div className="mt-3">
      <p className="text-[13px] leading-5 text-mute">{t(kept)}</p>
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
export function Sent({ line: x, className }: { line: OrderLine; className?: string }) {
  const { t } = useI18n()
  // a page set to another moment has its own time, which these real ones would contradict
  const { live } = useAsOf()
  const off = x.cancelled
  return (
    <div className={cx("num flex items-start gap-2.5 rounded-xl bg-raise px-3.5 py-2.5 text-[13px] leading-5 dark:bg-grid", className)}>
      {off ? <X className="mt-0.5 size-4 shrink-0 text-faint" aria-hidden="true" /> : <Check className={cx("mt-0.5 size-4 shrink-0", x.sent_at ? "text-good" : "text-faint")} aria-hidden="true" />}
      <div className="min-w-0">
        <p className="text-ink">
          {off ? t("sent_off", { at: hhmm(off) }) : x.sent_at ? t(live ? "sent_done" : "sent_done_now", { at: hhmm(x.sent_at) }) : t("sent_wait_at", { at: hhmm(x.at) })}
          {x.by && <span className="text-mute"> {t("sent_by", { name: x.by })}</span>}
        </p>
        <p className={cx("text-mute", off && "line-through")}>{x.message}</p>
      </div>
    </div>
  )
}
