"use client"

import { useI18n } from "@/lib/i18n"
import { cx, focusRing } from "@/lib/utils"

export function LangSwitch({ className }: { className?: string }) {
  const { t, lang, setLang } = useI18n()
  return (
    <div className={cx("flex gap-0.5", className)} role="group" aria-label={t("lang")}>
      {(["th", "en"] as const).map((l) => (
        <button
          key={l}
          type="button"
          aria-pressed={lang === l}
          onClick={() => setLang(l)}
          className={cx(
            "h-8 min-w-8 rounded-lg px-1.5 transition-colors max-lg:h-11 max-lg:min-w-11",
            lang === l ? "bg-grid font-medium text-ink" : "text-faint hover:text-ink",
            focusRing,
          )}
        >
          {l === "th" ? "ไทย" : "EN"}
        </button>
      ))}
    </div>
  )
}
