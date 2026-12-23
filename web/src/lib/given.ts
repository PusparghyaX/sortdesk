// What has been confirmed: the orders for trucks and the moves of people. On the open demo they are this
// browser's own; where members sign in they are the whole hub's and come from the server. Kept apart from the
// conversations, so closing one does not take back what was ordered in it.
import { useSyncExternalStore } from "react"
import type { Move, OrderKind } from "@/lib/api"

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
const listeners = new Set<() => void>()

export function read(): Given {
  if (now) return now
  try {
    now = { ...NONE, ...(JSON.parse(localStorage.getItem(STORE) ?? "{}") as Partial<Given>) }
  } catch {
    now = NONE
  }
  return now
}

/** The hub's orders, from the server, in place of this browser's own. */
export function share(all: Given) {
  if (now && JSON.stringify(now) === JSON.stringify(all)) return
  shared = true
  now = all
  listeners.forEach((f) => f())
}

function write(next: Given) {
  now = { orders: next.orders.slice(-MOST_ORDERS), moves: next.moves.slice(-MOST_MOVES) }
  try {
    if (!shared) localStorage.setItem(STORE, JSON.stringify(now))
  } catch {}
  listeners.forEach((f) => f())
}

export const giveOrder = (o: OrderGiven) =>
  // the last word counts: a truck is held once, for the length asked for last
  write({ ...read(), orders: [...read().orders.filter((x) => x.trip_id !== o.trip_id || x.kind !== o.kind), o] })
export const giveMoves = (m: MovesGiven) => write({ ...read(), moves: [...read().moves, m] })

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
