"use client"

// The note one shift leaves to the next. Where people sign in it belongs to the hub, so the next lead sees it on
// any computer; on the open demo it stays in this browser.
import { useCallback, useEffect, useRef, useState } from "react"
import { api, ApiError, type ShiftNote } from "@/lib/api"
import { useMe } from "@/lib/me"

const key = (end: string) => `sortdesk.note.${end}`
/** typing is saved after this long a pause */
const PAUSE_MS = 700

/** `added` is when somebody else had written meanwhile, and both texts were kept. */
export type NoteState = "loading" | "local" | "saved" | "saving" | "failed" | "added"

export function useNote(end: string) {
  const { me } = useMe()
  const shared = !!me?.required
  const [text, setText] = useState("")
  const [kept, setKept] = useState<ShiftNote | null>(null)
  const [state, setState] = useState<NoteState>("loading")
  const seen = useRef<string | null>(null)
  /** the shift and the text still to be saved */
  const waiting = useRef<{ end: string; text: string } | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>()
  const busy = useRef(false)

  const flush = useCallback(async () => {
    clearTimeout(timer.current)
    if (busy.current) return
    busy.current = true
    while (waiting.current) {
      const now = waiting.current
      waiting.current = null
      try {
        const row = await api.writeNote(now.end, now.text, seen.current)
        seen.current = row.written_at
        setKept(row)
        setState("saved")
      } catch (e) {
        if (!(e instanceof ApiError && e.status === 409)) {
          // kept to be sent with the next change, or by the button
          waiting.current ??= now
          setState("failed")
          break
        }
        const theirs = await api.note(now.end).catch(() => null)
        seen.current = theirs?.written_at ?? null
        const mine = (waiting.current as { text: string } | null)?.text ?? now.text
        const both = [theirs?.note.trim(), mine.trim()].filter(Boolean).join("\n")
        setText(both)
        setKept(theirs)
        setState("added")
        try {
          const row = await api.writeNote(now.end, both, seen.current)
          seen.current = row.written_at
          setKept(row)
        } catch {
          setState("failed")
        }
        waiting.current = null
        break
      }
    }
    busy.current = false
  }, [])

  useEffect(() => {
    if (!end || !me) return
    setKept(null)
    if (!shared) {
      setText(localStorage.getItem(key(end)) ?? "")
      setState("local")
      return
    }
    let current = true
    seen.current = null
    setText("")
    setState("loading")
    api
      .note(end)
      .then((row) => {
        if (!current) return
        seen.current = row?.written_at ?? null
        setText(row?.note ?? "")
        setKept(row)
        setState("saved")
      })
      .catch(() => current && setState("failed"))
    return () => {
      current = false
      // leaving for another shift, or another page, saves what was just typed
      if (waiting.current) void flush()
    }
  }, [end, me, shared, flush])

  const write = (value: string) => {
    setText(value)
    if (!shared) {
      try {
        localStorage.setItem(key(end), value)
      } catch {}
      return
    }
    waiting.current = { end, text: value }
    setState("saving")
    clearTimeout(timer.current)
    timer.current = setTimeout(() => void flush(), PAUSE_MS)
  }

  return { text, write, save: () => void flush(), state, kept }
}
