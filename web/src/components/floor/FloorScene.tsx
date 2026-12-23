"use client"

// The hub as a scale model on the page: trucks at the doors on the left, unloading, the induct belts, the
// cross-belt sorter, manual sort in front of it, loading and the next trucks on the right. People, trucks,
// waiting parcels and the sorter's state are real figures; how the parcels ride is only the drawing.
// The model is drawn by engine.ts, loaded when the page is up. Labels are HTML in one row under it, each
// on a fine line to its station, so they stay sharp and never cover a person. Without WebGL the same
// five stations are a plain row, or a list on a phone.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import { useTheme } from "next-themes"
import type { Move, Overview } from "@/lib/api"
import { hhmm, num } from "@/lib/format"
import { useI18n } from "@/lib/i18n"
import { unlit, useLitTruck } from "@/lib/truck"
import { cx, focusRing } from "@/lib/utils"
import type { Anchor, FloorEngine } from "./engine"
import { STATIONS, type Box, type Hit, type Role, type Station } from "./layout"
import { floorState, headsAfter, type Doors, type FloorState } from "./model"
import { Tip } from "./Tip"
import { TruckPanel } from "./TruckPanel"

export type { Station } from "./layout"

type Props = {
  data: Overview
  playing: boolean
  selected: Station | null
  onSelect: (s: Station | null) => void
  /** a truck was opened here, so the board can turn to its side */
  onTruck: (side: "in" | "out") => void
  onAsk: (question: string) => void
  preview: Move[] | null
  className?: string
}

type Label = {
  id: Station
  name: string
  people: string | null
  /** the previewed moves change the people here */
  moved: boolean
  note: string
  /** the note on a phone */
  short: string
  stuck: boolean
  alarm: boolean
  words: string
}

const RAIL = 50 // room for the labels under the model
const COMPACT = 620

const useIsoLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect

function useLabels(data: Overview, preview: Move[] | null) {
  const { t } = useI18n()
  const doors = useRef<Doors>(new Map())
  const { state, doors: now } = useMemo(() => floorState(data, preview, doors.current), [data, preview])
  // a truck keeps its door from one reading to the next
  useEffect(() => {
    doors.current = now
  }, [now])
  const labels = useMemo<Label[]>(() => {
    const after = headsAfter(state)
    return STATIONS.map((id) => {
      const stuck = state.stuck === id
      if (id === "sorter") {
        const s = t(state.sorter === "run" ? "sorter_run" : state.sorter === "slow" ? "sorter_slow" : "sorter_down")
        const since = state.since ? ` ${t("sorter_since", { at: hhmm(state.since) })}` : ""
        return { id, name: t("sorter"), people: null, moved: false, note: s + since, short: s, stuck, alarm: state.sorter !== "run", words: t("scene_row_sorter", { name: t("sorter"), state: s.replace("● ", "") + since }) }
      }
      const role = id as Role
      const n = num(state.waiting[role])
      const plan = state.planned[role]
      const name = t(`stage_${role}`)
      return {
        id,
        name,
        people: `${after[role] === state.heads[role] ? "" : `${state.heads[role]}→`}${after[role]}${plan ? `/${plan}` : ""}`,
        moved: after[role] !== state.heads[role],
        note: `${t(role === "load" ? "plan_to_load" : "plan_waiting_short")} ${n}`,
        short: n,
        stuck,
        alarm: false,
        words: t(role === "load" ? "scene_row_load" : "scene_row", { name, have: after[role], plan, n }) + (stuck ? ` · ${t("scene_hold")}` : ""),
      }
    })
  }, [state, t])
  return { state, labels }
}

/** Puts labels of these widths as near their wanted centres as they go without touching. Returns left edges. */
function spread(want: number[], widths: number[], total: number, gap: number): number[] {
  const x = want.map((w, i) => w - widths[i] / 2)
  for (let pass = 0; pass < 60; pass++) {
    let moved = false
    for (let i = 1; i < x.length; i++) {
      const over = x[i - 1] + widths[i - 1] + gap - x[i]
      if (over > 0.5) {
        x[i - 1] -= over / 2
        x[i] += over / 2
        moved = true
      }
    }
    if (x[0] < 0) x[0] = 0
    const end = x.length - 1
    if (x[end] + widths[end] > total) x[end] = total - widths[end]
    if (!moved) break
  }
  return x.map(Math.floor)
}

