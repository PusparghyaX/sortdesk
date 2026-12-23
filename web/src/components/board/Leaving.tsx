"use client"

import type { LoadingTruck, Overview, Trip } from "@/lib/api"
import { hhmm, minutesBetween, num } from "@/lib/format"
import { useI18n, type Lang } from "@/lib/i18n"
import { truckKey } from "@/lib/truck"
import { cx, focusRing } from "@/lib/utils"
import { Columns, type Group } from "./Columns"
import { LoadingDetail, TripDetail } from "./Detail"
import { Folds, type Fold } from "./Phone"
import { hubOf, Mark, shapeOf, stake, STATE_WORD, timeLeft, trucks, weigh, type RowData, type Shape, type T } from "./shared"

/** The trucks with the most to lose, worst first. */
const byStake = (trips: Trip[]) => trips.filter((x) => stake(x) > 0).sort((a, b) => stake(b) - stake(a))

function tripRow(t: T, lang: Lang, x: Trip, rank: number, same: boolean, asOf: string, onAsk: (q: string) => void): RowData {
  const n = stake(x)
  const at = hhmm(x.cutoff)
  const weight = rank < 0 ? "calm" : weigh(rank)
  const figure = x.on_time === "full" ? t("board_over", { n: num(n) }) : n > 0 ? num(n) : ""
  const left = timeLeft(t, minutesBetween(asOf, x.cutoff))
  return {
    id: `o${x.trip_id}`,
    truck: truckKey("out", x.trip_id),
    name: hubOf(x, lang),
    // when every truck is in the same state the header has said it, and a mark on each row is only noise
    shape: same && x.on_time !== "done" ? null : shapeOf(x.on_time),
    figure,
    said: x.on_time === "late" ? t("board_miss", { n: num(n) }) : x.on_time === "stopped" && n > 0 ? t("board_wait", { n: num(n) }) : undefined,
    // with the sorter down nobody knows yet, so no truck is shown as lost
    weight: x.on_time === "stopped" && weight === "top" ? "next" : weight,
    faint: x.on_time === "done",
    share: x.promised ? x.sorted / x.promised : 0,
    label: [hubOf(x, lang), at, left, t(STATE_WORD[x.on_time]), n > 0 && (x.on_time === "full" ? figure : t(x.on_time === "late" ? "board_miss" : "board_wait", { n: num(n) }))].filter(Boolean).join(", "),
    sub: `${at} · ${left}`,
    detail: <TripDetail trip={x} asOf={asOf} onAsk={onAsk} />,
  }
}

function loadingRow(t: T, lang: Lang, x: LoadingTruck, asOf: string): RowData {
  const at = hhmm(x.planned_departure)
  return {
    id: `l${x.trip_id}`,
    truck: truckKey("out", x.trip_id),
    lead: at,
    name: hubOf(x, lang),
    shape: x.unsorted ? null : "done",
    figure: x.unsorted ? num(x.unsorted) : "",
    said: x.unsorted ? t("board_missed_col", { n: num(x.unsorted) }) : undefined,
    weight: "calm",
    faint: true,
    share: x.promised ? (x.promised - x.unsorted) / x.promised : 1,
    label: `${hubOf(x, lang)}, ${t("board_loading")}, ${t("board_leaves", { at })}, ${x.unsorted ? t("board_missed_col", { n: num(x.unsorted) }) : t("ot_done")}`,
    detail: <LoadingDetail truck={x} asOf={asOf} />,
  }
}

