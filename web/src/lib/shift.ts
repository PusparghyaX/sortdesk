// Shifts as the hub runs them: three of eight hours, ending at 07:00, 15:00 and 23:00 in Bangkok.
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