/** The line from a station to its label: straight down, with a short bend where the label had to give way. */
function leader(a: Anchor, x: number, top: number): string {
  const x0 = Math.round(a.x) + 0.5
  const x1 = Math.abs(x - a.x) < 14 ? x0 : Math.round(x) + 0.5
  const y0 = Math.round(a.y) + 2
  return x1 === x0 ? `M${x0} ${y0}V${top}` : `M${x0} ${y0}V${Math.max(y0, top - 18)}L${x1} ${top - 4}V${top}`
}

export function FloorScene({ data, playing, selected, onSelect, onTruck, onAsk, preview, className }: Props) {
  const { t, lang } = useI18n()
  const { resolvedTheme } = useTheme()
  const { state, labels } = useLabels(data, preview)
  const root = useRef<HTMLDivElement>(null)
  const stage = useRef<HTMLDivElement>(null)
  const engine = useRef<FloorEngine | null>(null)
  const buttons = useRef<Partial<Record<Station, HTMLButtonElement | null>>>({})
  const [size, setSize] = useState({ w: 0, h: 0 })
  const [anchors, setAnchors] = useState<Record<Station, Anchor> | null>(null)
  const [lefts, setLefts] = useState<number[] | null>(null)
  const [widths, setWidths] = useState<number[]>([])
  const { lit, setLit, pinned } = useLitTruck()
  const [point, setPoint] = useState<{ hit: Hit; at: Box } | null>(null)
  const [label, setLabel] = useState<Station | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const mine = useRef("")
  const hover = label ?? (point && point.hit.kind !== "truck" ? point.hit.station : null)
  const [mode, setMode] = useState<"wait" | "live" | "plain">("wait")
  const pick = useRef(onSelect)
  const turn = useRef(onTruck)
  const picked = useRef(selected)
  useEffect(() => {
    pick.current = onSelect
    turn.current = onTruck
    picked.current = selected
  })
  const toggle = useCallback((s: Station | null) => pick.current(s === picked.current ? null : s), [])

  const onHover = useCallback(
    (hit: Hit | null, at: Box | null) => {
      setPoint(hit && at ? { hit, at } : null)
      // a row on the board may have been lit just before the pointer is told to have left
      const last = mine.current
      mine.current = hit?.kind === "truck" ? hit.key : ""
      setLit(mine.current || unlit(last))
    },
    [setLit],
  )
  const onPress = useCallback(
    (hit: Hit | null) => {
      if (hit?.kind !== "truck") {
        setOpen(null)
        return toggle(hit?.station ?? null)
      }
      pick.current(null)
      setOpen((now) => (now === hit.key ? null : hit.key))
      turn.current(hit.key.startsWith("in") ? "in" : "out")
    },
    [toggle],
  )

  const compact = size.w > 0 && size.w < COMPACT

  useIsoLayoutEffect(() => {
    const el = root.current
    if (!el) return
    const read = () => setSize({ w: el.clientWidth, h: el.clientHeight })
    read()
    const watch = new ResizeObserver(read)
    watch.observe(el)
    return () => watch.disconnect()
  }, [])

  useEffect(() => {
    const host = stage.current
    if (!host) return
    let dead = false
    let made: FloorEngine | null = null
    // a canvas of its own for every mount: a context cannot be handed on
    const canvas = document.createElement("canvas")
    canvas.setAttribute("aria-hidden", "true")
    canvas.className = "absolute inset-0 h-full w-full"
    let near = true
    const show = () => made?.setVisible(near && !document.hidden)
    const seen = new IntersectionObserver(([e]) => {
      near = e.isIntersecting
      show()
    })
    import("./engine")
      .then(({ FloorEngine }) => {
        if (dead) return
        const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches
        made = new FloorEngine(canvas, { onHover, onSelect: onPress, onLost: () => setMode("plain"), reduced })
        host.appendChild(canvas)
        engine.current = made
        seen.observe(host)
        document.addEventListener("visibilitychange", show)
        setMode("live")
      })
      .catch(() => !dead && setMode("plain"))
    return () => {
      dead = true
      seen.disconnect()
      document.removeEventListener("visibilitychange", show)
      engine.current = null
      made?.dispose()
      canvas.remove()
    }
  }, [onHover, onPress])

  // the engine is told what changed, in the order it needs it
  useEffect(() => {
    if (mode === "live") engine.current?.setTheme(resolvedTheme === "light" ? "light" : "dark")
  }, [mode, resolvedTheme])
  useEffect(() => {
    if (mode !== "live" || !size.w || !size.h) return
    engine.current?.setSize(size.w, size.h, { top: 0, bottom: RAIL })
    setAnchors(engine.current?.anchors() ?? null)
  }, [mode, size])
  // where the trucks stand is known only once the engine has the new state or size
  const [placed, setPlaced] = useState(0)
  useEffect(() => {
    if (mode !== "live") return
    engine.current?.setState(state)
    setPlaced((n) => n + 1)
  }, [mode, state, anchors])
  useEffect(() => {
    if (mode === "live") engine.current?.setPlaying(playing)
  }, [mode, playing])
  useEffect(() => {
    if (mode === "live") engine.current?.setFocus(hover ?? selected)
  }, [mode, hover, selected])

  useEffect(() => {
    if (mode === "live") engine.current?.setLit(lit ?? open ?? pinned)
  }, [mode, lit, open, pinned])

  // a row pointed at on the board gets the same label over its truck, when the truck is in the picture
  const tip = useMemo(() => {
    if (mode !== "live" || open || pinned) return null
    if (point && point.hit.kind !== "truck") return point.hit.station === selected ? null : point
    const at = lit && engine.current?.truckAt(lit)
    return lit && at ? { hit: { kind: "truck", key: lit } as Hit, at } : null
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a new state may have moved the truck
  }, [mode, open, pinned, point, selected, lit, placed])
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the same
  const panel = useMemo(() => (mode === "live" && open ? (engine.current?.truckAt(open) ?? null) : null), [mode, open, placed])
  // the clock went on and the truck has left
  useEffect(() => {
    if (open && !panel) setOpen(null)
  }, [open, panel])

  useEffect(() => {
    if (process.env.NODE_ENV === "production") return
    ;(window as unknown as { __floorStats?: () => unknown }).__floorStats = () => engine.current?.stats()
  }, [])

  // labels are measured, then spread out under their stations
  useIsoLayoutEffect(() => {
    if (!anchors) return
    const place = () => {
      const wide = STATIONS.map((s) => Math.ceil(buttons.current[s]?.getBoundingClientRect().width ?? 0))
      setWidths((old) => (old.length && old.every((v, i) => v === wide[i]) ? old : wide))
      const next = spread(STATIONS.map((s) => anchors[s].x), wide, size.w, compact ? 1 : 4)
      setLefts((old) => (old && old.every((v, i) => v === next[i]) ? old : next))
    }
    place()
    document.fonts?.ready.then(place)
  }, [anchors, labels, size.w, compact, lang])

  const words = (
    <ol aria-label={t("plan_title")} className="sr-only">
      {labels.map((l) => (
        <li key={l.id}>{l.words}</li>
      ))}
    </ol>
  )

  return (
    <div className={cx("relative", className)}>
      <div ref={root} role="group" aria-label={t("plan_title")} className="relative h-full w-full select-none overflow-hidden">
        {words}
        {mode === "plain" ? (
          <Plain labels={labels} state={state} compact={compact} selected={selected} toggle={toggle} />
        ) : (
          <>
            <div ref={stage} className={cx("absolute inset-0 transition-opacity duration-500", mode === "live" && anchors ? "opacity-100" : "opacity-0")} />
            {mode === "wait" && <p className="absolute inset-0 grid place-items-center text-xs text-faint">{t("scene_loading")}</p>}
            {anchors &&
              labels.map((l, i) => {
                const a = anchors[l.id]
                const on = (hover ?? selected) === l.id
                const top = size.h - RAIL + 2
                return (
                  <div key={l.id} className={cx("transition-opacity duration-200", lefts ? "opacity-100" : "opacity-0")}>
                    <svg aria-hidden="true" className={cx("pointer-events-none absolute inset-0 h-full w-full transition-colors duration-[120ms]", l.stuck ? "text-crit" : on ? "text-mute" : "text-line")}>
                      <path d={leader(a, (lefts?.[i] ?? 0) + (widths[i] ?? 0) / 2, top)} fill="none" stroke="currentColor" strokeOpacity={l.stuck ? 0.65 : 1} />
                    </svg>
                    <button
                      ref={(el) => {
                        buttons.current[l.id] = el
                      }}
                      type="button"
                      aria-pressed={selected === l.id}
                      aria-label={l.words}
                      onClick={() => toggle(l.id)}
                      onPointerEnter={(e) => e.pointerType !== "touch" && setLabel(l.id)}
                      onPointerLeave={() => setLabel(null)}
                      className={cx(
                        "absolute flex h-11 flex-col items-center justify-center whitespace-nowrap rounded-[10px] transition-colors duration-[120ms]",
                        compact ? "min-w-11 px-1.5" : "px-2.5",
                        on && "bg-hover",
                        focusRing,
                        "-outline-offset-2",
                      )}
                      style={{ left: lefts?.[i] ?? 0, top }}
                    >
                      <LabelText l={l} compact={compact} />
                    </button>
                  </div>
                )
              })}
          </>
        )}
      </div>
      {tip && <Tip data={data} hit={tip.hit} at={tip.at} width={size.w} />}
      {open && panel && <TruckPanel data={data} id={open} at={panel} onClose={() => setOpen(null)} onAsk={onAsk} />}
    </div>
  )
}

