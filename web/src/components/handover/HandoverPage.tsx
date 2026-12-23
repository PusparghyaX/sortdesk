"use client"

// The shift on one page for the lead who takes over: how it went beside the same shift the day before, the
// trucks that left something behind and why, and what is waiting. Earlier shifts are a step back. It can be
// printed, copied as text and downloaded as a table.
import { Check, ChevronLeft, ChevronRight, Copy, Download, Printer } from "lucide-react"
import { useEffect, useMemo, useState } from "react"
import { Button } from "@/components/Button"
import { Loading } from "@/components/Illustrations"
import { api, type Handover, type HandoverFigures, type HandoverTruck } from "@/lib/api"
import { useAsOf } from "@/lib/as-of"
import { clockMinutes, hhmm, localInput, num, shiftLocal } from "@/lib/format"
import { asText, csv, lost, place, risky, troubled } from "@/lib/handover"
import { useI18n, type Key } from "@/lib/i18n"
import { useMe } from "@/lib/me"
import { useNote } from "@/lib/note"
import { useOutbox } from "@/lib/outbox"
import { intoShift, shiftEnd, SHIFT_MIN, shiftName, shiftStart } from "@/lib/shift"
import { cx, focusRing } from "@/lib/utils"
import { why } from "@/lib/why"

/** the running shift is read again this often */
const EVERY_MIN = 5
/** in its first hour the shift that has just ended is the one being handed over */
const JUST_ENDED_MIN = 60
const FIRST_ROWS = 10
const NEXT_ROWS = 5

const every = (local: string) => shiftLocal(local, -(clockMinutes(local) % EVERY_MIN))

export function HandoverPage() {
  const { t, lang } = useI18n()
  const { asOf, range, dbError, live } = useAsOf()
  const { me } = useMe()
  /** the end of the shift picked, null for the one that fits the time */
  const [picked, setPicked] = useState<string | null>(null)
  const [data, setData] = useState<Handover | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [version, setVersion] = useState(0)

  const running = asOf && shiftEnd(asOf)
  const end = picked ?? (asOf && intoShift(asOf) < JUST_ENDED_MIN ? shiftLocal(running, -SHIFT_MIN) : running)
  const at = end && (end < asOf ? end : every(asOf))
  const first = range && localInput(range.first)

  useEffect(() => {
    if (!at) return
    let current = true
    api
      .handover(at, lang)
      .then((d) => current && (setData(d), setError(null)))
      .catch((e: Error) => current && setError(why(e, t)))
    return () => {
      current = false
    }
  }, [at, lang, t, version])

  const note = useNote(end)
  const problem = error ?? dbError
  const shown = data && localInput(data.summary.shift_end) === end ? data : null
  const step = (n: number) => setPicked(shiftLocal(end, n * SHIFT_MIN))
  return (
    <div className="mx-auto flex w-full max-w-[1120px] flex-col gap-7 px-4 pb-12 pt-4 lg:px-7 lg:pt-5 print:max-w-none print:gap-5 print:p-0">
      <header className="flex flex-wrap items-center gap-x-6 gap-y-3">
        <div className="min-w-0">
          <h1 className="text-xs leading-[18px] text-faint">{[t("nav_handover"), me?.hub].filter(Boolean).join(" · ")}</h1>
          <div className="flex items-center gap-1">
            <p id="handover-shift" className="num text-[17px] font-semibold leading-7 text-ink">
              {end ? <ShiftLabel end={end} /> : "…"}
            </p>
            <StepButton label={t("ho_prev")} disabled={!end || !first || shiftStart(end) <= first} onClick={() => step(-1)}>
              <ChevronLeft className="size-4" aria-hidden="true" />
            </StepButton>
            <StepButton label={t("ho_following")} disabled={!end || end >= running} onClick={() => step(1)}>
              <ChevronRight className="size-4" aria-hidden="true" />
            </StepButton>
          </div>
        </div>
        {shown && <Actions h={shown} end={end} live={live} note={note.text} />}
      </header>
      {problem && (
        <div role="alert" className="flex items-center gap-4 rounded-2xl bg-raise px-4 py-3 text-[13px] text-ink">
          <span className="min-w-0 flex-1">{t("failed", { why: problem })}</span>
          <button type="button" className="font-medium underline underline-offset-4" onClick={dbError ? () => location.reload() : () => setVersion((v) => v + 1)}>
            {t("retry")}
          </button>
        </div>
      )}
      {shown ? (
        <Report h={shown} live={live} note={note} />
      ) : (
        !problem && (
          <div className="grid min-h-60 place-items-center">
            <Loading label={t("loading")} />
          </div>
        )
      )}
    </div>
  )
}

