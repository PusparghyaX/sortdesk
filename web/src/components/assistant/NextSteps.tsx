"use client"

// Where to go from the newest answer: at most one thing to do as a button, then one or two places to look, and
// the way back to the start. Worked out from how the shift stands now, not from the words of the answer.
import { ArrowRight, House } from "lucide-react"
import { usePathname, useRouter } from "next/navigation"
import { useAgent, type Turn } from "@/components/AgentChat"
import { truckOf } from "@/components/assistant/cards"
import { Guide } from "@/components/assistant/Guide"
import { hubOf } from "@/components/board/shared"
import { Button } from "@/components/Button"
import { useBriefing } from "@/components/desk/Briefing"
import { useDeskUi } from "@/lib/desk-ui"
import { num } from "@/lib/format"
import { useI18n } from "@/lib/i18n"
import { useLayout } from "@/lib/layout"
import { useChoices } from "@/lib/use-choices"
import { useOverview } from "@/lib/use-overview"
import { cx, focusRing } from "@/lib/utils"

type Step = { label: string; run: () => void }

export function NextSteps({ turn }: { turn: Turn }) {
  const { t, lang } = useI18n()
  const { data } = useOverview()
  const { act, order, show, ordered, newSession } = useAgent()
  const { setBoard } = useDeskUi()
  const { setSheet } = useLayout()
  const router = useRouter()
  const onDesk = usePathname() === "/"
  const b = useBriefing()

  const risky = b ? [...b.late, ...b.full] : []
  const said = turn.answer && truckOf(turn.answer)
  // the truck as it stands now; one that has left has nothing to order
  const about = said ? data?.trips.find((x) => x.trip_id === said.trip_id) : turn.kind === "risk" ? b?.late.find((x) => !ordered.has(x.trip_id)) : undefined
  const open = about && !ordered.has(about.trip_id) && risky.some((x) => x.trip_id === about.trip_id) ? about : undefined
  const best = useChoices(open?.trip_id, data?.as_of ?? "")?.[0]
  if (!b || !data) return null
  if (turn.answer?.kind === "out_of_scope" || turn.answer?.kind === "refuse") return <Guide title={t("g_can")} />
  // a draft waiting for a decision has its own button, and the briefing brings its own
  const draft = turn.moves?.draft ?? (turn.order && (turn.order.order.before > turn.order.order.after || !turn.order.order.known) ? turn.order.draft : null)
  if (turn.kind === "first" || (draft && !turn.decided)) return null

  const people = b.moves?.moves.reduce((n, m) => n + m.people, 0) ?? 0
  const plan: Step | null = b.moves && !b.sorter ? { label: t("n_moves", { n: people, p: num(b.moves.missed_before - b.moves.missed_after) }), run: () => act("moves") } : null
  const fix: Step | null = open && best && best.before > best.after ? { label: t(`n_${best.kind}`, { hub: hubOf(open, lang), p: num(best.before - best.after) }), run: () => order(best.kind, open) } : null
  const risk: Step | null = risky.length ? { label: t("n_risk", { n: risky.length }), run: () => show("risk") } : null
  const queue: Step = { label: t("n_queue"), run: () => show("queue") }
  const board: Step = {
    label: t("n_board"),
    run: () => {
      setBoard("out")
      setSheet(null)
      if (!onDesk) router.push("/")
      document.getElementById("trips")?.scrollIntoView({ block: "nearest", behavior: "smooth" })
    },
  }
  const handover: Step = {
    label: t("n_handover"),
    run: () => {
      setSheet(null)
      router.push("/handover/")
    },
  }

  const doing = turn.kind === "risk" ? (plan ?? fix) : turn.kind === "ask" ? (said ? fix : plan) : turn.kind === "queue" ? plan : null
  const looking = {
    risk: [plan && fix, board],
    queue: [risk],
    ask: said ? [plan, risk] : [risk, queue],
    moves: [risk, queue],
    order: [risk, plan],
    summary: [handover, risk],
    first: [],
  }[turn.kind]
    .filter((x) => x !== null)
    .slice(0, 2)
  return (
    <section id="next-steps" aria-label={t("n_title")}>
      <h3 className="mb-1.5 text-xs leading-[18px] text-faint">{t("n_title")}</h3>
      {doing && (
        <Button className="num mb-1 h-auto w-full whitespace-normal" onClick={doing.run}>
          {doing.label}
        </Button>
      )}
      <ul className="-mx-2 flex flex-col">
        {looking.map((x) => (
          <li key={x.label}>
            <button type="button" onClick={x.run} className={cx("num group flex min-h-9 w-full items-center justify-between gap-3 rounded-[10px] px-2 py-1.5 text-left text-[13px] font-medium leading-5 text-ink hover:bg-hover max-lg:min-h-11", focusRing)}>
              {x.label}
              <ArrowRight aria-hidden="true" className="size-3.5 shrink-0 text-faint transition-transform duration-[120ms] group-hover:translate-x-0.5" />
            </button>
          </li>
        ))}
        <li>
          <button type="button" onClick={newSession} className={cx("flex min-h-9 w-full items-center gap-2 rounded-[10px] px-2 py-1.5 text-left text-[13px] leading-5 text-mute hover:bg-hover hover:text-ink max-lg:min-h-11", focusRing)}>
            <House aria-hidden="true" className="size-3.5 text-faint" />
            {t("n_home")}
          </button>
        </li>
      </ul>
    </section>
  )
}
