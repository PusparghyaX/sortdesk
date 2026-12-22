"use client"

// One question, one line: is the queue in front of the sorter growing or shrinking? The parcels
// waiting to be sorted through the shift, drawn over the same shift yesterday, which runs on to the
// end of the shift and so shows what a usual evening still has ahead. The sentence above says what
// the last hour did. A sorter stop is a quiet grey band with its length. Point, touch or use the
// arrow keys to read a moment: both queues, and how fast parcels came in and were sorted.
import { useEffect, useMemo, useRef, useState } from "react"
import type { Board } from "@/lib/api"
import { hhmm, minutesBetween, num } from "@/lib/format"
import { useI18n } from "@/lib/i18n"
import { cx } from "@/lib/utils"

/** the board has a point every 5 minutes; the lines use every second one, which is calmer and loses nothing you can see */
const POINT_MIN = 5
const EVERY = 2
/** a stop shorter than this gets its band but no label */
const LABEL_STOP_MIN = 15
const L = 40
const R = 14
const T = 26
const B = 24
const TIP = 168

type XY = [number, number]

/** A smooth line through every point that never swings above or below its neighbours (monotone cubic). */
function smooth(p: XY[]): string {
  if (p.length < 2) return ""
  const n = p.length
  const d = Array.from({ length: n - 1 }, (_, i) => (p[i + 1][1] - p[i][1]) / Math.max(1e-6, p[i + 1][0] - p[i][0]))
  const m = p.map((_, i) => {
    if (i === 0) return d[0]
    if (i === n - 1) return d[n - 2]
    return d[i - 1] * d[i] <= 0 ? 0 : (2 * d[i - 1] * d[i]) / (d[i - 1] + d[i])
  })
  let out = `M${p[0][0].toFixed(1)},${p[0][1].toFixed(1)}`
  for (let i = 0; i < n - 1; i++) {
    const h = (p[i + 1][0] - p[i][0]) / 3
    out += `C${(p[i][0] + h).toFixed(1)},${(p[i][1] + m[i] * h).toFixed(1)} ${(p[i + 1][0] - h).toFixed(1)},${(p[i + 1][1] - m[i + 1] * h).toFixed(1)} ${p[i + 1][0].toFixed(1)},${p[i + 1][1].toFixed(1)}`
  }
  return out
}

/** A round step that puts two or three lines above the axis. */
function niceStep(max: number) {
  const p = 10 ** Math.floor(Math.log10(max))
  for (const f of [1, 2, 2.5, 5, 10]) if (f * p * 3 >= max) return f * p
  return 10 * p
}
const short = (v: number) => (v >= 1000 ? `${+(v / 1000).toFixed(1)}k` : String(v))

