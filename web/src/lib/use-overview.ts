"use client"

import { useEffect, useState } from "react"
import { api, type Overview } from "@/lib/api"
import { useAsOf } from "@/lib/as-of"

/** What the pages show for the chosen time. Reloads when the time changes (after a short pause for typing). */
export function useOverview() {
  const { asOf } = useAsOf()
  const [data, setData] = useState<Overview | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [version, setVersion] = useState(0)

  useEffect(() => {
    if (!asOf) return
    let current = true
    const timer = setTimeout(() => {
      setLoading(true)
      api
        .overview(asOf)
        .then((d) => current && (setData(d), setError(null)))
        .catch((e: Error) => current && setError(e.message))
        .finally(() => current && setLoading(false))
    }, 350)
    return () => {
      current = false
      clearTimeout(timer)
    }
  }, [asOf, version])

  return { data, error, loading, reload: () => setVersion((v) => v + 1) }
}
