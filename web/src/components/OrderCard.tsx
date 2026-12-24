"use client"

// An order about one truck, to decide on: what it brings, what it costs the others, then the message.
import { Card } from "@/components/assistant/Card"
import { Decide, type Decision } from "@/components/Decide"
import type { OrderReply } from "@/lib/api"
import { hhmm, num } from "@/lib/format"
import { duration, useI18n, type Lang } from "@/lib/i18n"
import { cx, focusRing } from "@/lib/utils"

export function OrderCard({
  reply,
  lang,
  decided,
  outboxId,
  onDecided,
  stale,
  busy,
  onAgain,
  onMinutes,
}: {
  reply: OrderReply
  /** the language it was worded in */
  lang: Lang
  decided?: string
  outboxId?: number
  onDecided: (decision: Decision, outboxId?: number) => void
  stale: boolean
  /** another length is being worked out */
  busy: boolean
  onAgain: () => void
  onMinutes: (n: number) => void
}) {
  const { t, lang: here } = useI18n()
  const o = reply.order
  const gain = o.before - o.after
  return (
    <div className="flex flex-col gap-2.5">
      <Card title={`${t(`od_${o.kind}`)} · ${here === "th" ? o.hub_th : o.hub_en} ${hhmm(o.cutoff)}`} at={hhmm(o.as_of)}>
      <div id="order-effect" className={cx("num transition-opacity", busy && "opacity-60")}>
        {!o.known ? (
          <p className="text-sm leading-6 text-ink">{t("od_unknown")}</p>
        ) : gain > 0 ? (
          <>
            <p className="text-[13px] leading-5 text-mute">{t(o.kind === "extra" ? "od_effect_extra" : "od_effect_rush")}</p>
            <p className="mt-0.5 flex flex-wrap items-baseline gap-x-2">
              <span className="fig text-[34px] font-medium leading-10 text-ink">{num(gain)}</span>
              <span className="text-[13px] text-mute">{t("od_of", { before: num(o.before), after: num(o.after) })}</span>
            </p>
          </>
        ) : (
          <p className="text-sm leading-6 text-ink">{t("od_no_help")}</p>
        )}
        {o.slows > 0 && <p className="mt-1 text-[13px] leading-5 text-mute">{t("od_slows", { d: duration(t, o.slows) })}</p>}
      </div>
      {o.kind === "hold" && !decided && (
        <div role="group" aria-label={t("od_minutes")} className="num grid grid-cols-3 gap-1 rounded-xl bg-grid p-1">
          {Object.entries(o.options).map(([n, left]) => (
            <button
              key={n}
              type="button"
              aria-pressed={Number(n) === o.minutes}
              disabled={busy || stale}
              onClick={() => Number(n) !== o.minutes && onMinutes(Number(n))}
              className={cx("rounded-lg px-2 py-1.5 text-[13px] leading-5 text-mute hover:text-ink aria-pressed:bg-pop aria-pressed:text-ink", focusRing)}
            >
              <span className="block font-medium">{t("od_min", { n })}</span>
              {o.known && <span className="block text-xs text-faint">{left ? t("od_left", { n: num(left) }) : t("od_left_none")}</span>}
            </button>
          ))}
        </div>
      )}
      </Card>
      {/* an order that brings nothing is not worth sending */}
      {(gain > 0 || !o.known) && (
        <Decide
          threadId={reply.thread_id}
          seen={{ draft: reply.draft, as_of: o.as_of, lang, order: { kind: o.kind, trip_id: o.trip_id, as_of: o.as_of, minutes: o.minutes || 20, lang, given: reply.given } }}
          decided={decided}
          outboxId={outboxId}
          onDecided={onDecided}
          stale={stale}
          onAgain={onAgain}
          refused={t("refused_order")}
          busy={busy}
        />
      )}
    </div>
  )
}
