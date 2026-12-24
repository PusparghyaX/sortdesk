"use client"

// What the assistant has found by itself: one sentence on how the shift stands, then the things to decide,
// the one that saves the most first, each with what it is worth and a button. Shown in the assistant until
// a conversation starts, and at the top of the page on a phone.
import { ArrowRight } from "lucide-react"
import { usePathname, useRouter } from "next/navigation"
import { useEffect, useState } from "react"
import { Button } from "@/components/Button"
import { useAgent } from "@/components/AgentChat"
import { CallOff } from "@/components/CallOff"
import { Sent } from "@/components/Decide"
import { MascotFigure } from "@/components/Mascot"
import { behind, span, stake } from "@/components/board/shared"
import { say } from "@/components/shell/InsightBar"
import { api, type ShiftNote, type Trip } from "@/lib/api"
import { useAsOf } from "@/lib/as-of"
import { briefing, isCalm, type Briefing as Found } from "@/lib/briefing"
import { useDeskUi } from "@/lib/desk-ui"
import { hhmm, minutesBetween, num, localInput } from "@/lib/format"
import { duration, useI18n, type Key } from "@/lib/i18n"
import { useLayout } from "@/lib/layout"
import { useMe } from "@/lib/me"
import { saved } from "@/lib/outcome"
import { sortPace } from "@/lib/pace"
import { shiftEnd, shiftStart } from "@/lib/shift"
import { useChoices } from "@/lib/use-choices"
import { useOrdered } from "@/lib/outbox"
import { useOverview } from "@/lib/use-overview"
import { cx, focusRing } from "@/lib/utils"

type T = ReturnType<typeof useI18n>["t"]

/** The one sentence that says how the shift stands. The title bar shows it too while the assistant is closed. */
export function headline(b: Found, t: T): string {
  if (b.sorter) return t(b.sorter.state === "slow" ? "br_h_slow" : "br_h_down", { d: duration(t, Math.max(1, b.sorter.minutes)) })
  if (b.late.length) return t("br_h_late", { n: b.late.length, p: num(b.late.reduce((n, x) => n + stake(x), 0)) })
  if (b.full.length) return t("br_h_full", { n: b.full.length, p: num(b.full.reduce((n, x) => n + stake(x), 0)) })
  if (b.stuck.length) return t("br_h_stuck", { n: b.stuck.length, p: num(b.stuck.reduce((n, x) => n + x.still_here, 0)) })
  if (b.left.length) return t("br_h_left", { n: b.left.length, p: num(b.left.reduce((n, x) => n + x.unsorted, 0)) })
  if (b.moves) return t("br_h_move", { n: num(b.moves.missed_before - b.moves.missed_after) })
  return t(b.alarms.length ? "br_h_watch" : "br_h_calm")
}

export function useBriefing(): Found | null {
  const { data, plan } = useOverview()
  return data && briefing(data, plan)
}