export function Leaving({ data, phone, onAsk, onArriving }: { data: Overview; phone: boolean; onAsk: (q: string) => void; onArriving: () => void }) {
  const { t, lang } = useI18n()
  const asOf = data.as_of
  const ranked = byStake(data.trips)
  const rank = new Map(ranked.map((x, i) => [x.trip_id, i]))
  const same = data.trips.every((x) => x.on_time === data.trips[0].on_time)
  const row = (x: Trip) => tripRow(t, lang, x, rank.get(x.trip_id) ?? -1, same, asOf, onAsk)

  const waves = new Map<string, Trip[]>()
  for (const x of [...data.trips].sort((a, b) => Date.parse(a.cutoff) - Date.parse(b.cutoff))) waves.set(x.cutoff, [...(waves.get(x.cutoff) ?? []), x])
  // in a wave the most at stake first, then the most work left, so what a full column hides matters least
  waves.forEach((list) => list.sort((a, b) => stake(b) - stake(a) || b.waiting_sort - a.waiting_sort || b.promised - a.promised))

  const loading = [...data.loading].sort((a, b) => Date.parse(a.planned_departure) - Date.parse(b.planned_departure) || b.unsorted - a.unsorted)
  const missed = loading.reduce((n, x) => n + x.unsorted, 0)
  const missNote = missed ? t("board_missed_col", { n: num(missed) }) : t("board_loaded_all")

  const coming = data.inbound.filter((x) => !x.arrived_at).length
  const nothing = !data.trips.length && (
    <div className={phone ? "pb-3" : "pt-1"}>
      <p className="num text-[13px] leading-5 text-mute">
        {loading.length ? t("board_empty_load", { n: loading.length, at: hhmm(loading[loading.length - 1].planned_departure) }) : t("board_empty_idle")}
      </p>
      {coming > 0 && (
        <button type="button" onClick={onArriving} className={cx("num -ml-2.5 mt-1 h-[32px] rounded-[10px] px-2.5 text-[13px] font-medium text-ink transition-colors duration-[120ms] hover:bg-hover max-md:h-[44px]", focusRing)}>
          {t("board_empty_in", { n: coming })} <span aria-hidden="true">→</span>
        </button>
      )}
    </div>
  )

  if (phone) {
    const folds: Fold[] = []
    if (loading.length) folds.push({ id: "load", title: t("board_loading"), note: missNote, sum: trucks(t, loading.length), rows: loading.map((x) => loadingRow(t, lang, x, asOf)) })
    waves.forEach((list, at) => {
      const miss = list.reduce((n, x) => n + (x.on_time === "stopped" ? 0 : stake(x)), 0)
      const wait = list.reduce((n, x) => n + x.waiting_sort, 0)
      folds.push({
        id: at,
        title: hhmm(at),
        note: timeLeft(t, minutesBetween(asOf, at)),
        sum: `${trucks(t, list.length)} · ${miss ? t("board_miss", { n: num(miss) }) : wait ? t("board_wait", { n: num(wait) }) : t("ot_done")}`,
        rows: list.map(row),
      })
    })
    return <Folds first={{ title: t("board_first"), rows: ranked.slice(0, 3).map(row) }} folds={folds} empty={nothing} />
  }

  const groups: Group[] = []
  if (loading.length)
    groups.push({ id: "load", title: t("board_loading"), note: missNote, label: `${t("board_loading")}, ${missNote}`, rows: loading.map((x) => loadingRow(t, lang, x, asOf)), alone: true, spill: true, extra: 24 })
  waves.forEach((list, at) => {
    const mins = minutesBetween(asOf, at)
    const left = timeLeft(t, mins)
    groups.push({ id: at, title: hhmm(at), note: left, noteStrong: mins <= 15, label: t("board_group", { at: hhmm(at), left }), rows: list.map(row) })
  })
  return (
    <Columns groups={groups} min={128} want={lang === "th" ? 134 : 156}>
      {nothing}
    </Columns>
  )
}

/** The state of the whole group in one line. Each part starts with the shape its rows carry, so it is the legend too. */
export function LeavingSentence({ data }: { data: Overview }) {
  const { t } = useI18n()
  const all = data.trips
  const of = (s: Trip["on_time"]) => all.filter((x) => x.on_time === s)
  const late = of("late")
  const full = of("full")
  const stopped = of("stopped").length
  const tight = of("tight").length
  const short = of("short").length
  const done = of("done").length
  const parts: { shape: Shape; text: string; red?: boolean }[] = []
  if (stopped) parts.push({ shape: "stopped", text: t("board_s_stopped", { n: stopped }) })
  if (late.length) {
    parts.push({ shape: "late", text: t("board_s_late", { n: late.length, p: num(late.reduce((n, x) => n + stake(x), 0)) }), red: true })
  }
  if (full.length) parts.push({ shape: "full", text: t("board_s_full", { n: full.length, p: num(full.reduce((n, x) => n + (x.left_behind ?? 0), 0)) }), red: true })
  if (tight) parts.push({ shape: "tight", text: t("board_s_tight", { n: tight }) })
  if (short) parts.push({ shape: "short", text: t("board_s_short", { n: short }) })
  const rest = all.length - stopped - late.length - full.length - tight - short
  const goneLate = data.summary.late_trucks.filter((x) => x.departed_at).length

  let quiet: string[] = []
  let lead: string | null = null
  if (!all.length) lead = t("board_empty")
  else if (!parts.length) {
    if (done === all.length) lead = t("board_s_done")
    else {
      lead = t("board_s_ok")
      if (done) quiet.push(t("board_s_some_done", { n: done, all: all.length }))
    }
  } else if (rest) quiet.push(t("board_s_rest", { n: rest }))
  if (goneLate) quiet = [...quiet, t("board_s_left_late", { n: goneLate })]

  return (
    <>
      {lead && (
        <span className="flex items-center gap-1.5 font-medium text-ink">
          {done > 0 && done === all.length && <Mark shape="done" className="shrink-0 text-mute" />}
          {lead}
        </span>
      )}
      {parts.map((p) => (
        <span key={p.shape} className="flex items-center gap-1.5 font-medium text-ink">
          <Mark shape={p.shape} className={cx("shrink-0", p.red ? "text-crit" : "text-mute")} />
          {p.text}
        </span>
      ))}
      {quiet.map((q) => (
        <span key={q} className="text-mute">
          {q}
        </span>
      ))}
    </>
  )
}
