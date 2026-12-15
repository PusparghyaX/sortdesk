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
    <div className="rounded-lg border border-gray-200 bg-gray-50 p-3 dark:border-gray-800 dark:bg-gray-900/40">
      <p className="text-sm font-semibold text-gray-900 dark:text-gray-50">{t("demo_title")}</p>
      <p className="mt-0.5 line-clamp-2 text-xs leading-relaxed text-gray-500 dark:text-gray-400">{t("demo_body")}</p>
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
