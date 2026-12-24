"use client"

import { createContext, useContext, useEffect, useRef, useState } from "react"
import { api, type Overview, type Plan } from "@/lib/api"
import { useAsOf } from "@/lib/as-of"
import { useI18n } from "@/lib/i18n"
import { clockMinutes, dayMonth, hhmm, localInput, minutesBetween } from "@/lib/format"
import { followOtherTabs, givenBy, NONE, read, share, useOthersOrders } from "@/lib/given"
import { useMe } from "@/lib/me"
import { withOutcome } from "@/lib/outcome"
import { onChance, waitMs } from "@/lib/retry"
import { isObject } from "@/lib/storage"
import { reloadIfNew } from "@/lib/version"
import { asTheDesk } from "@/lib/plan-effect"
import { why } from "@/lib/why"
import { OUTBOX_CHANGED } from "@/lib/events"

/** While the clock plays, the plan is worked out again this often; it changes slowly and costs a solver run. */
const PLAN_EVERY = 5
/** With the real time the figures are read every minute, so ones this much older than the clock say how old they are. */
const STALE_MIN = 2
/** A hub that works has a scan every few seconds. */
const SILENT_MIN = 20

/** Whether every part the page draws is there. One that is missing means the page and the server are not of the
 *  same version, and zeros in its place would be a lie. */
const whole = (d: Overview) =>
  [d.trips, d.loading, d.inbound, d.board?.flow, d.board?.outages].every((x) => Array.isArray(x) && x.every(isObject)) &&
  [d.at_doors, d.heads, d.summary?.queues, d.board?.ticks, d.board?.planned_heads].every(isObject)
class Incomplete extends Error {}

type Ctx = {
  data: Overview | null
  plan: Plan | null
  error: string | null
  /** when the figures are from, if the clock has left them behind */
  stale: string | null
  /** when the last scan came in, if none has for a while: the figures are read, but nothing new is in them */
  silent: string | null
  loading: boolean
  reload: () => void
}
const Shared = createContext<Ctx | null>(null)

/**
 * What the pages show for the chosen time, read once for the whole frame: the title bar's ticker,
 * the status bar and the page all use the same answer. Reloads when the time changes (after a
 * short pause for typing).
 */
export function OverviewProvider({ children }: { children: React.ReactNode }) {
  const { asOf, live, behind } = useAsOf()
  const { t, lang } = useI18n()
  const shared = !!useMe().me?.required
  const [data, setData] = useState<Overview | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [version, setVersion] = useState(0)
  /** reads that failed in a row; after one the figures are asked for again without waiting for the next minute */
  const [failed, setFailed] = useState(0)
  const [again, setAgain] = useState(0)

  useEffect(() => {
    if (!asOf) return
    let current = true
    const timer = setTimeout(() => {
      setLoading(true)
      const own = givenBy(read(), `${asOf}:00+07:00`)
      const any = shared || own.orders.length + own.moves.length > 0
      // without the estimate the page shows the figures as they are recorded
      Promise.all([api.overview(asOf), any ? api.outcome(asOf, shared ? NONE : own).catch(() => null) : null])
        .then(([d, out]) => {
          if (!whole(d)) throw new Incomplete()
          if (out?.given && current) share(out.given)
          return out ? withOutcome(d, out, givenBy(out.given ?? own, `${asOf}:00+07:00`)) : d
        })
        .then((d) => current && (setData(d), setError(null), setFailed(0)))
        .catch((e: unknown) => {
          if (e instanceof Incomplete) void reloadIfNew()
          if (current) (setError(why(e, t)), setFailed((n) => n + 1))
        })
        .finally(() => current && setLoading(false))
    }, 350)
    return () => {
      current = false
      clearTimeout(timer)
    }
  }, [asOf, version, again, t, shared])
  useEffect(() => {
    if (!failed) return
    const retry = () => setAgain((n) => n + 1)
    const timer = setTimeout(retry, waitMs(failed))
    const off = onChance(retry)
    return () => {
      clearTimeout(timer)
      off()
    }
  }, [failed])

  const [plan, setPlan] = useState<Plan | null>(null)
  // where members sign in, a move that someone else confirmed must not be advised here once more
  const orders = useOthersOrders()
  const planned = useRef<{ at: string; version: number; orders: string } | null>(null)
  useEffect(() => {
    if (!asOf) return
    const last = planned.current
    const passed = last ? clockMinutes(asOf) - clockMinutes(last.at) : NaN
    if (last && last.version === version && last.orders === orders && passed >= 0 && passed < PLAN_EVERY) return
    let current = true
    const timer = setTimeout(() => {
      const mine = { at: asOf, version, orders }
      planned.current = mine
      // without a plan the briefing only leaves out the moves
      api
        .plan(asOf)
        .then(asTheDesk)
        .then((p) => setPlan((now) => (planned.current === mine ? p : now)))
        .catch(() => current && setPlan(null))
    }, 350)
    return () => {
      current = false
      clearTimeout(timer)
    }
  }, [asOf, version, orders])

  // a confirmed move changes how many people the floor has in each role
  useEffect(() => {
    const bump = () => setVersion((v) => v + 1)
    window.addEventListener(OUTBOX_CHANGED, bump)
    return () => window.removeEventListener(OUTBOX_CHANGED, bump)
  }, [])

  useEffect(followOtherTabs, [])

  // a plan for another moment is not shown as this one's while the new one is on its way
  const age = plan && data ? minutesBetween(plan.as_of, data.as_of) : NaN
  const current = age >= 0 && age <= PLAN_EVERY ? plan : null

  const old = live && !behind && data ? clockMinutes(asOf) - clockMinutes(localInput(data.as_of)) : 0
  const stale = data && old >= STALE_MIN ? hhmm(data.as_of) : null

  const last = live && !behind ? data?.last_scan : null
  const quiet = data && last ? minutesBetween(last, data.as_of) : 0
  const silent = last && quiet > SILENT_MIN ? (quiet < 12 * 60 ? hhmm(last) : `${dayMonth(last, lang)} ${hhmm(last)}`) : null

  return <Shared.Provider value={{ data, plan: current, error, stale, silent, loading, reload: () => setVersion((v) => v + 1) }}>{children}</Shared.Provider>
}

export function useOverview(): Ctx {
  const ctx = useContext(Shared)
  if (!ctx) throw new Error("OverviewProvider is missing")
  return ctx
}
