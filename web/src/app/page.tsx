"use client"

// The desk: the shift on one screen. The totals in one row, the floor as a live model, the trucks as a
// departure board, and the strip of the shift under them. On a wide screen it fills the window without
// scrolling; on a phone the parts stack, what to decide first.
import { useCallback, useLayoutEffect, useRef } from "react"
import { useAgent } from "@/components/AgentChat"
import { TruckBoard } from "@/components/board/TruckBoard"
import { Briefing } from "@/components/desk/Briefing"
import { Figures } from "@/components/desk/Figures"
import { ShiftStrip } from "@/components/desk/ShiftStrip"
import { StationCard } from "@/components/desk/StationCard"
import { FloorScene } from "@/components/floor/FloorScene"
import { Loading } from "@/components/Illustrations"
import { Part } from "@/components/Part"
import { useAsOf } from "@/lib/as-of"
import { useDeskUi } from "@/lib/desk-ui"
import { useI18n } from "@/lib/i18n"
import { useLayout, useWide } from "@/lib/layout"
import { useOverview } from "@/lib/use-overview"
import { cx } from "@/lib/utils"

export default function Desk() {
  const { t } = useI18n()
  const { data, error, stale, silent, loading, reload } = useOverview()
  // while the clock plays, a reload every minute is expected, so the page does not dim for it
  const { playing, paused, dbError, live, behind } = useAsOf()
  const { board, setBoard, station, setStation, preview, settled } = useDeskUi()
  const { ask, act } = useAgent()
  const { showChat, chat, chatWidth } = useLayout()
  const wide = useWide()
  const floor = useRef<HTMLDivElement>(null)
  const card = useRef<HTMLDivElement>(null)
  // the card stands beside the station's label, on the side with more room, so the station stays in view
  useLayoutEffect(() => {
    const el = card.current
    const label = floor.current?.querySelector<HTMLElement>("[aria-pressed=true]")
    if (!el || !floor.current) return
    const width = floor.current.clientWidth
    const from = label?.offsetLeft ?? width
    const to = from + (label?.offsetWidth ?? 0)
    const left = from + to < width ? to + 12 : from - 12 - el.offsetWidth
    // without the 3D model the labels are at the top, so the card goes under them
    const under = label && label.offsetTop < floor.current.clientHeight / 2 ? label.offsetTop + label.offsetHeight + 8 : null
    el.style.top = under === null ? "" : `${under}px`
    el.style.bottom = under === null ? "60px" : "auto"
    el.style.left = `${Math.max(0, Math.min(left, width - el.offsetWidth))}px`
  }, [station, chat, chatWidth])
  const closeStation = useCallback(() => {
    floor.current?.querySelector<HTMLElement>("[aria-pressed=true]")?.focus({ preventScroll: true })
    setStation(null)
  }, [setStation])
  const askAbout = (question: string) => {
    ask(question)
    showChat()
  }
  // it is asked for again by itself; one missed minute is not worth a word, old figures say how old they are
  const trying = error && t("trying", { why: error })
  const trouble = !trying || (data && live && !behind && !stale) ? null : stale ? `${t("stale_at", { at: stale })} · ${trying}` : trying

  return (
    <div
      className={cx(
        "flex flex-col gap-8 px-4 pb-10 pt-4 lg:h-full lg:min-h-[620px] lg:gap-0 lg:px-7 lg:pb-4 lg:pt-3",
        ((loading && data && !playing) || stale) && "[&>:not([role=alert])]:opacity-70",
      )}
    >
      <h1 className="sr-only">{t("nav_desk")}</h1>
      {trouble && (
        <div role="alert" className="flex items-center gap-4 rounded-2xl bg-raise px-4 py-3 text-[13px] text-ink lg:mb-3">
          <span className="min-w-0 flex-1">{trouble}</span>
          <button type="button" className="font-medium underline underline-offset-4" onClick={reload}>
            {t("retry")}
          </button>
        </div>
      )}
      {silent && !trouble && (
        <p role="alert" className="rounded-2xl bg-raise px-4 py-3 text-[13px] text-ink lg:mb-3">
          {t("no_scans", { at: silent })}
        </p>
      )}
      {!wide && data && (
        <Part name="part_briefing" on={data}>
          <Briefing id="briefing" className="order-1" />
        </Part>
      )}
      <Part name="part_figures" on={data} className="h-[50px] shrink-0 max-lg:order-3">
        <Figures data={data} className="shrink-0 max-lg:order-3" />
      </Part>

      {data ? (
        <>
          <div id="floor" ref={floor} className="relative min-h-0 max-lg:order-4 max-lg:h-[300px] lg:-mx-2 lg:flex-1 sm:max-lg:h-[380px]">
            <Part name="part_floor" on={data} className="h-full">
              <FloorScene data={data} playing={!paused} selected={station} onSelect={setStation} onTruck={setBoard} onAsk={askAbout} preview={preview ?? (settled && settled.on === data ? settled.moves : null)} className="h-full w-full" />
            </Part>
            {station && (
              <div ref={card} className="absolute z-10">
                <Part on={data}>
                  <StationCard
                    station={station}
                    data={data}
                    onClose={closeStation}
                    onPlan={() => {
                      act("moves")
                      showChat()
                    }}
                  />
                </Part>
              </div>
            )}
          </div>
          <Part name="part_board" on={data} className="max-lg:order-2 lg:mt-2 lg:h-[232px] lg:shrink-0">
            <TruckBoard
              data={data}
              // one thing open at a time
              onOpen={() => setStation(null)}
              tab={board}
              onTab={setBoard}
              onAsk={askAbout}
              className="max-lg:order-2 lg:mt-2 lg:h-[232px] lg:shrink-0"
            />
          </Part>
          <Part name="part_strip" on={data} className="max-lg:order-5 lg:mt-3 lg:h-[92px]">
            <ShiftStrip data={data} className="shrink-0 border-line max-lg:order-5 lg:mt-3 lg:h-[92px] lg:border-t lg:pt-3" />
          </Part>
        </>
      ) : (
        !trouble && (
          <div className="grid min-h-60 flex-1 place-items-center">
            <Loading label={dbError ?? t("loading")} />
          </div>
        )
      )}
    </div>
  )
}
