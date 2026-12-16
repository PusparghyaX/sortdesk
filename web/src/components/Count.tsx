"use client"

// A number that runs from the one it showed before to the new one over a short moment, so a change
// is seen as movement rather than a swap. Skipped when the visitor has asked for less motion.
import { useEffect, useRef, useState } from "react"
import { num } from "@/lib/format"

const MS = 600

export function Count({ value }: { value: number }) {
  const [shown, setShown] = useState(value)
  const from = useRef(value)

  useEffect(() => {
    const start = from.current
    if (start === value || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      from.current = value
      setShown(value)
      return
    }
    let frame = 0
    const t0 = performance.now()
    const tick = (now: number) => {
      const p = Math.min(1, (now - t0) / MS)
      const eased = 1 - (1 - p) ** 3
      const v = Math.round(start + (value - start) * eased)
      from.current = v
      setShown(v)
      if (p < 1) frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [value])

  return <>{num(shown)}</>
}
