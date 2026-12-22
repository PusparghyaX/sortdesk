"use client"

// The four figures of the shift, side by side in one quiet row. Under each, in words, how it stands
// against what it should be by now: arrivals against the plan, sorted against what needed sorting,
// loaded against what trucks due by now were promised, and the queue against the same minute
// yesterday. Only a figure that is behind has colour.
import { Count } from "@/components/Count"
import type { Overview } from "@/lib/api"
import { num } from "@/lib/format"
import { useI18n, type Key } from "@/lib/i18n"
import { cx } from "@/lib/utils"

type T = (key: Key, vars?: Record<string, string | number>) => string
type Card = { key: Key; note: Key; value: number; against: string | null; bad: boolean }

export function cards(d: Overview, t: T): Card[] {
  const flow = d.board.flow
  const now = flow.at(-1) ?? { received: 0, sorted: 0, dispatched: 0, waiting: 0 }
  const toSort = (flow[0]?.waiting ?? 0) + now.received
  const { forecast, due_out, waiting_yesterday } = d.board
  const overPlan = forecast > 0 ? Math.round((now.received / forecast - 1) * 100) : null
  const change = now.waiting - waiting_yesterday
  // rounded down, so 100% is only ever shown for all of it
  const share = (a: number, b: number) => Math.floor((a / b) * 100)
  const versus = (n: number, more: Key, less: Key, even: Key) => (n === 0 ? t(even) : t(n > 0 ? more : less, { n: num(Math.abs(n)) }))
  return [
    {
      key: "kd_in",
      note: "kd_in_note",
      value: now.received,
      against: overPlan === null ? null : versus(overPlan, "kd_more_plan", "kd_less_plan", "kd_even_plan"),
      bad: false,
    },
    {
      key: "kd_sorted",
      note: "kd_sorted_note",
      value: now.sorted,
      against: toSort > 0 ? t("kd_of_sort", { p: share(now.sorted, toSort), n: num(toSort) }) : null,
      bad: false,
    },
    {
      key: "kd_out",
      note: "kd_out_note",
      value: now.dispatched,
      against: due_out > 0 ? t("kd_of_due", { p: share(now.dispatched, due_out), n: num(due_out) }) : t("kd_none_due"),
      bad: due_out > 0 && now.dispatched < due_out,
    },
    {
      key: "kd_wait",
      note: "kd_wait_note",
      value: now.waiting,
      against: versus(change, "kd_more_yday", "kd_less_yday", "kd_even_yday"),
      bad: change > 0,
    },
  ]
}

export function DeskKpis({ data }: { data: Overview | null }) {
  const { t } = useI18n()
  const list = data ? cards(data, t) : null
  return (
    <section aria-label="KPI" id="cards" className="shrink-0 overflow-hidden rounded-xl border border-line bg-raise">
      {/* the hairlines are the grid's gaps, so they fall between the figures in one row or in two */}
      <dl className="grid grid-cols-2 gap-px bg-[var(--grid)] lg:grid-cols-4">
        {(list ?? Array.from({ length: 4 }, () => null)).map((c, i) => (
          <div key={c?.key ?? i} className="min-w-0 bg-raise px-3.5 py-3">
            {c ? (
              <>
                <dt className="truncate text-[13px] text-mute">{t(c.key)}</dt>
                <dd className="flex items-baseline gap-1.5">
                  <span className="num text-[32px] font-medium leading-10 tracking-[-0.03em] text-ink max-sm:text-[26px]">
                    <Count value={c.value} />
                  </span>
                  <span className="text-xs text-faint">{t("unit")}</span>
                </dd>
                {c.against && (
                  <dd className={cx("num text-xs leading-4 sm:truncate", c.bad ? "text-[var(--red)]" : "text-faint")} title={t(c.note)}>
                    {c.against}
                  </dd>
                )}
              </>
            ) : (
              <div className="h-[76px] animate-pulse rounded bg-grid motion-reduce:animate-none" />
            )}
          </div>
        ))}
      </dl>
    </section>
  )
}
