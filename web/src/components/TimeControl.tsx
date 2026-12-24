"use client"

// The time the whole page is asked about. TimePicker is the clock in the title bar and opens the day and
// the hour; arrow keys in its field move it by 15 minutes. Transport steps back and forward and sits by the
// strip of the shift. While the clock is the real time, both lead back to now; with a fixed clock Transport
// plays and pauses. While playing, the clock moves one minute once the page has the last minute's figures
// and has shown them for a moment, so a slow server slows the clock instead of piling up requests.
import { ChevronDown, ChevronLeft, ChevronRight, Pause, Play } from "lucide-react"
import { useEffect, useState } from "react"
import { Button } from "@/components/Button"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/Popover"
import { clockMinutes, localInput, shiftLocal } from "@/lib/format"
import { useAsOf } from "@/lib/as-of"
import { useOverview } from "@/lib/use-overview"
import { useI18n } from "@/lib/i18n"
import type { Summary } from "@/lib/api"
import { cx, focusRing } from "@/lib/utils"

const DEMO = "2026-12-13T20:40"
const STEP = 15
/** how long each minute stays on screen while playing */
const TICK_MS = 1500
const bkk = (d: Date) => d.toLocaleDateString("sv-SE", { timeZone: "Asia/Bangkok" })

function daysIn(range: { first: string; last: string } | null): string[] {
  if (!range) return []
  const days: string[] = []
  const last = bkk(new Date(range.last))
  for (let d = new Date(range.first); days.length < 62; d = new Date(d.getTime() + 86400000)) {
    const day = bkk(d)
    if (!days.includes(day)) days.push(day)
    if (day >= last) break
  }
  return days
}

const quick = cx("h-8 rounded-md px-2 text-[13px] text-mute hover:bg-hover hover:text-ink", focusRing)
const step = cx(
  "grid size-8 place-items-center rounded-[10px] text-mute transition-colors duration-[120ms] hover:bg-hover hover:text-ink disabled:opacity-40 max-md:size-11",
  focusRing,
)

export function Transport({ summary }: { summary?: Summary }) {
  const { t } = useI18n()
  const { asOf, setAsOf, range, playing, setPlaying, press, live, behind, toNow } = useAsOf()
  const { loading, error } = useOverview()
  const ready = asOf.length === 16
  const visible = useVisible()

  // the last minute the clock may reach: the end of this shift, or the end of the data
  const end = [summary?.shift_end, range?.last].filter(Boolean).map((v) => clockMinutes(localInput(v!)))
  const atEnd = ready && end.length > 0 && clockMinutes(asOf) >= Math.min(...end)

  useEffect(() => {
    if (live || !playing || !ready || loading || !visible) return
    // a clock that ran on over figures that no longer change would be wrong
    if (atEnd || error) {
      setPlaying(false)
      return
    }
    const timer = setTimeout(() => setAsOf(shiftLocal(asOf, 1)), TICK_MS)
    return () => clearTimeout(timer)
  }, [live, playing, ready, loading, error, visible, atEnd, asOf, setAsOf, setPlaying])

  const label = t(playing ? "time_pause" : "time_play")
  return (
    <div className="-ml-2 flex items-center">
      <button type="button" className={step} aria-label={t("time_prev")} title={t("time_prev")} disabled={!ready} onClick={() => setAsOf(shiftLocal(asOf, -STEP))}>
        <ChevronLeft className="size-4" aria-hidden="true" />
      </button>
      {live ? (
        <button type="button" disabled={!behind} onClick={toNow} className={cx("h-8 rounded-[10px] px-2 text-[13px] font-medium text-ink hover:bg-hover disabled:text-mute disabled:hover:bg-transparent max-md:h-11", focusRing)}>
          {t("jump_now")}
        </button>
      ) : (
        <button
          type="button"
          className={cx(step, "text-ink")}
          aria-label={label}
          title={label}
          aria-pressed={playing}
          disabled={!ready || (atEnd && !playing)}
          onClick={() => press(!playing)}
        >
          {playing ? <Pause className="size-4 fill-current" aria-hidden="true" /> : <Play className="size-4 fill-current" aria-hidden="true" />}
        </button>
      )}
      <button type="button" className={step} aria-label={t("time_next")} title={t("time_next")} disabled={!ready || (live && !behind)} onClick={() => setAsOf(shiftLocal(asOf, STEP))}>
        <ChevronRight className="size-4" aria-hidden="true" />
      </button>
    </div>
  )
}