function LabelText({ l, compact }: { l: Label; compact: boolean }) {
  const { t } = useI18n()
  return (
    <>
      <span className={cx("flex items-baseline gap-1.5 font-medium text-ink", compact ? "text-xs leading-[18px]" : "text-[13px] leading-5")}>
        {l.name}
        {!compact && l.people && <span className={cx("num font-normal", l.moved ? "font-medium text-[var(--acc-ink)]" : "text-mute")}>{l.people}</span>}
      </span>
      <span className={cx("num flex items-baseline gap-1.5 text-xs leading-[18px]", l.alarm ? "text-crit" : "text-mute")}>
        {l.stuck && <span className="font-medium text-crit">{t("bottleneck")}</span>}
        {compact ? l.short : l.note}
      </span>
    </>
  )
}

/** The five stations without the model. */
function Plain({ labels, state, compact, selected, toggle }: { labels: Label[]; state: FloorState; compact: boolean; selected: Station | null; toggle: (s: Station) => void }) {
  const { t } = useI18n()
  const most = Math.max(1, ...Object.values(state.waiting))
  return (
    <div className={cx("flex h-full", compact ? "flex-col justify-center" : "items-start gap-2 pt-[8%]")}>
      {labels.map((l) => {
        const waiting = l.id === "sorter" ? null : state.waiting[l.id]
        return (
          <button
            key={l.id}
            type="button"
            aria-pressed={selected === l.id}
            aria-label={l.words}
            onClick={() => toggle(l.id)}
            className={cx(
              "min-h-11 rounded-[10px] text-left transition-colors duration-[120ms] hover:bg-hover",
              compact ? "flex items-center gap-3 px-2" : "flex min-w-0 flex-1 flex-col gap-1 px-4 py-4",
              selected === l.id && "bg-hover",
              focusRing,
              "-outline-offset-2",
            )}
          >
            <span className={cx("flex items-baseline gap-2 text-[13px] leading-5", compact ? "w-[45%]" : "")}>
              <span className="font-medium text-ink">{l.name}</span>
              {l.people && <span className={cx("num", l.moved ? "text-[var(--acc-ink)]" : "text-mute")}>{l.people}</span>}
            </span>
            {waiting === null ? (
              <span className={cx("text-[13px] leading-5", l.alarm ? "text-crit" : "text-mute")}>{l.note}</span>
            ) : (
              <>
                {!compact && <span className="fig text-2xl leading-8 text-ink">{num(waiting)}</span>}
                <span className={cx("num flex gap-2 text-xs leading-[18px] text-mute", compact && "order-last min-w-14 justify-end")}>
                  {l.stuck && <span className="font-medium text-crit">{t("bottleneck")}</span>}
                  {compact ? num(waiting) : t(l.id === "load" ? "plan_to_load" : "plan_waiting_short")}
                </span>
                <span aria-hidden="true" className={cx("h-1 overflow-hidden rounded-full bg-grid", compact ? "flex-1" : "mt-2 w-full")}>
                  <span className={cx("block h-full rounded-full", l.stuck ? "bg-crit" : "bg-faint")} style={{ width: `${Math.max(waiting ? 2 : 0, (waiting / most) * 100)}%` }} />
                </span>
              </>
            )}
          </button>
        )
      })}
    </div>
  )
}
