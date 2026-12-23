"use client"

import type { InboundTruck, Overview } from "@/lib/api"
import { hhmm, minutesBetween, num } from "@/lib/format"
import { useI18n } from "@/lib/i18n"
import { Columns, type Group } from "./Columns"
import { InboundDetail } from "./Detail"
import { Folds, type Fold } from "./Phone"
import { Mark, span, trucks, weigh, type RowData } from "./shared"

/** a truck waiting this long at a door for its unload to start is worth a look */
const LONG_WAIT = 40
const DOORS = [1, 2, 3, 4, 5, 6, 7, 8]
const doorNo = (dock: string | null) => Number(dock?.replace(/\D/g, "")) || 0

export function Arriving({ data, phone }: { data: Overview; phone: boolean }) {
  const { t } = useI18n()
  const asOf = data.as_of
  const waited = (x: InboundTruck) => (x.arrived_at ? minutesBetween(x.arrived_at, asOf) : 0)
  const here = data.inbound.filter((x) => x.arrived_at)
  const coming = data.inbound.filter((x) => !x.arrived_at).sort((a, b) => Date.parse(a.planned_arrival) - Date.parse(b.planned_arrival))
  const longest = here.filter((x) => !x.unload_start && waited(x) >= LONG_WAIT).sort((a, b) => waited(b) - waited(a))
  const rank = new Map(longest.map((x, i) => [x.trip_id, i]))
  const doorName = (n: number) => (n ? t("in_door", { n }) : t("board_no_door"))

  const row = (x: InboundTruck): RowData => {
    const door = doorName(doorNo(x.dock))
    const pct = Math.round((x.unloaded / Math.max(1, x.parcel_count)) * 100)
    const due = minutesBetween(asOf, x.planned_arrival)
    const base = { id: `i${x.trip_id}`, name: x.origin_code, share: 0, shape: null, weight: "calm" as const, detail: <InboundDetail truck={x} asOf={asOf} door={door} /> }
    const count = t("in_count", { n: num(x.parcel_count) })
    if (x.unload_start)
      return { ...base, figure: `${pct}%`, share: pct / 100, working: true, said: t("board_off", { p: pct }), label: `${x.origin_code}, ${door}, ${t("in_unloading")}, ${t("board_off", { p: pct })}`, sub: `${t("in_unloading")} · ${count}` }
    if (x.arrived_at) {
      const i = rank.get(x.trip_id)
      const n = waited(x)
      return { ...base, figure: t("board_min", { n }), said: t("in_waiting", { n }), weight: i === undefined ? "calm" : weigh(i), faint: n < LONG_WAIT, label: `${x.origin_code}, ${door}, ${t("in_waiting", { n })}, ${count}`, sub: `${door} · ${count}` }
    }
    return {
      ...base,
      lead: hhmm(x.planned_arrival),
      figure: due < 0 ? t("in_overdue", { n: -due }) : door,
      faint: due >= 0,
      label: `${x.origin_code}, ${hhmm(x.planned_arrival)}, ${door}, ${due < 0 ? t("in_overdue", { n: -due }) : t("in_due")}, ${count}`,
      sub: count,
    }
  }
  const order = (list: InboundTruck[]) =>
    [...list].sort((a, b) => Number(!a.unload_start) - Number(!b.unload_start) || Date.parse(a.arrived_at ?? "") - Date.parse(b.arrived_at ?? ""))
  const at = (n: number) => order(here.filter((x) => doorNo(x.dock) === n))
  // a truck that is here without a door, or at one the board doesn't know, still has to be seen
  const extra = Array.from(new Set(here.map((x) => doorNo(x.dock)))).filter((n) => !DOORS.includes(n))

  if (!data.inbound.length)
    return (
      <div className="pt-1">
        <p className="text-[15px] font-medium leading-6 text-ink">{t("board_in_quiet")}</p>
        <p className="text-[13px] leading-5 text-mute">{t("board_in_quiet_sub")}</p>
      </div>
    )

  if (phone) {
    const folds: Fold[] = [...DOORS, ...extra]
      .map((n) => ({ n, list: at(n) }))
      .filter((d) => d.list.length)
      .map(({ n, list }) => {
        const wait = list.filter((x) => !x.unload_start).length
        const pct = list[0].unload_start ? Math.round((list[0].unloaded / Math.max(1, list[0].parcel_count)) * 100) : null
        return { id: `d${n}`, title: doorName(n), note: pct === null ? undefined : t("board_off", { p: pct }), sum: wait ? t("board_in_wait", { n: wait }) : "", rows: list.map(row) }
      })
    if (coming.length) folds.push({ id: "way", title: t("board_way"), note: t("board_way_note"), sum: trucks(t, coming.length), rows: coming.map(row) })
    return <Folds first={{ title: t("board_first"), rows: longest.slice(0, 3).map(row) }} folds={folds} />
  }

  const groups: Group[] = [...DOORS, ...extra].map((n) => ({ id: `d${n}`, title: doorName(n), label: doorName(n), rows: at(n).map(row), empty: t("board_free") }))
  groups.push({
    id: "way",
    title: t("board_way"),
    note: t("board_way_note"),
    label: `${t("board_way")} ${t("board_way_note")}`,
    rows: coming.map(row),
    empty: t("board_way_none"),
    alone: true,
    spill: true,
    extra: 60,
  })
  return <Columns groups={groups} min={90} want={90} loose={102} />
}

export function ArrivingSentence({ data }: { data: Overview }) {
  const { t } = useI18n()
  const d = data.at_doors
  const wait = d.since ? minutesBetween(d.since, data.as_of) : 0
  const unloading = data.inbound.filter((x) => x.unload_start).length
  const coming = data.inbound.filter((x) => !x.arrived_at).length
  return (
    <>
      <span className="flex items-center gap-1.5 font-medium text-ink">
        {wait >= LONG_WAIT && <Mark shape="late" className="shrink-0 text-crit" />}
        {d.trucks ? t("board_in_wait_all", { n: num(d.trucks), p: num(d.parcels), d: span(t, wait) }) : t("board_in_none")}
      </span>
      {unloading > 0 && <span className="text-mute">{t("board_in_unloading", { n: unloading })}</span>}
      {coming > 0 && <span className="text-mute">{t("board_in_due", { n: coming })}</span>}
    </>
  )
}
