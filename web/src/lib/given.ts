// What has been confirmed: the orders for trucks and the moves of people. On the open demo they are this
// browser's own; where members sign in they are the whole hub's and come from the server. Kept apart from the
// conversations, so closing one does not take back what was ordered in it.
import { useSyncExternalStore } from "react"
import type { Move, OrderKind } from "@/lib/api"
import { OUTBOX_CHANGED } from "@/lib/events"
import { isObject, loadObject, objects, onOtherTab, save } from "@/lib/storage"

/** Which message in the outbox it became, its words, and when it was called off. */
type Kept = { id?: number; text?: string; cancelled?: string }
export type OrderGiven = { kind: OrderKind; trip_id: number; minutes: number; at: string } & Kept
export type MovesGiven = { moves: Move[]; heads: Record<string, number>; queues: Record<string, number>; at: string } & Kept
export type Given = { orders: OrderGiven[]; moves: MovesGiven[] }

const STORE = "sortdesk.given"
export const NONE: Given = { orders: [], moves: [] }
/** nothing ordered this long before the moment shown still matters to a truck at the hub */
const MATTERS_MS = 12 * 3600000
const MOST_ORDERS = 100
/** and no more than this go with a question (api.MOST_ORDERS) */
const MOST_SENT = 40
const MOST_MOVES = 10

let now: Given | null = null
let shared = false
/** the browser would not keep the last change, so this tab's own memory is all there is */
let unkept = false
const listeners = new Set<() => void>()

const timed = (x: Record<string, unknown>) => typeof x.at === "string" && !isNaN(Date.parse(x.at))
const isOrder = (x: Record<string, unknown>) => timed(x) && typeof x.trip_id === "number" && typeof x.minutes === "number" && typeof x.kind === "string"
const isMoves = (x: Record<string, unknown>) => timed(x) && Array.isArray(x.moves) && x.moves.every(isObject) && isObject(x.heads) && isObject(x.queues)

/** What is kept in the browser now, which another tab may have added to; null when nothing is. */
function kept(): Given | null {
  const saved = loadObject(STORE)
  const all = { orders: objects(saved.orders).filter(isOrder), moves: objects(saved.moves).filter(isMoves) } as unknown as Given
  return all.orders.length + all.moves.length ? all : null
}

export function read(): Given {
  return (now ??= kept() ?? NONE)
}

/** The hub's orders, from the server, in place of this browser's own. */
export function share(all: Given) {
  if (now && JSON.stringify(now) === JSON.stringify(all)) return
  shared = true
  now = all
  listeners.forEach((f) => f())
}

/** Changes what is there at this moment, so that two tabs do not take back each other's orders. */
function change(to: (all: Given) => Given) {
  const next = to((!shared && !unkept && kept()) || read())
  now = { orders: next.orders.slice(-MOST_ORDERS), moves: next.moves.slice(-MOST_MOVES) }
  unkept = !shared && !save(STORE, JSON.stringify(now))
  listeners.forEach((f) => f())
}

export const giveOrder = (o: OrderGiven) =>
  // every order is kept, for the handover; which of them count is worked out in givenBy
  change((all) => ({ ...all, orders: [...all.orders, o] }))
export const giveMoves = (m: MovesGiven) => change((all) => ({ ...all, moves: [...all.moves, m] }))

/** Orders given in another tab count here too. */
export function followOtherTabs(): () => void {
  return onOtherTab(STORE, () => {
    if (shared) return
    now = null
    listeners.forEach((f) => f())
    window.dispatchEvent(new Event(OUTBOX_CHANGED))
  })
}

export const useGiven = () =>
  useSyncExternalStore(
    (f) => {
      listeners.add(f)
      return () => void listeners.delete(f)
    },
    read,
    () => NONE,
  )

/** Another word each time anyone at the hub gives an order or calls one off; empty on the open demo, where the
 *  orders are only this browser's. What the page has read about orders is out of date once it changes. */
export function useOthersOrders(): string {
  const all = useGiven()
  return shared ? [...all.orders, ...all.moves].map((x) => `${x.id}${x.cancelled ? "-" : ""}`).join() : ""
}

/** What counts at `asOf`: ordered by then, and neither called off by then nor days ago. */
export function givenBy(all: Given, asOf: string): Given {
  const t = Date.parse(asOf)
  const then = (x: { at: string }) => Date.parse(x.at) <= t && t - Date.parse(x.at) < MATTERS_MS
  const stands = (x: Kept) => !x.cancelled || Date.parse(x.cancelled) > t
  const orders = all.orders.filter(then)
  // the last word counts: a truck is held once, for the length asked for last
  const last = orders.filter((o, i) => !orders.slice(i + 1).some((x) => x.trip_id === o.trip_id && x.kind === o.kind))
  return { orders: last.filter(stands).slice(-MOST_SENT), moves: all.moves.filter((x) => then(x) && stands(x)) }
}

/** Without the words of the messages, which the server has no use for. */
const bare = (all: Given): Given => ({
  orders: all.orders.map(({ kind, trip_id, minutes, at }) => ({ kind, trip_id, minutes, at })),
  moves: all.moves.map(({ moves, heads, queues, at }) => ({ moves, heads, queues, at })),
})

/** What an estimate for the page's `YYYY-MM-DDTHH:mm` counts. */
export const givenAt = (local: string) => bare(givenBy(read(), local.length > 16 ? local : `${local}:00+07:00`))

/** Marks the order or the move that became this message as called off. It stays on the list as that. */
export function callOff(id: number, at: string) {
  const off = <T extends Kept>(x: T): T => (x.id === id && !x.cancelled ? { ...x, cancelled: at } : x)
  change((all) => ({ orders: all.orders.map(off), moves: all.moves.map(off) }))
}

/** What stands now, whatever moment is looked at. */
export function counting(): Given {
  const all = read()
  const newest = [...all.orders, ...all.moves].map((x) => x.at).sort((a, b) => Date.parse(a) - Date.parse(b)).at(-1)
  return newest ? bare(givenBy(all, newest)) : NONE
}
