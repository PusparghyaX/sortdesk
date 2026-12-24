"use client"

// What a truck's row opens to: where it stands, in words first, then the count, then why.
import { useCallback, useContext, useEffect, useState } from "react"
import { useAgent } from "@/components/AgentChat"
import { CallOff } from "@/components/CallOff"
import { api, type InboundTruck, type LoadingTruck, type OnTime, type Trip } from "@/lib/api"
import { hhmm, minutesBetween, num } from "@/lib/format"
import { useI18n, type Key } from "@/lib/i18n"
import { useLayout } from "@/lib/layout"
import { useOrdered } from "@/lib/outbox"
import { useChoices } from "@/lib/use-choices"
import { cx, focusRing } from "@/lib/utils"
import { behind, CloseDetail, duration, hubOf, Mark, shapeOf, span, stake, STATE_WORD, timeLeft, type Shape } from "./shared"

/** A button that closes the detail it stands in. */
function Close({ onClick, ...rest }: { onClick: () => void } & Omit<React.ComponentPropsWithoutRef<"button">, "onClick">) {
  const close = useContext(CloseDetail)
  return (
    <button
      type="button"
      onClick={() => {
        onClick()
        close()
      }}
      {...rest}
    />
  )
}

type Fact = { label: string; value: number; fill?: string; strong?: boolean }

function Sheet(p: {
  title: string
  when: string
  state: string
  shape: Shape | null
  bad?: boolean
  say: React.ReactNode
  facts: Fact[]
  /** the whole length of the bar, in parcels */
  of: number
  /** a mark on the bar where the truck is full */
  notch?: number
  children?: React.ReactNode
}) {
  return (
    <div className="flex flex-col">
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="min-w-0 text-[16px] font-semibold leading-6 text-ink">{p.title}</h3>
        <span className={cx("flex shrink-0 items-center gap-1 text-[13px] font-medium leading-6", p.bad ? "text-crit" : "text-mute")}>
          {p.shape && <Mark shape={p.shape} />}
          {p.state}
        </span>
      </div>
      <p className="num text-[12px] leading-[18px] text-mute">{p.when}</p>
      <p className="num mt-3 text-[14px] leading-[22px] text-ink [text-wrap:pretty]">{p.say}</p>
      <div aria-hidden="true" className="relative mt-3">
        <div className="flex h-1.5 gap-0.5 overflow-hidden rounded-full bg-grid">
          {p.facts.map((f) => f.fill && f.value > 0 && <span key={f.label} className="h-full min-w-[3px] rounded-[1px]" style={{ width: `${(f.value / p.of) * 100}%`, background: f.fill }} />)}
        </div>
        {p.notch !== undefined && p.notch < p.of && <span className="absolute -inset-y-1 w-0.5 rounded-full bg-ink" style={{ left: `${(p.notch / p.of) * 100}%` }} />}
      </div>
      <dl className="mt-2.5 grid grid-cols-[auto_1fr_auto] items-center gap-x-2 gap-y-1 text-[13px] leading-5">
        {p.facts.map((f) => (
          <div key={f.label} className="contents">
            <span aria-hidden="true" className="size-1.5 rounded-full" style={{ background: f.fill, visibility: f.fill ? undefined : "hidden" }} />
            <dt className="text-mute">{f.label}</dt>
            <dd className={cx("num text-right", f.strong ? "font-semibold text-ink" : "text-ink")}>{num(f.value)}</dd>
          </div>
        ))}
      </dl>
      {p.children}
    </div>
  )
}

