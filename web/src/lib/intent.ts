import type { OrderKind, Trip } from "@/lib/api"
import { hhmm } from "@/lib/format"

/** What the lead means by a sentence: an order for a truck, one of the desk's own answers, or a question. */
export type Intent = { kind: "order"; order: OrderKind; trip: Trip; minutes: number } | { kind: "moves" | "summary" | "first" | "risk" | "queue" | "ask" }

const ORDERS: [OrderKind, RegExp][] = [
  ["extra", /รถเสริม|เพิ่มรถ|รถเพิ่ม|\b(extra|another) truck/i],
  ["hold", /เลื่อน(รถ|รอบ|เวลา|ออก|เที่ยว)|\bhold\b|\bpostpone/i],
  ["rush", /เร่ง|คัด.*ก่อน|\brush\b|\bsort\b.*\bfirst\b/i],
]
const ASKING = /ทำไม|ควร|เพราะ|\bwhy\b|\bshould\b/i
const FIRST = /(ทำ|จัดการ|ดู|แก้|รีบ).{0,14}ก่อน|ต้องทำอะไร|มีอะไร(ด่วน|ต้อง)|what should i do|\bdo first\b|\bpriorit|\bmost urgent/i
/** the subjects of the assistant's menu, as people type them */
const RISK = /^รถ(ที่)?เสี่ยง|(คัน|เที่ยว)ไหน.{0,6}(เสี่ยง|ไม่ทัน|ตกรอบ)|trucks? (is |are )?at risk/i
const QUEUE = /^(ดู)?คิว(ตอนนี้)?(เป็น(ยังไง|ไง|อย่างไร)(บ้าง)?)?$|^(how are the )?queues?( now)?\??$/i
/** taking an order back, or a time that is not now: the server answers those in words (question.py) */
const UNDO = /ยกเลิก|ไม่ต้อง|ไม่เอา|เปลี่ยนใจ|\bcancel\b|\bundo\b|\bdon'?t\b|\bdo not\b|\bnever ?mind\b|\bno need\b/i
const NOT_NOW =
  /เมื่อวาน|วานนี้|เมื่อคืน|พรุ่งนี้|มะรืน|กะ(ที่แล้ว|ก่อน|ที่ผ่านมา|หน้า|ต่อไป|ถัดไป)|(อาทิตย์|สัปดาห์|เดือน)(ที่แล้ว|ก่อน|หน้า)|(ชม\.?|ชั่วโมง)|\b(yesterday|tomorrow|last (night|shift|week|month)|(previous|next) (shift|week)|hours?)\b/i
const LONGEST_HOLD = 60
export const HOLD = 20

/** The truck a sentence names: by its hub, and by its cut-off when two go there. */
function named(q: string, trips: Trip[]): Trip | undefined {
  const said = q.toLowerCase()
  const at = /(\d{1,2})[:.](\d{2})/.exec(q)
  const time = at && `${at[1].padStart(2, "0")}:${at[2]}`
  const there = trips.filter((x) => said.includes(x.hub_th) || said.includes(x.hub_en.toLowerCase())).sort((a, b) => a.cutoff.localeCompare(b.cutoff))
  return there.find((x) => hhmm(x.cutoff) === time) ?? there[0]
}

export function intent(q: string, trips: Trip[]): Intent {
  const trip = named(q, trips)
  if (UNDO.test(q)) return { kind: "ask" }
  const order = trip && !ASKING.test(q) && ORDERS.find(([, words]) => words.test(q))
  if (order) {
    const said = Number(/(\d+)\s*(นาที|min)/i.exec(q)?.[1] ?? HOLD)
    // longer than a truck can be held: the answer says so, instead of an order for another length
    if (order[0] === "hold" && said > LONGEST_HOLD) return { kind: "ask" }
    return { kind: "order", order: order[0], trip, minutes: Math.min(LONGEST_HOLD, Math.max(5, said)) }
  }
  if (NOT_NOW.test(q)) return { kind: "ask" }
  if (/ย้าย|โยก|\bmove/i.test(q)) return { kind: "moves" }
  if (/สรุป|summar|sum up/i.test(q)) return { kind: "summary" }
  if (!trip && !ASKING.test(q) && RISK.test(q.trim())) return { kind: "risk" }
  if (QUEUE.test(q.trim())) return { kind: "queue" }
  return { kind: !trip && FIRST.test(q) ? "first" : "ask" }
}