function ShiftLabel({ end }: { end: string }) {
  const { t, lang } = useI18n()
  const start = shiftStart(end)
  const day = new Date(`${start}:00Z`).toLocaleDateString(lang === "th" ? "th-TH" : "en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" })
  return (
    <>
      {t(shiftName(end))} {start.slice(11)}–{end.slice(11)} <span className="font-normal text-mute">{day}</span>
    </>
  )
}

function StepButton({ label, children, ...rest }: { label: string } & React.ComponentPropsWithoutRef<"button">) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={cx("grid size-8 place-items-center rounded-[10px] text-mute transition-colors duration-[120ms] hover:bg-hover hover:text-ink disabled:opacity-40 max-lg:size-11 print:hidden", focusRing)}
      {...rest}
    >
      {children}
    </button>
  )
}

/** The orders confirmed in the shift shown, oldest first. */
function useOrders(h: Handover, live: boolean): string[] {
  const { t } = useI18n()
  const rows = useOutbox()
  return useMemo(() => {
    // with a fixed clock an order carries today's time, not the evening's, so they belong to the running shift
    const during = (at: string) => (live ? Date.parse(at) > Date.parse(h.summary.shift_start) && Date.parse(at) <= Date.parse(h.summary.shift_end) : !h.over)
    return rows.filter((r) => during(r.approved_at)).map((r) => (r.ordered_by ? `${r.message} (${t("sent_by", { name: r.ordered_by })})` : r.message)).reverse()
  }, [rows, h, live, t])
}

function Actions({ h, end, live, note }: { h: Handover; end: string; live: boolean; note: string }) {
  const { t, lang } = useI18n()
  const orders = useOrders(h, live)
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), 2000)
    return () => clearTimeout(timer)
  }, [copied])
  const download = () => {
    const url = URL.createObjectURL(new Blob([csv(h, t, lang)], { type: "text/csv;charset=utf-8" }))
    const a = document.createElement("a")
    a.href = url
    a.download = `sortdesk-${shiftStart(end).replace("T", "-").replace(":", "")}.csv`
    a.click()
    URL.revokeObjectURL(url)
  }
  const icon = "mr-1.5 size-4 text-faint"
  return (
    <div className="flex gap-2 sm:ml-auto print:hidden">
      <Button variant="secondary" onClick={() => navigator.clipboard.writeText(asText(h, orders, note, t, lang)).then(() => setCopied(true), () => {})}>
        {copied ? <Check className={icon} aria-hidden="true" /> : <Copy className={icon} aria-hidden="true" />}
        <span aria-live="polite">{t(copied ? "ho_copied" : "copy")}</span>
      </Button>
      <Button variant="secondary" onClick={download}>
        <Download className={icon} aria-hidden="true" />
        {t("ho_csv")}
      </Button>
      <Button variant="secondary" onClick={() => window.print()}>
        <Printer className={icon} aria-hidden="true" />
        {t("ho_print")}
      </Button>
    </div>
  )
}

