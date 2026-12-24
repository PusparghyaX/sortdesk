"use client"

// One answer of the assistant, laid out like the cards in the LINE chat: a picture, what it is about and when,
// the one or two figures that matter, then the rows behind them.
import { cx } from "@/lib/utils"

export type Picture = "risk" | "calm" | "stop" | "moves" | "queue" | "shift"

/** Which part of the picture the low strip shows: the faces, or the belt. */
const HEIGHT: Record<Picture, string> = { risk: "4%", calm: "8%", stop: "8%", moves: "0%", queue: "42%", shift: "0%" }

export type Figure = { value: string; label: string; bad?: boolean }

export function Card({ picture, title, at, figures, children, id }: { picture?: Picture; title?: string; at?: string; figures?: Figure[]; children?: React.ReactNode; id?: string }) {
  return (
    <article id={id} className="assistant-card overflow-hidden rounded-2xl bg-raise">
      {/* eslint-disable-next-line @next/next/no-img-element -- the page is exported as files, there is no image server */}
      {picture && <img src={`/line/${picture}-2.jpg`} alt="" width={1024} height={580} draggable={false} style={{ objectPosition: `50% ${HEIGHT[picture]}` }} className="pointer-events-none h-[136px] w-full select-none bg-[#141210] object-cover" />}
      <div className="flex flex-col gap-3.5 p-4">
        {title && (
          <header className="num flex items-baseline justify-between gap-3">
            <h3 className="min-w-0 text-sm font-medium leading-[22px] text-ink">{title}</h3>
            {at && <span className="shrink-0 text-xs text-faint">{at}</span>}
          </header>
        )}
        {figures && figures.length > 0 && (
          <dl className="num grid grid-cols-2 gap-4">
            {figures.map((f) => (
              <div key={f.label} className="flex min-w-0 flex-col-reverse justify-end">
                <dt className="text-xs leading-[18px] text-mute">{f.label}</dt>
                <dd className={cx("fig text-[26px] font-medium leading-8", f.bad ? "text-crit" : "text-ink")}>{f.value}</dd>
              </div>
            ))}
          </dl>
        )}
        {children}
      </div>
    </article>
  )
}

const FIGURES = /(\d[\d,.:]*\d|\d)(\s?(?:ชิ้น|คัน|เที่ยว|คน|นาที|ชม\.|%|parcels?|trucks?|people|min(?![a-z])|h(?![a-z])))?/g

/** Running text with its figures set in ink, so they are found without reading it all. */
export function Rich({ text }: { text: string }) {
  const parts: React.ReactNode[] = []
  let from = 0
  for (const m of Array.from(text.matchAll(FIGURES))) {
    parts.push(text.slice(from, m.index))
    parts.push(
      <strong key={m.index} className="font-semibold text-ink">
        {m[0]}
      </strong>,
    )
    from = m.index + m[0].length
  }
  parts.push(text.slice(from))
  return <>{parts}</>
}

/** An answer in words: the first line says it, the rest explains. */
export function Words({ text }: { text: string }) {
  const [first, ...rest] = text.split("\n").filter(Boolean)
  return (
    <div className="num flex flex-col gap-1.5 text-sm leading-6 text-mute [text-wrap:pretty]">
      <p className={rest.length ? "text-ink" : undefined}>
        <Rich text={first ?? ""} />
      </p>
      {rest.map((x, i) => (
        <p key={i} className="text-[13px] leading-5">
          <Rich text={x} />
        </p>
      ))}
    </div>
  )
}
