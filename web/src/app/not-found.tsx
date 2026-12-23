"use client"

import Link from "next/link"
import { Button } from "@/components/Button"
import { MascotFigure } from "@/components/Mascot"
import { useI18n } from "@/lib/i18n"

export default function NotFound() {
  const { t } = useI18n()
  return (
    <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center">
      <MascotFigure className="mb-2 size-32" />
      <p className="num mt-2 text-xs text-faint">404</p>
      <h1 className="text-xl font-medium tracking-tight text-ink">{t("lost_title")}</h1>
      <p className="text-[13px] text-mute">{t("lost_body")}</p>
      <Button asChild className="mt-3">
        <Link href="/">{t("lost_back")}</Link>
      </Button>
    </div>
  )
}
