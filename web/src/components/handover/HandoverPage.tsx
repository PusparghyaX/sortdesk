"use client"

// The shift on one page for the lead who takes over: how it went beside the same shift the day before, the
// trucks that left something behind and why, and what is waiting. Earlier shifts are a step back. It can be
// printed, copied as text and downloaded as a table.
import { Check, ChevronLeft, ChevronRight, Copy, Download, Printer } from "lucide-react"
import { useEffect, useMemo, useState } from "react"
import { Button } from "@/components/Button"
import { CallOff } from "@/components/CallOff"
import { Loading } from "@/components/Illustrations"
import { api, type Handover, type HandoverFigures, type HandoverTruck } from "@/lib/api"
import { useAsOf } from "@/lib/as-of"
import { hhmm, localInput, num, shiftLocal } from "@/lib/format"
import { givenAt, useGiven } from "@/lib/given"
import { allTrucks, asText, csv, gone, lost, orderedFor, ordersOf, orderText, place, risky, troubled } from "@/lib/handover"
import { useI18n, type Key } from "@/lib/i18n"
import { useMe } from "@/lib/me"
import { useNote } from "@/lib/note"
import { useOrdered, type OrderLine } from "@/lib/outbox"
import { trucksWithOutcome } from "@/lib/outcome"
import { intoShift, shiftDays, shiftEnd, shiftHours, SHIFT_MIN, shiftName, shiftStart } from "@/lib/shift"
import { cx, focusRing } from "@/lib/utils"
import { why } from "@/lib/why"

/** in its first hour the shift that has just ended is the one being handed over */
const JUST_ENDED_MIN = 60
const FIRST_ROWS = 10
const NEXT_ROWS = 5