function Causes({ tripId, asOf }: { tripId: number; asOf: string }) {
  const { t, lang } = useI18n()
  const [got, setGot] = useState<string[] | "wait" | "error">("wait")
  const [round, setRound] = useState(0)
  useEffect(() => {
    let live = true
    api
      .causes(tripId, asOf, lang)
      .then((r) => live && setGot(r.causes))
      .catch(() => live && setGot("error"))
    return () => {
      live = false
    }
  }, [tripId, asOf, lang, round])
  const retry = useCallback(() => {
    setGot("wait")
    setRound((n) => n + 1)
  }, [])

  return (
    <div className="mt-4" aria-busy={got === "wait"}>
      <h4 className="text-[12px] leading-[18px] text-mute">{t("board_why")}</h4>
      {got === "wait" ? (
        <div role="status" className="mt-1.5 flex flex-col gap-2 py-1">
          <span className="sr-only">{t("board_why_loading")}</span>
          <span className="h-2.5 w-11/12 rounded-full bg-grid" />
          <span className="h-2.5 w-2/3 rounded-full bg-grid" />
        </div>
      ) : got === "error" ? (
        <p className="mt-0.5 flex items-center justify-between gap-2 text-[13px] leading-5 text-mute">
          {t("board_why_error")}
          <button type="button" onClick={retry} className={cx("h-[28px] rounded-md px-2 font-medium text-ink hover:bg-hover", focusRing)}>
            {t("board_retry")}
          </button>
        </p>
      ) : got.length === 0 ? (
        <p className="mt-0.5 text-[13px] leading-5 text-mute">{t("no_cause")}</p>
      ) : (
        <ul className="mt-0.5 flex flex-col gap-1 text-[13px] leading-5 text-ink">
          {got.map((c) => (
            <li key={c} className="num relative pl-3 before:absolute before:left-0 before:top-[9px] before:size-1 before:rounded-full before:bg-faint">
              {c}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/** What the lead can order for the truck, each with what stays behind after it. The first helps most. */
function Orders({ trip, asOf }: { trip: Trip; asOf: string }) {
  const { t } = useI18n()
  const { order, ordered } = useAgent()
  const given = ordered.get(trip.trip_id)
  const lines = useOrdered().filter((x) => !x.cancelled && x.order?.trip_id === trip.trip_id && given?.includes(x.order.kind))
  // a hold given again for longer takes the place of the one before
  const stand = lines.filter((x, i) => !lines.slice(i + 1).some((y) => y.order?.kind === x.order?.kind))
  const { showChat } = useLayout()
  const all = useChoices(trip.trip_id, asOf)
  // what was ordered is not offered again, and an extra truck leaves nothing to order
  const got = given?.includes("extra") ? [] : all && all.filter((c) => !given?.includes(c.kind))
  return (
    <div id="truck-orders" className="mt-4" aria-busy={!got}>
      {stand.length > 0 && (
        <ul className="mb-3 flex flex-col gap-1.5">
          {stand.map((x) => (
            <li key={x.id} className="num text-[13px] leading-5 text-ink">
              {t("od_given_at", { at: hhmm(x.at), what: `${t(`od_${x.order!.kind}`)}${x.order!.kind === "hold" ? ` ${t("od_min", { n: x.order!.minutes })}` : ""}` })}
              <CallOff line={x} />
            </li>
          ))}
        </ul>
      )}
      {(!given || (got && got.length > 0)) && <h4 className="text-[12px] leading-[18px] text-mute">{t(given ? "od_more" : "od_title")}</h4>}
      {!got ? (
        <div aria-hidden="true" className="mt-1.5 flex flex-col gap-1.5">
          {[0, 1, 2].map((i) => (
            <span key={i} className="h-9 rounded-[10px] bg-grid" />
          ))}
        </div>
      ) : got.length === 0 ? (
        !given && <p className="mt-0.5 text-[13px] leading-5 text-mute">{t("od_none")}</p>
      ) : (
        <ul className="mt-1.5 flex flex-col gap-1.5">
          {got.map((c, i) => (
            <li key={c.kind}>
              <Close
                onClick={() => {
                  order(c.kind, trip, c.minutes || undefined)
                  showChat()
                }}
                className={cx(
                  "num flex h-9 w-full items-center justify-between gap-3 rounded-[10px] px-3 text-[13px] font-medium transition-opacity duration-[120ms] hover:opacity-80 max-md:h-11",
                  i === 0 && !given ? "bg-[var(--acc-bg)] text-[var(--acc-ink)]" : "bg-grid text-ink",
                  focusRing,
                )}
              >
                <span>
                  {t(`od_${c.kind}`)}
                  {c.kind === "hold" && ` ${t("od_min", { n: c.minutes })}`}
                </span>
                <span className={cx("font-normal", (i > 0 || given) && "text-mute")}>{!c.known ? t("od_unknown_short") : c.after ? t("od_left", { n: num(c.after) }) : t("od_left_none")}</span>
              </Close>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

const ASK_STATE: Partial<Record<OnTime, Key>> = { late: "board_q_late", full: "board_q_full", tight: "board_q_tight", short: "board_q_short" }

export function TripDetail({ trip: x, asOf, onAsk }: { trip: Trip; asOf: string; onAsk: (question: string) => void }) {
  const { t, lang } = useI18n()
  const hub = hubOf(x, lang)
  const at = hhmm(x.cutoff)
  const state = ASK_STATE[x.on_time]
  const over = x.on_time === "full" ? (x.left_behind ?? 0) : 0
  const miss = x.on_time === "late" ? Math.min(x.waiting_sort, stake(x)) : 0
  const bad = x.on_time === "late" || x.on_time === "full"

  const out = x.outcome
  let say: string
  if (out) say = out.after === null ? t("out_unknown") : t("out_say", { before: num(out.before ?? x.waiting_sort), after: num(out.after) })
  else if (x.on_time === "full") say = t("board_full_say")
  else if (x.on_time === "stopped") say = t("board_cant_tell")
  else if (x.sorted_by) {
    const d = behind(x)
    const gap = d === 0 ? t("board_on_dot") : d > 0 ? t("board_behind", { d: span(t, d) }) : t("board_ahead", { d: span(t, -d) })
    say = `${t("board_done_by", { at: hhmm(x.sorted_by) })}${lang === "en" ? "," : ""} ${gap}`
  } else say = t(x.on_time === "done" ? "board_all_in" : x.not_arrived > 0 ? "board_wait_parcels" : "board_all_in")

  const facts: Fact[] = [
    { label: t("board_f_sorted"), value: x.sorted, fill: "var(--faint)" },
    ...(miss > 0 ? [{ label: t("board_f_miss"), value: miss, fill: "var(--red)", strong: true }] : []),
    { label: t(miss > 0 ? "board_f_wait_ok" : "board_f_wait"), value: x.waiting_sort - miss, fill: "var(--ink)" },
  ]
  if (x.not_arrived > 0) facts.push({ label: t("board_f_away"), value: x.not_arrived, fill: "var(--past)" })
  if (x.capacity) facts.push({ label: t("board_f_cap"), value: x.capacity })
  if (over > 0) facts.push({ label: t("board_f_over"), value: over, strong: true })

  return (
    <Sheet
      title={hub}
      when={`${t("board_cutoff", { at })} · ${timeLeft(t, minutesBetween(asOf, x.cutoff))}`}
      state={t(STATE_WORD[x.on_time])}
      shape={shapeOf(x.on_time)}
      bad={bad}
      say={say}
      facts={facts}
      of={Math.max(1, x.sorted + x.waiting_sort + x.not_arrived)}
      notch={x.on_time === "full" ? x.capacity : undefined}
    >
      {x.on_time !== "ok" && x.on_time !== "done" && <Causes tripId={x.trip_id} asOf={asOf} />}
      {(stake(x) > 0 || out) && <Orders trip={x} asOf={asOf} />}
      <Close
        onClick={() => onAsk(state ? t("board_q_why", { hub, at, state: t(state) }) : t("board_q_will", { hub, at }))}
        className={cx("-mx-1.5 mt-3 h-8 self-start rounded-md px-1.5 text-[13px] font-medium text-mute transition-colors duration-[120ms] hover:bg-hover hover:text-ink max-md:h-[44px]", focusRing)}
      >
        {t("board_ask")}
      </Close>
    </Sheet>
  )
}

export function LoadingDetail({ truck: x, asOf }: { truck: LoadingTruck; asOf: string }) {
  const { t, lang } = useI18n()
  return (
    <Sheet
      title={hubOf(x, lang)}
      when={`${t("board_leaves", { at: hhmm(x.planned_departure) })} · ${timeLeft(t, minutesBetween(asOf, x.planned_departure))} · ${t("board_cutoff", { at: hhmm(x.cutoff) })}`}
      state={t("board_loading")}
      shape={null}
      say={x.unsorted ? t("board_load_miss", { n: num(x.unsorted) }) : t("board_load_ok")}
      facts={[
        { label: t("board_f_sorted"), value: x.promised - x.unsorted, fill: "var(--faint)" },
        { label: t("board_f_missed"), value: x.unsorted, fill: "var(--ink)", strong: x.unsorted > 0 },
        ...(x.capacity ? [{ label: t("board_f_cap"), value: x.capacity }] : []),
      ]}
      of={Math.max(1, x.promised)}
    />
  )
}

export function InboundDetail({ truck: x, asOf, door }: { truck: InboundTruck; asOf: string; door: string }) {
  const { t } = useI18n()
  const pct = Math.round((x.unloaded / Math.max(1, x.parcel_count)) * 100)
  const due = minutesBetween(asOf, x.planned_arrival)
  const when = [door, t("board_in_plan", { at: hhmm(x.planned_arrival) }), x.arrived_at && t("board_in_here", { at: hhmm(x.arrived_at) })].filter(Boolean).join(" · ")
  const say = x.unload_start
    ? `${t("board_in_start", { at: hhmm(x.unload_start) })} · ${t("board_off", { p: pct })}`
    : x.arrived_at
      ? t("board_in_say_wait", { d: span(t, minutesBetween(x.arrived_at, asOf)) })
      : due < 0
        ? t("board_in_say_late", { d: duration(t, -due) })
        : t("board_in_say_due", { d: duration(t, due) })
  return (
    <Sheet
      title={t("in_from", { o: x.origin_code })}
      when={when}
      state={t(x.unload_start ? "in_unloading" : x.arrived_at ? "in_arrived" : "in_due")}
      shape={null}
      say={say}
      facts={[
        { label: t("board_f_off"), value: x.unloaded, fill: "var(--faint)" },
        { label: t("board_f_on"), value: x.parcel_count - x.unloaded },
        { label: t("board_f_total"), value: x.parcel_count },
      ]}
      of={Math.max(1, x.parcel_count)}
    />
  )
}