export function TimePicker({ summary }: { summary?: Summary }) {
  const { t, lang } = useI18n()
  const { asOf, setAsOf, range, setPlaying, live, behind, toNow } = useAsOf()
  const { stale } = useOverview()
  const ready = asOf.length === 16
  const [day, time] = ready ? asOf.split("T") : ["", "--:--"]
  const [draft, setDraft] = useState(time)
  useEffect(() => setDraft(time), [time])
  const locale = lang === "th" ? "th-TH" : "en-GB"
  const dayLabel = (d: string, opts: Intl.DateTimeFormatOptions) =>
    new Date(`${d}T12:00:00Z`).toLocaleDateString(locale, { ...opts, timeZone: "UTC" })
  const days = daysIn(range)
  const lead = days.length ? new Date(`${days[0]}T12:00:00Z`).getUTCDay() : 0

  const apply = (value: string) => {
    const m = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(value.trim())
    if (m) setAsOf(`${day}T${m[1].padStart(2, "0")}:${m[2]}`)
    else setDraft(time)
  }
  const go = (minutes: number) => ready && setAsOf(shiftLocal(asOf, minutes))

  // the clock stops while a time is picked, and stays there: played on, it would leave the moment just chosen
  return (
    <>
      <Popover onOpenChange={(open) => open && setPlaying(false)}>
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-label={t("time_pick")}
            className={cx("flex h-9 shrink-0 items-center gap-2.5 rounded-[10px] px-2.5 transition-colors duration-[120ms] hover:bg-hover data-[state=open]:bg-hover max-md:h-11", focusRing)}
          >
            {live && <span aria-hidden="true" className={cx("size-1.5 rounded-full", behind || stale ? "bg-faint" : "bg-[var(--good)]")} title={behind || stale ? undefined : t("time_live")} />}
            <span className="fig text-[22px] font-medium leading-none text-ink">{time}</span>
            {ready && <span className="text-[13px] leading-none text-mute max-sm:hidden">{dayLabel(day, { weekday: "short", day: "numeric", month: "short" })}</span>}
            <ChevronDown className="size-3.5 text-faint" aria-hidden="true" />
          </button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-[284px] p-4">
          <p className="mb-2 text-xs text-faint">{t("time_day")}</p>
          <div className="grid grid-cols-7 gap-0.5 text-center text-xs" role="group" aria-label={t("time_day")}>
            {Array.from({ length: 7 }, (_, i) => (
              <span key={i} className="pb-1 text-faint">
                {(lang === "th" ? ["อา", "จ", "อ", "พ", "พฤ", "ศ", "ส"] : ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"])[i]}
              </span>
            ))}
            {Array.from({ length: lead }, (_, i) => <span key={`b${i}`} />)}
            {days.map((d) => (
              <button
                key={d}
                type="button"
                aria-pressed={d === day}
                aria-label={dayLabel(d, { day: "numeric", month: "short" })}
                onClick={() => setAsOf(`${d}T${time}`)}
                className={cx("num h-8 rounded-lg text-[13px]", d === day ? "bg-ink font-medium text-page" : "text-mute hover:bg-hover hover:text-ink", focusRing)}
              >
                {Number(d.slice(8))}
              </button>
            ))}
          </div>
          <label htmlFor="as_of" className="mb-1 mt-4 block text-xs text-faint">{t("time_clock")}</label>
          <input
            id="as_of"
            inputMode="numeric"
            autoComplete="off"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={() => apply(draft)}
            onKeyDown={(e) => {
              if (e.key === "Enter") apply(draft)
              if (e.key === "ArrowUp" || e.key === "ArrowDown") {
                e.preventDefault()
                go(e.key === "ArrowUp" ? STEP : -STEP)
              }
            }}
            className="fig h-10 w-full rounded-[10px] border border-line bg-raise px-3 text-base text-ink outline-none focus:border-faint focus:ring-0"
          />
          <div className="-mx-2 mt-3 flex flex-wrap">
            {summary && (
              <>
                <button type="button" className={quick} onClick={() => setAsOf(localInput(summary.shift_start))}>{t("jump_start")}</button>
                {!live && <button type="button" className={quick} onClick={() => setAsOf(localInput(summary.shift_end))}>{t("jump_end")}</button>}
          
    </>
          )}
          <button type="button" className={quick} onClick={() => (live ? toNow() : setAsOf(DEMO))}>{t(live ? "jump_now" : "jump_demo")}</button>
        </div>
      </PopoverContent>
    </Popover>
    {stale && <span id="stale" className="num truncate text-[13px] text-mute max-sm:hidden">{t("stale_at", { at: stale })}</span>}
    {behind > 0 && (
      <span className="flex min-w-0 items-center gap-2 text-[13px] text-mute">
        <span className="num truncate max-xl:hidden">{t("time_past")}</span>
        <Button className="h-8 shrink-0 py-0" onClick={toNow}>{t("time_now")}</Button>
      </span>
    )}
    </>
  )
}

/** Whether the tab is on screen. A hidden tab does not play, so nobody keeps the server busy by leaving it open. */
function useVisible(): boolean {
  const [visible, setVisible] = useState(true)
  useEffect(() => {
    const update = () => setVisible(document.visibilityState === "visible")
    update()
    document.addEventListener("visibilitychange", update)
    return () => document.removeEventListener("visibilitychange", update)
  }, [])
  return visible
}
