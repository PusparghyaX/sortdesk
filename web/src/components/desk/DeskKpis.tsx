"use client"

// The four figures of the shift. Under each, in words, how it stands against what it should be by
// now: arrivals against the plan, sorted against what needed sorting, loaded against what trucks due
// by now were promised, and the queue against the same minute yesterday. Beside it, a small line of
// how it went through the shift: the pace for the first three, the length of the queue for the last.
// The figures are the last point of the chart below, so the cards and the chart always agree.
import { Count } from "@/components/Count"
import type { FlowPoint, Overview } from "@/lib/api"
import { num } from "@/lib/format"
import { useI18n, type Key } from "@/lib/i18n"
import { cx } from "@/lib/utils"

type T = (key: Key, vars?: Record<string, string | number>) => string
type Card = { key: Key; note: Key; color: string; value: number; against: string | null; bad: boolean; line: number[] }

/** Parcels per five minutes over the shift, each point averaged over the half hour up to it. */
function pace(flow: FlowPoint[], key: "received" | "sorted" | "dispatched"): number[] {
  // the last point is the chosen minute, so its step can be shorter than five minutes; leave it out
  const steps = flow.slice(1, -1).map((p, i) => p[key] - flow[i][key])
  return steps.map((_, i) => {
    const near = steps.slice(Math.max(0, i - 5), i + 1)
    return near.reduce((a, b) => a + b, 0) / near.length
  })
}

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
      color: "var(--s-in)",
      value: now.received,
      against: overPlan === null ? null : versus(overPlan, "kd_more_plan", "kd_less_plan", "kd_even_plan"),
      bad: false,
      line: pace(flow, "received"),
    },
    {
      key: "kd_sorted",
      note: "kd_sorted_note",
      color: "var(--acc)",
      value: now.sorted,
      against: toSort > 0 ? t("kd_of_sort", { p: share(now.sorted, toSort), n: num(toSort) }) : null,
      bad: false,
      line: pace(flow, "sorted"),
    },
    {
      key: "kd_out",
      note: "kd_out_note",
      color: "var(--s-ld)",
      value: now.dispatched,
      against: due_out > 0 ? t("kd_of_due", { p: share(now.dispatched, due_out), n: num(due_out) }) : t("kd_none_due"),
      bad: due_out > 0 && now.dispatched < due_out,
      line: pace(flow, "dispatched"),
    },
    {
      key: "kd_wait",
      note: "kd_wait_note",
      color: "var(--red)",
      value: now.waiting,
      against: versus(change, "kd_more_yday", "kd_less_yday", "kd_even_yday"),
      bad: change > 0,
      line: flow.map((p) => p.waiting),
    },
  ]
}

const W = 84
const H = 28

function Spark({ line, color }: { line: number[]; color: string }) {
  const top = Math.max(...line)
  if (line.length < 3 || top <= 0) return null
  const at = (v: number, i: number) => [2 + (i / (line.length - 1)) * (W - 6), H - 3 - (Math.max(0, v) / top) * (H - 6)] as const
  const [x, y] = at(line[line.length - 1], line.length - 1)
  return (
    <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} className="kpi-spark ml-auto shrink-0 self-center" aria-hidden="true">
      <polyline
        points={line.map((v, i) => at(v, i).map((n) => n.toFixed(1)).join(",")).join(" ")}
        fill="none"
        stroke={color}
        strokeWidth={1.5}
        strokeLinejoin="round"
        strokeLinecap="round"
      />
      <circle cx={x} cy={y} r={2} fill={color} />
    </svg>
  )
}

export function DeskKpis({ data }: { data: Overview | null }) {
  const { t } = useI18n()
  const list = data ? cards(data, t) : null
  return (
    <section aria-label="KPI" id="cards">
      <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {(list ?? Array.from({ length: 4 }, () => null)).map((c, i) => (
          <div key={c?.key ?? i} className="kpi min-w-0 rounded-xl border border-line bg-raise px-3 py-2.5 sm:px-4">
            {c ? (
              <>
                <dt className="flex items-center gap-2 whitespace-nowrap text-[13px] text-mute">
                  <span className="size-2 shrink-0 rounded-[2px]" style={{ background: c.color }} aria-hidden="true" />
                  <span className="truncate">{t(c.key)}</span>
                </dt>
                <dd className="flex items-end gap-1">
                  <span className="num text-[28px] font-medium leading-9 tracking-tight text-ink max-sm:text-2xl">
                    <Count value={c.value} />
                  </span>
                  <span className="pb-1 text-[13px] text-faint">{t("unit")}</span>
                  <Spark line={c.line} color={c.color} />
                </dd>
                {c.against && (
                  <dd className={cx("num text-xs leading-4 sm:truncate", c.bad ? "text-[var(--red)]" : "text-mute")} title={t(c.note)}>
                    {c.against}
                  </dd>
                )}
              </>
            ) : (
              <div className="h-[72px] animate-pulse rounded bg-grid motion-reduce:animate-none" />
            )}
          </div>
        ))}
      </dl>
    </section>
  )
}
