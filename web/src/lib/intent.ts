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
  const order = trip && !ASKING.test(q) && ORDERS.find(([, words]) => words.test(q))
  if (order) {
    const said = Number(/(\d+)\s*(นาที|min)/i.exec(q)?.[1] ?? HOLD)
    return { kind: "order", order: order[0], trip, minutes: Math.min(60, Math.max(5, said)) }
  }
  if (/ย้าย|โยก|\bmove/i.test(q)) return { kind: "moves" }
  if (/สรุป|summar|sum up/i.test(q)) return { kind: "summary" }
  if (!trip && !ASKING.test(q) && RISK.test(q.trim())) return { kind: "risk" }
  if (QUEUE.test(q.trim())) return { kind: "queue" }
  return { kind: !trip && FIRST.test(q) ? "first" : "ask" }
}
