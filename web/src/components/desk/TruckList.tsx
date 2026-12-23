"use client"

// The trucks, one line each, in two lists the header switches between.
// Leaving: the next trucks by cut-off time. When it cuts off and how long is left, where it goes,
// how many of its parcels still wait to be sorted, and the desk's estimate from the API: when they will be
// sorted if the line keeps its current pace, or that the truck is full and how many will not fit. The
// header says how many trucks will leave parcels behind, or else whether any left late.
// Arriving: trucks at a dock with parcels still on board, then those due in the next two hours.
// When it arrived or is due, where from and which door, how much is off it, and its state: being
// unloaded, waiting for a door crew, due, or overdue.
import { useState } from "react"
import type { Board, InboundTruck, LateTruck, OnTime, Trip } from "@/lib/api"
import { hhmm, minutesBetween, num } from "@/lib/format"
import { useI18n, type Lang } from "@/lib/i18n"
import { sortPace } from "@/lib/pace"
import { cx, focusRing } from "@/lib/utils"

type Tone = "red" | "amber" | "plain" | "faint"
const DOT: Record<Tone, string> = { red: "var(--red)", amber: "var(--acc)", plain: "var(--mute)", faint: "var(--faint)" }
const TONE: Record<OnTime, Tone> = { late: "red", stopped: "red", full: "red", tight: "amber", short: "amber", ok: "plain", done: "faint" }
/** a truck waiting this long at a door for its unload to start is worth a look, twice this is a problem */
const DOOR_WAIT = 20
const ink = (x: Tone) => (x === "red" ? "text-[var(--red)]" : x === "amber" ? "text-[var(--acc-ink)]" : x === "faint" ? "text-faint" : "text-ink")

export function TruckList({
  trips,
  inbound,
  late,
  board,
  asOf,
  className,
}: {
  trips: Trip[]
  inbound: InboundTruck[]
  late: LateTruck[]
  board: Board
  asOf: string
  className?: string
}) {
  const { t, lang } = useI18n()
  const [list, setList] = useState<"out" | "in">("out")
  const seg = "h-7 px-2.5 text-[13px] text-mute transition-colors hover:text-ink aria-pressed:bg-grid aria-pressed:font-medium aria-pressed:text-ink"
  const waitingAtDoor = inbound.filter((x) => x.arrived_at && !x.unload_start).length
  const missing = trips.filter((x) => x.on_time === "late" || x.on_time === "stopped").length
  const full = trips.filter((x) => x.on_time === "full").length
  const trouble = [missing && t("ot_missing", { n: missing }), full && t("ot_full_n", { n: full })].filter(Boolean).join(" · ")

  return (
    <section id="trips" className={cx("trucks flex min-h-0 flex-col rounded-xl border border-line bg-raise p-4", className)}>
      <header className="flex flex-wrap items-center gap-x-2 gap-y-2">
        <h2 className="sr-only">{t(list === "out" ? "trucks_next" : "trucks_in")}</h2>
        <div
          role="group"
          aria-label={t("trucks_pick")}
          className="flex overflow-hidden rounded-lg border border-line [&>button+button]:border-l [&>button+button]:border-line"
        >
          <button type="button" className={seg} aria-pressed={list === "out"} onClick={() => setList("out")}>
            {t("trucks_tab_out")}
          </button>
          <button type="button" className={seg} aria-pressed={list === "in"} onClick={() => setList("in")}>
            {t("trucks_tab_in")}
          </button>
        </div>
        {list === "out" ? (
          <Badge on={!!trouble || late.length > 0} title={late.map((x) => lateRow(t, lang, x)).join("\n")}>
            {trouble || (late.length ? t("late_some", { n: late.length }) : t("ot_all_ok"))}
          </Badge>
        ) : (
          <Badge on={waitingAtDoor > 0}>{waitingAtDoor ? t("in_waiting_some", { n: waitingAtDoor }) : t("in_waiting_none")}</Badge>
        )}
      </header>
      {list === "out" ? <Leaving trips={trips} late={late} board={board} asOf={asOf} /> : <Arriving trucks={inbound} asOf={asOf} />}
    </section>
  )
}