function Report({ h, live, note }: { h: Handover; live: boolean; note: ReturnType<typeof useNote> }) {
  const { t } = useI18n()
  const { figures: f, summary: s } = h
  const gone = f.missed + f.left_behind
  // a shift still running can only speak for the trucks that have left
  const ahead = h.over ? [] : risky(h)
  return (
    <>
      <section aria-labelledby="handover-head">
        <h2 id="handover-head" className="num text-balance text-[26px] font-semibold leading-9 text-ink">
          {gone ? t("ho_h_lost", { p: num(gone), n: h.trucks.filter((x) => lost(x)).length }) : t(!h.trucks.length ? "ho_h_none" : h.over ? "ho_h_all" : "ho_h_so_far")}
        </h2>
        <p className="num mt-0.5 text-[13px] leading-5 text-mute">
          {[
            ahead.length ? t("ho_h_risk", { p: num(ahead.reduce((n, x) => n + (x.will_miss ?? 0), 0)), n: ahead.length }) : "",
            gone && f.left_behind ? t("ho_h_split", { m: num(f.missed), l: num(f.left_behind) }) : "",
            h.day_before ? against(gone, h.day_before.missed + h.day_before.left_behind, t, "ho_vs") : "",
            h.over ? "" : t("ho_partial", { at: hhmm(s.as_of) }),
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
      </section>
      <Figures f={f} before={h.day_before} />
      <div className="grid gap-x-10 gap-y-8 lg:grid-cols-[minmax(0,1fr)_300px] print:grid-cols-[minmax(0,1fr)_210px] print:gap-x-6">
        <Trucks trucks={h.trucks} />
        <div className="flex flex-col gap-6 print:gap-4">
          <Next h={h} />
          <People h={h} live={live} />
          <Note note={note} />
        </div>
      </div>
    </>
  )
}

/** A figure beside the same shift the day before, in words. */
function against(now: number, before: number, t: ReturnType<typeof useI18n>["t"], key: "ho_vs" | "ho_vs_short"): string {
  if (now === before) return t(`${key}_same`)
  return t(now > before ? `${key}_more` : `${key}_less`, { n: num(Math.abs(now - before)) })
}

function Figures({ f, before }: { f: HandoverFigures; before: HandoverFigures | null }) {
  const { t } = useI18n()
  const list: [Key, string, number, number | undefined][] = [
    ["kd_in", num(f.received), f.received, before?.received],
    ["kd_out", num(f.dispatched), f.dispatched, before?.dispatched],
    ["ho_on_time", f.trucks ? `${f.on_time}/${f.trucks}` : "–", f.on_time, before?.on_time],
    ["k_backlog", num(f.backlog), f.backlog, before?.backlog],
  ]
  return (
    <dl id="handover-figures" className="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-4 print:grid-cols-4">
      {list.map(([label, shown, now, then]) => (
        <div key={label} className="min-w-0">
          <dt className="truncate text-xs leading-[18px] text-faint">{t(label)}</dt>
          <dd>
            <span className="fig block text-[26px] font-medium leading-8 text-ink">{shown}</span>
            {then !== undefined && <span className="num block truncate text-xs leading-[18px] text-mute">{against(now, then, t, "ho_vs_short")}</span>}
          </dd>
        </div>
      ))}
    </dl>
  )
}

function Trucks({ trucks }: { trucks: HandoverTruck[] }) {
  const { t, lang } = useI18n()
  const [all, setAll] = useState(false)
  const bad = useMemo(() => troubled(trucks), [trucks])
  const rows = all ? [...bad, ...trucks.filter((x) => !bad.includes(x))] : bad
  const most = Math.max(...bad.map(lost), 1)
  const th = "pb-1.5 pl-3 text-right font-normal"
  return (
    <section aria-labelledby="handover-trucks" className="min-w-0">
      <div className="flex items-baseline justify-between gap-4">
        <h3 id="handover-trucks" className="text-sm font-medium leading-[22px] text-ink">
          {t("ho_trucks")}
        </h3>
        {trucks.length > Math.min(bad.length, FIRST_ROWS) && (
          <button type="button" onClick={() => setAll(!all)} className={cx("-mr-1.5 h-8 rounded-md px-1.5 text-[13px] text-mute hover:bg-hover hover:text-ink max-lg:h-11 print:hidden", focusRing)}>
            {t(all ? "ho_fewer" : "ho_all", { n: trucks.length })}
          </button>
        )}
      </div>
      {rows.length === 0 ? (
        <p className="mt-1 text-[13px] leading-5 text-mute">{t(trucks.length ? "ho_fine" : "ho_h_none")}</p>
      ) : (
        <table className="num mt-2 w-full text-[13px] leading-5">
          <thead className="border-b border-line text-xs text-faint">
            <tr>
              <th scope="col" className={cx(th, "pl-0 text-left")}>
                {t("ho_c_to")}
              </th>
              <th scope="col" className={cx(th, "max-sm:hidden")}>
                {t("ho_c_cut")}
              </th>
              <th scope="col" className={th}>
                {t("ho_c_left")}
              </th>
              <th scope="col" className={th}>
                {t("ho_c_missed")}
              </th>
              <th scope="col" className={th}>
                {t("ho_c_full")}
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {rows.map((x, i) => (
              // on paper every truck with a problem is listed
              <tr key={x.trip_id} className={cx("align-top", !all && i >= FIRST_ROWS && "hidden print:table-row", "break-inside-avoid")}>
                <th scope="row" className="px-0 py-2 text-left print:py-1 font-normal">
                  <span className="text-ink">{place(x, lang)}</span>
                  {x.causes[0] && <span className="block text-xs leading-[18px] text-faint">{x.causes[0].text}</span>}
                </th>
                <td className="py-2 pl-3 text-right text-mute max-sm:hidden print:py-1">{hhmm(x.cutoff)}</td>
                <td className="whitespace-nowrap py-2 pl-3 text-right text-mute print:py-1">
                  {x.departed_at ? hhmm(x.departed_at) : t("not_left")}
                  {x.late_minutes > 0 && <span className="block text-xs leading-[18px] text-ink">{t("ho_late", { n: num(x.late_minutes) })}</span>}
                </td>
                <Lost n={x.missed} worst={lost(x) === most} />
                <Lost n={x.left_behind} worst={lost(x) === most} />
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  )
}

const Lost = ({ n, worst }: { n: number; worst: boolean }) => <td className={cx("py-2 pl-3 text-right print:py-1", !n ? "text-faint" : worst ? "font-medium text-crit" : "text-ink")}>{n ? num(n) : "–"}</td>

function Block({ title, id, children }: { title: string; id: string; children: React.ReactNode }) {
  return (
    <section aria-labelledby={id} className="num break-inside-avoid text-[13px] leading-5 text-mute">
      <h3 id={id} className="mb-1 text-sm font-medium leading-[22px] text-ink">
        {title}
      </h3>
      {children}
    </section>
  )
}

const Row = ({ label, value, }: { label: string; value: string }) => (
  <li className="flex items-baseline justify-between gap-3 py-0.5">
    <span className="min-w-0 truncate">{label}</span>
    <span className={"shrink-0 text-ink"}>{value}</span>
  </li>
)

/** What the next lead takes over: what waits, and the trucks that go next. */
function Next({ h }: { h: Handover }) {
  const { t, lang } = useI18n()
  const { unload = 0, induct = 0, manual_sort = 0 } = h.summary.queues
  const late = risky(h)
  const soon = [...(late.length ? late : h.next_trucks)]
    .sort((a, b) => (b.will_miss ?? 0) - (a.will_miss ?? 0) || a.cutoff.localeCompare(b.cutoff))
    .slice(0, NEXT_ROWS)
    .sort((a, b) => a.cutoff.localeCompare(b.cutoff))
  return (
    <Block id="handover-next" title={t(h.over ? "ho_left_over" : "ho_now")}>
      <ul>
        <Row label={t("ho_wait_unload")} value={num(unload)} />
        <Row label={t("ho_wait_sort")} value={num(induct + manual_sort)} />
        <Row label={t("ho_wait_load")} value={num(h.summary.ready)} />
        {h.at_doors.trucks > 0 && <Row label={t("ho_wait_doors")} value={t("ho_trucks_n", { n: h.at_doors.trucks })} />}
      </ul>
      {soon.length > 0 && (
        <>
          <h4 className="mt-2.5 text-xs leading-[18px] text-faint">{t(late.length ? "ho_next" : "ho_next_fine")}</h4>
          <ul>
            {soon.map((x) => (
              <Row key={x.trip_id} label={`${hhmm(x.cutoff)} ${lang === "th" ? x.hub_th : x.hub_en}`} value={late.length ? t("parcels_n", { n: num(x.will_miss ?? 0) }) : ""} />
            ))}
          </ul>
        </>
      )}
    </Block>
  )
}

function People({ h, live }: { h: Handover; live: boolean }) {
  const { t } = useI18n()
  const orders = useOrders(h, live)
  const { staffing_gaps: gaps, moves } = h.summary
  return (
    <>
      <Block id="handover-people" title={t("sum_gaps")}>
        {gaps.length ? (
          <ul>
            {gaps.map((g) => (
              <li key={g}>{g}</li>
            ))}
          </ul>
        ) : (
          <p>{t("ho_no_gaps")}</p>
        )}
      </Block>
      <Block id="handover-orders" title={t("sent_title")}>
        {orders.length ? (
          <ul className="flex flex-col gap-1.5">
            {orders.map((o, i) => (
              <li key={i}>{o}</li>
            ))}
          </ul>
        ) : moves.length ? (
          <ul>
            {moves.map((m, i) => (
              <li key={i}>
                {t("ho_moved", { from: t(`stage_${m.from_role}` as Key), to: t(`stage_${m.to_role}` as Key), n: m.people })}
              </li>
            ))}
          </ul>
        ) : (
          <p>{t("ho_no_orders")}</p>
        )}
      </Block>
    </>
  )
}

function Note({ note }: { note: ReturnType<typeof useNote> }) {
  const { t } = useI18n()
  const { text, write, save, state, kept } = note
  return (
    <section>
      <label htmlFor="handover-note" className="text-sm font-medium leading-[22px] text-ink">
        {t("ho_note")}
      </label>
      <textarea
        id="handover-note"
        value={text}
        maxLength={2000}
        rows={4}
        disabled={state === "loading"}
        placeholder={t("ho_note_hint")}
        onChange={(e) => write(e.target.value)}
        onBlur={save}
        className="mt-1.5 block w-full resize-y rounded-xl border border-line bg-raise px-3 py-2 text-[13px] leading-5 text-ink placeholder:text-faint focus:border-line focus:outline-none focus:ring-1 focus:ring-[var(--faint)] print:hidden"
      />
      <p role="status" className="mt-1 text-xs leading-[18px] text-faint print:hidden">
        {state === "failed" ? (
          <>
            {t("ho_note_failed")}{" "}
            <button type="button" className="font-medium text-ink underline underline-offset-4" onClick={save}>
              {t("retry")}
            </button>
          </>
        ) : state === "local" ? (
          t("ho_note_where")
        ) : state === "added" ? (
          t("ho_note_added")
        ) : state === "saving" ? (
          t("ho_note_saving")
        ) : state === "saved" && kept?.note.trim() ? (
          kept.read_by && kept.read_at ? (
            t("ho_note_read", { name: kept.read_by, at: hhmm(kept.read_at) })
          ) : (
            t("ho_note_saved", { name: kept.written_by, at: hhmm(kept.written_at) })
          )
        ) : (
          t("ho_note_goes")
        )}
      </p>
      {/* a box to type in would be cut off on paper */}
      <p className="hidden whitespace-pre-wrap text-[13px] leading-5 text-mute print:block">{text.trim() || "–"}</p>
    </section>
  )
}
