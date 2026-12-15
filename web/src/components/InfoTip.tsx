"use client"

// A small "i" that holds the explanation of a figure, so the page itself keeps to a short label.
import { Info } from "lucide-react"
import { Tooltip } from "@/components/Tooltip"
import { useI18n } from "@/lib/i18n"

export function InfoTip({ text }: { text: string }) {
  const { t } = useI18n()
  return (
    <Tooltip content={text} side="top" showArrow={false} sideOffset={6} triggerAsChild>
      <button type="button" aria-label={`${t("info")}: ${text}`} className="text-gray-400 hover:text-gray-700 dark:text-gray-600 dark:hover:text-gray-300">
        <Info className="size-3.5" aria-hidden="true" />
      </button>
    </Tooltip>
  )
}