function Badge({ on, title, children }: { on: boolean; title?: string; children: React.ReactNode }) {
  return (
    <span
      className={cx("late-badge ml-auto inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs", on ? "bg-[var(--band)] text-[var(--red)]" : "text-faint")}
      title={title || undefined}
    >
      <span aria-hidden="true" className="size-1.5 rounded-full" style={{ background: on ? "var(--red)" : "var(--faint)" }} />
      {children}
    </span>
  )
}

/** One line of either list: a time over a note, a name over details, a bar, its percent, a state. */
function Row(p: {
  time: string
  timeTone: Tone
  note: string
  noteTone: Tone
  name: string
  more: React.ReactNode
  share: number
  barLabel: string
  tone: Tone
  state: string
  sub?: string
  title?: string
}) {
  const pct = Math.round(p.share * 100)
  return (
    <li className="truck-row max-h-14 flex-1 border-t border-line py-[3px] text-[13px] first:border-t-0 max-lg:py-1.5" title={p.title}>
      <span className="flex flex-col leading-tight">
        <span className={cx("num font-medium", ink(p.timeTone))}>{p.time}</span>
        <span className={cx("num whitespace-nowrap text-[11px]", ink(p.noteTone))}>{p.note}</span>
      </span>
      <span className="flex min-w-0 flex-col leading-tight">
        <span className="truncate text-ink">{p.name}</span>
        <span className="truck-more num truncate text-[11px] text-faint">{p.more}</span>
      </span>
      <span
        className="truck-bar block h-1.5 overflow-hidden rounded-full"
        // the part still missing carries the state's colour, so a nearly full bar doesn't read as all red
        style={{ background: p.tone === "red" || p.tone === "amber" ? DOT[p.tone] : "var(--grid)" }}
        role="meter"
        aria-label={p.barLabel}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct}
      >
        <span className="block h-full rounded-full" style={{ width: `${Math.min(100, pct)}%`, background: "var(--faint)" }} />
      </span>
      <span className="truck-pct num text-right text-mute">{pct}%</span>
      <span className="truck-state inline-flex items-center justify-end gap-1.5 text-xs">
        <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full" style={{ background: DOT[p.tone] }} />
        <span className="flex flex-col items-end leading-tight">
          <span className={p.tone === "red" || p.tone === "amber" ? ink(p.tone) : "text-mute"}>{p.state}</span>
          {p.sub && <span className="num text-[11px] text-faint">{p.sub}</span>}
        </span>
      </span>
    </li>
  )
}

/** A length of time in words: minutes up to an hour, then hours and minutes. */
export const duration = (t: ReturnType<typeof useI18n>["t"], n: number) =>
  n < 60 ? t("dur_m", { m: n }) : n % 60 === 0 ? t("hours", { n: n / 60 }) : t("dur_h", { h: Math.floor(n / 60), m: n % 60 })

const left = (t: ReturnType<typeof useI18n>["t"], n: number) =>
  t("truck_left", { d: duration(t, n) })

const lateRow = (t: ReturnType<typeof useI18n>["t"], lang: Lang, x: LateTruck) =>
  t("late_row", { hub: lang === "th" ? x.destination : x.destination_en, n: x.late_minutes })

