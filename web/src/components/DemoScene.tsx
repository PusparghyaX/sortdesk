"use client"

// A shortcut in the assistant panel to the demo scene: 13 Dec at 20:40, the night the 12.12 sale
// reaches the hub, with the sorter stopped earlier and induct short of people.
import { useAsOf } from "@/lib/as-of"
import { useI18n } from "@/lib/i18n"
import { InfoTip } from "@/components/InfoTip"

const SCENE = "2026-12-13T20:40"

export function DemoScene() {
  const { t } = useI18n()
  const { asOf, setAsOf, range } = useAsOf()
  if (!range) return null
  const at = new Date(`${SCENE}:00+07:00`)
  if (at < new Date(range.first) || at > new Date(range.last)) return null
  return (
    <div className="flex items-center gap-2 border-t border-gray-200 pt-3 text-[13px] text-gray-500 dark:border-gray-800 dark:text-gray-400">
      <span>{t("demo_title")}</span>
      <InfoTip text={t("demo_body")} />
      {asOf !== SCENE && (
        <button type="button" onClick={() => setAsOf(SCENE)} className="ml-auto text-gray-900 underline-offset-2 hover:underline dark:text-gray-50">
          {t("demo_go")}
        </button>
      )}
    </div>
  )
}
