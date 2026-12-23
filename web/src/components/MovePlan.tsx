"use client"

// The staffing plan as one card to decide on: what it saves, who goes where, what it does to the queue it
// helps and what stays slow, then the message that goes out and the two buttons. Nothing leaves until the
// lead confirms, and each plan is decided once.
import { ArrowRight, Check, X } from "lucide-react"
import { useState } from "react"
import { Button } from "@/components/Button"
import { api, ApiError, type Moves } from "@/lib/api"
import { hhmm, num } from "@/lib/format"
import { useI18n, type Key } from "@/lib/i18n"
import { cx, focusRing } from "@/lib/utils"
import { why } from "@/lib/why"

const STATIONS = ["unload", "induct", "manual_sort"] as const

export function MovePlan({
  plan,
  decided,
  onDecided,
  stale,
  onAgain,
}: {
  plan: Moves
  decided?: string // "confirmed", "cancelled" or "refused"; sessions saved before 24 Dec 2026 hold the sentence itself
  onDecided: (decision: "confirmed" | "cancelled" | "refused") => void
  /** the clock has moved on since it was worked out, or a newer plan was asked for */
  stale: boolean
  onAgain: () => void
}) {
  const { t } = useI18n()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const { moves, heads, steps, missed_before, missed_after, until } = plan
  const stage = (s: string) => t(`stage_${s}` as Key)

  async function decide(approve: boolean) {
    setBusy(true)
    setError(null)
    try {
      await api.decide(plan.thread_id, approve)
      onDecided(approve ? "confirmed" : "cancelled")
    } catch (e) {
      // the server no longer has it, or people were moved since: it can never be confirmed, so it is closed
      if (e instanceof ApiError && (e.status === 409 || e.status === 404)) onDecided(approve ? "refused" : "cancelled")
      // still open: a lost connection can be tried again
      else setError(why(e, t))
    } finally {
      setBusy(false)
    }
  }

  if (!moves.length) return <p className="num whitespace-pre-line text-sm leading-6 text-ink">{plan.text}</p>

  // two moves to one station clear the same queue, so each station that gets help is shown once
  const helped = moves.filter((m, i) => moves.findIndex((x) => x.to_role === m.to_role) === i)
  const later = steps.filter((s, i) => i > 0 && STATIONS.some((r) => s.heads[r] !== steps[i - 1].heads[r]))
  const saves = missed_before > missed_after
  // the first lines say what the card shows; what follows is what the moves do not fix
  const rest = plan.text.split("\n").slice(missed_before > 0 ? 2 : 1)

  return (
    <div className="flex flex-col gap-4">
      <div id="moves-diagram" className="num flex flex-col gap-4">
        <div>
          <p className="text-[13px] leading-5 text-mute">{until && t(saves ? "mp_saves" : "mp_no_save", { at: hhmm(until) })}</p>
          {saves && (
            <p className="mt-0.5 flex items-baseline gap-2">
              <span className="fig text-[34px] font-medium leading-10 text-ink">{num(missed_before - missed_after)}</span>
              <span className="text-[13px] text-mute">{t("mp_of", { before: num(missed_before), after: num(missed_after) })}</span>
            </p>
          )}
        </div>
        <ul className="flex flex-col gap-2.5">
          {moves.map((m, i) => (
            <li key={i} className="flex items-center gap-2 text-sm leading-[22px] text-ink">
              <span>{stage(m.from_role)}</span>
              <ArrowRight className="size-3.5 text-faint" aria-hidden="true" />
              <span className="font-medium">{stage(m.to_role)}</span>
              <span className="ml-auto text-mute">{m.people === 1 ? t("person_one") : t("people", { n: m.people })}</span>
            </li>
          ))}
        </ul>
        <dl className="grid grid-cols-3 gap-2 border-t border-line pt-3">
          {STATIONS.map((s) => {
            const change = moves.reduce((n, m) => n + (m.to_role === s ? m.people : 0) - (m.from_role === s ? m.people : 0), 0)
            const have = heads[s] ?? 0
            return (
              <div key={s} className="min-w-0">
                <dt className="truncate text-xs leading-[18px] text-faint">{stage(s)}</dt>
                <dd className="flex items-center gap-1 text-[15px] leading-6 text-ink">
                  <span className={change ? "text-faint" : ""}>{have}</span>
                  {change !== 0 && (
                    <>
                      <ArrowRight className="size-3 text-faint" aria-hidden="true" />
                      <span className={cx("font-semibold", change > 0 && "text-[var(--acc-ink)]")}>{have + change}</span>
                    </>
                  )}
                </dd>
              </div>
            )
          })}
        </dl>
        {(helped.some((m) => m.hours_before !== m.hours_after) || rest.length > 0) && (
          <ul className="flex flex-col gap-1 text-[13px] leading-5 text-mute">
            {helped
              .filter((m) => m.hours_before !== m.hours_after)
              .map((m) => (
                <li key={m.to_role}>
                  {t("mp_clear", { stage: stage(m.to_role), before: m.hours_before === null ? "–" : t("hours", { n: m.hours_before }), after: t("hours", { n: m.hours_after }) })}
                </li>
              ))}
            {rest.map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ul>
        )}
        {later.length > 0 && (
          <details className="group text-[13px] leading-5 text-mute">
            <summary className="cursor-pointer hover:text-ink">{t("mp_later")}</summary>
            <ul className="mt-1.5 flex flex-col gap-1">
              {later.map((s) => (
                <li key={s.at} className="flex flex-wrap gap-x-3">
                  <span className="text-ink">{hhmm(s.at)}</span>
                  {STATIONS.map((r) => (
                    <span key={r}>
                      {stage(r)} {num(s.heads[r])}
                    </span>
                  ))}
                </li>
              ))}
            </ul>
          </details>
        )}
      </div>

      {decided === "refused" ? (
        <div role="alert" className="flex items-center gap-3 rounded-xl bg-grid px-3.5 py-2.5 text-[13px] leading-5 text-ink">
          <p className="min-w-0 flex-1">{t("refused_msg")}</p>
          <Button onClick={onAgain}>{t("plan_again")}</Button>
        </div>
      ) : decided ? (
        <p className="flex items-start gap-2 rounded-xl bg-grid px-3.5 py-2.5 text-[13px] leading-5 text-ink">
          {decided === "confirmed" ? <Check className="mt-0.5 size-4 shrink-0 text-good" aria-hidden="true" /> : <X className="mt-0.5 size-4 shrink-0 text-faint" aria-hidden="true" />}
          {decided === "confirmed" || decided === "cancelled" ? t(`${decided}_msg`) : decided}
        </p>
      ) : (
        plan.draft && (
          <section id="ask-approval" aria-label={t("draft_title")} className="rounded-2xl bg-raise p-4">
            <h3 className="text-[13px] font-medium leading-5 text-ink">{t("draft_title")}</h3>
            <p className="num mt-1 text-[13px] leading-5 text-mute">{plan.draft}</p>
            {error && (
              <div role="alert" className="mt-3 flex items-center gap-3 text-[13px] leading-5 text-ink">
                <p className="min-w-0 flex-1">{t("failed", { why: error })}</p>
                <button type="button" className={cx("shrink-0 rounded-md font-medium underline underline-offset-4", focusRing)} onClick={onAgain}>
                  {t("plan_again")}
                </button>
              </div>
            )}
            {stale ? (
              <div className="mt-3 flex items-center gap-3">
                <p className="num min-w-0 flex-1 text-[13px] text-mute">{t("plan_old", { at: hhmm(plan.as_of) })}</p>
                <Button onClick={onAgain}>{t("plan_again")}</Button>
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
          </section>
        )
      )}
    </div>
  )
}
