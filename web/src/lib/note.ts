"use client"

// The note one shift leaves to the next. Where people sign in it belongs to the hub, so the next lead sees it on
// any computer; on the open demo it stays in this browser. What has not reached the server yet is kept in the
// browser too, so that a session that ends, or a page that is closed, does not take the sentence with it.
import { useCallback, useEffect, useRef, useState } from "react"
import { api, ApiError, type ShiftNote } from "@/lib/api"
import { useMe } from "@/lib/me"
import { drop, load, loadObject, onOtherTab, save } from "@/lib/storage"

const key = (end: string) => `sortdesk.note.${end}`
/** typing is saved after this long a pause */
const PAUSE_MS = 700
/** while the page is open, what others write is looked for this often */
const LOOK_MS = 30_000

/** `added` is when somebody else had written meanwhile, and both texts were kept. */
export type NoteState = "loading" | "local" | "saved" | "saving" | "failed" | "added"

/** What two people made of the same text, with each one's change in it once. Where both changed the same lines,
 *  theirs come first and then those of mine that are new. */
export function mergeNotes(base: string, mine: string, theirs: string): string {
  if (mine === base || mine === theirs) return theirs
  if (theirs === base) return mine
  const lines = (s: string) => (s ? s.split("\n") : [])
  const [b, m, t] = [lines(base), lines(mine), lines(theirs)]
  /** the lines of the base that `x` replaces, from and up to, and what stands there instead */
  const change = (x: string[]) => {
    let from = 0
    while (from < b.length && from < x.length && b[from] === x[from]) from++
    let end = 0
    while (end < b.length - from && end < x.length - from && b[b.length - 1 - end] === x[x.length - 1 - end]) end++
    return { from, to: b.length - end, text: x.slice(from, x.length - end) }
  }
  const [a, c] = [change(m), change(t)]
  if (a.to <= c.from && a.from < c.from) return [...b.slice(0, a.from), ...a.text, ...b.slice(a.to, c.from), ...c.text, ...b.slice(c.to)].join("\n")
  if (c.to <= a.from && c.from < a.from) return [...b.slice(0, c.from), ...c.text, ...b.slice(c.to, a.from), ...a.text, ...b.slice(a.to)].join("\n")
  const [from, to] = [Math.min(a.from, c.from), Math.max(a.to, c.to)]
  const whole = (x: typeof a) => [...b.slice(from, x.from), ...x.text, ...b.slice(x.to, to)]
  const [ours, others] = [whole(a), whole(c)]
  // a line one of them only added to stands once, with what was added
  const kept = others.filter((x) => !(x && ours.some((y) => y !== x && y.startsWith(x))))
  return [...b.slice(0, from), ...kept, ...ours.filter((x) => !kept.some((y) => y.startsWith(x)) && !(b.includes(x) && !others.includes(x))), ...b.slice(to)].join("\n")
}

export function useNote(end: string) {
  const { me } = useMe()
  const shared = !!me?.required
  const draft = `${key(end)}.${me?.user?.username ?? ""}`
  const [text, setText] = useState("")
  const [kept, setKept] = useState<ShiftNote | null>(null)
  const [state, setState] = useState<NoteState>("loading")
  /** the note on the server as this page last had it: every change is a change to that */
  const seen = useRef<{ at: string | null; text: string }>({ at: null, text: "" })
  const shown = useRef("")
  /** the shift on screen: one just left may still be on its way to the server */
  const open = useRef("")
  /** the shift and the text still to be saved */
  const waiting = useRef<{ end: string; text: string; draft: string } | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>()
  const busy = useRef(false)

  const put = useCallback((value: string) => {
    shown.current = value
    setText(value)
  }, [])
  const known = useCallback((row: ShiftNote | null) => {
    seen.current = { at: row?.written_at ?? null, text: row?.note ?? "" }
    setKept(row)
  }, [])

  const flush = useCallback(async () => {
    clearTimeout(timer.current)
    if (busy.current) return
    busy.current = true
    let added = false
    // somebody who writes at the same moment again and again gets a few tries, not a loop without end
    for (let tries = 0; waiting.current; ) {
      const now: { end: string; text: string; draft: string } = waiting.current
      waiting.current = null
      try {
        const row = await api.writeNote(now.end, now.text, seen.current.at)
        if (!waiting.current) drop(now.draft)
        if (now.end !== open.current) break
        known(row)
        setState(added ? "added" : "saved")
      } catch (e) {
        if (now.end !== open.current) break // the draft is merged when that shift is opened again
        try {
          if (!(e instanceof ApiError && e.status === 409) || ++tries > 4) throw e
          const theirs = await api.note(now.end)
          const mine = (waiting.current as { text: string } | null)?.text ?? now.text
          const both = mergeNotes(seen.current.text, mine, theirs?.note ?? "").slice(0, 2000)
          added ||= !!theirs?.note.trim()
          known(theirs)
          put(both)
          waiting.current = { ...now, text: both }
        } catch {
          // kept to be sent with the next change, by the button, or after signing in again
          waiting.current ??= now
          setState("failed")
          break
        }
      }
    }
    busy.current = false
  }, [known, put])

  const later = useCallback(
    (value: string) => {
      waiting.current = { end, text: value, draft }
      save(draft, JSON.stringify({ text: value, base: seen.current.text }))
      setState("saving")
      clearTimeout(timer.current)
      timer.current = setTimeout(() => void flush(), PAUSE_MS)
    },
    [end, draft, flush],
  )

  const asked = !!me
  useEffect(() => {
    if (!end || !asked) return
    open.current = end
    setKept(null)
    if (!shared) {
      const read = () => put(load(key(end)) ?? "")
      read()
      setState("local")
      return onOtherTab(key(end), read)
    }
    let current = true
    let soon: ReturnType<typeof setTimeout>
    seen.current = { at: null, text: "" }
    put("")
    setState("loading")
    const read = (first: boolean) =>
      api
        .note(end)
        .then((row) => {
          // what is being typed is merged when it is saved
          if (!current) return
          if (waiting.current || busy.current) {
            if (first) soon = setTimeout(() => void read(true), 300)
            return
          }
          known(row)
          const theirs = row?.note ?? ""
          const left = first ? loadObject(draft) : {}
          const mine = typeof left.text === "string" && typeof left.base === "string" ? mergeNotes(left.base, left.text, theirs) : theirs
          put(mine)
          if (mine !== theirs) return later(mine)
          if (first) drop(draft)
          setState((now) => (first || now === "failed" ? "saved" : now))
        })
        .catch(() => current && first && setState("failed"))
    void read(true)
    const look = () => document.visibilityState === "visible" && void read(false)
    const often = setInterval(look, LOOK_MS)
    document.addEventListener("visibilitychange", look)
    return () => {
      current = false
      open.current = ""
      clearTimeout(soon)
      clearInterval(often)
      document.removeEventListener("visibilitychange", look)
      // leaving for another shift, or another page, saves what was just typed
      if (waiting.current) void flush()
    }
  }, [end, asked, shared, draft, flush, known, later, put])

  const write = (value: string) => {
    put(value)
    if (shared) later(value)
    else setState(save(key(end), value) ? "local" : "failed")
  }

  return { text, write, save: () => (shared ? void flush() : write(shown.current)), state, kept }
}
