"use client"

import { ChevronLeft } from "lucide-react"
import { useState } from "react"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/Popover"
import { useI18n } from "@/lib/i18n"
import { unlit, useLitTruck } from "@/lib/truck"
import { cx, focusRing } from "@/lib/utils"
import { Line, Mark, type RowData } from "./shared"

export const panel =
  "w-[320px] max-w-[calc(100vw-24px)] rounded-2xl bg-pop p-4 shadow-[var(--tip-shadow)] dark:shadow-[var(--tip-shadow)] " +
  "max-h-[var(--radix-popover-content-available-height)] overflow-y-auto motion-reduce:animate-none"

function Inside({ row, tall }: { row: RowData; tall?: boolean }) {
  const ink = row.weight === "top" ? "text-crit" : row.weight === "next" ? "text-ink" : row.faint ? "text-faint" : "text-mute"
  return (
    <>
      <span className="flex min-w-0 flex-1 items-center gap-1.5">
        {row.lead && <span className="num shrink-0 text-[12px] text-faint">{row.lead}</span>}
        <span className="min-w-0 flex-1">
          <span className={cx("block truncate", tall ? "text-[14px] leading-[22px]" : "text-[13px] leading-[20px]", row.weight === "calm" ? (row.faint ? "text-mute" : "text-ink") : "font-medium text-ink")}>
            {row.name}
          </span>
          {tall && row.sub && <span className="num block truncate text-[12px] leading-[18px] text-faint">{row.sub}</span>}
        </span>
        <span className={cx("num flex shrink-0 items-center gap-1 text-[13px]", tall && "text-[14px]", ink, row.weight !== "calm" && "font-semibold")}>
          {row.shape && <Mark shape={row.shape} className={cx("shrink-0", row.weight === "top" ? "" : "text-faint")} />}
          {tall ? (row.said ?? row.figure) : row.figure}
        </span>
      </span>
      <Line share={row.faint && row.share === 1 ? 0 : row.share} strong={row.weight !== "calm" || row.working} className="absolute inset-x-2 bottom-0" />
    </>
  )
}

const base = "group relative flex w-full items-center rounded-md px-2 text-left transition-colors duration-[120ms] hover:bg-hover data-[state=open]:bg-hover data-[lit=true]:bg-hover"

/** Lights the truck on the 3D floor while its row is pointed at or has the focus. */
function usePoint(row: RowData) {
  const { lit, setLit } = useLitTruck()
  return {
    "data-lit": lit === row.truck,
    "data-truck": row.truck,
    onPointerEnter: (e: React.PointerEvent) => e.pointerType !== "touch" && setLit(row.truck),
    onPointerLeave: () => setLit(unlit(row.truck)),
    onFocus: (e: React.FocusEvent) => e.currentTarget.matches(":focus-visible") && setLit(row.truck),
    onBlur: () => setLit(unlit(row.truck)),
  }
}

export function Row({ row, tall }: { row: RowData; tall?: boolean }) {
  const point = usePoint(row)
  const { setPinned } = useLitTruck()
  return (
    <Popover onOpenChange={(open) => setPinned(open ? row.truck : unlit(row.truck))}>
      <PopoverTrigger {...point} aria-label={row.label} title={tall ? undefined : row.name} className={cx(base, tall ? "min-h-[48px] py-1.5" : "h-full", focusRing, "-outline-offset-2")}>
        <Inside row={row} tall={tall} />
      </PopoverTrigger>
      <PopoverContent align="center" sideOffset={8} collisionPadding={12} aria-label={row.name} className={panel}>
        {row.detail}
      </PopoverContent>
    </Popover>
  )
}

function Item({ row, onPick }: { row: RowData; onPick: () => void }) {
  const point = usePoint(row)
  return (
    <button {...point} type="button" aria-label={row.label} onClick={onPick} className={cx(base, "h-[36px] max-md:h-[44px]", focusRing, "-outline-offset-2")}>
      <Inside row={row} />
    </button>
  )
}

/** The rows a column has no room for. Each opens its detail in the same panel. */
export function More({ rows, title }: { rows: RowData[]; title: string }) {
  const { t } = useI18n()
  const { lit, setLit, setPinned } = useLitTruck()
  const [pick, setPick] = useState<string | null>(null)
  const picked = rows.find((r) => r.id === pick)
  return (
    <Popover
      onOpenChange={(open) => {
        if (open) setPick(null)
        else {
          setPinned(null)
          setLit(null)
        }
      }}
    >
      <PopoverTrigger data-trucks={rows.map((r) => r.truck).join(" ")} data-lit={rows.some((r) => r.truck === lit)} className={cx(base, "h-full text-[12px] text-mute hover:text-ink", focusRing, "-outline-offset-2")}>{t("board_more", { n: rows.length })}</PopoverTrigger>
      <PopoverContent align="center" sideOffset={8} collisionPadding={12} aria-label={t("board_more_of", { head: title })} className={cx(panel, !picked && "p-2")}>
        {picked ? (
          <>
            <button type="button" autoFocus onClick={() => {
                setPick(null)
                setPinned(null)
              }} className={cx("-ml-1 mb-2 flex h-[28px] items-center gap-1 rounded-md pr-2 text-[12px] text-mute hover:text-ink", focusRing)}>
              <ChevronLeft aria-hidden="true" className="size-4" />
              {t("board_back")}
            </button>
            {picked.detail}
          </>
        ) : (
          <>
            <p className="px-2 pb-1 pt-1 text-[12px] leading-[18px] text-faint">{t("board_more_of", { head: title })}</p>
            {rows.map((r) => (
              <Item key={r.id} row={r} onPick={() => {
                  setPick(r.id)
                  setPinned(r.truck)
                  // the row goes away without losing the focus first
                  setLit(null)
                }} />
            ))}
          </>
        )}
      </PopoverContent>
    </Popover>
  )
}
