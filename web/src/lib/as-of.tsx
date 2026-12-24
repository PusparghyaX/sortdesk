"use client"

// What time it is on the page. While the server's clock runs, the page keeps the real time with it, a minute
// at a time, and can look back but never ahead. With a fixed clock (tests, the recorded evening) it opens at
// that moment and plays from there, anywhere in the data.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react"
import { api, type Clock } from "@/lib/api"
import { clockMinutes, localInput, shiftLocal } from "@/lib/format"
import { useI18n } from "@/lib/i18n"
import { untilAnswered } from "@/lib/retry"
import { nobodyThere, why } from "@/lib/why"

type Ctx = {
  asOf: string
  setAsOf: (v: string) => void
  range: { first: string; last: string } | null
  /** why there is no clock yet; it is asked for again and again meanwhile */
  dbError: string | null
  /** whether the clock moves forward on its own */
  playing: boolean
  setPlaying: (v: boolean) => void
  /** waits while a plan is read, and goes on by itself after it; the real time does not wait */
  setHold: (v: boolean) => void
  /** the play and pause button */
  press: (play: boolean) => void
  /** paused with the button: only then does the picture stand still too */
  paused: boolean
  /** the clock is the real time */
  live: boolean
  /** minutes the page is behind the real time, 0 while it follows it */
  behind: number
  toNow: () => void
}
const AsOf = createContext<Ctx | null>(null)

const DAY_MS = 86400000
/** a server that is awake has answered by now; a sleeping one takes about a minute */
const WAKING_MS = 5000

/** The moment a page with a fixed clock opens at: the server's, or the last evening of data that lacks it
 *  (only when nobody set the clock: one that was set is always inside the range). */
function opening(c: Clock): string {
  const at = new Date(c.now)
  if (at >= new Date(c.first) && at <= new Date(c.last)) return localInput(c.now)
  const evening = `${localInput(new Date(Date.parse(c.last) - DAY_MS).toISOString()).slice(0, 10)}T20:40`
  return evening < localInput(c.first) ? localInput(c.last) : evening
}

/** The moment every page asks about. It lives in the layout, so it survives moving between pages. */
export function AsOfProvider({ children }: { children: React.ReactNode }) {
  const [moment, setMoment] = useState("")
  const [range, setRange] = useState<Ctx["range"]>(null)
  const { t } = useI18n()
  /** what went wrong with the last try, and whether it is time to say so */
  const [failed, setFailed] = useState<unknown>(null)
  const [late, setLate] = useState(false)
  const dbError = !late ? null : failed && !nobodyThere(failed) ? t("trying", { why: why(failed, t) }) : t("waking")
  const [running, setPlaying] = useState(false)
  const [hold, setHold] = useState(false)
  const [paused, setPaused] = useState(false)
  const [live, setLive] = useState(false)
  const [now, setNow] = useState("")
  /** the page stays with the real time until the lead looks back */
  const [follow, setFollow] = useState(true)
  /** the server's clock against this computer's, which may be wrong */
  const ahead = useRef(0)

  const press = useCallback((play: boolean) => {
    setPlaying(play)
    setPaused(!play)
    if (play) setHold(false)
  }, [])

  useEffect(() => {
    const patience = setTimeout(() => setLate(true), WAKING_MS)
    const stop = untilAnswered(
      api.clock,
      (c) => {
        clearTimeout(patience)
        setLate(false)
        setRange({ first: c.first, last: c.last })
        setLive(c.live)
        if (c.live) {
          ahead.current = Date.parse(c.now) - Date.now()
          setNow(localInput(c.now))
          return
        }
        setMoment(opening(c))
        // the shift plays on by itself, unless the visitor has asked for less motion
        setPlaying(!window.matchMedia("(prefers-reduced-motion: reduce)").matches)
      },
      setFailed,
    )
    return () => {
      clearTimeout(patience)
      stop()
    }
  }, [])

  // the real time, read again as each minute turns; a tab nobody sees waits until it is looked at
  useEffect(() => {
    if (!live) return
    let timer: ReturnType<typeof setTimeout>
    const tick = () => {
      clearTimeout(timer)
      if (document.visibilityState !== "visible") return
      const at = Date.now() + ahead.current
      const iso = new Date(at).toISOString()
      setNow(localInput(iso))
      setRange({ first: new Date(at - 7 * DAY_MS).toISOString(), last: iso })
      timer = setTimeout(tick, 60000 - (at % 60000) + 50)
    }
    tick()
    document.addEventListener("visibilitychange", tick)
    return () => {
      clearTimeout(timer)
      document.removeEventListener("visibilitychange", tick)
    }
  }, [live])

  const setAsOf = useCallback(
    (v: string) => {
      if (!live) return setMoment(v)
      const first = shiftLocal(now, -7 * 24 * 60)
      setFollow(v >= now)
      setMoment(v < first ? first : v)
    },
    [live, now],
  )
  const toNow = useCallback(() => setFollow(true), [])

  const asOf = live && follow ? now : moment
  const value = useMemo<Ctx>(
    () => ({
      asOf,
      setAsOf,
      range,
      dbError,
      playing: live ? follow : running && !hold,
      setPlaying,
      setHold,
      press,
      paused: !live && paused,
      live,
      behind: live && !follow ? clockMinutes(now) - clockMinutes(moment) : 0,
      toNow,
    }),
    [asOf, setAsOf, range, dbError, live, follow, running, hold, press, paused, now, moment, toNow],
  )
  return <AsOf.Provider value={value}>{children}</AsOf.Provider>
}

export function useAsOf(): Ctx {
  const ctx = useContext(AsOf)
  if (!ctx) throw new Error("AsOfProvider is missing")
  return ctx
}
