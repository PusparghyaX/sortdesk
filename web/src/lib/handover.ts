// What the handover page takes away: the shift as text to paste, and its trucks as a table to download.
import type { Handover, HandoverTruck } from "@/lib/api"
import { hhmm, num } from "@/lib/format"
import type { Key, Lang } from "@/lib/i18n"

type T = (key: Key, vars?: Record<string, string | number>) => string

/** fewer parcels than this are stragglers, as on the truck board */
export const FEW = 10
/** trucks named in the text to paste */
const NAMED = 5

export const lost = (x: HandoverTruck) => x.missed + x.left_behind
export const place = (x: { destination: string; destination_en: string }, lang: Lang) => (lang === "th" ? x.destination : x.destination_en)

/** The trucks still to go that will lose parcels. */
export const risky = (h: Handover) => h.next_trucks.filter((x) => (x.will_miss ?? 0) >= FEW)

/** The trucks the next lead should hear about, the one that lost most first. */
export const troubled = (trucks: HandoverTruck[]) =>
  trucks.filter((x) => lost(x) >= FEW || x.late_minutes > 0).sort((a, b) => lost(b) - lost(a) || b.late_minutes - a.late_minutes)

const cell = (v: string | number | null) => {
  let s = String(v ?? "")
  // a spreadsheet would run a cell that starts like this as a formula
  if (typeof v === "string" && /^[=+\-@]/.test(s)) s = `'${s}`
  return /[",\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s
}

export function csv(h: Handover, t: T, lang: Lang): string {
  const head: Key[] = ["ho_c_to", "ho_c_cut", "ho_c_plan", "ho_c_left", "ho_c_late", "ho_c_promised", "ho_c_missed", "ho_c_full", "ho_c_holds", "ho_c_why"]
  const rows = h.trucks.map((x) => [
    place(x, lang),
    hhmm(x.cutoff),
    hhmm(x.planned_departure),
    x.departed_at ? hhmm(x.departed_at) : t("not_left"),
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

export function asText(h: Handover, orders: string[], note: string, t: T, lang: Lang): string {
  const bad = h.trucks.filter((x) => x.missed >= FEW).sort((a, b) => b.missed - a.missed)
  const next = risky(h).sort((a, b) => (b.will_miss ?? 0) - (a.will_miss ?? 0))
  const some = (words: string[]) => words.slice(0, NAMED).join(", ") + (words.length > NAMED ? ` ${t("ho_more", { n: words.length - NAMED })}` : "")
  const lines = [h.summary.text]
  if (bad.length) lines.push(`${t("ho_missed_h", { p: num(h.figures.missed), n: h.trucks.filter((x) => x.missed).length })}: ${some(bad.map((x) => `${place(x, lang)} ${num(x.missed)}`))}`)
  if (h.at_doors.trucks) lines.push(t("ho_doors", { n: h.at_doors.trucks, p: num(h.at_doors.parcels) }))
  if (next.length) lines.push(`${t("ho_next")}: ${some(next.map((x) => `${lang === "th" ? x.hub_th : x.hub_en} ${hhmm(x.cutoff)} ${num(x.will_miss ?? 0)}`))}`)
  if (orders.length) lines.push(`${t("sent_title")}:`, ...orders.map((o) => `- ${o}`))
  if (note.trim()) lines.push(`${t("ho_note")}: ${note.trim()}`)
  return lines.join("\n")
}
