"use client"

// The assistant's character: a white robot with light for a face, carrying the orange parcel of the logo. It is
// modelled and rendered ahead of time, so it costs a phone a small picture, not a 3D scene.
// The still comes first and the moving picture takes its place once it has loaded.
// Another character is a matter of other files under assets/mascot with the same names.
import { useEffect, useState } from "react"
import alertMoving from "@/assets/mascot/alert.webp"
import alertStill from "@/assets/mascot/alert-still.webp"
import doneMoving from "@/assets/mascot/done.webp"
import doneStill from "@/assets/mascot/done-still.webp"
import headMoving from "@/assets/mascot/head-idle.webp"
import headStill from "@/assets/mascot/head-idle-still.webp"
import headThinking from "@/assets/mascot/head-thinking.webp"
import headThinkingStill from "@/assets/mascot/head-thinking-still.webp"
import idleMoving from "@/assets/mascot/idle.webp"
import idleStill from "@/assets/mascot/idle-still.webp"
import sleepMoving from "@/assets/mascot/sleep.webp"
import sleepStill from "@/assets/mascot/sleep-still.webp"
import stoppedMoving from "@/assets/mascot/stopped.webp"
import stoppedStill from "@/assets/mascot/stopped-still.webp"
import { cx } from "@/lib/utils"

/** What it says: all is well, a truck is at risk, the sorter stands still, an order went through, nothing on. */
export type FigureState = "idle" | "alert" | "stopped" | "done" | "sleep"
export type HeadState = "idle" | "thinking"

type Pictures = { still: string; moving: string }
const FIGURE: Record<FigureState, Pictures> = {
  idle: { still: idleStill.src, moving: idleMoving.src },
  alert: { still: alertStill.src, moving: alertMoving.src },
  stopped: { still: stoppedStill.src, moving: stoppedMoving.src },
  done: { still: doneStill.src, moving: doneMoving.src },
  sleep: { still: sleepStill.src, moving: sleepMoving.src },
}
const HEAD: Record<HeadState, Pictures> = {
  idle: { still: headStill.src, moving: headMoving.src },
  thinking: { still: headThinkingStill.src, moving: headThinking.src },
}

/** The picture to show now: the moving one where motion is welcome and it has arrived. */
function usePicture({ still, moving }: Pictures): string {
  const [ready, setReady] = useState<string | null>(null)
  useEffect(() => {
    const { connection } = navigator as Navigator & { connection?: { saveData?: boolean } }
    if (matchMedia("(prefers-reduced-motion: reduce)").matches || connection?.saveData) return
    let current = true
    const img = new Image()
    img.src = moving
    img.decode().then(() => current && setReady(moving), () => {})
    return () => {
      current = false
    }
  }, [moving])
  return ready === moving ? moving : still
}

const picture = "pointer-events-none select-none"

/** The face alone, for buttons and lines of text. Decorative: say the state in words next to it. */
export function Mascot({ state = "idle", className = "size-6" }: { state?: HeadState; className?: string }) {
  const src = usePicture(HEAD[state])
  // eslint-disable-next-line @next/next/no-img-element -- the page is exported as files, there is no image server
  return <img src={src} alt="" width={176} height={176} draggable={false} className={cx(picture, "shrink-0", className)} />
}

/** From the waist up, standing in its own small space with its head over the edge. */
export function MascotFigure({ state = "idle", className = "size-[76px]" }: { state?: FigureState; className?: string }) {
  const src = usePicture(FIGURE[state])
  return (
    <span aria-hidden="true" data-state={state} className={cx("mascot-figure relative block shrink-0", className)}>
      <span className="mascot-room absolute inset-0 rounded-[20px]" />
      <span className="mascot-frame absolute inset-0">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={src} alt="" width={320} height={320} draggable={false} className={cx(picture, "absolute bottom-0 left-1/2 h-[128%] w-auto max-w-none -translate-x-1/2")} />
      </span>
    </span>
  )
}
