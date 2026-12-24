"use client"

import { createContext, useLayoutEffect, useRef, useState } from "react"
import type { OnTime, Trip } from "@/lib/api"
import { minutesBetween, num } from "@/lib/format"
import type { Key, Lang, useI18n } from "@/lib/i18n"

export type T = ReturnType<typeof useI18n>["t"]

/** Closes the detail a button stands in, whether it is a popover or a sheet. */
export const CloseDetail = createContext<() => void>(() => {})

/** A state as a small shape, so it can be told without its colour. On time has none: nothing to say. */
export type Shape = "late" | "full" | "stopped" | "tight" | "short" | "done"
export const shapeOf = (s: OnTime): Shape | null => (s === "ok" ? null : s)

export function Mark({ shape, className }: { shape: Shape; className?: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 10 10" width={10} height={10} className={className ?? "shrink-0"} fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round">
      {shape === "late" && <circle cx={5} cy={5} r={2.75} fill="currentColor" stroke="none" />}
      {shape === "full" && <rect x={2.25} y={2.25} width={5.5} height={5.5} rx={1} fill="currentColor" stroke="none" />}
      {shape === "stopped" && <path d="M3.5 2.5v5M6.5 2.5v5" />}
      {shape === "tight" && <circle cx={5} cy={5} r={2.5} />}
      {shape === "short" && <circle cx={5} cy={5} r={2.75} strokeDasharray="1.2 2.2" />}
      {shape === "done" && <path d="M1.8 5.4 4 7.5l4.2-5" />}
    </svg>
  )
}

export const STATE_WORD: Record<OnTime, Key> = {
  late: "ot_late",
  tight: "ot_tight",
  ok: "ot_ok",
  done: "ot_done",
  short: "ot_short",
  stopped: "ot_stopped",
  full: "ot_full",
}

/** Parcels that would stay behind if nothing changes; 0 for a truck that is fine. */
export const stake = (x: Trip) =>
  x.on_time === "full" ? Math.max(x.left_behind ?? 0, x.will_miss ?? 0) : x.on_time === "late" || x.on_time === "stopped" ? (x.will_miss ?? x.waiting_sort) : 0

/** How loud a row may be: one row on the whole board is `top`, two are `next`, the rest stay calm. */
export type Weight = "top" | "next" | "calm"
export const weigh = (rank: number): Weight => (rank === 0 ? "top" : rank === 1 || rank === 2 ? "next" : "calm")

/** Minutes from the cut-off to the estimated finish, by the clock times shown, so the sum on screen adds up. */
export const behind = (x: Trip) => (x.sorted_by ? minutesBetween(x.cutoff, new Date(Math.floor(Date.parse(x.sorted_by) / 60000) * 60000).toISOString()) : 0)

export const hubOf = (x: { hub_th: string; hub_en: string }, lang: Lang) => (lang === "th" ? x.hub_th : x.hub_en)

export const duration = (t: T, n: number) =>
  n < 60 ? t("dur_m", { m: n }) : n % 60 === 0 ? t("hours", { n: n / 60 }) : t("dur_h", { h: Math.floor(n / 60), m: n % 60 })
/** Minutes stay minutes up to two hours, as the floor says them. */
export const span = (t: T, n: number) => (n < 120 ? t("dur_m", { m: n }) : duration(t, n))
export const timeLeft = (t: T, n: number) => (n < 0 ? t("board_past", { d: duration(t, -n) }) : t("truck_left", { d: duration(t, n) }))
/** The door in a dock's code, 0 for none. */
export const doorNo = (dock: string | null) => Number(dock?.replace(/\D/g, "")) || 0
export const doorName = (t: T, n: number) => (n ? t("in_door", { n }) : t("board_no_door"))
export const trucks = (t: T, n: number) => (n === 1 ? t("board_count_one") : t("board_count", { n: num(n) }))

/** The size of an element, kept up to date. */
export function useSize<E extends HTMLElement>() {
  const ref = useRef<E>(null)
  const [size, setSize] = useState({ w: 0, h: 0 })
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const read = () => setSize((s) => (s.w === el.clientWidth && s.h === el.clientHeight ? s : { w: el.clientWidth, h: el.clientHeight }))
    read()
    const ro = new ResizeObserver(read)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return { ref, ...size }
}

/** The thin line under a row: how much of the work is behind it. */
export function Line({ share, strong, className }: { share: number; strong?: boolean; className?: string }) {
  return (
    <span aria-hidden="true" className={`block h-px overflow-hidden bg-line ${className ?? ""}`}>
      <span
        className={`block h-full origin-left transition-transform duration-500 ease-[cubic-bezier(.2,.8,.2,1)] motion-reduce:transition-none ${strong ? "bg-mute" : "bg-[var(--past)]"}`}
        style={{ transform: `scaleX(${Math.max(0, Math.min(1, share))})` }}
      />
    </span>
  )
}

/** One truck on the board: a name, at most one figure, a line. The whole row opens its detail. */
export type RowData = {
  id: string
  /** the same truck on the 3D floor */
  truck: string
  /** quiet time before the name */
  lead?: string
  name: string
  shape: Shape | null
  figure: string
  weight: Weight
  /** the figure is a quiet fact, not something to act on */
  faint?: boolean
  share: number
  /** the line is the point of the row: a truck being emptied */
  working?: boolean
  /** the figure with its unit, where there is room for it */
  said?: string
  /** the row in one sentence, for a screen reader */
  label: string
  /** the second line on a phone */
  sub?: string
  detail: React.ReactNode
}
