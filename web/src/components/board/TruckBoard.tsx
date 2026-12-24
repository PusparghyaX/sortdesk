"use client"

// The trucks, as a departure board. Leaving: one group per cut-off time, what is being loaded first.
// Arriving: one column per door with who is unloading and who waits behind, then the trucks on the way.
// The header says how the whole board stands; inside it only the one or two worst trucks are loud.
import type { Overview } from "@/lib/api"
import { num } from "@/lib/format"
import { useI18n } from "@/lib/i18n"
import { sortPace } from "@/lib/pace"
import { cx, focusRing } from "@/lib/utils"
import { Arriving, ArrivingSentence } from "./Arriving"
import { Leaving, LeavingSentence } from "./Leaving"
import { stake, useSize } from "./shared"

/** narrower than this the board is a list */
const LIST_BELOW = 560

export function TruckBoard({
  data,
  tab,
  onTab,
  onAsk,
  onOpen,
  className,
}: {
  data: Overview
  tab: "out" | "in"
  onTab: (t: "out" | "in") => void
  onAsk: (question: string) => void
  /** something on the board was pressed */
  onOpen: () => void
  className?: string
}) {
  const { t } = useI18n()
  const { ref, w } = useSize<HTMLDivElement>()
  const phone = w > 0 && w < LIST_BELOW
  const pace = sortPace(data.board)
  const more = Math.round(data.board.boost ?? 0)
  const rate = pace.down ? t("pace_down") : t("pace_note", { n: num(Math.round(pace.perMin)) })
  const note = more && !pace.down ? `${rate} · ${t("pace_more", { n: num(more) })}` : rate
  const missing = data.trips.some((x) => stake(x) > 0)

  const tabs = (
    <div role="group" aria-label={t("trucks_pick")} className={cx("flex shrink-0 gap-0.5", !phone && "-ml-2.5")}>
      {(["out", "in"] as const).map((x) => (
        <button
          key={x}
          type="button"
          aria-pressed={tab === x}
          onClick={() => onTab(x)}
          className={cx(
            "rounded-lg px-2.5 text-[13px] text-mute transition-colors duration-[120ms] hover:text-ink aria-pressed:bg-grid aria-pressed:font-medium aria-pressed:text-ink",
            phone ? "h-[44px] flex-1 text-[14px]" : "h-[28px]",
            focusRing,
          )}
        >
          {t(x === "out" ? "trucks_tab_out" : "trucks_tab_in")}
        </button>
      ))}
    </div>
  )

  return (
    <section id="trips" onClickCapture={onOpen} className={cx("flex min-h-0 min-w-0 flex-col", className)}>
      <div ref={ref} className="flex min-h-0 flex-1 flex-col">
        <h2 className="sr-only">{t(tab === "out" ? "trucks_next" : "trucks_in")}</h2>
        <header className={cx("mb-1.5 flex shrink-0", phone ? "mb-4 flex-col gap-3" : "h-[28px] items-center gap-4")}>
          {tabs}
          <p className={cx("num flex min-w-0 flex-wrap gap-x-4 gap-y-1 text-[13px] leading-5", 
              // a part that does not fit wraps to a line that is cut off, so it goes away whole
              !phone && "h-[20px] min-w-[290px] flex-1 overflow-hidden whitespace-nowrap",
            )}>
            {tab === "out" ? <LeavingSentence data={data} /> : <ArrivingSentence data={data} />}
          </p>
          {!phone && tab === "out" && (
            <p className="num min-w-0 truncate text-[12px] text-faint" title={t("pace_how")}>
              {missing && w >= 1000 && <span className="mr-4">{t(pace.down ? "board_legend_wait" : "board_legend")}</span>}
              {note}
            </p>
          )}
        </header>
        {w > 0 && (tab === "out" ? <Leaving key="out" data={data} phone={phone} onAsk={onAsk} onArriving={() => onTab("in")} /> : <Arriving key="in" data={data} phone={phone} />)}
        {phone && tab === "out" && <p className="num mt-3 text-[12px] leading-[18px] text-faint">{note}</p>}
      </div>
    </section>
  )
}
