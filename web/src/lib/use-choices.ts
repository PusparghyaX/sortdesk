"use client"

import { useEffect, useState } from "react"
import { api, type OrderChoice } from "@/lib/api"
import { useGiven } from "@/lib/given"

/** What the lead could order for a truck, the most helpful first: null while it is read, none when it fails.
 *  The last answer for the same truck stays while a new one is on its way. */
export function useChoices(trip: number | undefined, asOf: string): OrderChoice[] | null {
  const [got, setGot] = useState<{ trip: number; list: OrderChoice[] } | null>(null)
  // each is judged on top of what is confirmed
  const given = useGiven()
  useEffect(() => {
    if (trip === undefined) return
    let live = true
    api
      .choices(trip, asOf)
      .then((list) => live && setGot({ trip, list }))
      .catch(() => live && setGot((now) => (now?.trip === trip ? now : { trip, list: [] })))
    return () => {
      live = false
    }
  }, [trip, asOf, given])
  return got && got.trip === trip ? got.list : null
}
