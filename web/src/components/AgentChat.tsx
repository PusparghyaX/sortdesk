"use client"

// The assistant, in sessions the way Claude keeps them: each session is one conversation, picked from
// the panel's title (past sessions, a new one), kept in this browser so a reload does not lose it.
// Before anyone asks, it shows what it has found by itself (Briefing), and the page always opens there. A
// question about moving people gets the staffing plan with its confirm button, an order for a truck its card,
// "what first" the briefing, and one asking for a summary the end-of-shift summary; anything else is a free
// question, sent with what was said before it.
import { ArrowUp, ChevronDown, Plus, RotateCw, X } from "lucide-react"
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react"
import type { Decision } from "@/components/Decide"
import { Briefing, headline, useBriefing } from "@/components/desk/Briefing"
import { Mascot } from "@/components/Mascot"
import { Part } from "@/components/Part"
import { MovePlan } from "@/components/MovePlan"
import { OrderCard } from "@/components/OrderCard"
import { OUTBOX_CHANGED } from "@/lib/events"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/Popover"
import { api, type Answer, type Moves, type OrderKind, type OrderReply, type Said, type Summary, type Trip } from "@/lib/api"
import { why } from "@/lib/why"
import { useAsOf } from "@/lib/as-of"
import { Card, Words } from "@/components/assistant/Card"
import { AnswerCard, QueueCard, RiskCard, shoot, shotText, type Shot } from "@/components/assistant/cards"
import { Guide } from "@/components/assistant/Guide"
import { NextSteps } from "@/components/assistant/NextSteps"
import { shiftName } from "@/lib/shift"
import { useDeskUi } from "@/lib/desk-ui"
import { clockMinutes, hhmm, localInput, num } from "@/lib/format"
import { useI18n, type Key, type Lang } from "@/lib/i18n"
import { HOLD, intent } from "@/lib/intent"
import { giveMoves, giveOrder, givenBy, useGiven } from "@/lib/given"
import { useLayout, useWide } from "@/lib/layout"
import { useMe } from "@/lib/me"
import { keep, kept, merged } from "@/lib/sessions"
import { onOtherTab } from "@/lib/storage"
import { withEffect } from "@/lib/plan-effect"
import { useOverview } from "@/lib/use-overview"
import { cx, focusRing } from "@/lib/utils"

type Kind = "ask" | "moves" | "summary" | "order" | "first" | "risk" | "queue"
type OrderFor = { kind: OrderKind; trip_id: number; minutes: number }
export type Turn = {
  id: string
  kind: Kind
  q: string
  status: "loading" | "done" | "error"
  answer?: Answer
  moves?: Moves
  summary?: Summary
  /** the order asked for, and what came back */
  wish?: OrderFor
  order?: OrderReply
  /** the figures a card was filled in from, when it needs no answer from the server */
  shot?: Shot
  /** how the shift stood when "what first", the risk card or the queues were asked for */
  stood?: string
  /** orders counted on the page when it was asked: the answer itself reads the recorded floor */
  plain?: boolean
  lang?: Lang
  error?: string
  /** what the lead decided on the draft, once they have, and the message it became */
  decided?: string
  outboxId?: number
  /** counts the changes to it, so that two tabs know whose is the later (lib/sessions.ts) */
  rev?: number
}
export type Session = { id: string; title: string; kind: Kind; turns: Turn[]; at?: number }

type Agent = {
  sessions: Session[]
  active: Session | null
  select: (id: string) => void
  newSession: () => void
  close: (id: string) => void
  ask: (text: string) => void
  /** `at` is the moment to ask about, when it is not the one on the clock */
  act: (kind: "moves" | "summary", at?: string) => void
  /** a card made from the figures on the page */
  show: (kind: "risk" | "queue") => void
  /** what has been confirmed for each truck in this browser */
  ordered: Map<number, OrderKind[]>
  order: (kind: OrderKind, trip: Trip, minutes?: number, text?: string) => void
  /** works the order of a turn out again, for now or for another number of minutes */
  redo: (turn: Turn, minutes?: number) => void
  decide: (turnId: string, decision: Decision, outboxId?: number) => void
}
const AgentContext = createContext<Agent | null>(null)

