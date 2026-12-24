"use client"

// The messages the lead has confirmed and whether each has gone out. Read again after a decision, and every
// few seconds while one is still waiting to be sent.
import { createContext, useContext, useEffect, useMemo, useState } from "react"
import { api, type OutboxRow } from "@/lib/api"
import { OUTBOX_CHANGED } from "@/lib/events"
import { useGiven, useOthersOrders, type MovesGiven, type OrderGiven } from "@/lib/given"
import { useMe } from "@/lib/me"

const EVERY_MS = 15000
/** as long as an order can matter to a truck (lib/given.ts); the handover asks for its shift itself */
const KEEP_MS = 12 * 3600000

const Outbox = createContext<OutboxRow[]>([])

export function OutboxProvider({ children }: { children: React.ReactNode }) {
  const [rows, setRows] = useState<OutboxRow[]>([])
  const orders = useOthersOrders()
  useEffect(() => {
    let live = true
    const read = () => {
      if (document.visibilityState !== "visible") return
      // without the list the page only leaves out what was ordered
      api
        .outbox()
        .then((all) => live && setRows(all.filter((r) => Date.now() - Date.parse(r.approved_at) < KEEP_MS)))
        .catch(() => {})
    }
    read()
    window.addEventListener(OUTBOX_CHANGED, read)
    // an order may have come in while the tab was behind another
    document.addEventListener("visibilitychange", read)
    return () => {
      live = false
      window.removeEventListener(OUTBOX_CHANGED, read)
      document.removeEventListener("visibilitychange", read)
    }
  }, [orders])
  const waiting = rows.some((r) => !r.sent_at)
  useEffect(() => {
    if (!waiting) return
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") api.outbox().then((all) => setRows((now) => now.map((r) => all.find((x) => x.outbox_id === r.outbox_id) ?? r))).catch(() => {})
    }, EVERY_MS)
    return () => clearInterval(timer)
  }, [waiting])
  return <Outbox.Provider value={rows}>{children}</Outbox.Provider>
}

/** A confirmed order as the page lists it. */
export type OrderLine = {
  id: number
  message: string
  /** the moment on the floor it was given for */
  at: string
  sent_at?: string | null
  by?: string | null
  /** when it was called off */
  cancelled?: string | null
  order?: OrderGiven | null
  moves?: MovesGiven | null
}

/** What has been confirmed, oldest first. Where members sign in that is everyone's, with `more` rows a page has
 *  read itself. On the open demo it is what this browser confirmed: strangers share the outbox, which also
 *  forgets after half an hour, so it only adds whether a message has gone out. */
export function useOrdered(more?: OutboxRow[]): OrderLine[] {
  const shared = !!useMe().me?.required
  const rows = useContext(Outbox)
  const given = useGiven()
  return useMemo(() => {
    const known = new Map([...(more ?? []), ...rows].map((r) => [r.outbox_id, r]))
    const lines: OrderLine[] = shared
      ? Array.from(known.values()).map((r) => ({
          id: r.outbox_id,
          message: r.message,
          at: r.at ?? r.approved_at,
          sent_at: r.sent_at,
          by: r.ordered_by,
          cancelled: r.cancelled_at,
          order: r.given?.order,
          moves: r.given?.moves,
        }))
      : [...given.orders.map((order) => ({ ...order, order, moves: null })), ...given.moves.map((moves) => ({ ...moves, order: null, moves }))].flatMap((x) => {
          if (x.id === undefined || !x.text) return []
          const row = known.get(x.id)
          const mine = row?.message === x.text ? row : undefined
          return [{ id: x.id, message: x.text, at: x.at, sent_at: mine?.sent_at, by: mine?.ordered_by, cancelled: x.cancelled ?? mine?.cancelled_at, order: x.order, moves: x.moves }]
        })
    return lines.sort((a, b) => Date.parse(a.at) - Date.parse(b.at) || a.id - b.id)
  }, [shared, rows, more, given])
}
