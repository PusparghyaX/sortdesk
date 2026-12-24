// What the handover page takes away: the shift as text to paste, and its trucks as a table to download.
import type { Handover, HandoverTruck } from "@/lib/api"
import { hhmm, num } from "@/lib/format"
import type { Key, Lang } from "@/lib/i18n"
import { shiftDays, shiftHours, shiftName } from "@/lib/shift"

type T = (key: Key, vars?: Record<string, string | number>) => string

/** fewer parcels than this are stragglers, as on the truck board */
export const FEW = 10
/** trucks named in the text to paste */
const NAMED = 5

export const lost = (x: HandoverTruck) => x.missed + x.left_behind
export const place = (x: { destination: string; destination_en: string }, lang: Lang) => (lang === "th" ? x.destination : x.destination_en)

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

export function csv(h: Handover, t: T, lang: Lang): string {
  const head: Key[] = ["ho_c_to", "ho_c_cut", "ho_c_plan", "ho_c_left", "ho_c_late", "ho_c_promised", "ho_c_unsorted", "ho_c_full", "ho_c_holds", "ho_c_why"]
  const rows = h.trucks.map((x) => [
    place(x, lang),
    hhmm(x.cutoff),
    hhmm(x.planned_departure),
    hhmm(x.departed_at),
    x.late_minutes,
    x.promised,
    x.missed,
    x.left_behind,
    x.capacity,
    x.causes.map((c) => c.text).join("; "),
  ])
  // the mark at the front makes Excel read the Thai as UTF-8
  return "\ufeff" + [head.map((k) => t(k)), ...rows].map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n"
}

/** The shift to paste in a chat: which one, what it lost, then the summary the assistant gives too. */
export function asText(h: Handover, end: string, orders: string[], note: string, t: T, lang: Lang): string {
  const parcels = (n: number) => t("parcels_n", { n: num(n) })
  const bad = troubled(h.trucks).filter((x) => lost(x))
  const next = risky(h).sort((a, b) => (b.will_miss ?? 0) - (a.will_miss ?? 0))
  const some = (words: string[]) => words.slice(0, NAMED).join(", ") + (words.length > NAMED ? ` ${t("ho_more", { n: words.length - NAMED })}` : "")
  // the summary's own first line has the hours without the day
  const [, ...summary] = h.summary.text.split("\n")
  const state = h.over ? "" : ` (${t("ho_is_running", { at: hhmm(h.summary.as_of) })})`
  const lines = [`${t(shiftName(end))} ${shiftHours(end)} ${shiftDays(end, lang)}${state}`]
  if (bad.length) lines.push(`${t("ho_h_lost", { p: num(h.figures.missed + h.figures.left_behind), n: bad.length })}: ${some(bad.map((x) => `${place(x, lang)} ${parcels(lost(x))}`))}`)
  lines.push(...summary)
  if (h.at_doors.trucks) lines.push(t("ho_doors", { n: h.at_doors.trucks, p: num(h.at_doors.parcels) }))
  if (next.length) lines.push(`${t("ho_next")}: ${some(next.map((x) => `${lang === "th" ? x.hub_th : x.hub_en} ${hhmm(x.cutoff)} ${parcels(x.will_miss ?? 0)}`))}`)
  if (orders.length) lines.push(`${t("ho_orders")}:`, ...orders.map((o) => `- ${o}`))
  if (note.trim()) lines.push(`${t("ho_note")}: ${note.trim()}`)
  return lines.join("\n")
}
