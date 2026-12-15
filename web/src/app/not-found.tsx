"use client"

import Link from "next/link"
import { Button } from "@/components/Button"
import { useI18n } from "@/lib/i18n"

export default function NotFound() {
  const { t } = useI18n()
  return (
    <div className="flex flex-col items-start gap-3 py-16">
      <p className="num font-mono text-xs text-gray-500 dark:text-gray-400">404</p>
      <h2 className="text-xl font-medium tracking-tight">{t("lost_title")}</h2>
      <p className="text-[13px] text-gray-500 dark:text-gray-400">{t("lost_body")}</p>
      <Button asChild>
        <Link href="/">{t("lost_back")}</Link>
      </Button>
    </div>
  )
}
