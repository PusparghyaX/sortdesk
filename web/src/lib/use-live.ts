"use client"

// The totals between two reads. The page reads the shift once a minute, with every event of it to the second,
// so the last minute is played as it happened: the figures move while the next read is on its way, and end on
// the ones that were read. They are up to a minute behind the clock, and never ahead of the data.
import { useEffect, useRef, useState } from "react"
import type { FlowPoint, Overview } from "@/lib/api"
import { useAsOf } from "@/lib/as-of"

const MINUTE = 60

/** The shift's totals `left` seconds before the moment they were read at. */
export function before(d: Overview, left: number): FlowPoint | undefined {
  const flow = d.board.flow
  const now = flow.at(-1)
  if (!now || left <= 0) return now
  const from = (Date.parse(now.at) - Date.parse(flow[0].at)) / 1000 - left
  const since = (kind: "arrive" | "sort" | "depart") => {
    const ticks = d.board.ticks?.[kind] ?? []
    let n = 0
    for (let i = ticks.length - 1; i >= 0 && ticks[i][0] > from; i--) n += ticks[i][1]
    return n
  }
  const [came, sorted, gone] = [since("arrive"), since("sort"), since("depart")]
  return { ...now, received: now.received - came, sorted: now.sorted - sorted, dispatched: now.dispatched - gone, waiting: now.waiting - came + sorted }
}

/** The totals to show now: played over the minute while the page follows the real time, else as they were read. */
export function useLive(data: Overview | null): FlowPoint | undefined {
  const { live, playing } = useAsOf()
  const on = live && playing
  const at = data?.as_of
  const start = useRef(0)
  const [play, setPlay] = useState({ at, left: MINUTE })

  useEffect(() => {
    if (!on || !at) return
    start.current = performance.now()
    const timer = setInterval(() => setPlay({ at, left: Math.max(0, MINUTE - Math.floor((performance.now() - start.current) / 1000)) }), 1000)
    return () => clearInterval(timer)
  }, [on, at])

  // a new read starts from its own first second, not from where the one before it had got to
  const left = play.at === at ? play.left : MINUTE
  return data ? before(data, on ? left : 0) : undefined
}