/** a plan asked for with a number of people or a station of its own */
const OWN_WISH = /\d+\s*(คน|people|person)|(ไป|จาก)\s*(ขนลง|ป้อน|คัดมือ|ขึ้นรถ)|\b(to|from) (unload|induct|manual|load)/i
const STORE = "sortdesk.sessions"
/** how much of a conversation goes with the next question */
const TURNS_SENT = 3
const said = (x: Turn): string => x.answer?.text ?? x.order?.draft ?? x.moves?.text ?? x.summary?.text ?? x.stood ?? ""
const before = (s: Session | null): Said[] =>
  (s?.turns ?? [])
    .filter((x) => x.status === "done" && said(x))
    .slice(-TURNS_SENT)
    .map((x) => ({ question: x.q.slice(0, 500), answer: said(x).slice(0, 1500) }))
const uid = () => Math.random().toString(36).slice(2, 10)

export function AgentProvider({ children }: { children: React.ReactNode }) {
  const { asOf, setHold } = useAsOf()
  const { data, plan } = useOverview()
  const found = useBriefing()
  const { setSettled } = useDeskUi()
  const { chat, sheet } = useLayout()
  const wide = useWide()
  const { t, lang } = useI18n()
  const [sessions, setSessions] = useState<Session[]>([])
  const [activeId, setActiveId] = useState<string | null>(null)
  /** whose conversations these are */
  const [owner, setOwner] = useState<string | null>(null)
  const known = useRef(false)

  // the computer in a control room is shared, so each person who signs in has conversations of their own
  const { me } = useMe()
  const store = me && (me.user ? `${STORE}.${me.user.username}` : STORE)
  const closed = useRef<string[]>([])
  useEffect(() => {
    if (!store) return
    const saved = kept(store)
    closed.current = saved.closed
    // what was asked before the answer to "who is this" came is kept too
    setSessions((now) => (known.current ? saved.sessions : merged(now, saved.sessions, saved.closed)))
    if (known.current) setActiveId(null)
    known.current = true
    setOwner(store)
    return onOtherTab(store, () => {
      const there = kept(store)
      closed.current = there.closed
      setSessions((now) => merged(now, there.sessions, there.closed))
    })
  }, [store])
  useEffect(() => {
    // on the render that changes who is here, these are still the other person's
    if (store && owner === store) keep(store, sessions, closed.current)
  }, [sessions, store, owner])

  const active = sessions.find((s) => s.id === activeId) ?? null

  const patch = useCallback((sid: string, tid: string, change: Partial<Turn>) => {
    setSessions((all) => all.map((s) => (s.id !== sid ? s : { ...s, turns: s.turns.map((x) => (x.id === tid ? { ...x, ...change, rev: (x.rev ?? 0) + 1 } : x)) })))
  }, [])

  // The clock waits while the lead reads a plan asked for in this visit: played on, the plan would be too old
  // to confirm in seconds. Once it is decided, dropped or out of sight, the shift goes on.
  const asked = useRef(new Set<string>())
  const open = active?.turns.filter((x) => x.kind === "moves" || x.kind === "order").at(-1)
  const draft = open?.moves?.draft ? open.moves : open?.order?.order
  const reading = wide ? chat === "open" : sheet === "chat"
  const waits =
    reading && open && asked.current.has(open.id) && (open.status === "loading" || (!!draft && !open.decided && !isOld(draft, asOf))) ? open.id : null
  useEffect(() => setHold(!!waits), [waits, setHold])

  const counts = useRef(false)
  const start = useCallback(
    (kind: Kind, q: string, title: string, at = asOf, wish?: OrderFor) => {
      const tid = uid()
      asked.current.add(tid)
      const card = kind === "risk" || kind === "queue"
      const now = kind === "first" || card // what they say is already on the page
      const turn: Turn = { id: tid, kind, q, lang, wish, plain: !now && counts.current, status: now ? "done" : "loading" }
      if (card && data && found) turn.shot = shoot(data, found, plan)
      if (now && found) turn.stood = t("first_old", { at: at.slice(11, 16), what: card && turn.shot ? shotText(kind, turn.shot, t, lang) : headline(found, t) })
      const history = before(sessions.find((s) => s.id === activeId) ?? null)
      let sid = activeId
      if (!sid || !sessions.some((s) => s.id === sid)) {
        sid = uid()
        // new sessions open on the right, like browser tabs
        setSessions((all) => [...all, { id: sid!, title, kind, turns: [turn], at: Date.now() }])
        setActiveId(sid)
      } else {
        // an empty session takes its name from its first question
        setSessions((all) => all.map((s) => (s.id !== sid ? s : { ...s, title: s.turns.length ? s.title : title, turns: [...s.turns, turn], at: Date.now() })))
      }
      if (now) return
      const run = wish ? api.order({ ...wish, as_of: at, lang }) : kind === "ask" ? api.ask(q, at, history) : kind === "moves" ? api.moves(at, lang).then(withEffect) : api.summary(at, lang)
      run
        .then((data) => patch(sid!, tid, { status: "done", [kind === "ask" ? "answer" : kind]: data }))
        .catch((e: Error) => patch(sid!, tid, { status: "error", error: why(e, t) }))
    },
    [activeId, sessions, asOf, data, plan, found, patch, lang, t],
  )

  const given = useGiven()
  const counted = useMemo(() => givenBy(given, asOf ? `${asOf}:00+07:00` : ""), [given, asOf])
  useEffect(() => {
    counts.current = counted.orders.length + counted.moves.length > 0
  }, [counted])
  const ordered = useMemo(() => {
    const by = new Map<number, OrderKind[]>()
    for (const o of counted.orders) by.set(o.trip_id, [...(by.get(o.trip_id) ?? []), o.kind])
    return by
  }, [counted])
  const order: Agent["order"] = (kind, trip, minutes = HOLD, text) => {
    const q = text ?? t(`od_q_${kind}`, { hub: lang === "th" ? trip.hub_th : trip.hub_en, at: hhmm(trip.cutoff) })
    start("order", q, short(q), asOf, { kind, trip_id: trip.trip_id, minutes })
  }

  const value: Agent = {
    sessions,
    active,
    select: setActiveId,
    newSession: () => setActiveId(null),
    close: (id) => {
      closed.current = [...closed.current, id]
      setSessions((all) => all.filter((s) => s.id !== id))
      if (id === activeId) setActiveId(null)
    },
    // the composer has no buttons for the actions: asking in words is enough
    ask: (text) => {
      const wish = intent(text, data?.trips ?? [])
      if (wish.kind === "order") order(wish.order, wish.trip, wish.minutes, text)
      // before the figures are here there is nothing to fill a card in from
      else start((wish.kind === "risk" || wish.kind === "queue") && !data ? "ask" : wish.kind, text, short(text))
    },
    show: (kind) => start(kind, t(`g_${kind}_q`), t(`title_${kind}`, { at: asOf.slice(11, 16) })),
    ordered,
    order,
    redo: (turn, minutes) => {
      if (!active || !turn.wish) return
      const sid = active.id
      const wish = { ...turn.wish, minutes: minutes ?? turn.wish.minutes }
      patch(sid, turn.id, { wish, status: "loading", decided: undefined, lang })
      api
        .order({ ...wish, as_of: asOf, lang })
        .then((got) => patch(sid, turn.id, { status: "done", order: got }))
        .catch((e: Error) => patch(sid, turn.id, { status: "error", order: undefined, error: why(e, t) }))
    },
    act: (kind, at = asOf) =>
      start(
        kind,
        t(kind === "moves" ? "act_moves_q" : "act_summary_q"),
        t(kind === "moves" ? "title_moves" : "title_summary", { at: at.slice(11, 16) }),
        at,
      ),
    decide: (turnId, decision, outboxId) => {
      if (active) patch(active.id, turnId, { decided: decision, outboxId })
      const turn = active?.turns.find((x) => x.id === turnId)
      if (decision === "confirmed" && turn?.moves) {
        const { moves, heads, queues, as_of } = turn.moves
        setSettled({ moves, on: data })
        giveMoves({ moves, heads, queues, at: as_of, id: outboxId, text: turn.moves.draft ?? undefined })
      }
      if (decision === "confirmed" && turn?.order) {
        const { kind, trip_id, minutes, as_of } = turn.order.order
        giveOrder({ kind, trip_id, minutes, at: as_of, id: outboxId, text: turn.order.draft })
      }
      window.dispatchEvent(new Event(OUTBOX_CHANGED))
    },
  }
  return <AgentContext.Provider value={value}>{children}</AgentContext.Provider>
}

