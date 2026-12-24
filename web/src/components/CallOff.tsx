"use client"

// Calls a confirmed order off: the message for the team first, then a second press. What it was expected to
// bring goes out of the figures, and the order stays on the lists as called off.
import { useState } from "react"
import { Button } from "@/components/Button"
import { Tell } from "@/components/Decide"
import { api, ApiError } from "@/lib/api"
import { useAsOf } from "@/lib/as-of"
import { OUTBOX_CHANGED } from "@/lib/events"
import { localInput } from "@/lib/format"
import { callOff, givenBy, useGiven } from "@/lib/given"
import { useI18n } from "@/lib/i18n"
import type { OrderLine } from "@/lib/outbox"
import { shiftEnd } from "@/lib/shift"
import { useOverview } from "@/lib/use-overview"
import { cx, focusRing } from "@/lib/utils"

/** Whether calling it off still changes anything: it counts, and its truck or its shift is still here. */
function useStands(x: OrderLine): boolean {
  const { asOf, behind } = useAsOf()
  const { data } = useOverview()
  const given = useGiven()
  if (!asOf || behind > 0 || x.cancelled || !data) return false
  const now = givenBy(given, `${asOf}:00+07:00`)
  const o = x.order
  if (o) return now.orders.some((g) => g.trip_id === o.trip_id && g.kind === o.kind && g.at === o.at) && [...data.trips, ...data.loading].some((r) => r.trip_id === o.trip_id)
  return !!x.moves && now.moves.some((g) => g.at === x.moves!.at) && shiftEnd(localInput(x.at)) > asOf
}

export function CallOff({ line, className }: { line: OrderLine; className?: string }) {
  const { t, lang } = useI18n()
  const { asOf } = useAsOf()
  const stands = useStands(line)
  const [text, setText] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState(false)

  if (done && text)
    return (
      <div className={className}>
        <p className="num mt-3 text-[13px] leading-5 text-ink">{text}</p>
        <Tell message={text} kept="off_tell" />
      </div>
    )
  if (!stands) return null

  const send = async (confirm: boolean) => {
    setBusy(true)
    setError(null)
    try {
      const got = await api.cancelOrder({ outbox_id: line.id, as_of: asOf, lang, order: line.order ?? undefined, moves: line.moves ?? undefined, confirm })
      setText(got.text)
      if (confirm) {
        setDone(true)
        callOff(line.id, got.at)
        window.dispatchEvent(new Event(OUTBOX_CHANGED))
      }
    } catch (e) {
      // the server says what is wrong in Thai; the other language gets the plain words
      setError(e instanceof ApiError && e.status === 409 && lang === "th" ? e.message : t("off_failed"))
    } finally {
      setBusy(false)
    }
  }

  if (text === null)
    return (
      <div className={className}>
        <button type="button" disabled={busy} onClick={() => send(false)} className={cx("-ml-1.5 mt-1 h-8 rounded-md px-1.5 text-[13px] text-mute underline-offset-4 hover:text-ink hover:underline max-lg:h-11", focusRing)}>
          {t("off_ask")}
        </button>
        {error && <p role="alert" className="text-[13px] leading-5 text-ink">{error}</p>}
      </div>
    )
  return (
    <div role="group" aria-label={t("off_ask")} className={cx("mt-3 border-t border-line pt-3", className)}>
      <p className="text-[13px] font-medium leading-5 text-ink">{t("off_title")}</p>
      <p className="num mt-1 text-[13px] leading-5 text-mute">{text}</p>
      {error && <p role="alert" className="mt-2 text-[13px] leading-5 text-ink">{error}</p>}
      <div className="mt-2.5 flex gap-2">
        <Button autoFocus className="flex-1" disabled={busy} onClick={() => send(true)}>
          {t("off_confirm")}
        </Button>
        <Button variant="secondary" disabled={busy} onClick={() => setText(null)}>
          {t("off_keep")}
        </Button>
      </div>
    </div>
  )
}
