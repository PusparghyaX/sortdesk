"use client"

import { usePathname } from "next/navigation"
import { useEffect } from "react"
import { useI18n } from "@/lib/i18n"

/** The browser tab's words, in the page's language; the exported file can only have the Thai ones. */
export function PageTitle() {
  const { t } = useI18n()
  const path = usePathname()
  useEffect(() => {
    const page = path.startsWith("/handover") ? t("nav_handover") : path.startsWith("/settings") ? t("nav_settings") : null
    document.title = page ? `Sortdesk · ${page}` : t("doc_title")
  }, [t, path])
  return null
}
