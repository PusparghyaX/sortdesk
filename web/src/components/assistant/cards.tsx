"use client"

// The cards the assistant fills in from the figures on the page, without the model: the trucks at risk, the
// queues, and what an answer about one truck stands on. They keep the figures of the moment they were asked at.
import { ChevronRight } from "lucide-react"
import { behind, duration, hubOf, span, stake, timeLeft } from "@/components/board/shared"
import { Card, Words } from "@/components/assistant/Card"
import { useAgent } from "@/components/AgentChat"
import type { Answer, Overview, Plan, Trip } from "@/lib/api"
import type { Briefing } from "@/lib/briefing"
import { hhmm, minutesBetween, num } from "@/lib/format"
import { useI18n, type Key, type Lang } from "@/lib/i18n"
import { cx, focusRing } from "@/lib/utils"

type T = ReturnType<typeof useI18n>["t"]

/** What the page knew when a card was asked for. */
export type Shot = {
  as_of: string
  /** at risk, the most parcels at stake first */
  risky: Trip[]
  next: Trip | null
  down: boolean
  stage: Briefing["stage"]
  queues: Record<string, number>
  heads: Record<string, number>
  hours: Record<string, number | null> | null
  ready: number
  backlog: number
}

export function shoot(d: Overview, b: Briefing, plan: Plan | null): Shot {
  return {
    as_of: d.as_of,
    risky: [...b.late, ...b.full].sort((x, y) => stake(y) - stake(x)),
    next: [...d.trips].sort((x, y) => x.cutoff.localeCompare(y.cutoff))[0] ?? null,
    down: b.sorter?.state === "down",
    stage: b.stage,
    queues: d.summary.queues,
    heads: d.heads,
    hours: plan?.hours ?? null,
    ready: d.summary.ready,
    backlog: d.summary.backlog,
  }
}

const ROWS = 5
export const atStake = (trips: Trip[]) => trips.reduce((n, x) => n + stake(x), 0)
const STAGES = ["unload", "induct", "manual_sort"] as const

/** The card in one line, for the questions that follow it. */
export function shotText(kind: "risk" | "queue", s: Shot, t: T, lang: Lang): string {
  if (kind === "risk") return s.risky.length ? `${t("br_h_late", { n: s.risky.length, p: num(atStake(s.risky)) })}: ${s.risky.slice(0, ROWS).map((x) => `${hubOf(x, lang)} ${hhmm(x.cutoff)}`).join(", ")}` : t("br_s_calm")
  return STAGES.map((r) => `${t(`stage_${r}` as Key)} ${num(s.queues[r] ?? 0)}`).join(", ")
}

export const whyAsk = (x: Trip, t: T, lang: Lang) => t("board_q_why", { hub: hubOf(x, lang), at: hhmm(x.cutoff), state: t(x.on_time === "full" ? "board_q_full" : "board_q_late") })

export function RiskCard({ s }: { s: Shot }) {
  const { t, lang } = useI18n()
  const { ask } = useAgent()
  if (!s.risky.length)
    return (
      <Card picture="calm" title={t("g_risk")} at={hhmm(s.as_of)} figures={[{ value: t("board_count", { n: 0 }), label: t("a_at_risk") }, ...(s.next ? [{ value: hhmm(s.next.cutoff), label: t("a_next_cut", { hub: hubOf(s.next, lang) }) }] : [])]}>
        <p className="text-[13px] leading-5 text-mute">{t("br_s_calm")}</p>
      </Card>
    )
  const first = [...s.risky].sort((a, b) => a.cutoff.localeCompare(b.cutoff))[0]
  const most = stake(s.risky[0]) || 1
  return (
    <Card
      picture={s.down ? "stop" : "risk"}
      title={t("g_risk")}
      at={hhmm(s.as_of)}
      figures={[
        { value: num(atStake(s.risky)), label: t(s.down ? "a_wait_n" : "a_miss_n", { n: s.risky.length }), bad: true },
        { value: hhmm(first.cutoff), label: t("a_first_cut", { d: timeLeft(t, minutesBetween(s.as_of, first.cutoff)) }) },
      ]}
    >
      {s.stage && (
        <p className="num text-[13px] leading-5 text-mute">
          {t(s.stage.have < s.stage.need ? "br_s_stage" : "br_s_stage_full", { stage: t(`stage_${s.stage.name}` as Key), have: s.stage.have, need: s.stage.need })}
        </p>
      )}
      <div>
        <p className="mb-1 text-xs leading-[18px] text-faint">{t("a_tap_why")}</p>
        <ul className="-mx-2 flex flex-col">
          {s.risky.slice(0, ROWS).map((x, i) => (
            <li key={x.trip_id}>
              <button type="button" onClick={() => ask(whyAsk(x, t, lang))} className={cx("num group flex w-full items-center gap-3 rounded-[10px] px-2 py-2 text-left hover:bg-hover", focusRing)}>
                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline gap-2 text-sm leading-[22px] text-ink">
                    <span className="shrink-0 font-medium">{hhmm(x.cutoff)}</span>
                    <span className="truncate">{hubOf(x, lang)}</span>
                    <span className={cx("ml-auto shrink-0 font-medium", i === 0 && "text-crit")}>{t("parcels_n", { n: num(stake(x)) })}</span>
                  </span>
                  <span aria-hidden="true" className="mt-1 block h-[3px] overflow-hidden rounded-full bg-grid">
                    <span className={cx("block h-full rounded-full", i === 0 ? "bg-crit" : "bg-[var(--past)]")} style={{ width: `${Math.max(3, (stake(x) / most) * 100)}%` }} />
                  </span>
                  <span className="mt-1 block text-xs leading-[18px] text-faint">
                    {x.on_time === "full" ? t("ot_full") : x.sorted_by && behind(x) > 0 ? t("br_worst_late", { d: span(t, behind(x)) }) : t("br_worst_wait", { n: num(x.waiting_sort), all: num(x.promised) })}
                  </span>
                </span>
                <ChevronRight aria-hidden="true" className="size-3.5 shrink-0 text-faint group-hover:text-ink" />
              </button>
            </li>
          ))}
        </ul>
        {s.risky.length > ROWS && <p className="num mt-1 text-xs text-faint">{t("a_more_board", { n: s.risky.length - ROWS })}</p>}
      </div>
    </Card>
  )
}

