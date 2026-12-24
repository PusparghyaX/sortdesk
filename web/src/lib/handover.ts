// What the handover page takes away: the shift as text to paste, and its trucks as a table to download.
import type { Handover, HandoverFigures, HandoverTruck } from "@/lib/api"
import { hhmm, minutesBetween, num } from "@/lib/format"
import type { Key, Lang } from "@/lib/i18n"
import type { OrderLine } from "@/lib/outbox"
import { shiftDays, shiftHours, shiftName, shiftStart } from "@/lib/shift"

type T = (key: Key, vars?: Record<string, string | number>) => string

/** fewer parcels than this are stragglers, as on the truck board */
export const FEW = 10
/** trucks named in the text to paste */
const NAMED = 5

export const lost = (x: HandoverTruck) => x.missed + x.left_behind
export const gone = (f: HandoverFigures) => f.missed + f.left_behind + f.not_left
export const place = (x: { destination: string; destination_en: string }, lang: Lang) => (lang === "th" ? x.destination : x.destination_en)

/** Every truck of the shift: those that left and those that never did, by their plan. */
export const allTrucks = (h: Handover): HandoverTruck[] =>
  [...h.trucks, ...h.not_left.map((x) => ({ ...x, departed_at: null, left_behind: 0, late_minutes: 0, causes: [] }))].sort((a, b) =>
    a.planned_departure.localeCompare(b.planned_departure),
  )

/** The orders of the shift, for the moment on the floor each was given. */
export const ordersOf = (h: Handover, all: OrderLine[]) =>
  all.filter((x) => Date.parse(x.at) > Date.parse(h.summary.shift_start) && Date.parse(x.at) <= Date.parse(h.summary.as_of))

const what = (x: OrderLine, t: T) => `${t(`od_${x.order!.kind}`)}${x.order!.kind === "hold" ? ` ${t("od_min", { n: x.order!.minutes })}` : ""}`
/** What was ordered for a truck and when, in words; empty when nothing was. */
export const orderedFor = (trip: number, orders: OrderLine[], t: T) =>
  orders
    .filter((x) => x.order?.trip_id === trip)
    .map((x) => `${what(x, t)} ${hhmm(x.at)}${x.cancelled ? ` (${t("sent_off", { at: hhmm(x.cancelled) })})` : ""}`)
    .join(", ")

/** One order as a line of text, with who gave it and whether it still stands. */
export const orderText = (x: OrderLine, t: T) =>
  [x.message, x.by && `(${t("sent_by", { name: x.by })})`, x.cancelled && `(${t("sent_off", { at: hhmm(x.cancelled) })})`].filter(Boolean).join(" ")

/** The trucks still to go that will lose parcels. */
export const risky = (h: Handover) => h.next_trucks.filter((x) => (x.will_miss ?? 0) >= FEW)

/** The trucks that lost parcels or left late, the one that lost most first: the ones the heading counts. */
export const troubled = (trucks: HandoverTruck[]) =>
  trucks.filter((x) => lost(x) > 0 || x.late_minutes > 0).sort((a, b) => lost(b) - lost(a) || b.late_minutes - a.late_minutes)

const cell = (v: string | number | null) => {
  let s = String(v ?? "")
  // a spreadsheet would run a cell that starts like this as a formula
  if (typeof v === "string" && /^[=+\-@]/.test(s)) s = `'${s}`
  return /[",\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s
}

export function csv(h: Handover, end: string, orders: OrderLine[], t: T, lang: Lang): string {
  const head: Key[] = ["ho_c_day", "ho_c_shift", "ho_c_to", "ho_c_cut", "ho_c_plan", "ho_c_state", "ho_c_left", "ho_c_late", "ho_c_on_time", "ho_c_promised", "ho_c_unsorted", "ho_c_full", "ho_c_stayed", "ho_c_holds", "ho_c_why", "ho_c_orders"]
  const shift = [shiftStart(end).slice(0, 10), t(shiftName(end))]
  const rows = allTrucks(h).map((x) => [
    ...shift,
    place(x, lang),
    hhmm(x.cutoff),
    hhmm(x.planned_departure),
    t(x.departed_at ? "ho_s_left" : "ho_s_stayed"),
    x.departed_at ? hhmm(x.departed_at) : "",
    // the minutes by the clock, also those within the grace
    x.departed_at ? Math.max(0, minutesBetween(x.planned_departure, x.departed_at)) : "",
    t(x.departed_at && !x.late_minutes ? "ho_yes" : "ho_no"),
    x.promised,
    x.departed_at ? x.missed : "",
    x.left_behind,
    x.departed_at ? "" : x.missed,
    x.capacity,
    x.causes.map((c) => c.text).join("; "),
    orderedFor(x.trip_id, orders, t),
  ])
  if (orders.length) rows.push([], [t("ho_orders")], ...orders.map((x) => [...shift, hhmm(x.at), orderText(x, t)]))
  // the mark at the front makes Excel read the Thai as UTF-8
  return "\ufeff" + [head.map((k) => t(k)), ...rows].map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n"
}

/** The shift to paste in a chat: which one, what it lost, then the summary the assistant gives too. */
export function asText(h: Handover, end: string, orders: OrderLine[], note: string, t: T, lang: Lang): string {
  const parcels = (n: number) => t("parcels_n", { n: num(n) })
  const bad = troubled(allTrucks(h)).filter((x) => lost(x))
  const next = risky(h).sort((a, b) => (b.will_miss ?? 0) - (a.will_miss ?? 0))
  const some = (words: string[]) => words.slice(0, NAMED).join(", ") + (words.length > NAMED ? ` ${t("ho_more", { n: words.length - NAMED })}` : "")
  // the summary's own first line has the hours without the day
  const [, ...summary] = h.summary.text.split("\n")
  const state = h.over ? "" : ` (${t("ho_is_running", { at: hhmm(h.summary.as_of) })})`
  const lines = [`${t(shiftName(end))} ${shiftHours(end)} ${shiftDays(end, lang)}${state}`]
  if (bad.length) lines.push(`${t("ho_h_lost", { p: num(gone(h.figures)), n: bad.length })}: ${some(bad.map((x) => `${place(x, lang)} ${parcels(lost(x))}${x.departed_at ? "" : ` (${t("ho_s_stayed")})`}`))}`)
  lines.push(...summary)
  if (h.at_doors.trucks) lines.push(t("ho_doors", { n: h.at_doors.trucks, p: num(h.at_doors.parcels) }))
  if (next.length) lines.push(`${t("ho_next")}: ${some(next.map((x) => `${lang === "th" ? x.hub_th : x.hub_en} ${hhmm(x.cutoff)} ${parcels(x.will_miss ?? 0)}`))}`)
  if (orders.length) lines.push(`${t("ho_orders")}:`, ...orders.map((x) => `- ${orderText(x, t)}`))
  if (note.trim()) lines.push(`${t("ho_note")}: ${note.trim()}`)
  return lines.join("\n")
}
