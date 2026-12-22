"use client"

import { useEffect, useState } from "react"
import { Section } from "@/components/Section"
import { api, type OutboxRow } from "@/lib/api"
import { hhmm } from "@/lib/format"
import { useI18n } from "@/lib/i18n"

export const OUTBOX_CHANGED = "sortdesk:outbox-changed"

/** The messages the lead has confirmed. n8n sends them to LINE when it is set up; until then they wait here. */
export function Outbox({ version }: { version: number }) {
  const { t } = useI18n()
  const [rows, setRows] = useState<OutboxRow[]>([])
  const [pushed, setPushed] = useState(0)
  // the assistant is in another part of the page, so it tells the list by event that a message was confirmed
  useEffect(() => {
    const bump = () => setPushed((n) => n + 1)
    window.addEventListener(OUTBOX_CHANGED, bump)
    return () => window.removeEventListener(OUTBOX_CHANGED, bump)
  }, [])
  useEffect(() => {
    api.outbox().then(setRows).catch(() => setRows([]))
  }, [version, pushed])
  return (
    <Section title={t("outbox_title")} info={t("outbox_note")}>
      <ul id="outbox" role="list" className="divide-y divide-gray-200 text-[13px] dark:divide-gray-800">
        {rows.length ? (
          rows.map((r, i) => (
            <li key={i} className="py-2 first:pt-0 last:pb-0">
              {r.message}
              {r.sent_at && (
                <span className="mt-0.5 block text-xs text-gray-500 dark:text-gray-400">
                  {t("outbox_sent", { at: hhmm(r.sent_at) })}
                </span>
              )}
            </li>
          ))
        ) : (
          <li className="text-gray-500 dark:text-gray-400">
            {t("none_yet")} · {t("outbox_empty_hint")}
          </li>
        )}
      </ul>
    </Section>
  )
}
