"use client"

// The floor as a flat line of stages: unload, induct, the sorter, manual sort. Each shows its name,
// the parcels waiting, a thin bar against the longest queue, and the people there. Only the stage
// that is stuck (most parcels per person) is marked.
import { ChevronRight } from "lucide-react"
import { Fragment } from "react"
import { Section } from "@/components/Section"
import { num } from "@/lib/format"
import { useI18n, type Key } from "@/lib/i18n"
import { cx } from "@/lib/utils"

const STATIONS = ["unload", "induct", "manual_sort"] as const

function Stage({ name, children }: { name: React.ReactNode; children: React.ReactNode }) {
  return (
    <li className="flex min-w-0 flex-1 flex-col gap-1">
      <span className="flex items-center gap-1.5 text-xs text-gray-500 dark:text-gray-400">{name}</span>
      {children}
    </li>
  )
}

export function FloorMap({
  queues,
  heads,
  bare = false,
}: {
  queues: Record<string, number>
  heads: Record<string, number>
  bare?: boolean
}) {
  const { t } = useI18n()
  const load = (s: string) => (queues[s] ?? 0) / Math.max(1, heads[s] ?? 0)
  const bottleneck = STATIONS.reduce((a, b) => (load(b) > load(a) ? b : a))
  const longest = Math.max(1, ...STATIONS.map((s) => queues[s] ?? 0))
  const stage = (s: (typeof STATIONS)[number]) => {
    const stuck = s === bottleneck && (queues[s] ?? 0) > 0
    return (
      <Stage
        key={s}
        name={
          <>
            {stuck && <span className="size-1.5 rounded-full bg-caution" aria-hidden="true" />}
            {t(`stage_${s}` as Key)}
            {stuck && <span className="text-gray-500 dark:text-gray-400">· {t("bottleneck")}</span>}
          </>
        }
      >
        <span className="num text-xl font-medium tracking-tight">{num(queues[s] ?? 0)}</span>
        <span className="h-0.5 rounded-full bg-gray-200 dark:bg-gray-800">
          <span
            className={cx("block h-full rounded-full", stuck ? "bg-caution" : "bg-gray-400 dark:bg-gray-500")}
            style={{ width: `${((queues[s] ?? 0) / longest) * 100}%` }}
          />
        </span>
        <span className="num text-xs text-gray-500 dark:text-gray-400">{t("people", { n: num(heads[s] ?? 0) })}</span>
      </Stage>
    )
  }
  const sorter = (
    <Stage key="sorter" name={t("sorter")}>
      <span className="text-xl font-medium tracking-tight">cross-belt</span>
      <span className="h-0.5 rounded-full bg-gray-200 dark:bg-gray-800" />
      <span className="text-xs text-gray-500 dark:text-gray-400">&nbsp;</span>
    </Stage>
  )
  const stages = [stage("unload"), stage("induct"), sorter, stage("manual_sort")]
  const line = (
    <ol className="grid grid-cols-2 gap-4 sm:flex sm:items-start sm:gap-2" aria-label={t("map_title")}>
      {stages.map((s, i) => (
        <Fragment key={i}>
          {i > 0 && <ChevronRight className="mt-5 hidden size-4 shrink-0 text-gray-300 sm:block dark:text-gray-700" aria-hidden="true" />}
          {s}
        </Fragment>
      ))}
    </ol>
  )
  if (bare) return line
  return (
    <Section id="floor-map" title={t("map_title")} info={t("map_hint")}>
      {line}
    </Section>
  )
}