export function Briefing({ id = "agent-alert", className, children }: { id?: string; className?: string; children?: React.ReactNode }) {
  const { t, lang } = useI18n()
  const { data } = useOverview()
  const { playing } = useAsOf()
  const { ask, act, order, ordered } = useAgent()
  const { setBoard, setPreview } = useDeskUi()
  const { showChat } = useLayout()
  const router = useRouter()
  const onDesk = usePathname() === "/"
  const b = useBriefing()
  // a truck that has its order is no longer the next thing to decide
  const worst = b?.late.find((x) => !ordered.has(x.trip_id))
  const choices = useChoices(worst?.trip_id, data?.as_of ?? "")
  // no button for a handful of parcels; and with the sorter stopped, only a truck about to cut off needs an order
  const soon = worst && data && minutesBetween(data.as_of, worst.cutoff) <= ORDER_WITHIN
  const best = b?.sorter?.state === "down" ? (soon ? choices?.[0] : undefined) : choices?.find((x) => x.before - x.after >= WORTH)
  if (!data || !b) return null

  const hub = (x: Trip) => (lang === "th" ? x.hub_th : x.hub_en)
  const calm = isCalm(b)
  const down = b.sorter?.state === "down"
  // with nothing worse to say the sentence is that something needs watching, so the list has to say what
  const watch = headline(b, t) === t("br_h_watch") ? b.alarms.slice(0, 2) : []
  const then = (run: () => void) => () => {
    setPreview(null)
    run()
    showChat()
  }
  const full = b.full.filter((x) => !ordered.has(x.trip_id))
  const askWhy = (x: Trip) =>
    then(() => ask(t("board_q_why", { hub: hub(x), at: hhmm(x.cutoff), state: t(x.on_time === "full" ? "board_q_full" : "board_q_late") })))
  // what gets the most parcels away comes first
  const lost = (list: Trip[]) => list.reduce((n, x) => n + stake(x), 0)
  const todo: { worth: number; item: (lead: boolean) => React.ReactNode }[] = []
  if (b.moves && !b.sorter) {
    const plan = b.moves
    todo.push({
      worth: plan.missed_before - plan.missed_after,
      item: (lead) => (
        <Item
          key="move"
          lead={lead}
          title={t("br_move", { n: plan.moves.reduce((n, m) => n + m.people, 0), to: t(`stage_${plan.moves[0].to_role}` as Key) })}
          onHover={(on) => setPreview(on ? plan.moves : null)}
        >
          <p>
            {t("br_move_worth", { until: hhmm(plan.until) })}{" "}
            <strong className="font-semibold text-ink">{t("parcels_n", { n: num(plan.missed_before - plan.missed_after) })}</strong>
          </p>
          <Button className="mt-2.5 w-full" variant={lead ? "primary" : "secondary"} onClick={then(() => act("moves", localInput(plan.as_of)))}>
            {t("al_move")}
          </Button>
        </Item>
      ),
    })
  }
  if (down)
    todo.push({
      worth: Infinity,
      item: (lead) => (
        <Item key="stopped" lead={lead} title={t("br_ready")}>
          <p>{t("br_ready_more")}</p>
        </Item>
      ),
    })
  if (worst)
    todo.push({
      worth: down ? 0 : stake(worst),
      item: (lead) => (
        <Item key="worst" lead={lead} title={t(down ? "br_worst_waiting" : "br_worst", { hub: hub(worst), at: hhmm(worst.cutoff) })}>
          <p>
            {t(down ? "br_worst_wait" : "br_worst_left", { n: num(stake(worst)), all: num(worst.promised) })}
            {!down && worst.sorted_by && ` ${t("br_worst_late", { d: span(t, Math.max(1, behind(worst))) })}`}
          </p>
          <div className="mt-2.5 flex gap-2">
            {best && (
              <Button className="flex-1" variant={lead ? "primary" : "secondary"} onClick={then(() => order(best.kind, worst))}>
                {t(`od_${best.kind}`)}
              </Button>
            )}
            <Button className="flex-1" variant="secondary" onClick={askWhy(worst)}>
              {t("al_why")}
            </Button>
          </div>
        </Item>
      ),
    })
  if (full.length)
    todo.push({
      worth: lost(full),
      item: (lead) => (
        <Item key="full" lead={lead} title={t("br_full", { n: full.length })}>
          <ul className="flex flex-col">
            {full.slice(0, 3).map((x) => (
              <li key={x.trip_id} className="flex items-center justify-between gap-3">
                <span className="min-w-0">
                  <span className="text-ink">
                    {hub(x)} {hhmm(x.cutoff)}
                  </span>
                  <span className="block text-xs text-faint">{t("br_full_row", { left: num(stake(x)), cap: num(x.capacity ?? 0) })}</span>
                </span>
                <TextButton onClick={then(() => order("extra", x))}>{t("od_extra")}</TextButton>
              </li>
            ))}
          </ul>
        </Item>
      ),
    })
  todo.sort((x, y) => y.worth - x.worth)
  const nextTruck = [...data.trips].sort((a, z) => a.cutoff.localeCompare(z.cutoff))[0]
  const nextIn = data.inbound.find((x) => !x.arrived_at)

  const under = down
    ? b.late.length ? t("br_s_down", { n: b.late.length }) : ""
    : b.sorter
      ? [t("br_s_slow", { r: num(Math.round(sortPace(data.board).perMin)) }), b.late.length ? t("br_s_slow_late", { n: b.late.length }) : ""].filter(Boolean).join(" ")
    : b.stage && b.late.length
      ? t(b.stage.have < b.stage.need ? "br_s_stage" : "br_s_stage_full", { stage: t(`stage_${b.stage.name}` as Key), have: b.stage.have, need: b.stage.need })
      : b.full.length && !b.late.length
        ? t("br_s_full")
        : !watch.length && !b.late.length && !b.full.length && !b.left.length && !b.stuck.length && !b.moves
          ? b.stage
            ? t("br_s_calm_stage", { stage: t(`stage_${b.stage.name}` as Key), have: b.stage.have, need: b.stage.need })
            : t("br_s_calm")
          : ""

  return (
    <section id={id} aria-labelledby={`${id}-title`} className={cx("flex flex-col", className)}>
      <div className="flex items-center gap-4 pt-5">
        <MascotFigure state={b.sorter?.state === "down" ? "stopped" : !calm ? "alert" : playing || b.stage ? "idle" : "sleep"} />
        <div className="min-w-0 flex-1">
          <h2 id={`${id}-title`} className="num text-balance text-[17px] font-semibold leading-7 text-ink">
            {headline(b, t)}
          </h2>
          {under && <p className="num text-[13px] leading-5 text-mute">{under}</p>}
        </div>
      </div>

      <FromLastShift />
      <ol aria-label={t("br_list")} className="mt-4 flex flex-col">
        {todo.map((x, i) => x.item(i === 0))}
        {watch.map((x) => {
          const [title, more] = say(x, t, lang)
          return (
            <Item key={x.kind} title={title}>
              <p>{more}</p>
            </Item>
          )
        })}
        {b.stuck.slice(0, FEW_ROWS).map((x) => (
          <Item key={`stuck${x.trip_id}`} title={t("br_stuck", { hub: lang === "th" ? x.destination : x.destination_en, at: hhmm(x.planned_departure) })}>
            <p>{t("br_stuck_more", { n: num(x.still_here) })}</p>
          </Item>
        ))}
        {b.doors && (
          <Item title={t("br_doors", { n: b.doors.trucks })}>
            <p>{t("br_doors_more", { parcels: num(b.doors.parcels), d: duration(t, b.doors.minutes) })}</p>
            <TextButton
              onClick={() => {
                setBoard("in")
                if (!onDesk) router.push("/")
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
      {children}
      <Ordered />
    </section>
  )
}

/** What the lead before wrote, until somebody on this shift says it is read. */
function FromLastShift() {
  const { t } = useI18n()
  const { asOf } = useAsOf()
  const { me } = useMe()
  const end = me?.required && asOf ? shiftStart(shiftEnd(asOf)) : ""
  const [note, setNote] = useState<ShiftNote | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (!end) return
    let current = true
    const look = () => api.note(end).then((n) => current && setNote(n), () => {})
    void look()
    // the lead before may still be writing when this shift begins
    const timer = setInterval(look, 60_000)
    return () => {
      current = false
      clearInterval(timer)
    }
  }, [end])
  if (!end || !note?.note.trim() || note.read_by || note.written_by === me?.user?.name || localInput(note.shift_end) !== end) return null
  const done = () => {
    setBusy(true)
    api.readNote(end, note.written_at).then(setNote, () => {}).finally(() => setBusy(false))
  }
  return (
    <section id="from-last-shift" className="mt-4 rounded-xl bg-raise px-3.5 py-3 text-[13px] leading-5">
      <h3 className="text-sm font-medium leading-[22px] text-ink">{t("br_note", { name: note.written_by })}</h3>
      <p className="mt-0.5 max-h-40 overflow-y-auto whitespace-pre-wrap break-words text-mute">{note.note.trim()}</p>
      <Button variant="secondary" className="mt-2.5" disabled={busy} onClick={done}>
        {t("br_note_ok")}
      </Button>
    </section>
  )
}

const FEW_ROWS = 3
/** minutes before its cut-off when a truck still waiting for a stopped sorter has to be decided on */
const ORDER_WITHIN = 45
/** parcels an order has to save to be put forward */
const WORTH = 10

/** What has been confirmed this shift and whether it has gone out, the newest first. */
function Ordered() {
  const { t } = useI18n()
  const rows = [...useOrdered()].reverse()
  const { data } = useOverview()
  const got = data ? saved(data) : 0
  const [all, setAll] = useState(false)
  if (!rows.length && !got) return null
  return (
    <section id="ordered" className="border-t border-line pt-3.5">
      <h3 className="text-sm font-medium leading-[22px] text-ink">{t("sent_title")}</h3>
      {got > 0 && (
        <p id="orders-effect" className="num text-[13px] leading-5 text-mute">
          {t("out_saved")} <strong className="font-semibold text-ink">{t("parcels_n", { n: num(got) })}</strong>
        </p>
      )}
      <ul className="mt-1.5 flex flex-col gap-2">
        {rows.slice(0, all ? undefined : FEW_ROWS).map((r) => (
          <li key={r.id}>
            <Sent line={r} />
            <CallOff line={r} className="px-3.5" />
          </li>
        ))}
      </ul>
      {!all && rows.length > FEW_ROWS && <TextButton onClick={() => setAll(true)}>{t("sent_more", { n: rows.length })}</TextButton>}
    </section>
  )
}

function Item({ title, children, onHover, lead }: { title: string; /** the one to do first stands out from the rest */ lead?: boolean; children?: React.ReactNode; onHover?: (on: boolean) => void }) {
  const { t } = useI18n()
  return (
    <li
      className={cx(lead ? "mb-1 rounded-2xl bg-raise p-4" : "border-line py-3.5 [&:not(:first-child)]:border-t [&:nth-child(2)]:!border-t-0", "text-[13px] leading-5 text-mute")}
      onPointerEnter={onHover && (() => onHover(true))}
      onPointerLeave={onHover && (() => onHover(false))}
      onFocus={onHover && (() => onHover(true))}
      onBlur={onHover && (() => onHover(false))}
    >
      {lead && <p className="mb-1 text-xs font-medium leading-[18px] text-[var(--acc-ink)]">{t("br_first")}</p>}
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