/** Every parcel in the hub by where it waits, so the rows add up to the figure at the top. */
export function QueueCard({ s }: { s: Shot }) {
  const { t } = useI18n()
  const waits = STAGES.map((r) => ({ name: r as string, label: t(`a_q_${r}`), n: s.queues[r] ?? 0, people: s.heads[r] ?? 0, hours: s.hours?.[r] }))
  const belt = s.backlog - s.ready - waits.reduce((n, x) => n + x.n, 0)
  const rows = [
    ...waits,
    ...(belt > 0 ? [{ name: "belt", label: t("a_q_belt"), n: belt, people: 0, hours: undefined }] : []),
    { name: "ready", label: t("a_q_ready"), n: s.ready, people: 0, hours: undefined },
  ]
  const total = rows.reduce((n, x) => n + x.n, 0) || 1
  const slow = waits.filter((x) => x.n > 0 && x.hours !== undefined).sort((a, b) => (b.hours ?? Infinity) - (a.hours ?? Infinity))[0]
  const long = (h: number | null) => (h === null ? t("a_nobody") : h < 1 / 12 ? t("a_soon") : duration(t, Math.round((h * 60) / 5) * 5))
  const color = (name: string) => (name === slow?.name ? "var(--acc)" : name === "ready" ? "var(--line)" : "var(--past)")
  return (
    <Card
      picture={s.down ? "stop" : "queue"}
      title={t("g_queue")}
      at={hhmm(s.as_of)}
      figures={[{ value: num(s.backlog), label: t("a_in_hub") }, ...(slow ? [{ value: long(slow.hours ?? null), label: t("a_slowest", { stage: t(`stage_${slow.name}` as Key) }) }] : [])]}
    >
      <div aria-hidden="true" className="flex h-2 gap-0.5 overflow-hidden rounded-full">
        {rows.map((x) => x.n > 0 && <span key={x.name} className="h-full min-w-[3px]" style={{ width: `${(x.n / total) * 100}%`, background: color(x.name) }} />)}
      </div>
      <ul className="num flex flex-col gap-2.5 text-sm leading-[22px]">
        {rows.map((x) => (
          <li key={x.name} className="flex items-start gap-2.5">
            <span aria-hidden="true" className="mt-[7px] size-2 shrink-0 rounded-[3px]" style={{ background: color(x.name) }} />
            <span className="min-w-0 flex-1">
              <span className="block text-ink">{x.label}</span>
              {x.hours !== undefined && x.n > 0 && <span className="block text-xs leading-[18px] text-faint">{x.hours === null ? t("a_nobody") : t("a_people_time", { n: x.people, d: long(x.hours) })}</span>}
            </span>
            <span className="shrink-0 font-medium text-ink">{num(x.n)}</span>
          </li>
        ))}
      </ul>
    </Card>
  )
}

const VIEWS = ["truck", "parcel_progress", "staff_on_shift", "planned_staff", "volume_plan", "sorter_outage", "inbound_truck", "confirmed_move"] as const

/** The truck an answer is about, when it names one. */
export function truckOf(a: Answer): Trip | null {
  const x = a.kind === "answer" ? a.trips[0] : undefined
  return x && (a.text.includes(x.hub_th) || a.text.toLowerCase().includes(x.hub_en.toLowerCase())) ? x : null
}

/** What the assistant says to a free question, with the truck's own figures over it when it is about one. */
export function AnswerCard({ a }: { a: Answer }) {
  const { t, lang } = useI18n()
  const x = truckOf(a)
  const read = VIEWS.filter((v) => a.numbers.some((n) => n.source.includes(`kpi.${v}`)))
  const n = x ? stake(x) : 0
  return (
    <Card
      title={x ? t("a_truck", { hub: hubOf(x, lang) }) : undefined}
      at={x ? hhmm(a.as_of) : undefined}
      figures={
        x
          ? [
              n > 0 ? { value: num(n), label: t(x.on_time === "stopped" ? "a_waiting" : "a_will_miss"), bad: true } : { value: num(x.waiting_sort), label: t("a_waiting") },
              { value: hhmm(x.cutoff), label: t("a_cutoff", { d: timeLeft(t, minutesBetween(a.as_of, x.cutoff)) }) },
            ]
          : undefined
      }
    >
      <Words text={a.text} />
      {read.length > 0 && <p className="border-t border-line pt-2.5 text-xs leading-[18px] text-faint">{t("a_from", { where: read.map((v) => t(`v_${v}`)).join(", ") })}</p>}
    </Card>
  )
}
