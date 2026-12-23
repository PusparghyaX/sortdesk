"use client"

// The label over whatever the pointer rests on in the 3D floor: which truck it is, where it goes and how
// full it is, or what the people, parcels and machine of a station stand at. The same facts are in the
// board and the station cards, so it is hidden from screen readers.
import { useLayoutEffect, useRef, useState } from "react"
import { doorName, doorNo, hubOf, Mark, shapeOf, span, stake, STATE_WORD, timeLeft, type Shape } from "@/components/board/shared"
import type { Overview } from "@/lib/api"
import { hhmm, minutesBetween, num } from "@/lib/format"
import { useI18n, type Key } from "@/lib/i18n"
import { stationFacts, type StationFact } from "@/lib/station"
import { truckKey } from "@/lib/truck"
import { cx } from "@/lib/utils"
import type { Box, Hit, Station } from "./layout"
import { inFill, outFill } from "./model"

const GAP = 10

type TruckWords = { title: string; state: string; shape: Shape | null; bad: boolean; when: string; load: string; fill: number | null; rest: string[] }

function useTruckWords(data: Overview, key: string): TruckWords | null {
  const { t, lang } = useI18n()
  const asOf = data.as_of
  const some = (n: number, word: Key) => (n > 0 ? [t(word, { n: num(n) })] : [])

  const x = data.trips.find((o) => truckKey("out", o.trip_id) === key)
  if (x)
    return {
      title: hubOf(x, lang),
      state: t(STATE_WORD[x.on_time]),
      shape: shapeOf(x.on_time),
      bad: x.on_time === "late" || x.on_time === "full",
      when: `${t("board_cutoff", { at: hhmm(x.cutoff) })} · ${timeLeft(t, minutesBetween(asOf, x.cutoff))}`,
      load: x.capacity ? t("tip_ready", { n: num(x.sorted), of: num(x.capacity) }) : t("tip_sorted", { n: num(x.sorted), of: num(x.promised) }),
      fill: outFill(x.sorted, x.capacity) ?? x.sorted / Math.max(1, x.promised),
      rest: [...some(x.on_time === "late" ? stake(x) : 0, "tip_will_miss"), ...some(x.waiting_sort, "tip_wait"), ...some(x.not_arrived, "tip_away"), ...some(x.on_time === "full" ? (x.left_behind ?? 0) : 0, "tip_over")],
    }

  const l = data.loading.find((o) => truckKey("out", o.trip_id) === key)
  if (l) {
    const sorted = l.promised - l.unsorted
    return {
      title: hubOf(l, lang),
      state: t("board_loading"),
      shape: null,
      bad: false,
      when: `${t("board_leaves", { at: hhmm(l.planned_departure) })} · ${timeLeft(t, minutesBetween(asOf, l.planned_departure))}`,
      load: l.capacity ? t("tip_ready", { n: num(sorted), of: num(l.capacity) }) : t("tip_sorted", { n: num(sorted), of: num(l.promised) }),
      fill: outFill(sorted, l.capacity) ?? sorted / Math.max(1, l.promised),
      rest: some(l.unsorted, "tip_missed"),
    }
  }

  const i = data.inbound.find((o) => truckKey("in", o.trip_id) === key)
  if (!i?.arrived_at) return null
  const waited = span(t, minutesBetween(i.arrived_at, asOf))
  return {
    title: t("tip_from", { o: i.origin_code }),
    state: i.unload_start ? t("board_off", { p: Math.round((1 - inFill(i)) * 100) }) : doorName(t, doorNo(i.dock)),
    shape: null,
    bad: false,
    when: i.unload_start ? `${doorName(t, doorNo(i.dock))} · ${t("board_in_start", { at: hhmm(i.unload_start) })}` : `${t("board_in_here", { at: hhmm(i.arrived_at) })} · ${t("tip_since", { d: waited })}`,
    load: i.unloaded ? t("tip_aboard", { n: num(i.parcel_count - i.unloaded), of: num(i.parcel_count) }) : t("tip_all_aboard", { n: num(i.parcel_count) }),
    fill: inFill(i),
    rest: [],
  }
}

