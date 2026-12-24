// What has been confirmed: the orders for trucks and the moves of people. On the open demo they are this
// browser's own; where members sign in they are the whole hub's and come from the server. Kept apart from the
// conversations, so closing one does not take back what was ordered in it.
import { useSyncExternalStore } from "react"
import type { Move, OrderKind } from "@/lib/api"
import { OUTBOX_CHANGED } from "@/lib/events"
import { isObject, loadObject, objects, onOtherTab, save } from "@/lib/storage"

export type OrderGiven = { kind: OrderKind; trip_id: number; minutes: number; at: string }
export type MovesGiven = { moves: Move[]; heads: Record<string, number>; queues: Record<string, number>; at: string }
export type Given = { orders: OrderGiven[]; moves: MovesGiven[] }

const STORE = "sortdesk.given"
export const NONE: Given = { orders: [], moves: [] }
/** nothing ordered this long before the moment shown still matters to a truck at the hub */
const MATTERS_MS = 12 * 3600000
const MOST_ORDERS = 40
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
  // the last word counts: a truck is held once, for the length asked for last
  change((all) => ({ ...all, orders: [...all.orders.filter((x) => x.trip_id !== o.trip_id || x.kind !== o.kind), o] }))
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

/** What counts at `asOf`: ordered by then, and not days ago. */
export function givenBy(all: Given, asOf: string): Given {
  const t = Date.parse(asOf)
  const counts = (x: { at: string }) => Date.parse(x.at) <= t && t - Date.parse(x.at) < MATTERS_MS
  return { orders: all.orders.filter(counts), moves: all.moves.filter(counts) }
}
