"use client"

// The board itself: groups of rows set on one grid, so every head and row lines up across columns.
// A group takes its own column. When there are more groups than columns that can be read, short
// neighbours share one, in order, with an empty line between them. Only when even that is too wide
// does the board scroll sideways.
// Everything is placed by transform, so a truck that moves as the clock runs slides to its new place
// and an open detail stays open.
import { ChevronLeft, ChevronRight } from "lucide-react"
import { useEffect, useRef, useState } from "react"
import { useI18n } from "@/lib/i18n"
import { cx, focusRing } from "@/lib/utils"
import { More, Row } from "./Row"
import { useSize, type RowData } from "./shared"

export type Group = {
  id: string
  title: string
  note?: string
  /** the note is worth a look */
  noteStrong?: boolean
  /** the note in place of rows */
  empty?: string
  label: string
  rows: RowData[]
  /** never shares its column */
  alone?: boolean
  /** its rows say more, so its column is this much wider than the others */
  extra?: number
  /** may continue in a second column when there is width to spare */
  spill?: boolean
}

const GAP = 22
const UNIT = 24
const UNIT_MAX = 28

const size = (g: Group) => 1 + Math.max(1, g.rows.length)

/** Which column each group goes to when a column may hold `cap` lines. */
function pack(groups: Group[], cap: number): Group[][] {
  const cols: Group[][] = []
  let used = 0
  let open = false
  for (const g of groups) {
    const need = Math.min(size(g), cap)
    if (open && !g.alone && used + 1 + need <= cap) {
      cols[cols.length - 1].push(g)
      used += 1 + need
    } else {
      cols.push([g])
      used = need
    }
    open = !g.alone
  }
  return cols
}