function Leaving({
  trips,
  late,
  board,
  asOf,
}: {
  trips: Trip[]
  late: LateTruck[]
  board: Board
  asOf: string
}) {
  const { t, lang } = useI18n()
  const pace = sortPace(board)
  const rows = [...trips].sort((a, b) => a.cutoff.localeCompare(b.cutoff))
  const label: Record<OnTime, string> = {
    late: t("ot_late"),
    tight: t("ot_tight"),
    ok: t("ot_ok"),
    done: t("ot_done"),
    short: t("ot_short"),
    stopped: t("ot_stopped"),
    full: t("ot_full"),
  }

  return (
    <>
      {late.length > 0 && (
        <ul className="mt-2 flex flex-col gap-1 text-xs text-[var(--red)]">
          {late.slice(0, 3).map((x) => (
            <li key={x.trip_id}>{lateRow(t, lang, x)}</li>
          ))}
        </ul>
      )}
      {rows.length === 0 ? (
        <p className="py-6 text-[13px] text-mute">{t("no_truck")}</p>
      ) : (
        <>
          <ul tabIndex={0} aria-label={t("trucks_next")} className={cx("fade-end mt-2 flex min-h-0 flex-1 flex-col overflow-y-auto rounded max-lg:max-h-[27rem]", focusRing)}>
            {rows.map((x) => {
              const isFull = x.on_time === "full"
              const tone = TONE[x.on_time]
              const hub = lang === "th" ? x.hub_th : x.hub_en
              const mins = minutesBetween(asOf, x.cutoff)
              return (
                <Row
                  key={x.trip_id}
                  time={hhmm(x.cutoff)}
                  timeTone="plain"
                  note={mins < 0 ? t("truck_past", { n: -mins }) : left(t, mins)}
                  noteTone={mins <= 15 && tone !== "faint" ? "amber" : "faint"}
                  name={hub}
                  more={
                    <>
                      {t("truck_waiting", { n: num(x.waiting_sort), all: num(x.promised) })}
                      {x.not_arrived > 0 && <> · {t("truck_not_arrived", { n: num(x.not_arrived) })}</>}
                    </>
                  }
                  share={x.promised ? x.sorted / x.promised : 0}
                  barLabel={hub}
                  tone={tone}
                  state={label[x.on_time]}
                  sub={isFull ? t("ot_left", { n: num(x.left_behind ?? 0) }) : x.sorted_by ? t("ot_finish", { at: hhmm(x.sorted_by) }) : undefined}
                  title={
                    isFull
                      ? t("ot_full_how", { cap: num(x.capacity ?? 0), n: num(x.left_behind ?? 0) })
                      : x.sorted_by && tone === "red"
                        ? t("ot_behind", { d: duration(t, minutesBetween(x.cutoff, x.sorted_by)) })
                        : undefined
                  }
                />
              )
            })}
          </ul>
          <p className="mt-1 shrink-0 truncate text-[11px] text-faint" title={t("pace_how")}>
            {pace.down ? t("pace_down") : t("pace_note", { n: num(Math.round(pace.perMin)) })}
          </p>
        </>
      )}
    </>
  )
}

function Arriving({ trucks, asOf }: { trucks: InboundTruck[]; asOf: string }) {
  const { t } = useI18n()
  if (!trucks.length) return <p className="py-6 text-[13px] text-mute">{t("in_none")}</p>
  const door = (d: string | null) => (d ? t("in_door", { n: Number(d.replace(/\D/g, "")) || d }) : "")

  return (
    <ul tabIndex={0} aria-label={t("trucks_in")} className={cx("fade-end mt-2 flex min-h-0 flex-1 flex-col overflow-y-auto rounded", focusRing)}>
      {trucks.map((x) => {
        let tone: Tone
        let state: string
        let time: string
        let note: string
        let noteTone: Tone = "faint"
        if (x.arrived_at && x.unload_start) {
          tone = "plain"
          state = t("in_unloading")
          time = hhmm(x.arrived_at)
          note = t("in_since", { at: hhmm(x.unload_start) })
        } else if (x.arrived_at) {
          const wait = minutesBetween(x.arrived_at, asOf)
          tone = wait >= DOOR_WAIT * 2 ? "red" : wait >= DOOR_WAIT ? "amber" : "plain"
          state = t("in_waiting", { n: wait })
          time = hhmm(x.arrived_at)
          note = t("in_arrived")
        } else {
          const due = minutesBetween(asOf, x.planned_arrival)
          tone = due < -15 ? "red" : due < 0 ? "amber" : "faint"
          state = due < 0 ? t("in_overdue", { n: -due }) : t("in_due")
          time = hhmm(x.planned_arrival)
          note = due < 0 ? t("in_planned") : left(t, due)
          noteTone = due < 0 ? tone : "faint"
        }
        const from = t("in_from", { o: x.origin_code })
        return (
          <Row
            key={x.trip_id}
            time={time}
            timeTone={x.arrived_at ? "plain" : "faint"}
            note={note}
            noteTone={noteTone}
            name={from}
            more={[door(x.dock), x.arrived_at ? t("in_left_on", { n: num(x.parcel_count - x.unloaded) }) : t("in_count", { n: num(x.parcel_count) })]
              .filter(Boolean)
              .join(" · ")}
            share={x.parcel_count ? x.unloaded / x.parcel_count : 0}
            barLabel={from}
            tone={tone}
            state={state}
          />
        )
      })}
    </ul>
  )
}
