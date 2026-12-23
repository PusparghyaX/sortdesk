"use client"

// The messages the lead has confirmed and whether each has gone out. Read again after a decision, and every
// few seconds while one is still waiting to be sent.
import { createContext, useContext, useEffect, useState } from "react"
import { api, type OutboxRow } from "@/lib/api"
import { OUTBOX_CHANGED } from "@/lib/events"

const EVERY_MS = 15000
/** one shift: what was ordered before it is history */
const KEEP_MS = 8 * 3600000

const Outbox = createContext<OutboxRow[]>([])

export function OutboxProvider({ children }: { children: React.ReactNode }) {
  const [rows, setRows] = useState<OutboxRow[]>([])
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
    return () => {
      live = false
      window.removeEventListener(OUTBOX_CHANGED, read)
    }
  }, [])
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

export const useOutbox = () => useContext(Outbox)
