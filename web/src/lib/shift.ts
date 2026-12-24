// Shifts as the hub runs them: three of eight hours, ending at 07:00, 15:00 and 23:00 in Bangkok.
import type { Lang } from "@/lib/i18n"
import { clockMinutes, shiftLocal } from "@/lib/format"

const ENDS = [7, 15, 23]
export const SHIFT_MIN = 8 * 60

/** The end of the shift a `YYYY-MM-DDTHH:mm` moment belongs to. At the end itself, that shift. */
export function shiftEnd(local: string): string {
  const [day, time] = local.split("T")
  const [h, m] = time.split(":").map(Number)
  const end = ENDS.find((e) => h * 60 + m <= e * 60)
  return end === undefined ? shiftLocal(`${day}T07:00`, 24 * 60) : `${day}T${String(end).padStart(2, "0")}:00`
}

export const shiftStart = (end: string) => shiftLocal(end, -SHIFT_MIN)

/** Minutes of the shift that have passed at `local`. */
export const intoShift = (local: string) => clockMinutes(local) - clockMinutes(shiftStart(shiftEnd(local)))

export const shiftName = (end: string) => (({ "07": "ho_night", "15": "ho_morning", "23": "ho_evening" }) as const)[end.slice(11, 13) as "07" | "15" | "23"]

export const shiftHours = (end: string) => `${shiftStart(end).slice(11)}–${end.slice(11)}`

/** The day of a shift. The night shift belongs to two, so both are named. */
export function shiftDays(end: string, lang: Lang): string {
  const start = shiftStart(end)
  const day = (local: string, month: boolean) =>
    new Date(`${local}:00Z`).toLocaleDateString(lang === "th" ? "th-TH" : "en-GB", { weekday: "short", day: "numeric", month: month ? "short" : undefined, timeZone: "UTC" })
  return start.slice(0, 10) === end.slice(0, 10) ? day(start, true) : `${day(start, start.slice(5, 7) !== end.slice(5, 7))} – ${day(end, true)}`
}
