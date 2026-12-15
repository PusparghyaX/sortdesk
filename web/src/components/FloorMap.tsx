"use client"

// The floor as a drawing: parcels move left to right along the belt, each station shows
// its queue as a stack of parcels and its people as figures, and the outbound side shows
// the next trucks coloured by risk. Same look as the floor drawing in docs/brand.
import { Card } from "@/components/Card"
import { hhmm, num } from "@/lib/format"
import { useI18n, type Key } from "@/lib/i18n"
import type { Trip } from "@/lib/api"
import { cx } from "@/lib/utils"

const PER_SQUARE = 100 // parcels per square in a stack
const MAX_SQUARES = 40

function Stack({ x, y, count, hot }: { x: number; y: number; count: number; hot: boolean }) {
  const n = Math.min(MAX_SQUARES, Math.ceil(count / PER_SQUARE))
  const cols = 10
  return (
    <g>
      {Array.from({ length: n }, (_, i) => {
        const c = i % cols
        const r = Math.floor(i / cols)
        return (
          <rect
            key={i}
            x={x + c * 11}
            y={y - r * 11}
            width="9"
            height="9"
            rx="2"
            className={hot ? "fill-amber-400 dark:fill-amber-500" : "fill-indigo-200 dark:fill-indigo-900"}
          />
        )
      })}
    </g>
  )
}

function People({ x, y, n }: { x: number; y: number; n: number }) {
  const shown = Math.min(n, 10)
  return (
    <g className="fill-gray-500 dark:fill-gray-400">
      {Array.from({ length: shown }, (_, i) => (
        <g key={i} transform={`translate(${x + i * 11} ${y})`}>
          <circle cx="4" cy="2.5" r="2.5" />
          <path d="M0 11a4 4 0 0 1 8 0z" />
        </g>
      ))}
    </g>
  )
}

function TruckGlyph({ x, y, level }: { x: number; y: number; level: "high" | "mid" | "ok" }) {
  const tone =
    level === "high"
      ? "fill-red-100 stroke-red-500 dark:fill-red-950"
      : level === "mid"
        ? "fill-amber-100 stroke-amber-500 dark:fill-amber-950"
        : "fill-emerald-50 stroke-emerald-500 dark:fill-emerald-950"
  return (
    <g className={tone} strokeWidth="1.5">
      <rect x={x} y={y} width="22" height="12" rx="2" />
      <path d={`M${x + 23} ${y + 3}h4l3 4v5h-7z`} />
    </g>
  )
}