/** `min` is the narrowest a column may be to spare a scroll, `loose` its width once the board scrolls anyway. */
export function Columns({ groups, min, want, loose = min, max = 344, children }: { groups: Group[]; min: number; want: number; loose?: number; max?: number; children?: React.ReactNode }) {
  const { ref, w, h } = useSize<HTMLDivElement>()
  /** how far it is scrolled */
  const [seen, setSeen] = useState(0)
  const { t } = useI18n()
  // while the window or a side panel is being resized nothing should trail behind it
  const [still, setStill] = useState(true)
  const timer = useRef<ReturnType<typeof setTimeout>>()

  const inner = Math.max(0, w - 16 - groups.reduce((n, g) => n + (g.extra ?? 0), 0))
  const lines = Math.max(4, Math.floor((h - 2) / UNIT))
  const fits = (width: number) => Math.max(1, Math.floor((inner + GAP) / (width + GAP)))

  // the flattest arrangement that still fits the width: one column per group when there is room
  const arrange = (limit: number) => {
    if (groups.length <= limit) return groups.map((g) => [g])
    for (let cap = 1; cap <= lines; cap++) {
      const cols = pack(groups, cap)
      if (cols.length <= limit && groups.every((g) => g.alone || cap === lines || size(g) <= cap)) return cols
    }
    return null
  }
  const cols = groups.length ? (arrange(fits(want)) ?? arrange(fits(min)) ?? pack(groups, lines)) : []

  // a long group that may continue does so while the columns stay comfortable
  const parts = cols.map(() => 1)
  let spent = 0
  cols.forEach((c, i) => {
    if (!c[0].spill) return
    const extra = c[0].extra ?? 0
    // one or two rows over are better behind "+2" than alone in a column
    while (size(c[0]) > lines + 2 + (parts[i] - 1) * (lines - 1)) {
      const more = parts.reduce((a, b) => a + b, 0) + 1
      if (more * (want + GAP) - GAP > inner - parts[i] * extra) break
      parts[i]++
      spent += extra
    }
  })
  const n = parts.reduce((a, b) => a + b, 0) + (children ? 2 : 0)
  const even = Math.floor((inner - spent + GAP) / Math.max(1, n)) - GAP
  const colW = even < min ? loose : Math.min(max, even)
  const unit = Math.min(UNIT_MAX, Math.max(UNIT, Math.floor((h - 2) / lines)))
  // the left edge and width of every column, a continued group's own columns included
  const lanes: { x: number; w: number }[] = []
  let x = 0
  cols.forEach((c, i) => {
    for (let k = 0; k < parts[i]; k++) {
      const width = colW + (c[0].extra ?? 0)
      lanes.push({ x, w: width })
      x += width + GAP
    }
  })
  const aside = x
  const total = children ? aside + 2 * colW + GAP : Math.max(0, x - GAP)

  useEffect(() => {
    setStill(true)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setStill(false), 250)
    return () => clearTimeout(timer.current)
  }, [w, h])

  const watch = () => setSeen(Math.round(ref.current?.scrollLeft ?? 0))
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(watch, [w, total])
  const edge = { l: seen > 4, r: w > 0 && seen + w < total + 16 - 4 }

  // the trucks out of sight on each side, and whether one of them loses parcels
  const away = { l: 0, r: 0, bad: { l: false, r: false } }
  let first = 0
  cols.forEach((stack, i) => {
    const lane = lanes[first]
    first += parts[i]
    const side = lane.x + lane.w / 2 < seen ? "l" : lane.x + lane.w / 2 > seen + w ? "r" : null
    if (!side) return
    const rows = stack.flatMap((g) => g.rows)
    away[side] += rows.length
    away.bad[side] ||= rows.some((r) => r.shape === "late" || r.shape === "full")
  })

  const at = (col: number, line: number): React.CSSProperties => ({
    width: lanes[col].w + 16,
    height: unit,
    transform: `translate(${lanes[col].x}px, ${line * unit}px)`,
  })
  const cell = cx("absolute left-0 top-0", !still && "transition-transform duration-500 ease-[cubic-bezier(.2,.8,.2,1)] motion-reduce:transition-none")
  const fade = edge.l || edge.r ? `linear-gradient(to right, ${edge.l ? "transparent, #000 40px" : "#000"}, ${edge.r ? "#000 calc(100% - 56px), transparent" : "#000"})` : undefined

  let col = 0
  const step = (to: 1 | -1) => ref.current?.scrollBy({ left: to * w * 0.7, behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" })
  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
    {(["l", "r"] as const).map(
      (side) =>
        edge[side] && away[side] > 0 && (
          <button
            key={side}
            type="button"
            onClick={() => step(side === "r" ? 1 : -1)}
            className={cx(
              "num absolute top-0 z-10 flex h-[24px] items-center gap-0.5 rounded-md bg-page px-2 text-[12px] font-medium hover:text-ink",
              side === "r" ? "-right-2" : "-left-2",
              away.bad[side] ? "text-[var(--acc-ink)]" : "text-mute",
              focusRing,
            )}
          >
            {side === "l" && <ChevronLeft aria-hidden="true" className="size-3.5" />}
            {t("board_more", { n: away[side] })}
            {side === "r" && <ChevronRight aria-hidden="true" className="size-3.5" />}
          </button>
        ),
    )}
    <div
      ref={ref}
      onScroll={watch}
      className="relative -mx-2 min-h-[120px] flex-1 overflow-x-auto overflow-y-hidden [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      style={{ maskImage: fade, WebkitMaskImage: fade }}
    >
      {w > 0 && (
        <div className="relative" style={{ width: total + 16, height: lines * unit + 2 }}>
          {cols.flatMap((stack, c) => {
            const left = col
            col += parts[c]
            let line = 0
            return stack.map((g) => {
              const from = line
              const room = lines - from - 1 + (parts[c] - 1) * (lines - 1)
              const shown = g.rows.length > room ? room - 1 : g.rows.length
              const place = (i: number) => {
                // the head stays above the first column only; the columns after it start under the same line
                const k = from + 1 + i
                return k < lines ? at(left, k) : at(left + 1 + Math.floor((k - lines) / (lines - 1)), 1 + ((k - lines) % (lines - 1)))
              }
              line += 1 + Math.max(1, g.rows.length) + 1
              return (
                <div key={g.id} role="group" aria-label={g.label}>
                  <div key="head" aria-hidden="true" className={cx(cell, "flex items-center justify-between gap-2 whitespace-nowrap px-2")} style={at(left, from)}>
                    <span className="num text-[14px] font-medium text-ink">{g.title}</span>
                    {g.note && <span className={cx("num truncate text-[12px]", g.noteStrong ? "font-medium text-ink" : "text-faint")}>{g.note}</span>}
                  </div>
                  {g.rows.slice(0, shown).map((r, i) => (
                    <div key={r.id} className={cell} style={place(i)}>
                      <Row row={r} />
                    </div>
                  ))}
                  {shown < g.rows.length && (
                    <div key="more" className={cell} style={place(shown)}>
                      <More rows={g.rows.slice(shown)} title={g.title} />
                    </div>
                  )}
                  {!g.rows.length && g.empty && (
                    <div className={cx(cell, "flex items-center px-2 text-[13px] text-faint")} style={place(0)}>
                      {g.empty}
                    </div>
                  )}
                </div>
              )
            })
          })}
          {children && (
            <div className="absolute top-0 px-2" style={{ left: aside, width: total + 16 - aside }}>
              {children}
            </div>
          )}
        </div>
      )}
    </div>
    </div>
  )
}