export function HandoverPage() {
  const { t, lang } = useI18n()
  const { asOf, range, dbError } = useAsOf()
  const { me } = useMe()
  /** the end of the shift picked, null for the one that fits the time */
  const [picked, setPicked] = useState<string | null>(null)
  const [data, setData] = useState<Handover | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [version, setVersion] = useState(0)
  const given = useGiven()
  const shared = !!me?.required

  const running = asOf && shiftEnd(asOf)
  const end = picked ?? (asOf && intoShift(asOf) < JUST_ENDED_MIN ? shiftLocal(running, -SHIFT_MIN) : running)
  // the running shift is read as often as the control room, so both pages show the same figures
  const at = end && (end < asOf ? end : asOf)
  const first = range && localInput(range.first)

  useEffect(() => {
    if (!at) return
    let current = true
    const own = givenAt(at)
    const any = shared || own.orders.length + own.moves.length > 0
    // the next lead is told of the trucks as the desk shows them, with what was ordered counted
    Promise.all([api.handover(at, lang), any ? api.outcome(at, own).catch(() => null) : null])
      .then(([d, out]) => {
        if (!out) return d
        const after = trucksWithOutcome({ as_of: d.summary.as_of, trips: d.next_trucks, loading: d.loading }, out, out.given ?? own)
        return { ...d, next_trucks: after.trips, loading: after.loading }
      })
      .then((d) => current && (setData(d), setError(null)))
      .catch((e: Error) => current && setError(why(e, t)))
    return () => {
      current = false
    }
  }, [at, lang, t, version, given, shared])

  const note = useNote(end)
  const problem = error ?? dbError
  const shown = data && localInput(data.summary.shift_end) === end ? data : null
  const step = (n: number) => setPicked(shiftLocal(end, n * SHIFT_MIN))
  return (
    <div className="mx-auto flex w-full max-w-[1120px] flex-col gap-7 px-4 pb-12 pt-4 lg:px-7 lg:pt-5 print:max-w-none print:gap-5 print:p-0">
      <header className="flex flex-wrap items-center gap-x-6 gap-y-3">
        <div className="min-w-0">
          <div className="flex flex-wrap gap-x-1.5 text-xs leading-[18px] text-faint">
            <h1>{[t("nav_handover"), me?.hub].filter(Boolean).join(" · ")}</h1>
            {end && <span id="handover-state" className="num text-mute">· {end === running ? t("ho_is_running", { at: hhmm(shown ? shown.summary.as_of : `${asOf}:00+07:00`) }) : t(end === shiftLocal(running, -SHIFT_MIN) ? "ho_is_ended" : "ho_is_past")}</span>}
          </div>
          <div className="flex flex-wrap items-center gap-x-1">
            <p id="handover-shift" className="num text-[17px] font-semibold leading-7 text-ink">
              {end ? <ShiftLabel end={end} /> : "…"}
            </p>
            <span className="flex max-sm:-ml-3.5">
              <StepButton label={t("ho_prev")} disabled={!end || !first || shiftStart(end) <= first} onClick={() => step(-1)}>
                <ChevronLeft className="size-4" aria-hidden="true" />
              </StepButton>
              <StepButton label={t("ho_following")} disabled={!end || end >= running} onClick={() => step(1)}>
                <ChevronRight className="size-4" aria-hidden="true" />
              </StepButton>
            </span>
            {end && end !== running && (
              <button type="button" onClick={() => setPicked(running || null)} className={cx("ml-1 h-8 whitespace-nowrap rounded-md px-1.5 text-[13px] text-mute underline-offset-4 hover:text-ink hover:underline max-lg:h-11 print:hidden", focusRing)}>
                {t("ho_to_running")}
              </button>
            )}
          </div>
        </div>
        {shown && <Actions h={shown} end={end} note={note.text} />}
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
        <Report h={shown} note={note} printed={`${shiftDays(asOf, lang)} ${asOf.slice(11, 16)}`} />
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
  return (
    <>
      {t(shiftName(end))} {shiftHours(end)} <span className="font-normal text-mute">{shiftDays(end, lang)}</span>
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

/** The orders confirmed in the shift shown, oldest first: one list for the page, the paper, the text and the table. */
function useOrders(h: Handover): OrderLine[] {
  const all = useOrdered(h.orders)
  return useMemo(() => ordersOf(h, all), [h, all])
}

function Actions({ h, end, note }: { h: Handover; end: string; note: string }) {
  const { t, lang } = useI18n()
  const orders = useOrders(h)
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), 2000)
    return () => clearTimeout(timer)
  }, [copied])
  const download = () => {
    const url = URL.createObjectURL(new Blob([csv(h, end, orders, t, lang)], { type: "text/csv;charset=utf-8" }))
    const a = document.createElement("a")
    a.href = url
    a.download = `sortdesk-${shiftStart(end).replace("T", "-").replace(":", "")}.csv`
    a.click()
    URL.revokeObjectURL(url)
  }
  const icon = "mr-1.5 size-4 text-faint"
  return (
    <div className="flex gap-2 sm:ml-auto print:hidden">
      <Button variant="secondary" onClick={() => navigator.clipboard.writeText(asText(h, end, orders, note, t, lang)).then(() => setCopied(true), () => {})}>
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

function Report({ h, note, printed }: { h: Handover; note: ReturnType<typeof useNote>; printed: string }) {
  const { t } = useI18n()
  const { figures: f } = h
  const all = gone(f)
  // what the total is made of, when it is more than one thing
  const parts = [
    f.missed ? t("ho_p_missed", { n: num(f.missed) }) : "",
    f.left_behind ? t("ho_p_full", { n: num(f.left_behind) }) : "",
    f.not_left ? t("ho_p_stayed", { n: num(f.not_left) }) : "",
  ].filter(Boolean)
  // a shift still running can only speak for the trucks that have left
  const ahead = h.over ? [] : risky(h)
  return (
    <>
      <section aria-labelledby="handover-head">
        <h2 id="handover-head" className="num text-balance text-[26px] font-semibold leading-9 text-ink">
          {all ? t("ho_h_lost", { p: num(all), n: allTrucks(h).filter((x) => lost(x)).length }) : t(!h.trucks.length ? "ho_h_none" : h.over ? "ho_h_all" : "ho_h_so_far")}
        </h2>
        <p className="num mt-0.5 text-[13px] leading-5 text-mute">
          {[
            ahead.length ? t("ho_h_risk", { p: num(ahead.reduce((n, x) => n + (x.will_miss ?? 0), 0)), n: ahead.length }) : "",
            parts.length > 1 || f.not_left ? parts.join(" ") : "",
            h.day_before && h.trucks.length ? against(all, gone(h.day_before), t) : "",
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
      </section>
      <Figures f={f} before={h.day_before} over={h.over} />
      <div className="grid gap-x-10 gap-y-8 lg:grid-cols-[minmax(0,1fr)_300px] print:grid-cols-[minmax(0,1fr)_210px] print:gap-x-6">
        <Trucks h={h} />
        <div className="flex flex-col gap-6 print:gap-4">
          <Next h={h} />
          <People h={h} />
          <Note note={note} />
        </div>
      </div>
      {/* on paper: what was written, over the whole width, and a place to sign */}
      <section className="hidden break-inside-avoid text-[13px] leading-5 print:block">
        <h3 className="text-sm font-medium leading-[22px] text-ink">{t("ho_note")}</h3>
        <p className="whitespace-pre-wrap text-mute">{note.text.trim() || "–"}</p>
        <div className="mt-10 grid grid-cols-2 gap-10 text-mute">
          {(["ho_from", "ho_to"] as const).map((who) => (
            <p key={who} className="border-t border-faint pt-1">
              {t(who)}
            </p>
          ))}
        </div>
        <p className="num mt-4 text-xs text-faint">{t("ho_printed", { at: printed })}</p>
      </section>
    </>
  )
}

/** The parcels lost, beside the same shift the day before, in words. */
function against(now: number, before: number, t: ReturnType<typeof useI18n>["t"]): string {
  if (now === before) return t("ho_vs_same")
  return t(now > before ? "ho_vs_more" : "ho_vs_less", { n: num(Math.abs(now - before)) })
}

const opening = (f: HandoverFigures) => f.backlog - f.received + f.dispatched

/** The shift as a sum that can be checked: what was here, what came, what went, what is left. */
function Figures({ f, before, over }: { f: HandoverFigures; before: HandoverFigures | null; over: boolean }) {
  const { t } = useI18n()
  const list: [Key, string, (x: HandoverFigures) => number][] = [
    ["ho_before", "", opening],
    ["ho_in", "+", (x) => x.received],
    ["ho_out", "−", (x) => x.dispatched],
    [over ? "ho_rest_end" : "ho_rest_now", "=", (x) => x.backlog],
  ]
  return (
    <dl id="handover-figures" className="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-4 print:grid-cols-4">
      {list.map(([label, sign, of]) => (
        <div key={label} className="min-w-0">
          <dt className="truncate text-xs leading-[18px] text-faint">{t(label)}</dt>
          <dd>
            <span className="fig block text-[26px] font-medium leading-8 text-ink">
              {sign && <span className="mr-1.5 font-normal text-faint">{sign}</span>}
              {num(of(f))}
            </span>
            {before && <span className="num block truncate text-xs leading-[18px] text-mute">{t("ho_day_before", { n: num(of(before)) })}</span>}
          </dd>
        </div>
      ))}
    </dl>
  )
}

/** Why a truck is on the list, in words, so no column has to be decoded. */
function reason(x: HandoverTruck, t: ReturnType<typeof useI18n>["t"]): string {
  const at = hhmm(x.cutoff)
  if (!x.departed_at) return t("ho_why_stayed")
  const missed = !lost(x)
    ? ""
    : x.missed && x.left_behind
      ? t("ho_why_both", { at, m: num(x.missed), l: num(x.left_behind) })
      : t(x.missed ? "ho_why_cut" : "ho_why_full", { at })
  const late = !x.late_minutes ? "" : x.causes[0] ? t("ho_why_late", { why: x.causes[0].text }) : t("ho_no_why")
  return [missed, late].filter(Boolean).join(" · ")
}

function Trucks({ h }: { h: Handover }) {
  const { t, lang } = useI18n()
  const { figures: f } = h
  const trucks = useMemo(() => allTrucks(h), [h])
  const orders = useOrders(h)
  /** every truck of the shift, not only the ones with a problem */
  const [all, setAll] = useState(false)
  const [open, setOpen] = useState(false)
  const bad = useMemo(() => troubled(trucks), [trucks])
  const rows = all ? trucks : bad
  const most = Math.max(...bad.map(lost), 1)
  const th = "pb-1.5 pl-3 text-right font-normal"
  const quiet = cx("h-8 rounded-md px-1.5 text-[13px] text-mute hover:bg-hover hover:text-ink max-lg:h-11 print:hidden", focusRing)
  if (!trucks.length) return <div />
  return (
    <section aria-labelledby="handover-trucks" className="min-w-0">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4">
        <h3 id="handover-trucks" className="num text-sm font-medium leading-[22px] text-ink">
          {t(all || !bad.length ? "ho_trucks_all" : "ho_trucks", { n: rows.length || trucks.length })}
        </h3>
        {bad.length < trucks.length && (
          <button type="button" onClick={() => setAll(!all)} className={cx("-my-1.5 -mr-1.5 max-sm:-ml-1.5", quiet)}>
            {t(all ? "ho_fewer" : "ho_all", { n: trucks.length })}
          </button>
        )}
      </div>
      <p id="handover-on-time" className="num text-[13px] leading-5 text-mute">
        {[t("ho_on_time", { n: f.trucks, k: f.on_time }), h.not_left.length ? t("ho_stayed", { n: h.not_left.length }) : ""].filter(Boolean).join(" ")}
      </p>
      {rows.length === 0 ? (
        <p className="mt-1 text-[13px] leading-5 text-mute">{t("ho_fine")}</p>
      ) : (
        <>
          <table className="num mt-2 w-full text-[13px] leading-5">
            <thead className="border-b border-line text-xs text-faint">
              <tr>
                <th scope="col" className={cx(th, "pl-0 text-left")}>
                  {t("ho_c_to")}
                </th>
                <th scope="col" className={cx(th, "whitespace-nowrap max-sm:hidden")}>
                  {t("ho_c_plan")}
                </th>
                <th scope="col" className={cx(th, "whitespace-nowrap")}>
                  {t("ho_c_left")}
                </th>
                <th scope="col" className={cx(th, "whitespace-nowrap")}>
                  {t("ho_c_missed")}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {rows.map((x, i) => (
                // on paper every truck of the list is there
                <tr key={x.trip_id} className={cx("align-top", !open && i >= FIRST_ROWS && "hidden print:table-row", "break-inside-avoid")}>
                  <th scope="row" className="px-0 py-2 text-left font-normal print:py-1">
                    <span className="text-ink">{place(x, lang)}</span>
                    <span className="block text-xs leading-[18px] text-faint print:ml-2 print:inline">{[reason(x, t), orderedFor(x.trip_id, orders, t)].filter(Boolean).join(" · ")}</span>
                  </th>
                  <td className="py-2 pl-3 text-right text-mute max-sm:hidden print:py-1">{hhmm(x.planned_departure)}</td>
                  <td className="whitespace-nowrap py-2 pl-3 text-right text-mute print:py-1">
                    {x.departed_at ? hhmm(x.departed_at) : t("ho_s_stayed")}
                    {x.late_minutes > 0 && <span className="block text-xs leading-[18px] text-ink print:ml-2 print:inline">{t("ho_late", { n: num(x.late_minutes) })}</span>}
                  </td>
                  <td className={cx("whitespace-nowrap py-2 pl-3 text-right print:py-1", !lost(x) ? "text-faint" : lost(x) === most ? "font-medium text-crit" : "text-ink")}>
                    {lost(x) ? t("parcels_n", { n: num(lost(x)) }) : "–"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {rows.length > FIRST_ROWS && !open && (
            <button type="button" onClick={() => setOpen(true)} className={cx("-ml-1.5 mt-1.5", quiet)}>
              {t("ho_rest", { n: rows.length - FIRST_ROWS })}
            </button>
          )}
        </>
      )}
    </section>
  )
}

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

const Row = ({ label, value, more, className }: { label: string; value: string; more?: string; className?: string }) => (
  <li className={cx("flex items-baseline justify-between gap-3 py-0.5", className)}>
    <span className="min-w-0">
      <span className="block truncate">{label}</span>
      {more && <span className="block text-xs leading-[18px] text-faint">{more}</span>}
    </span>
    <span className="shrink-0 text-ink">{value}</span>
  </li>
)

/** What the next lead takes over: what waits, and the trucks that go next. */
function Next({ h }: { h: Handover }) {
  const { t, lang } = useI18n()
  const { backlog, ready, queues, late_trucks } = h.summary
  // due to leave by now and still at the door
  const held = late_trucks.filter((x) => !x.departed_at)
  // what was ordered for a truck still to go is the next lead's to follow up, also when nothing should miss it now
  const orders = useOrders(h).filter((x) => !x.cancelled)
  const bad = new Set(risky(h))
  const asked = h.next_trucks.filter((x) => orders.some((o) => o.order?.trip_id === x.trip_id))
  const late = h.next_trucks.filter((x) => bad.has(x) || asked.includes(x))
  const ranked = [...(late.length ? late : h.next_trucks)].sort((a, b) => (b.will_miss ?? 0) - (a.will_miss ?? 0) || a.cutoff.localeCompare(b.cutoff))
  // a truck with an order is always named, so what is left to count is only trucks that will miss
  const first = new Set([...ranked.slice(0, NEXT_ROWS), ...asked])
  const soon = ranked.sort((a, b) => a.cutoff.localeCompare(b.cutoff))
  const rest = soon.length - first.size
  return (
    <Block id="handover-next" title={t(h.over ? "ho_left_over" : "ho_now")}>
      <p className="mb-1 text-xs leading-[18px] text-faint">{t("ho_at", { at: hhmm(h.summary.as_of) })}</p>
      <ul>
        {/* the control room's figure of the same name: everything not sorted yet, wherever it waits */}
        <Row label={t("ho_wait_sort")} value={num(backlog - ready)} />
        <li className="flex items-baseline justify-between gap-3 pb-0.5 text-xs leading-[18px] text-faint">
          <span className="min-w-0 truncate">{t("ho_wait_unload")}</span>
          <span className="shrink-0">{num(queues.unload ?? 0)}</span>
        </li>
        <Row label={t("ho_wait_load")} value={num(ready)} />
        {h.loading.length > 0 && <Row label={t("ho_loading")} value={t("ho_trucks_n", { n: h.loading.length })} />}
        {held.map((x) => (
          <Row key={x.trip_id} label={`${hhmm(x.planned_departure)} ${place(x, lang)}`} value={t("not_left")} />
        ))}
        {h.at_doors.trucks > 0 && <Row label={t("ho_wait_doors")} value={t("ho_trucks_n", { n: h.at_doors.trucks })} />}
      </ul>
      {soon.length > 0 && (
        <>
          <h4 className="mt-2.5 text-xs leading-[18px] text-faint">{t(late.length ? "ho_next" : "ho_next_fine")}</h4>
          <ul>
            {soon.map((x) => (
              <Row key={x.trip_id} label={`${hhmm(x.cutoff)} ${lang === "th" ? x.hub_th : x.hub_en}`} value={late.length ? (x.will_miss ? t("parcels_n", { n: num(x.will_miss) }) : t("od_left_none")) : ""} more={orderedFor(x.trip_id, orders, t)} className={first.has(x) ? undefined : late.length ? "hidden print:flex" : "hidden"} />
            ))}
          </ul>
          {rest > 0 && late.length > 0 && <p className="text-xs leading-[18px] text-faint print:hidden">{t("ho_more", { n: rest })}</p>}
        </>
      )}
    </Block>
  )
}

function People({ h }: { h: Handover }) {
  const { t } = useI18n()
  const orders = useOrders(h)
  const open = !useMe().me?.required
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
      <Block id="handover-orders" title={t("ho_orders")}>
        {orders.length ? (
          <ul className="flex flex-col gap-1.5">
            {orders.map((o) => (
              <li key={o.id}>
                <span className={cx(o.cancelled && "text-faint")}>{orderText(o, t)}</span>
                <CallOff line={o} className="print:hidden" />
              </li>
            ))}
          </ul>
        ) : moves.length ? (
          <ul>
            {open && <li className="text-faint">{t("ho_moved_others")}</li>}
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
    // a box to type in would be cut off on paper, where the note has a place of its own
    <section className="print:hidden">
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
    </section>
  )
}
