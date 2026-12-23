"use client"

import { createContext, useContext, useEffect, useRef, useState } from "react"
import { api, type Overview, type Plan } from "@/lib/api"
import { useAsOf } from "@/lib/as-of"
import { useI18n } from "@/lib/i18n"
import { clockMinutes, minutesBetween } from "@/lib/format"
import { givenBy, NONE, read, share } from "@/lib/given"
import { useMe } from "@/lib/me"
import { withOutcome } from "@/lib/outcome"
import { why } from "@/lib/why"
import { OUTBOX_CHANGED } from "@/lib/events"

/** While the clock plays, the plan is worked out again this often; it changes slowly and costs a solver run. */
const PLAN_EVERY = 5

type Ctx = { data: Overview | null; plan: Plan | null; error: string | null; loading: boolean; reload: () => void }
const Shared = createContext<Ctx | null>(null)

/**
 * What the pages show for the chosen time, read once for the whole frame: the title bar's ticker,
 * the status bar and the page all use the same answer. Reloads when the time changes (after a
 * short pause for typing).
 */
export function OverviewProvider({ children }: { children: React.ReactNode }) {
  const { asOf } = useAsOf()
  const { t } = useI18n()
  const shared = !!useMe().me?.required
  const [data, setData] = useState<Overview | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [version, setVersion] = useState(0)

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
          if (out?.given && current) share(out.given)
          return out ? withOutcome(d, out, givenBy(out.given ?? own, `${asOf}:00+07:00`)) : d
        })
        .then((d) => current && (setData(d), setError(null)))
        .catch((e: Error) => current && setError(why(e, t)))
        .finally(() => current && setLoading(false))
    }, 350)
    return () => {
      current = false
      clearTimeout(timer)
    }
  }, [asOf, version, t, shared])

  const [plan, setPlan] = useState<Plan | null>(null)
  const planned = useRef<{ at: string; version: number } | null>(null)
  useEffect(() => {
    if (!asOf) return
    const last = planned.current
    const passed = last ? clockMinutes(asOf) - clockMinutes(last.at) : NaN
    if (last && last.version === version && passed >= 0 && passed < PLAN_EVERY) return
    let current = true
    const timer = setTimeout(() => {
      planned.current = { at: asOf, version }
      // without a plan the briefing only leaves out the moves
      api
        .plan(asOf)
        .then((p) => setPlan((now) => (planned.current?.at === asOf ? p : now)))
        .catch(() => current && setPlan(null))
    }, 350)
    return () => {
      current = false
      clearTimeout(timer)
    }
  }, [asOf, version])

  // a confirmed move changes how many people the floor has in each role
  useEffect(() => {
    const bump = () => setVersion((v) => v + 1)
    window.addEventListener(OUTBOX_CHANGED, bump)
    return () => window.removeEventListener(OUTBOX_CHANGED, bump)
  }, [])

  // a plan for another moment is not shown as this one's while the new one is on its way
  const age = plan && data ? minutesBetween(plan.as_of, data.as_of) : NaN
  const current = age >= 0 && age <= PLAN_EVERY ? plan : null

  return <Shared.Provider value={{ data, plan: current, error, loading, reload: () => setVersion((v) => v + 1) }}>{children}</Shared.Provider>
}

export function useOverview(): Ctx {
  const ctx = useContext(Shared)
  if (!ctx) throw new Error("OverviewProvider is missing")
  return ctx
}