function TruckTip({ data, id }: { data: Overview; id: string }) {
  const { t } = useI18n()
  const w = useTruckWords(data, id)
  if (!w) return null
  return (
    <>
      <p className="flex items-baseline justify-between gap-4">
        <span className="text-[14px] font-semibold leading-5 text-ink">{w.title}</span>
        <span className={cx("num flex shrink-0 items-center gap-1 text-[12px] font-medium leading-5", w.bad ? "text-crit" : "text-mute")}>
          {w.shape && <Mark shape={w.shape} />}
          {w.state}
        </span>
      </p>
      <p className="num text-[12px] leading-[18px] text-mute">{w.when}</p>
      {w.fill !== null && (
        <span className="mt-2 flex items-center gap-2">
          <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-grid">
            <span className={cx("block h-full rounded-full", w.bad ? "bg-crit" : "bg-ink")} style={{ width: `${w.fill * 100}%` }} />
          </span>
          <span className="num text-[13px] font-semibold leading-4 text-ink">{Math.round(w.fill * 100)}%</span>
        </span>
      )}
      <p className="num mt-1.5 text-[12px] leading-[18px] text-ink">{w.load}</p>
      {w.rest.length > 0 && <p className="num text-[12px] leading-[18px] text-mute">{w.rest.join(" · ")}</p>}
      <p className="mt-1.5 text-[11px] leading-4 text-faint">{t("tip_open")}</p>
    </>
  )
}

const ABOUT: Record<Exclude<Hit["kind"], "truck">, StationFact["about"][]> = {
  people: ["people", "rate"],
  gap: ["people"],
  queue: ["queue", "rate"],
  machine: ["machine", "rate"],
  floor: ["people", "queue", "machine", "rate", "trucks"],
}

function StationTip({ data, kind, station }: { data: Overview; kind: Exclude<Hit["kind"], "truck">; station: Station }) {
  const { t } = useI18n()
  const facts = stationFacts(t, data, station).filter((f) => ABOUT[kind].includes(f.about))
  const name = t(station === "sorter" ? "sorter" : (`stage_${station}` as Key))
  const short = station === "sorter" ? 0 : (data.board.planned_heads[station] ?? 0) - (data.heads[station] ?? 0)
  const title =
    kind === "people" ? t("tip_people", { stage: name }) : kind === "gap" && short > 0 ? t("tip_gap", { n: short }) : kind === "queue" && station !== "sorter" ? t(`tip_queue_${station}`) : name
  return (
    <>
      <p className="text-[14px] font-semibold leading-5 text-ink">{title}</p>
      <dl className="mt-1 flex flex-col gap-0.5 text-[12px] leading-[18px]">
        {facts.map((f) => (
          <div key={f.label + f.value} className="flex items-baseline justify-between gap-4">
            <dt className="text-mute">{f.label}</dt>
            <dd className={cx("num text-right font-medium", f.bad ? "text-crit" : "text-ink")}>{f.value}</dd>
          </div>
        ))}
      </dl>
    </>
  )
}

/** Stands above the thing, or under it where there is no room, and never outside the floor's sides. */
export function Tip({ data, hit, at, width }: { data: Overview; hit: Hit; at: Box; width: number }) {
  const ref = useRef<HTMLDivElement>(null)
  const [place, setPlace] = useState<{ left: number; top: number } | null>(null)
  const known = hit.kind !== "truck" || [...data.trips, ...data.loading].some((x) => truckKey("out", x.trip_id) === hit.key) || data.inbound.some((x) => truckKey("in", x.trip_id) === hit.key)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const { offsetWidth: w, offsetHeight: h } = el
    // it may reach a little over the floor's top edge, into the empty part of the page
    const over = at.top - GAP - h
    setPlace({ left: Math.max(0, Math.min(width - w, at.x - w / 2)), top: over > -24 ? over : at.bottom + GAP })
  }, [at, width, hit, data])
  if (!known) return null
  return (
    <div
      ref={ref}
      id="floor-tip"
      aria-hidden="true"
      className="pointer-events-none absolute z-20 w-max min-w-[196px] max-w-[280px] rounded-xl border border-line bg-pop px-3 py-2.5 shadow-[var(--tip-shadow)]"
      style={{ left: place?.left ?? 0, top: place?.top ?? 0, visibility: place ? undefined : "hidden" }}
    >
      {hit.kind === "truck" ? <TruckTip data={data} id={hit.key} /> : <StationTip data={data} kind={hit.kind} station={hit.station} />}
    </div>
  )
}
