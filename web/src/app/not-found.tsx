"use client"

import Link from "next/link"
import { LostParcel } from "@/components/Illustrations"
import { useI18n } from "@/lib/i18n"

export default function NotFound() {
  const { t } = useI18n()
  return (
    <div className="flex flex-col items-center justify-center gap-5 py-16 text-center">
      <LostParcel className="w-72 max-w-full" />
      <div className="flex flex-col gap-1.5">
        <p className="font-mono text-xs tracking-widest text-gray-500 dark:text-gray-400">404</p>
        <h1 className="text-2xl font-semibold text-gray-900 dark:text-gray-50">{t("lost_title")}</h1>
        <p className="text-gray-500 dark:text-gray-400">{t("lost_body")}</p>
      </div>
      <Link
        href="/"
        className="rounded-md bg-indigo-600 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-indigo-500 dark:bg-indigo-500 dark:hover:bg-indigo-600"
      >
        {t("lost_back")}
      </Link>
    </div>
  )
}
