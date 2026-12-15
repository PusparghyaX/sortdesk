"use client"

import { useState } from "react"
import { Badge } from "@/components/Badge"
import { Button } from "@/components/Button"
import { Card } from "@/components/Card"
import { Approval } from "@/components/Approval"
import { api, type Answer } from "@/lib/api"
import { useAsOf } from "@/lib/as-of"
import { useI18n } from "@/lib/i18n"
import { useRequest } from "@/lib/use-request"
import { Loading } from "@/components/Illustrations"
import { Notice } from "@/components/Notice"
import { OUTBOX_CHANGED } from "@/components/Outbox"

/** The AI question box. The answer, its numbers' tables and the draft to confirm all stay in this card. */
export function AskCard() {
  const { t } = useI18n()
  const { asOf } = useAsOf()
  const [question, setQuestion] = useState<string | null>(null)
  const text = question ?? t("question_default")
  const [notice, setNotice] = useState<string | null>(null)
  const req = useRequest<Answer>()
  const a = req.data

  return (
    <Card id="ask" className="flex flex-col">
      <h2 className="font-semibold text-gray-900 dark:text-gray-50">{t("ask_title")}</h2>
      <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">{t("ask_hint")}</p>
      <div className="mt-3 empty:hidden"><Notice message={notice} /></div>
      <form
        className="mt-4 flex flex-col gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          setNotice(null)
          req.run(() => api.ask(text, asOf))
        }}
      >
        <textarea
          id="ask-question"
          aria-label={t("question")}
          value={text}
          onChange={(e) => setQuestion(e.target.value)}
          onKeyDown={(e) => {
            // Enter asks, Shift+Enter writes a new line
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault()
              e.currentTarget.form?.requestSubmit()
            }
          }}
          maxLength={500}
          rows={3}
          required
          className="w-full resize-none rounded-md border border-gray-300 bg-white px-2.5 py-2 text-sm text-gray-900 shadow-sm outline-none transition focus:border-indigo-500 focus:ring-2 focus:ring-indigo-200 dark:border-gray-800 dark:bg-gray-950 dark:text-gray-50 dark:focus:ring-indigo-900"
        />
        <Button id="ask-go" type="submit" disabled={req.loading || !asOf}>
          {t("ask")}
        </Button>
      </form>
      <div className="mt-3 flex flex-wrap items-center gap-1.5 text-xs text-gray-500 dark:text-gray-400">
        {t("try_asking")}
        {(["q1", "q2", "q3"] as const).map((k) => (
          <button
            key={k}
            type="button"
            className="rounded border border-gray-200 px-2 py-1 text-left hover:bg-gray-50 dark:border-gray-800 dark:hover:bg-gray-900"
            onClick={() => setQuestion(t(k))}
          >
            {t(k)}
          </button>
        ))}
      </div>

      {(req.loading || req.error || a) && (
        <div id="ask-result" className="mt-5 border-t border-gray-200 pt-4 dark:border-gray-800">
          {req.loading ? (
            <Loading label={t("loading")} />
          ) : req.error ? (
            <p role="alert" className="text-sm text-red-600 dark:text-red-400">
              {t("failed", { why: req.error })}
            </p>
          ) : a ? (
            <>
              <p
                id="ask-answer"
                aria-live="polite"
                className={`whitespace-pre-line text-sm leading-relaxed ${a.kind === "answer" ? "text-gray-900 dark:text-gray-50" : "text-gray-500 dark:text-gray-400"}`}
              >
                {a.text}
              </p>
              <div id="ask-source" className="mt-2 flex flex-wrap items-center gap-2 text-xs text-gray-500 dark:text-gray-400">
                {a.source && (
                  <span>
                    {t("figures_from")} <span className="font-mono">{a.source}</span>
                  </span>
                )}
                <Badge variant="neutral">{a.model ? t("answered_by", { model: a.model }) : t("answered_sql")}</Badge>
              </div>
              {a.numbers.length > 0 && (
                <details id="ask-numbers" className="mt-3 text-sm">
                  <summary className="cursor-pointer text-indigo-600 dark:text-indigo-400">
                    {t("where_numbers")}
                  </summary>
                  <ul className="mt-2 space-y-1 text-xs">
                    {a.numbers.map((n, i) => (
                      <li key={i} className="flex justify-between gap-3">
                        <span className="num font-medium text-gray-900 dark:text-gray-50">{n.value}</span>
                        <span className="text-right font-mono text-gray-500 dark:text-gray-400">{n.source}</span>
                      </li>
                    ))}
                  </ul>
                </details>
              )}
              {a.draft && (
                <div className="mt-4">
                  <Approval
                    id="ask-approval"
                    key={a.thread_id}
                    threadId={a.thread_id}
                    draft={a.draft}
                    onDone={(m) => {
                      req.clear()
                      setNotice(m)
                      window.dispatchEvent(new Event(OUTBOX_CHANGED))
                    }}
                  />
                </div>
              )}
            </>
          ) : null}
        </div>
      )}
    </Card>
  )
}