export function useAgent(): Agent {
  const ctx = useContext(AgentContext)
  if (!ctx) throw new Error("AgentProvider is missing")
  return ctx
}

const short = (text: string) => (text.length > 24 ? `${text.slice(0, 23)}…` : text)

const chip =
  "inline-flex h-7 items-center gap-1.5 rounded-lg border border-line bg-raise px-2 text-[12px] text-mute transition-colors hover:border-faint hover:text-ink disabled:opacity-40"

function Composer({ draft, setDraft }: { draft: string; setDraft: (v: string) => void }) {
  const { t } = useI18n()
  const { asOf } = useAsOf()
  const { ask, active } = useAgent()
  const busy = active?.turns.some((x) => x.status === "loading") ?? false
  const field = useRef<HTMLTextAreaElement>(null)
  // the field grows with the question, up to about six lines
  useEffect(() => {
    const el = field.current
    if (!el) return
    el.style.height = "0"
    el.style.height = `${Math.min(148, el.scrollHeight)}px`
  }, [draft])
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        if (!draft.trim() || busy) return
        ask(draft.trim())
        setDraft("")
      }}
      className="flex items-end gap-1.5 rounded-2xl border border-line bg-raise p-1.5 transition-colors duration-[120ms] focus-within:border-faint"
    >
      <textarea
        ref={field}
        id="ask-question"
        aria-label={t("question")}
        placeholder={t("ask_placeholder")}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          // Enter asks, Shift+Enter writes a new line; Enter that picks a word in an input method does neither
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault()
            e.currentTarget.form?.requestSubmit()
          }
        }}
        maxLength={500}
        rows={1}
        className="min-h-9 w-full resize-none border-0 bg-transparent px-2.5 py-[7px] text-sm leading-[22px] text-ink outline-none placeholder:text-faint focus:ring-0 max-lg:min-h-11 max-lg:py-[11px] max-lg:text-base"
      />
      <button
        id="ask-go"
        type="submit"
        aria-label={t("send")}
        disabled={busy || !asOf || !draft.trim()}
        className={cx(
          "grid size-9 shrink-0 place-items-center rounded-[10px] bg-[var(--acc-strong)] text-[var(--on-acc)] transition-colors duration-[120ms] disabled:bg-grid disabled:text-faint max-lg:size-11",
          focusRing,
        )}
      >
        <ArrowUp className="size-4" aria-hidden="true" />
      </button>
    </form>
  )
}

