"use client"

// The staffing plan as one card to decide on: what it saves, who goes where, what it does to the queue it
// helps and what stays slow, then the message that goes out and the two buttons. Nothing leaves until the
// lead confirms, and each plan is decided once.
import { ArrowRight } from "lucide-react"
import { Card, Words } from "@/components/assistant/Card"
import { Decide, type Decision } from "@/components/Decide"
import type { Moves } from "@/lib/api"
import { hhmm, num } from "@/lib/format"
import { duration, useI18n, type Key, type Lang } from "@/lib/i18n"
import { cx } from "@/lib/utils"

const STATIONS = ["unload", "induct", "manual_sort"] as const

export function MovePlan({
  plan,
  lang,
  decided,
  outboxId,
  onDecided,
  stale,
  onAgain,
}: {
  plan: Moves
  /** the language it was worked out in */
  lang: Lang
  decided?: string
  outboxId?: number
  onDecided: (decision: Decision, outboxId?: number) => void
  /** the clock has moved on since it was worked out, or a newer plan was asked for */
  stale: boolean
  onAgain: () => void
}) {
  const { t } = useI18n()
  const { moves, heads, steps, missed_before, missed_after, until } = plan
  const span = (hours: number) => duration(t, Math.round(hours * 60))
  const stage = (s: string) => t(`stage_${s}` as Key)

  if (!moves.length)
    return (
      <Card picture={missed_before ? "moves" : "calm"} title={t("g_moves")} at={hhmm(plan.as_of)}>
        <Words text={plan.text} />
      </Card>
    )

  // two moves to one station clear the same queue, so each station that gets help is shown once
  const helped = moves.filter((m, i) => moves.findIndex((x) => x.to_role === m.to_role) === i)
  const later = steps.filter((s, i) => i > 0 && STATIONS.some((r) => s.heads[r] !== steps[i - 1].heads[r]))
  // the desk's estimate, so that the card says what the desk shows once it is confirmed
  const gain = plan.effect?.gain ?? missed_before - missed_after
  const saves = gain > 0
  // the first lines say what the card shows; what follows is what the moves do not fix
  const rest = plan.text.split("\n").slice(missed_before > 0 ? 2 : 1)

  return (
    <div className="flex flex-col gap-2.5">
      <Card picture="moves" title={t("g_moves")} at={hhmm(plan.as_of)}>
      <div id="moves-diagram" className="num flex flex-col gap-4">
        <div>
          <p className="text-[13px] leading-5 text-mute">{until && t(saves ? "mp_saves" : "mp_no_save", { at: hhmm(until) })}</p>
          {saves && (
            <p className="mt-0.5 flex items-baseline gap-2">
              <span className="fig text-[34px] font-medium leading-10 text-ink">{num(gain)}</span>
              <span className="text-[13px] text-mute">{t("mp_of", { after: num(plan.effect?.left ?? missed_after) })}</span>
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
                  {t("mp_clear", { stage: stage(m.to_role), before: m.hours_before === null ? "–" : span(m.hours_before), after: span(m.hours_after) })}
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
      </Card>

      {plan.draft && (
        <Decide
          threadId={plan.thread_id}
          seen={{ draft: plan.draft, as_of: plan.as_of, lang }}
          decided={decided}
          outboxId={outboxId}
          onDecided={onDecided}
          stale={stale}
          onAgain={onAgain}
          refused={t("refused_msg")}
        />
      )}
    </div>
  )
}