export function FloorMap({
  queues,
  heads,
  trips = [],
  compact = false,
}: {
  queues: Record<string, number>
  heads: Record<string, number>
  trips?: Trip[]
  compact?: boolean
}) {
  const { t } = useI18n()
  const stations = ["unload", "induct", "manual_sort"] as const
  // the station with the most parcels per person is where the floor is stuck
  const load = (s: string) => (queues[s] ?? 0) / Math.max(1, heads[s] ?? 0)
  const bottleneck = stations.reduce((a, b) => (load(b) > load(a) ? b : a))
  const label = (s: string) => t(`stage_${s}` as Key)
  const next = trips.slice(0, 6)
  // the same bands as the trucks table: the worst truck, then within 70% of it
  const worst = Math.max(1, ...trips.map((x) => x.waiting_sort))
  const level = (i: number, w: number) => (i === 0 ? "high" : w >= worst * 0.7 ? "mid" : "ok") as "high" | "mid" | "ok"

  const station = (s: (typeof stations)[number], x: number) => (
    <g key={s}>
      <text x={x} y="26" className="fill-gray-500 text-[13px] dark:fill-gray-400">
        {label(s)}
      </text>
      <text x={x} y="52" className="fill-gray-900 text-[22px] font-semibold dark:fill-gray-50">
        <tspan className="num">{num(queues[s] ?? 0)}</tspan>
        <tspan dx="5" className="fill-gray-500 text-[12px] font-normal dark:fill-gray-400">
          {t("parcels")}
        </tspan>
      </text>
      {s === bottleneck && (queues[s] ?? 0) > 0 && (
        <g transform={`translate(${x} 62)`}>
          <rect width="62" height="18" rx="9" className="fill-amber-100 dark:fill-amber-950" />
          <text x="31" y="13" textAnchor="middle" className="fill-amber-700 text-[11px] font-semibold dark:fill-amber-400">
            {t("bottleneck")}
          </text>
        </g>
      )}
      <Stack x={x} y={128} count={queues[s] ?? 0} hot={s === bottleneck} />
      <People x={x} y={176} n={heads[s] ?? 0} />
      <text x={x} y="210" className="fill-gray-500 text-[12px] dark:fill-gray-400">
        {t("people", { n: num(heads[s] ?? 0) })}
      </text>
    </g>
  )

  const drawing = (
    <svg viewBox={compact ? "0 0 760 222" : "0 0 1000 222"} className={cx("w-full min-w-[640px]", compact && "max-w-3xl")} role="img" aria-label={t("map_title")}>
      {/* the belt and the parcels moving along it */}
      <path d={compact ? "M8 150H752" : "M8 150H800"} strokeWidth="12" strokeLinecap="round" className="stroke-gray-100 dark:stroke-gray-900" />
      <path
        d={compact ? "M8 150H752" : "M8 150H800"}
        strokeWidth="5"
        strokeLinecap="round"
        strokeDasharray="5 15"
        className="animate-flow stroke-gray-300 motion-reduce:animate-none dark:stroke-gray-700"
      />
      {station("unload", 24)}
      {station("induct", 200)}
      {/* the sorter: a loop with parcels running round it */}
      <g transform="translate(380 0)">
        <text x="0" y="26" className="fill-gray-500 text-[13px] dark:fill-gray-400">
          {t("sorter")}
        </text>
        <text x="0" y="52" className="fill-gray-900 text-[15px] font-semibold dark:fill-gray-50">
          cross-belt
        </text>
        <rect x="0" y="94" width="150" height="56" rx="28" strokeWidth="12" className="fill-none stroke-gray-800 dark:stroke-gray-200" />
        <rect
          x="0"
          y="94"
          width="150"
          height="56"
          rx="28"
          strokeWidth="5"
          strokeDasharray="5 9"
          className="animate-flow fill-none stroke-white motion-reduce:animate-none dark:stroke-gray-900"
        />
      </g>
      {station("manual_sort", 570)}
      {!compact && (
        <g>
          {/* chutes into the trucks */}
          {Array.from({ length: 8 }, (_, i) => (
            <path key={i} d={`M${742 + i * 8} 144V${120 - (i % 2) * 6}`} strokeWidth="2" className="stroke-gray-300 dark:stroke-gray-700" />
          ))}
          <text x="830" y="26" className="fill-gray-500 text-[13px] dark:fill-gray-400">
            {t("outbound")}
          </text>
          {next.map((trip, i) => {
            const r = { level: level(i, trip.waiting_sort) }
            const y = 40 + i * 30
            return (
              <g key={trip.trip_id}>
                <TruckGlyph x={830} y={y} level={r.level} />
                <text
                  x="868"
                  y={y + 10}
                  className={cx(
                    "text-[12px]",
                    r.level === "high"
                      ? "fill-red-600 font-semibold dark:fill-red-400"
                      : r.level === "mid"
                        ? "fill-amber-700 font-semibold dark:fill-amber-400"
                        : "fill-gray-700 dark:fill-gray-300",
                  )}
                >
                  <tspan className="num">{hhmm(trip.cutoff)}</tspan> {trip.hub_th}
                </text>
              </g>
            )
          })}
        </g>
      )}
    </svg>
  )

  if (compact) return <div className="overflow-x-auto">{drawing}</div>
  return (
    <Card id="floor-map">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h2 className="font-semibold text-gray-900 dark:text-gray-50">{t("map_title")}</h2>
          <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">{t("map_hint", { n: PER_SQUARE })}</p>
        </div>
        <ul className="flex flex-wrap gap-4 text-xs text-gray-500 dark:text-gray-400">
          <li className="flex items-center gap-1.5"><span className="size-2.5 rounded-sm bg-red-500" />{t("risk_top")}</li>
          <li className="flex items-center gap-1.5"><span className="size-2.5 rounded-sm bg-amber-500" />{t("risk_watch")}</li>
          <li className="flex items-center gap-1.5"><span className="size-2.5 rounded-sm bg-emerald-500" />{t("risk_ok")}</li>
        </ul>
      </div>
      <div className="mt-4 overflow-x-auto">{drawing}</div>
    </Card>
  )
}
