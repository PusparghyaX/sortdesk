"use client"

import { useEffect, useState } from "react"
import { Card } from "@/components/Card"
import { api, type OutboxRow } from "@/lib/api"
import { useI18n } from "@/lib/i18n"
import { EmptyBin } from "@/components/Illustrations"

export const OUTBOX_CHANGED = "sortdesk:outbox-changed"

/** The messages the lead has confirmed. They wait in a queue; LINE is not connected yet. */
export function Outbox({ version, wide = false }: { version: number; wide?: boolean }) {
  const { t } = useI18n()
  const [rows, setRows] = useState<OutboxRow[]>([])
  const [pushed, setPushed] = useState(0)
  // the ask box lives in the sidebar, so it tells the list by event that a message was confirmed
  useEffect(() => {
    const bump = () => setPushed((n) => n + 1)
    window.addEventListener(OUTBOX_CHANGED, bump)
    return () => window.removeEventListener(OUTBOX_CHANGED, bump)
  }, [])
  useEffect(() => {
    api.outbox().then(setRows).catch(() => setRows([]))
  }, [version, pushed])
  return (
    <Card>
      <h2 className="font-semibold text-gray-900 dark:text-gray-50">{t("outbox_title")}</h2>
      <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">{t("outbox_note")}</p>
      <ul
        id="outbox"
        role="list"
        className={
          wide
            ? "mt-4 grid grid-cols-1 gap-3 text-sm md:grid-cols-2 xl:grid-cols-3"
            : "mt-4 divide-y divide-gray-200 text-sm dark:divide-gray-800"
        }
      >
        {rows.length ? (
          rows.map((r, i) => (
            <li
              key={i}
              className={
                wide
                  ? "rounded-md border border-gray-200 p-3 text-gray-900 dark:border-gray-800 dark:text-gray-50"
                  : "py-2.5 text-gray-900 first:pt-0 last:pb-0 dark:text-gray-50"
              }
            >
              {r.message}
            </li>
          ))
        ) : (
          <li className="flex flex-col items-center gap-1 py-3 text-center text-sm text-gray-500 md:col-span-full dark:text-gray-400">
            <EmptyBin className="mb-1 w-32" />
            <span className="font-medium text-gray-700 dark:text-gray-300">{t("none_yet")}</span>
            <span className="text-xs">{t("outbox_empty_hint")}</span>
          </li>
        )}
      </ul>
    </Card>
  )
}
