"use client"

// What the assistant has found by itself: one sentence on how the shift stands, then the things to decide,
// the one that saves the most first, each with what it is worth and a button. Shown in the assistant until
// a conversation starts, and at the top of the page on a phone.
import { ArrowRight } from "lucide-react"
import { Button } from "@/components/Button"
import { useAgent } from "@/components/AgentChat"
import { Mascot } from "@/components/Mascot"
import type { Trip } from "@/lib/api"
import { useAsOf } from "@/lib/as-of"
import { briefing, isCalm, type Briefing as Found } from "@/lib/briefing"
import { useDeskUi } from "@/lib/desk-ui"
import { hhmm, minutesBetween, num, localInput } from "@/lib/format"
import { duration, useI18n, type Key } from "@/lib/i18n"
import { useLayout } from "@/lib/layout"
import { useOverview } from "@/lib/use-overview"
import { cx, focusRing } from "@/lib/utils"

type T = ReturnType<typeof useI18n>["t"]

/** The one sentence that says how the shift stands. The title bar shows it too while the assistant is closed. */
export function headline(b: Found, t: T): string {
  if (b.sorter) return t(b.sorter.state === "slow" ? "br_h_slow" : "br_h_down", { d: duration(t, Math.max(1, b.sorter.minutes)) })
  if (b.late.length) return t("br_h_late", { n: b.late.length })
  if (b.full.length) return t("br_h_full", { n: b.full.length })
  return t("br_h_calm")
}

export function useBriefing(): Found | null {
  const { data, plan } = useOverview()
  return data && briefing(data, plan)
}