export function FlowChart({ board, shiftEnd, className }: { board: Board; shiftEnd: string; className?: string }) {
  const { t } = useI18n()
  const { flow, yesterday = [], outages } = board
  const box = useRef<HTMLDivElement>(null)
  const [{ w: W, h: H }, setSize] = useState({ w: 0, h: 0 })
  const [hov, setHov] = useState<number | null>(null)

  useEffect(() => {
    const el = box.current
    if (!el) return
    const watch = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }))
    watch.observe(el)
    return () => watch.disconnect()
  }, [])

  const start = flow[0]?.at
  const span = start ? Math.max(1, minutesBetween(start, shiftEnd)) : 1
  // every point on the page's clock: minutes since the shift started
  const now = useMemo(() => flow.map((p) => ({ ...p, min: start ? minutesBetween(start, p.at) : 0 })), [flow, start])
  const drawn = useMemo(() => now.filter((_, i) => i % EVERY === 0 || i === now.length - 1), [now])
  const past = useMemo(
    () => yesterday.map((v, i) => ({ v, min: i * POINT_MIN })).filter((p, i) => p.min <= span && (i % EVERY === 0 || p.min === span)),
    [yesterday, span],
  )
  useEffect(() => setHov(null), [start])
  if (!start || !drawn.length) return null

  const iw = Math.max(1, W - L - R)
  const ih = Math.max(1, H - T - B)
  const step = niceStep(Math.max(100, ...drawn.map((p) => p.waiting), ...past.map((p) => p.v)))
  const top = Math.ceil(Math.max(100, ...drawn.map((p) => p.waiting), ...past.map((p) => p.v)) / step) * step
  const X = (min: number) => L + (min / span) * iw
  const Y = (v: number) => T + (1 - v / top) * ih

  const last = now[now.length - 1]
  const line = smooth(drawn.map((p) => [X(p.min), Y(p.waiting)]))
  const area = line && `${line}L${X(last.min).toFixed(1)},${T + ih}L${X(0)},${T + ih}Z`

  // what the last hour did to the queue, or the shift so far in its first hour
  const from = [...now].reverse().find((p) => p.min <= last.min - 60) ?? now[0]
  const change = last.waiting - from.waiting
  const moved = Math.abs(change) >= Math.max(50, from.waiting * 0.03)
  const when = last.min - from.min >= 55 ? t("fc_last_hour") : t("fc_since_start")

  const hourEvery = iw / (span / 60) < 44 ? 120 : 60
  const hours = Array.from({ length: Math.floor(span / hourEvery) + 1 }, (_, k) => k * hourEvery)
  const clock = (min: number) => hhmm(new Date(new Date(start).getTime() + min * 60000).toISOString())

  const stops = outages.map((o) => ({ from: minutesBetween(start, o.start), to: minutesBetween(start, o.end), slow: o.state === "slow" }))

  // the reading at the pointer: the nearest drawn point, today's while there is one, else yesterday's
  const at = hov === null ? null : hov
  const cur = at === null ? null : (now.find((p) => p.min === at) ?? null)
  const prev = at === null ? null : (yesterday[Math.round(at / POINT_MIN)] ?? null)
  const before = cur ? (now.find((p) => p.min >= cur.min - 15) ?? null) : null
  const rate = (k: "received" | "sorted") => (cur && before && cur.min > before.min ? Math.round((cur[k] - before[k]) / (cur.min - before.min)) : null)
  const stopped = at !== null && stops.some((o) => at > o.from && at <= o.to)
  const steps = [...drawn.map((p) => p.min), ...past.map((p) => p.min).filter((m) => m > last.min)]
  const nearest = (min: number) => steps.reduce((a, b) => (Math.abs(b - min) < Math.abs(a - min) ? b : a))
  const move = (e: React.PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    setHov(nearest(((e.clientX - r.left - L) / iw) * span))
  }
  const key = (e: React.KeyboardEvent) => {
    const i = steps.indexOf(at ?? nearest(last.min))
    if (e.key === "ArrowLeft") setHov(steps[Math.max(0, i - (at === null ? 0 : 1))])
    else if (e.key === "ArrowRight") setHov(steps[Math.min(steps.length - 1, i + 1)])
    else if (e.key === "Escape") setHov(null)
    else return
    e.preventDefault()
  }
  const hx = at === null ? 0 : X(at)
  // the figure at "now" sits in the empty part of the shift still ahead; near the end there is no
  // room there, so it goes above its dot
  const ahead = X(last.min) + 70 < W - R

  return (
    <section id="flow-chart" className={cx("flex min-h-0 flex-col rounded-xl border border-line bg-raise p-3.5", className)}>
      <header className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
        <div>
          <h2 className="text-[13px] text-mute">{t("chart_title")}</h2>
          <p className="num mt-0.5 text-lg font-medium leading-7 tracking-tight text-ink">
            {moved ? t(change > 0 ? "fc_up" : "fc_down", { n: num(Math.abs(change)), when }) : t("fc_flat", { when })}
          </p>
        </div>
        <ul className="flex items-center gap-4 pt-0.5 text-xs text-mute">
          <li className="flex items-center gap-1.5">
            <i aria-hidden="true" className="h-0.5 w-3.5 rounded-full bg-[var(--acc)]" />
            {t("fc_today")}
          </li>
          {past.length > 0 && (
            <li className="flex items-center gap-1.5">
              <i aria-hidden="true" className="h-0.5 w-3.5 rounded-full bg-[var(--past)]" />
              {t("vs_yesterday")}
            </li>
          )}
        </ul>
      </header>

      <div ref={box} className="relative mt-2 min-h-[200px] flex-1 lg:min-h-[120px]">
        <svg
          className="absolute inset-0 h-full w-full touch-pan-y rounded outline-none focus-visible:ring-2 focus-visible:ring-[var(--acc)]"
          role="img"
          tabIndex={0}
          aria-label={t("chart_label", { from: clock(0), to: clock(last.min) })}
          aria-describedby="flow-hint"
          onPointerMove={move}
          onPointerDown={move}
          onPointerLeave={() => setHov(null)}
          onKeyDown={key}
          onBlur={() => setHov(null)}
        >
          {W > 0 && (
            <>
              <defs>
                <linearGradient id="flow-fill" x1="0" x2="0" y1="0" y2="1">
                  <stop offset="0" stopColor="var(--acc)" stopOpacity="var(--area)" />
                  <stop offset="1" stopColor="var(--acc)" stopOpacity="0" />
                </linearGradient>
              </defs>
              {stops.map((o, k) => (
                <g key={k}>
                  <rect x={X(o.from)} y={T} width={Math.max(2, X(o.to) - X(o.from))} height={ih} fill="var(--grid)" />
                  {o.to - o.from >= LABEL_STOP_MIN && (
                    <text
                      x={Math.min(W - R - 60, Math.max(L + 60, X((o.from + o.to) / 2)))}
                      y={T - 9}
                      textAnchor="middle"
                      className="num fill-[var(--mute)] text-[11px]"
                    >
                      {t(o.slow ? "fc_slow" : "fc_stop", { n: o.to - o.from })}
                    </text>
                  )}
                </g>
              ))}
              {Array.from({ length: Math.round(top / step) + 1 }, (_, k) => k * step).map((v) => (
                <g key={v}>
                  <line x1={L} x2={L + iw} y1={Y(v)} y2={Y(v)} stroke="var(--line)" />
                  <text x={L - 10} y={Y(v) + 4} textAnchor="end" className="num fill-[var(--faint)] text-[11px]">
                    {short(v)}
                  </text>
                </g>
              ))}
              {hours.map((m) => (
                <text key={m} x={X(m)} y={H - 5} textAnchor="middle" className="num fill-[var(--faint)] text-[11px]">
                  {clock(m)}
                </text>
              ))}

              {past.length > 1 && (
                <path data-series="yesterday" d={smooth(past.map((p) => [X(p.min), Y(p.v)]))} fill="none" stroke="var(--past)" strokeWidth={1.5} strokeLinecap="round" />
              )}
              <path d={area} fill="url(#flow-fill)" />
              <path data-series="today" d={line} fill="none" stroke="var(--acc)" strokeWidth={2.25} strokeLinejoin="round" strokeLinecap="round" />

              {at === null ? (
                <g>
                  <circle cx={X(last.min)} cy={Y(last.waiting)} r={9} fill="var(--acc)" opacity={0.16} />
                  <circle cx={X(last.min)} cy={Y(last.waiting)} r={4} fill="var(--acc)" stroke="var(--raise)" strokeWidth={2} />
                  <text
                    x={ahead ? X(last.min) + 14 : W - 2}
                    y={ahead ? Math.min(T + ih - 6, Y(last.waiting) + 5) : Y(last.waiting) - 16}
                    textAnchor={ahead ? "start" : "end"}
                    className="flow-now num fill-[var(--ink)] text-[13px] font-medium"
                  >
                    {num(last.waiting)}
                  </text>
                </g>
              ) : (
                <g>
                  <line x1={hx} x2={hx} y1={T} y2={T + ih} stroke="var(--faint)" strokeOpacity={0.5} />
                  {prev !== null && <circle cx={hx} cy={Y(prev)} r={3.5} fill="var(--past)" stroke="var(--raise)" strokeWidth={2} />}
                  {cur && <circle cx={hx} cy={Y(cur.waiting)} r={4.5} fill="var(--acc)" stroke="var(--raise)" strokeWidth={2} />}
                </g>
              )}
            </>
          )}
        </svg>
        {at !== null && (
          <div
            role="tooltip"
            className="num pointer-events-none absolute top-0 rounded-lg border border-line bg-raise px-3 py-2 text-xs shadow-[var(--tip-shadow)]"
            style={{ width: TIP, left: hx + 14 + TIP > W ? hx - 14 - TIP : hx + 14 }}
          >
            <p className="flex justify-between text-faint">
              {clock(at)}
              {stopped && <span>{t("outage")}</span>}
            </p>
            <dl className="mt-1 grid grid-cols-[1fr_auto] gap-x-3 gap-y-0.5 text-mute">
              {cur && (
                <>
                  <dt>{t("fc_today")}</dt>
                  <dd className="text-right font-medium text-ink">{num(cur.waiting)}</dd>
                </>
              )}
              {prev !== null && (
                <>
                  <dt>{t("vs_yesterday")}</dt>
                  <dd className="text-right text-ink">{num(prev)}</dd>
                </>
              )}
              {rate("received") !== null && (
                <>
                  <dt className="mt-1 border-t border-line pt-1">{t("fc_in")}</dt>
                  <dd className="mt-1 border-t border-line pt-1 text-right text-ink">{t("fc_per_min", { n: num(rate("received")!) })}</dd>
                  <dt>{t("fc_sorted")}</dt>
                  <dd className="text-right text-ink">{t("fc_per_min", { n: num(rate("sorted")!) })}</dd>
                </>
              )}
            </dl>
          </div>
        )}
      </div>
      <p id="flow-hint" className="sr-only">
        {t("chart_hint")}
      </p>
      <table className="sr-only">
        <caption>{t("chart_title")}</caption>
        <thead>
          <tr>
            <th scope="col">{t("chart_time")}</th>
            <th scope="col">{t("fc_today")}</th>
            <th scope="col">{t("vs_yesterday")}</th>
          </tr>
        </thead>
        <tbody>
          {now
            .filter((_, i) => i % 12 === 0 || i === now.length - 1)
            .map((p) => (
              <tr key={p.at}>
                <th scope="row">{hhmm(p.at)}</th>
                <td>{num(p.waiting)}</td>
                <td>{yesterday.length ? num(yesterday[Math.round(p.min / POINT_MIN)] ?? 0) : "–"}</td>
              </tr>
            ))}
        </tbody>
      </table>
    </section>
  )
}
