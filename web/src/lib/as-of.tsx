"use client"

import { createContext, useCallback, useContext, useEffect, useState } from "react"
import { api } from "@/lib/api"

type Ctx = {
  asOf: string
  setAsOf: (v: string) => void
  range: { first: string; last: string } | null
  dbError: string | null
  /** whether the clock runs forward on its own, a minute at a time */
  playing: boolean
  setPlaying: (v: boolean) => void
  /** waits while a plan is read, and goes on by itself after it */
  setHold: (v: boolean) => void
  /** the play and pause button */
  press: (play: boolean) => void
  /** paused with the button: only then does the picture stand still too */
  paused: boolean
}
const AsOf = createContext<Ctx | null>(null)

/** The moment every page asks about. It lives in the layout, so it survives moving between pages. */
export function AsOfProvider({ children }: { children: React.ReactNode }) {
  const [asOf, setAsOf] = useState("")
  const [range, setRange] = useState<Ctx["range"]>(null)
  const [dbError, setDbError] = useState<string | null>(null)
  const [running, setPlaying] = useState(false)
  const [hold, setHold] = useState(false)
  const [paused, setPaused] = useState(false)
  const playing = running && !hold
  const press = useCallback((play: boolean) => {
    setPlaying(play)
    setPaused(!play)
    if (play) setHold(false)
  }, [])

  useEffect(() => {
    api
      .health()
      .then((h) => {
        setRange({ first: h.first_cutoff, last: h.last_cutoff })
        // the demo scene is 13 Dec at 20:40 when the data has it, else the evening before the last cut-off
        const demo = new Date("2026-12-13T20:40:00+07:00")
        const last = new Date(h.last_cutoff)
        const pick =
          demo >= new Date(h.first_cutoff) && demo <= last
            ? demo
            : new Date(last.getTime() - 86400000)
        const day = pick.toLocaleDateString("sv-SE", { timeZone: "Asia/Bangkok" })
        setAsOf(`${day}T20:40`)
        // the shift plays on by itself, unless the visitor has asked for less motion
        setPlaying(!window.matchMedia("(prefers-reduced-motion: reduce)").matches)
      })
      .catch((e: Error) => setDbError(e.message))
  }, [])

  return <AsOf.Provider value={{ asOf, setAsOf, range, dbError, playing, setPlaying, setHold, press, paused }}>{children}</AsOf.Provider>
}

export function useAsOf(): Ctx {
  const ctx = useContext(AsOf)
  if (!ctx) throw new Error("AsOfProvider is missing")
  return ctx
}