export function Briefing({ id = "agent-alert", className }: { id?: string; className?: string }) {
  const { t, lang } = useI18n()
  const { data } = useOverview()
  const { playing } = useAsOf()
  const { ask, act } = useAgent()
  const { setBoard, setPreview } = useDeskUi()
  const { showChat } = useLayout()
  const b = useBriefing()
  if (!data || !b) return null

  const hub = (x: Trip) => (lang === "th" ? x.hub_th : x.hub_en)
  const calm = isCalm(b)
  const then = (run: () => void) => () => {
    setPreview(null)
    run()
    showChat()
  }
  const worst = b.late[0]
  const askWhy = (x: Trip) =>
    then(() => ask(t("board_q_why", { hub: hub(x), at: hhmm(x.cutoff), state: t(x.on_time === "full" ? "board_q_full" : "board_q_late") })))
  const nextTruck = [...data.trips].sort((a, z) => a.cutoff.localeCompare(z.cutoff))[0]
  const nextIn = data.inbound.find((x) => !x.arrived_at)

  const under = b.sorter
    ? t("br_s_down", { n: b.late.length })
    : b.stage && b.late.length
      ? t(b.stage.have < b.stage.need ? "br_s_stage" : "br_s_stage_full", { stage: t(`stage_${b.stage.name}` as Key), have: b.stage.have, need: b.stage.need })
      : b.full.length && !b.late.length
        ? t("br_s_full")
        : calm
          ? b.stage
            ? t("br_s_calm_stage", { stage: t(`stage_${b.stage.name}` as Key), have: b.stage.have, need: b.stage.need })
            : t("br_s_calm")
          : ""

  return (
    <section id={id} aria-labelledby={`${id}-title`} className={cx("flex flex-col", className)}>
      <div className="flex items-start gap-3">
        <Mascot className="size-11" state={calm ? (playing || b.stage ? "idle" : "sleep") : "alert"} />
        <div className="min-w-0 flex-1">
          <h2 id={`${id}-title`} className="num text-balance text-[17px] font-semibold leading-7 text-ink">
            {headline(b, t)}
          </h2>
          {under && <p className="num text-[13px] leading-5 text-mute">{under}</p>}
        </div>
      </div>

      <ol aria-label={t("br_list")} className="mt-4 flex flex-col divide-y divide-line">
        {b.moves && !b.sorter && (
          <Item
            title={t("br_move", { n: b.moves.moves.reduce((n, m) => n + m.people, 0), to: t(`stage_${b.moves.moves[0].to_role}` as Key) })}
            onHover={(on) => setPreview(on ? b.moves!.moves : null)}
          >
            <p>
              {t("br_move_worth", { until: hhmm(b.moves.until) })}{" "}
              <s className="text-faint decoration-1">{num(b.moves.missed_before)}</s>{" "}
              <strong className="font-semibold text-ink">{t("parcels_n", { n: num(b.moves.missed_after) })}</strong>
            </p>
            <Button className="mt-2.5 w-full" onClick={then(() => act("moves", b.moves ? localInput(b.moves.as_of) : undefined))}>
              {t("al_move")}
            </Button>
          </Item>
        )}
        {worst && (
          <Item title={t(b.late.length > 1 ? "br_worst" : "br_worst_one", { hub: hub(worst), at: hhmm(worst.cutoff) })}>
            <p>
              {t("br_worst_left", { n: num(worst.waiting_sort), all: num(worst.promised) })}
              {!b.sorter && worst.sorted_by && ` ${t("br_worst_late", { d: duration(t, Math.max(1, minutesBetween(worst.cutoff, worst.sorted_by))) })}`}
            </p>
            {b.moves && !b.sorter ? (
              <TextButton onClick={askWhy(worst)}>{t("al_why")}</TextButton>
            ) : (
              <div className="mt-2.5 flex gap-2">
                <Button className="flex-1" onClick={askWhy(worst)}>
                  {t("al_why")}
                </Button>
                <Button className="flex-1" variant="secondary" onClick={then(() => act("moves", b.moves ? localInput(b.moves.as_of) : undefined))}>
                  {t("al_move")}
                </Button>
              </div>
            )}
          </Item>
        )}
        {b.full.length > 0 && (
          <Item title={t("br_full", { n: b.full.length })}>
            <ul>
              {b.full.slice(0, 3).map((x) => (
                <li key={x.trip_id} className="flex justify-between gap-3">
                  <span className="truncate">
                    {hub(x)} {hhmm(x.cutoff)}
                  </span>
                  <span className="shrink-0">{t("br_full_row", { left: num(x.left_behind ?? 0), cap: num(x.capacity ?? 0) })}</span>
                </li>
              ))}
            </ul>
            {b.late.length ? (
              <p className="mt-1 text-faint">{t("br_s_full")}</p>
            ) : (
              <TextButton onClick={askWhy(b.full[0])}>{t("al_why")}</TextButton>
            )}
          </Item>
        )}
        {b.doors && (
          <Item title={t("br_doors", { n: b.doors.trucks })}>
            <p>{t("br_doors_more", { parcels: num(b.doors.parcels), d: duration(t, b.doors.minutes) })}</p>
            <TextButton
              onClick={() => {
                setBoard("in")
                document.getElementById("trips")?.scrollIntoView({ block: "nearest", behavior: "smooth" })
              }}
            >
              {t("br_doors_go")}
            </TextButton>
          </Item>
        )}
        {calm && nextTruck && <Item title={t("br_next_out", { hub: hub(nextTruck), at: hhmm(nextTruck.cutoff) })} />}
        {calm && nextIn && <Item title={t(minutesBetween(nextIn.planned_arrival, data.as_of) > 0 ? "br_next_in_late" : "br_next_in", { at: hhmm(nextIn.planned_arrival), n: num(nextIn.parcel_count) })} />}
      </ol>
    </section>
  )
}

function Item({ title, children, onHover }: { title: string; children?: React.ReactNode; onHover?: (on: boolean) => void }) {
  return (
    <li
      className="py-3.5 text-[13px] leading-5 text-mute"
      onPointerEnter={onHover && (() => onHover(true))}
      onPointerLeave={onHover && (() => onHover(false))}
      onFocus={onHover && (() => onHover(true))}
      onBlur={onHover && (() => onHover(false))}
    >
      <h3 className="num text-sm font-medium leading-[22px] text-ink">{title}</h3>
      <div className="num mt-0.5">{children}</div>
    </li>
  )
}

function TextButton({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cx("group -ml-1.5 mt-1 inline-flex h-8 items-center gap-1 rounded-md px-1.5 text-[13px] font-medium text-ink hover:bg-hover max-lg:h-11", focusRing)}
    >
      {children}
      <ArrowRight className="size-3.5 text-faint transition-transform duration-[120ms] group-hover:translate-x-0.5" aria-hidden="true" />
    </button>
  )
}
