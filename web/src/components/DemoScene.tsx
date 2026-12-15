"use client"

// A card in the sidebar that takes the page to the demo scene: 13 Dec at 20:40, the night
// the 12.12 sale reaches the hub, with the sorter stopped earlier and induct short of people.
import { useAsOf } from "@/lib/as-of"
import { useI18n } from "@/lib/i18n"

const SCENE = "2026-12-13T20:40"

export function DemoScene() {
  const { t } = useI18n()
  const { asOf, setAsOf, range } = useAsOf()
  if (!range) return null
  const inData = new Date(`${SCENE}:00+07:00`) <= new Date(range.last) && new Date(`${SCENE}:00+07:00`) >= new Date(range.first)
  if (!inData) return null
  const here = asOf === SCENE
  return (
    <div className="relative overflow-hidden rounded-lg border border-gray-200 bg-gradient-to-br from-indigo-50 to-white p-3 dark:border-gray-800 dark:from-indigo-950/60 dark:to-gray-950">
      <svg viewBox="0 0 220 54" className="mb-2 w-full" aria-hidden="true">
        <rect x="4" y="30" width="212" height="10" rx="5" className="fill-white stroke-gray-200 dark:fill-gray-900 dark:stroke-gray-800" />
        <g className="animate-belt motion-reduce:animate-none">
          {[-36, 4, 44, 84, 124, 164, 204].map((x, i) => (
            <rect key={x} x={x} y={i % 2 ? 14 : 19} width={i % 2 ? 14 : 11} height={i % 2 ? 16 : 11} rx="2" className={i === 3 ? "fill-indigo-500" : "fill-indigo-200 dark:fill-indigo-800"} />
          ))}
        </g>
        <text x="216" y="11" textAnchor="end" className="fill-indigo-600 text-[12px] font-bold dark:fill-indigo-300">12.12</text>
      </svg>
      <p className="text-sm font-semibold text-gray-900 dark:text-gray-50">{t("demo_title")}</p>
      <p className="mt-0.5 text-xs leading-relaxed text-gray-500 dark:text-gray-400">{t("demo_body")}</p>
      {!here && (
        <button
          type="button"
          onClick={() => setAsOf(SCENE)}
          className="mt-2 text-xs font-semibold text-indigo-600 hover:underline dark:text-indigo-400"
        >
          {t("demo_go")} →
        </button>
      )}
    </div>
  )
}
