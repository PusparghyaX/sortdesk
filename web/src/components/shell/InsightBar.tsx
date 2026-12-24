"use client"

// The line beside the clock, or under it where the title bar has no room: one thing worth knowing at a time,
// with its number, what it means and where to act on it. It turns over by itself, stands still while it is
// pointed at or read by keyboard, and an urgent line does not give way to the rest.
import { ChevronLeft, ChevronRight } from "lucide-react"
import { usePathname, useRouter } from "next/navigation"
import { useEffect, useMemo, useState } from "react"
import { useAgent } from "@/components/AgentChat"
import { hubOf, duration, type T } from "@/components/board/shared"
import { useDeskUi } from "@/lib/desk-ui"
import { hhmm, num } from "@/lib/format"
import { useI18n, type Key, type Lang } from "@/lib/i18n"
import { ALARM, insights, type Go, type Insight } from "@/lib/insights"
import { useLayout } from "@/lib/layout"
import { truckKey } from "@/lib/truck"
import { useOverview } from "@/lib/use-overview"
import { cx, focusRing } from "@/lib/utils"

/** Long enough to read a line twice. */
const TURN_MS = 9000
/** Stepping by hand means somebody is reading. */
const READING_MS = 45_000

/** The line in words: the fact, then what to make of it. */
export function say(x: Insight, t: T, lang: Lang): [string, string] {
  const stage = (s: string) => t(`stage_${s}` as Key)
  const truck = (trip: { hub_th: string; hub_en: string; cutoff: string }) => ({ hub: hubOf(trip, lang), at: hhmm(trip.cutoff) })
  switch (x.kind) {
    case "stopped":
      return [t("in_stopped", { n: num(x.grows) }), t("in_stopped_do")]
    case "wait":
      return [t("in_wait", { d: duration(t, x.minutes) }), t("in_wait_do", { at: hhmm(x.until) })]
    case "wait_soon":
      return [t("in_wait_soon", { at: hhmm(x.at) }), t("in_wait_soon_do", { d: duration(t, Math.max(1, x.now)) })]
    case "slowing":
      return [t("in_slowing", { n: x.pct }), t("in_slowing_do", { n: num(x.perMin) })]
    case "over":
      return [t("in_over", { n: num(x.coming) }), t("in_over_do", { can: num(x.can), more: num(x.coming - x.can) })]
    case "slack":
      return [t("in_slack", { n: num(x.coming) }), t("in_slack_do", { can: num(x.can) })]
    case "close":
      return [t("in_close", { ...truck(x.trip), d: duration(t, x.spare) }), t("in_close_do", { n: num(x.trip.waiting_sort) })]
    case "room":
      return [t("in_room", { ...truck(x.trip), n: num(x.left) }), t("in_room_do")]
    case "faster":
      return [t("in_faster", { n: x.people, from: stage(x.from), to: stage(x.to) }), t("in_faster_do", { to: stage(x.to), a: duration(t, x.before), b: duration(t, x.after) })]
    case "peak":
      return [t("in_peak", { at: hhmm(x.at), n: num(x.waiting) }), t("in_peak_do", { d: duration(t, x.minutes) })]
    case "yesterday":
      return [x.pct >= 100 ? t("in_times", { n: (x.pct / 100 + 1).toFixed(1) }) : t(x.pct > 0 ? "in_more" : "in_less", { n: Math.abs(x.pct) }), t(x.pct > 0 ? "in_more_do" : "in_less_do")]
    case "together":
      return [t("in_together", { n: x.n, from: hhmm(x.from), to: hhmm(x.to) }), t("in_together_do")]
  }
}

/** One line for each thing: the same truck or the same trend a minute later is the same line with new numbers. */
const nameOf = (x: Insight) => ("trip" in x ? `${x.kind}:${x.trip.trip_id}` : x.kind)

