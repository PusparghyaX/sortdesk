"use client"

// What the assistant can be asked, as the four subjects of the menu in LINE, each with how it stands now. Under
// them one question in words, made from a truck on the board, to show that any truck can be asked about.
import { ArrowUpRight, ClipboardList, Layers, TriangleAlert, Users } from "lucide-react"
import { useAgent } from "@/components/AgentChat"
import { atStake, shoot } from "@/components/assistant/cards"
import { hubOf } from "@/components/board/shared"
import { useBriefing } from "@/components/desk/Briefing"
import { useAsOf } from "@/lib/as-of"
import { hhmm, num } from "@/lib/format"
import { useI18n } from "@/lib/i18n"
import { useOverview } from "@/lib/use-overview"
import { cx, focusRing } from "@/lib/utils"

export function Guide({ title }: { title?: string }) {
  const { t, lang } = useI18n()
  const { data, plan } = useOverview()
  const { asOf } = useAsOf()
  const { ask, act, show } = useAgent()
  const b = useBriefing()
  if (!data || !b) return null
  const { risky } = shoot(data, b, plan)
  const people = b.moves?.moves.reduce((n, m) => n + m.people, 0) ?? 0
  const subjects = [
    { Icon: TriangleAlert, name: t("g_risk"), now: risky.length ? t("g_risk_now", { n: risky.length, p: num(atStake(risky)) }) : t("g_risk_none"), run: () => show("risk") },
    { Icon: Users, name: t("g_moves"), now: people ? t("g_moves_now", { n: people }) : t(plan && plan.missed_before > 0 ? "g_moves_no_help" : "g_moves_none"), run: () => act("moves") },
    { Icon: Layers, name: t("g_queue"), now: t("g_queue_now", { n: num(data.board.flow.at(-1)?.waiting ?? 0) }), run: () => show("queue") },
    { Icon: ClipboardList, name: t("g_shift"), now: t("g_shift_now", { at: asOf.slice(11, 16) }), run: () => act("summary") },
  ]
  // the next truck to leave makes the example one that has an answer
  const next = [...data.trips].sort((x, y) => x.cutoff.localeCompare(y.cutoff))[0]
  const example = next && t("board_q_will", { hub: hubOf(next, lang), at: hhmm(next.cutoff) })
  return (
    <nav id="guide" aria-label={t("g_title")} className="mb-4 border-t border-line pt-3.5">
      <h3 className="text-sm font-medium leading-[22px] text-ink">{title ?? t("g_title")}</h3>
      <ul className="mt-2 grid grid-cols-2 gap-2">
        {subjects.map(({ Icon, name, now, run }) => (
          <li key={name} className="flex">
            <button type="button" onClick={run} className={cx("num group flex min-h-[84px] w-full flex-col rounded-2xl bg-raise p-3 text-left transition-colors duration-[120ms] hover:bg-hover", focusRing)}>
              <span className="flex w-full items-center justify-between">
                <Icon aria-hidden="true" className="size-4 text-mute group-hover:text-ink" strokeWidth={1.75} />
                <ArrowUpRight aria-hidden="true" className="size-3.5 text-faint transition-transform duration-[120ms] group-hover:-translate-y-0.5 group-hover:translate-x-0.5 group-hover:text-ink" />
              </span>
              <span className="mt-auto pt-2 text-[13px] font-medium leading-5 text-ink">{name}</span>
              <span className="text-xs leading-[18px] text-mute">{now}</span>
            </button>
          </li>
        ))}
      </ul>
      {example && (
        <p className="num mt-2.5 text-[13px] leading-5 text-mute">
          {t("g_or")}{" "}
          <button type="button" onClick={() => ask(example)} className={cx("rounded text-left text-ink underline decoration-[var(--past)] underline-offset-4 hover:decoration-current", focusRing)}>
            {example}
          </button>
        </p>
      )}
    </nav>
  )
}
