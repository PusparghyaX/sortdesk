"use client"

// The board on a phone: the few trucks to look at first, then every group folded to one line with its count.
import { ChevronDown } from "lucide-react"
import { useState } from "react"
import { cx, focusRing } from "@/lib/utils"
import { Row } from "./Row"
import type { RowData } from "./shared"

export type Fold = { id: string; title: string; note?: string; sum?: string; rows: RowData[] }

export function Folds({ first, folds, empty }: { first?: { title: string; rows: RowData[] }; folds: Fold[]; empty?: React.ReactNode }) {
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set())
  const flip = (id: string) =>
    setOpen((s) => {
      const next = new Set(s)
      if (!next.delete(id)) next.add(id)
      return next
    })
  return (
    <div className="flex flex-col">
      {first && first.rows.length > 0 && (
        <div role="group" aria-label={first.title} className="mb-4">
          <h3 className="text-[12px] leading-[18px] text-mute">{first.title}</h3>
          <div className="-mx-2">
            {first.rows.map((r) => (
              <Row key={r.id} row={r} tall />
            ))}
          </div>
        </div>
      )}
      {empty}
      {folds.map((f) => {
        const on = open.has(f.id)
        return (
          <div key={f.id}>
            <h3 className="sticky top-0 z-10 -mx-2 bg-page">
              <button type="button" aria-expanded={on} onClick={() => flip(f.id)} className={cx("flex h-[48px] w-full items-center gap-2 rounded-md px-2 text-left", focusRing, "-outline-offset-2")}>
                <span className="num text-[15px] font-medium text-ink">{f.title}</span>
                {f.note && <span className="num truncate text-[12px] text-faint">{f.note}</span>}
                <span className="num ml-auto shrink-0 text-[13px] text-mute">{f.sum}</span>
                <ChevronDown aria-hidden="true" className={cx("size-4 shrink-0 text-faint transition-transform duration-[240ms] motion-reduce:transition-none", on && "rotate-180")} />
              </button>
            </h3>
            {on && (
              <div className="-mx-2 pb-3">
                {f.rows.map((r) => (
                  <Row key={r.id} row={{ ...r, sub: undefined }} tall />
                ))}
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}