function useGo() {
  const { act } = useAgent()
  const { setBoard, setStation } = useDeskUi()
  const { showChat } = useLayout()
  const router = useRouter()
  const onDesk = usePathname() === "/"
  return (go: Go) => {
    if (go.to === "moves") {
      act("moves")
      return showChat()
    }
    if (go.to === "arrivals") setBoard("in")
    if (go.to === "stage") setStation(go.stage)
    if (go.to === "truck") setBoard("out")
    if (!onDesk) router.push("/")
    // the desk has to be drawn before its parts can be opened
    let tries = 0
    const open = () => {
      const key = go.to === "truck" ? truckKey("out", go.id) : ""
      const row = key ? (document.querySelector<HTMLElement>(`[data-truck="${key}"]`) ?? document.querySelector<HTMLElement>(`[data-trucks~="${key}"]`)) : null
      const place = row ?? document.getElementById(go.to === "stage" ? "floor" : "trips")
      if (!place || (key && !row && tries < 10)) return ++tries < 30 && setTimeout(open, 100)
      place.scrollIntoView({ block: "nearest", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" })
      row?.click()
    }
    setTimeout(open, 50)
  }
}

export function InsightBar({ className }: { className?: string }) {
  const { t, lang } = useI18n()
  const { data, plan } = useOverview()
  const go = useGo()
  const list = useMemo(() => (data ? insights(data, plan) : []), [data, plan])
  const [name, setName] = useState<string | null>(null)
  const [held, setHeld] = useState(false)
  const [reading, setReading] = useState(0)
  const urgent = list.findIndex((x) => x.urgent)
  const found = list.findIndex((x) => nameOf(x) === name)
  // a line that is no longer true gives way at once, and something urgent takes the place of anything else
  const at = reading ? Math.max(0, found) : urgent >= 0 ? urgent : Math.max(0, found)
  const x = list[at]
  const n = list.length

  useEffect(() => {
    if (!reading) return
    const timer = setTimeout(() => setReading(0), READING_MS)
    return () => clearTimeout(timer)
  }, [reading])
  const next = n > 1 ? nameOf(list[(at + 1) % n]) : null
  const still = held || !!reading || urgent >= 0
  useEffect(() => {
    if (!next || still || matchMedia("(prefers-reduced-motion: reduce)").matches) return
    const timer = setTimeout(() => setName(next), TURN_MS)
    return () => clearTimeout(timer)
  }, [next, still, at])

  const step = (by: number) => {
    setName(nameOf(list[(at + by + n) % n]))
    setReading((r) => r + 1)
  }
  const [fact, advice] = x ? say(x, t, lang) : [t("in_none"), ""]
  const line = (
    <>
      <span aria-hidden="true" className={cx("size-1.5 shrink-0 rounded-[2px]", x?.urgent ? "bg-crit" : x && x.rank >= ALARM ? "bg-accent-500" : "bg-faint")} />
      <span className="insight-say min-w-0">
        <span className={cx("block max-sm:line-clamp-2 sm:truncate", x ? "font-medium text-ink" : "text-faint")}>{fact}</span>
        {advice && <span className="block truncate text-xs leading-[18px] text-mute">{advice}</span>}
      </span>
      {x?.go && <ChevronRight aria-hidden="true" className="size-3.5 shrink-0 text-faint transition-transform max-lg:hidden duration-[120ms] group-hover:translate-x-0.5 group-hover:text-ink" />}
    </>
  )
  const inside = "num group flex min-h-11 min-w-0 max-w-full items-center gap-2.5 px-2 text-left text-[13px] leading-5"
  return (
    <section
      id="insights"
      aria-label={t("in_title")}
      onPointerEnter={(e) => e.pointerType !== "touch" && setHeld(true)}
      onPointerLeave={() => setHeld(false)}
      onFocus={() => setHeld(true)}
      onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && setHeld(false)}
      className={className}
    >
      <div className="flex items-center gap-1">
        <div key={x ? nameOf(x) : "none"} className="insight-in min-w-0 flex-1" data-kind={x?.kind}>
          {!data ? null : x?.go ? (
            <button type="button" onClick={() => go(x.go!)} className={cx(inside, "rounded-md hover:bg-hover", focusRing, "-outline-offset-2")}>
              {line}
            </button>
          ) : (
            <p className={inside}>{line}</p>
          )}
        </div>
        <p className="sr-only" role="status">
          {x?.urgent ? `${fact} ${advice}` : ""}
        </p>
        {n > 1 && (
          <div className="flex shrink-0 items-center text-faint">
            <Step label={t("in_prev")} onClick={() => step(-1)} className="max-lg:hidden">
              <ChevronLeft className="size-3.5" aria-hidden="true" />
            </Step>
            <span className="num min-w-[30px] text-center text-[11px] max-sm:hidden" aria-label={t("in_of", { i: at + 1, n })}>
              {at + 1}/{n}
            </span>
            <Step label={t("in_next")} onClick={() => step(1)}>
              <ChevronRight className="size-3.5" aria-hidden="true" />
            </Step>
          </div>
        )}
      </div>
    </section>
  )
}

function Step({ label, onClick, className, children }: { label: string; onClick: () => void; className?: string; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className={cx("grid size-7 place-items-center rounded-md hover:bg-hover hover:text-ink max-lg:size-11", focusRing, className)}
    >
      {children}
    </button>
  )
}