function SummaryReport({ s }: { s: Summary }) {
  const { t, lang } = useI18n()
  const place = (x: { destination: string; destination_en: string }) => (lang === "th" ? x.destination : x.destination_en)
  const role = (r: string) => t(`stage_${r}` as Key)
  const figures: [string, number, boolean][] = [
    [t("k_in"), s.received, false],
    [t("k_out"), s.dispatched, false],
    [t("k_backlog"), s.backlog, false],
    [t("sum_late"), s.late_trucks.length, s.late_trucks.length > 0],
  ]
  return (
    <Card picture="shift" title={`${t(shiftName(localInput(s.shift_end)))} ${hhmm(s.shift_start)}–${hhmm(s.shift_end)}`} at={hhmm(s.as_of)}>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-2">
        {figures.map(([label, value, bad]) => (
          <div key={label} className="flex min-w-0 flex-col">
            <dt className="truncate text-xs text-faint">{label}</dt>
            <dd className={cx("fig text-[17px] font-medium", bad ? "text-crit" : "text-ink")}>{num(value)}</dd>
          </div>
        ))}
      </dl>
      <div className="border-t border-line pt-3">
        <h4 className="text-[13px] font-medium text-ink">{t("sum_late")}</h4>
        {s.late_trucks.length === 0 ? (
          <p className="mt-1 text-[13px] text-mute">{t("no_late")}</p>
        ) : (
          <ul className="mt-1 flex flex-col gap-1.5 text-[13px]">
            {s.late_trucks.map((l) => (
              <li key={l.trip_id}>
                <span className="text-ink">{place(l)}</span>{" "}
                <span className="num text-crit">{t("minutes_short", { n: `+${num(l.late_minutes)}` })}</span>
                <span className="num text-faint">
                  {" "}
                  · {hhmm(l.planned_departure)} → {l.departed_at ? hhmm(l.departed_at) : t("not_left")}
                </span>
                <span className="block text-xs text-mute">{l.causes[0]?.text ?? t("no_cause")}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
      {(s.full_trucks ?? []).length > 0 && (
        <div className="border-t border-line pt-3">
          <h4 className="text-[13px] font-medium text-ink">{t("sum_full", { n: s.full_trucks.length })}</h4>
          <ul className="mt-1 flex flex-col gap-1 text-[13px]">
            {s.full_trucks.slice(0, 5).map((x) => (
              <li key={`${x.destination_en}${x.departed_at}`}>
                <span className="flex items-baseline justify-between gap-2">
                  <span className="text-ink">{place(x)}</span>
                  <span className="num shrink-0 text-crit">{t("sum_full_left", { n: num(x.left_behind) })}</span>
                </span>
                <span className="num block text-xs text-mute">{t("sum_full_row", { at: hhmm(x.departed_at), cap: num(x.capacity) })}</span>
              </li>
            ))}
          </ul>
          {s.full_trucks.length > 5 && <p className="mt-1 text-xs text-faint">{t("sum_full_more", { n: s.full_trucks.length - 5 })}</p>}
        </div>
      )}
      <div className="grid grid-cols-2 gap-3 border-t border-line pt-3 text-[13px]">
        <div className="min-w-0">
          <h4 className="text-[13px] font-medium text-ink">{t("sum_gaps")}</h4>
          {s.staffing_gaps.length ? (
            <ul className="num mt-1 text-mute">
              {s.staffing_gaps.map((g) => (
                <li key={g}>{g}</li>
              ))}
            </ul>
          ) : (
            <p className="mt-1 text-mute">—</p>
          )}
        </div>
        <div className="min-w-0">
          <h4 className="text-[13px] font-medium text-ink">{t("sum_moves")}</h4>
          {s.moves.length === 0 ? (
            <p className="mt-1 text-mute">{t("moves_none")}</p>
          ) : (
            <ul className="mt-1 text-mute">
              {s.moves.map((m, i) => (
                <li key={i}>
                  {role(m.from_role)} → {role(m.to_role)} · <span className="num">{m.people === 1 ? t("person_one") : t("people", { n: m.people })}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
      <details className="border-t border-line pt-3 text-[13px]">
        <summary className="cursor-pointer text-xs text-mute hover:text-ink">{t("sum_text")}</summary>
        <pre className="mt-2 whitespace-pre-wrap font-sans text-[13px] leading-5 text-mute">{s.text}</pre>
        <button type="button" className={cx(chip, "mt-2")} onClick={() => navigator.clipboard.writeText(s.text)}>
          {t("copy")}
        </button>
      </details>
    </Card>
  )
}

/** A plan older than this many minutes is worked out again before anyone acts on it. */
const PLAN_FRESH = 10
/** Only the newest plan of a session can be decided. */
const lastPlan = (s: Session | null) => s?.turns.filter((x) => x.kind === "moves").at(-1)
const isOld = (m: { as_of: string }, asOf: string) => !!asOf && Math.abs(clockMinutes(asOf) - clockMinutes(localInput(m.as_of))) > PLAN_FRESH

function TurnView({ turn }: { turn: Turn }) {
  const { t } = useI18n()
  const { asOf } = useAsOf()
  const { lang } = useI18n()
  const { act, ask, redo, decide, active } = useAgent()
  const a = turn.answer
  const m = turn.moves
  return (
    <div className="flex flex-col gap-4">
      <p className="ml-auto max-w-[88%] rounded-2xl rounded-br-md bg-raise px-3.5 py-2 dark:bg-grid text-sm leading-[22px] text-ink">{turn.q}</p>
      {turn.status === "loading" && !turn.order ? (
        <p role="status" className="flex items-center gap-2.5 text-[13px] text-mute">
          <Mascot className="size-8" state="thinking" />
          {t(`think_${turn.kind === "moves" || turn.kind === "summary" || turn.kind === "order" ? turn.kind : "ask"}`)}
        </p>
      ) : turn.status === "error" ? (
        <div role="alert" className="text-sm leading-[22px] text-ink">
          <p>{t("failed", { why: turn.error ?? "" })}</p>
          <button
            type="button"
            className={cx("-ml-2 mt-1 inline-flex h-8 items-center gap-1.5 rounded-md px-2 text-[13px] font-medium hover:bg-hover", focusRing)}
            onClick={() => (turn.kind === "order" ? redo(turn) : turn.kind === "moves" || turn.kind === "summary" ? act(turn.kind) : ask(turn.q))}
          >
            <RotateCw className="size-3.5 text-faint" aria-hidden="true" />
            {t("retry")}
          </button>
        </div>
      ) : a ? (
        a.kind === "answer" ? (
          <AnswerCard a={a} />
        ) : (
          <Words text={a.text} />
        )
      ) : turn.shot ? (
        turn.kind === "risk" ? (
          <RiskCard s={turn.shot} />
        ) : (
          <QueueCard s={turn.shot} />
        )
      ) : turn.kind === "first" ? (
        active?.turns.at(-1) === turn ? <Briefing id="chat-briefing" /> : <p className="num text-sm leading-6 text-mute">{turn.stood}</p>
      ) : turn.order ? (
        <OrderCard
          reply={turn.order}
          lang={turn.lang ?? lang}
          decided={turn.decided}
          outboxId={turn.outboxId}
          onDecided={(decision, id) => decide(turn.id, decision, id)}
          stale={!turn.decided && isOld(turn.order.order, asOf)}
          busy={turn.status === "loading"}
          onAgain={() => redo(turn)}
          onMinutes={(n) => redo(turn, n)}
        />
      ) : m ? (
        <>
          {OWN_WISH.test(turn.q) && m.moves.length > 0 && <p className="text-[13px] leading-5 text-mute">{t("mp_own")}</p>}
          <MovePlan
            plan={m}
            lang={turn.lang ?? lang}
            decided={turn.decided}
            outboxId={turn.outboxId}
            onDecided={(decision, id) => decide(turn.id, decision, id)}
            stale={!turn.decided && (isOld(m, asOf) || lastPlan(active) !== turn)}
            onAgain={() => act("moves")}
          />
        </>
      ) : turn.summary ? (
        <SummaryReport s={turn.summary} />
      ) : null}
      {turn.plain && turn.status === "done" && a?.kind !== "out_of_scope" && <p className="-mt-2 text-xs leading-[18px] text-faint">{t("out_plain")}</p>}
      {turn.status === "done" && active?.turns.at(-1) === turn && <NextSteps turn={turn} />}
    </div>
  )
}

/** Fills the panel or the sheet it is mounted in. */
export function AgentChat() {
  const { active } = useAgent()
  const [draft, setDraft] = useState("")
  const end = useRef<HTMLDivElement>(null)
  const count = active?.turns.length ?? 0
  const { setPreview } = useDeskUi()
  const waiting = lastPlan(active)
  const { asOf } = useAsOf()
  // the floor acts out the plan on screen until it is decided or too old
  const shown = waiting?.moves?.draft && !waiting.decided && !isOld(waiting.moves, asOf) ? waiting.moves.moves : null
  useEffect(() => {
    setPreview(shown)
    return () => setPreview(null)
  }, [shown, setPreview])
  const last = active?.turns[count - 1]?.status
  useEffect(() => {
    // braces matter: newer browsers return a promise here, which React would take for a cleanup
    // an answer taller than the panel is read from its question down
    const [box, turns] = [end.current?.parentElement, end.current?.previousElementSibling]
    const tall = !!count && !!box && !!turns && turns.clientHeight > box.clientHeight
    // the opening is read from the top
    if (!count) return void box?.scrollTo({ top: 0 })
    ;(tall ? turns : end.current)?.scrollIntoView({ block: tall ? "start" : "end" })
  }, [count, last, active?.id])
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div id="ask-result" className="relative flex-1 space-y-7 overflow-y-auto px-5 py-4">
        {active && active.turns.length ? (
          active.turns.map((x) => (
            <Part key={x.id} name="part_turn" on={x}>
              <TurnView turn={x} />
            </Part>
          ))
        ) : (
          <Briefing>
            <Guide />
          </Briefing>
        )}
        <div ref={end} />
      </div>
      <div className="px-3 pb-3">
        <Composer draft={draft} setDraft={setDraft} />
      </div>
    </div>
  )
}

/** The panel's title: the session's name, opening the past sessions, and a button for a new one,
 * as in Claude Code's panel in VS Code. */
export function AgentTitle() {
  const { t } = useI18n()
  const { sessions, active, select, newSession, close } = useAgent()
  const [open, setOpen] = useState(false)
  const past = [...sessions].reverse()
  return (
    <div className="-ml-2 flex min-w-0 flex-1 items-center gap-1">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-label={t("s_list")}
            className={cx("flex h-8 min-w-0 items-center gap-2 rounded-md px-2 text-[13px] font-medium text-ink hover:bg-grid max-lg:h-11", focusRing)}
          >
            <span className="truncate">{active?.title ?? t("s_new")}</span>
            <ChevronDown className="size-3.5 shrink-0 text-faint" aria-hidden="true" />
          </button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-72 p-1">
          <p className="px-2 pb-1 pt-1.5 text-xs text-faint">{t("s_list")}</p>
          {past.length === 0 && <p className="px-2 py-2 text-[13px] text-faint">{t("s_empty")}</p>}
          <ul role="list" className="max-h-80 overflow-y-auto">
            {past.map((x) => (
              <li key={x.id} className="group relative">
                <button
                  type="button"
                  aria-current={active?.id === x.id ? "true" : undefined}
                  onClick={() => {
                    select(x.id)
                    setOpen(false)
                  }}
                  className={cx(
                    "flex h-8 w-full items-center gap-2 rounded px-2 pr-8 text-left text-[13px] max-lg:h-11 max-lg:pr-12 [@media(hover:none)]:pr-12",
                    active?.id === x.id ? "bg-grid text-ink" : "text-mute hover:bg-grid hover:text-ink",
                    focusRing,
                  )}
                >
                  <span className="truncate">{x.title}</span>
                  {x.at && <span className="num ml-auto shrink-0 text-xs text-faint">{hhmm(new Date(x.at).toISOString())}</span>}
                </button>
                <button
                  type="button"
                  aria-label={t("s_close", { name: x.title })}
                  onClick={() => close(x.id)}
                  className={cx("absolute right-1 top-1/2 grid size-6 -translate-y-1/2 place-items-center rounded text-faint opacity-0 hover:text-ink group-hover:opacity-100 max-lg:right-0 max-lg:size-11 max-lg:opacity-100 [@media(hover:none)]:opacity-100", focusRing, "focus-visible:opacity-100")}
                >
                  <X className="size-3.5" aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        </PopoverContent>
      </Popover>
      <span className="flex-1" />
      <button
        type="button"
        aria-label={t("s_new")}
        title={t("s_new")}
        onClick={newSession}
        className={cx("grid size-8 shrink-0 place-items-center rounded-md text-faint transition-colors hover:bg-grid hover:text-ink max-lg:size-11", focusRing)}
      >
        <Plus className="size-4" aria-hidden="true" />
      </button>
    </div>
  )
}
