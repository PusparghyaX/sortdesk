"use client"

// The frame's state: the right agent panel (open or closed, how wide), and on narrow screens which
// sheet is showing (the menu or the assistant). The panel's choice is saved in localStorage.
// The visible effect is carried by attributes on <html> (see `layoutScript` and globals.css), so a saved
// layout is already right on the first paint; React state only mirrors it for buttons and aria.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react"

import { CHAT_MAX, CHAT_MIN, KEYS } from "@/lib/layout-script"
import { save } from "@/lib/storage"

export type Chat = "open" | "closed"
export type Sheet = "nav" | "chat" | null

const root = () => document.documentElement

type Ctx = {
  chat: Chat
  sheet: Sheet
  setSheet: (s: Sheet) => void
  /** for a sheet that has gone: the focus returns to what opened it */
  sheetClosed: (e: Event) => void
  toggleChat: () => void
  /** brings the assistant up wherever it lives: the side panel on a wide screen, the sheet below that */
  showChat: () => void
  chatWidth: number
  setChatWidth: (px: number, keep: boolean) => void
}
const Layout = createContext<Ctx | null>(null)

export function LayoutProvider({ children }: { children: React.ReactNode }) {
  const [chat, setChatState] = useState<Chat>("open")
  const [chatWidth, setWidthState] = useState(372)
  const [sheet, setSheetState] = useState<Sheet>(null)
  const opener = useRef<Element | null>(null)
  const shown = useRef<Sheet>(null)
  const setSheet = useCallback((s: Sheet) => {
    // going from one sheet to the other keeps what opened the first
    if (s && !shown.current) opener.current = document.activeElement
    shown.current = s
    setSheetState(s)
  }, [])
  const sheetClosed = useCallback((e: Event) => {
    e.preventDefault()
    if (!shown.current && opener.current instanceof HTMLElement && opener.current.isConnected) opener.current.focus()
  }, [])

  // take over what the inline script wrote on <html>
  useEffect(() => {
    setChatState(root().dataset.chat === "closed" ? "closed" : "open")
    const x = parseInt(root().style.getPropertyValue("--chat-size"), 10)
    if (x) setWidthState(x)
  }, [])

  const toggleChat = useCallback(() => {
    const next: Chat = root().dataset.chat === "open" ? "closed" : "open"
    root().dataset.chat = next
    save(KEYS.chat, next)
    setChatState(next)
  }, [])
  const showChat = useCallback(() => {
    if (!window.matchMedia(WIDE).matches) setSheet("chat")
    else if (root().dataset.chat !== "open") toggleChat()
  }, [toggleChat, setSheet])
  const setChatWidth = useCallback((px: number, keep: boolean) => {
    const w = Math.round(Math.min(CHAT_MAX, Math.max(CHAT_MIN, px, 0)))
    root().style.setProperty("--chat-size", `${w}px`)
    setWidthState(w)
    if (keep) save(KEYS.chatWidth, String(w))
  }, [])

  // Cmd/Ctrl+L opens and closes the chat, as in VS Code and Cursor
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== "l") return
      e.preventDefault()
      toggleChat()
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [toggleChat])

  const value = useMemo(
    () => ({ chat, sheet, setSheet, sheetClosed, toggleChat, showChat, chatWidth, setChatWidth }),
    [chat, sheet, setSheet, sheetClosed, toggleChat, showChat, chatWidth, setChatWidth],
  )
  return <Layout.Provider value={value}>{children}</Layout.Provider>
}

export function useLayout(): Ctx {
  const ctx = useContext(Layout)
  if (!ctx) throw new Error("LayoutProvider is missing")
  return ctx
}

const WIDE = "(min-width: 1024px)"
const watchWide = (notify: () => void) => {
  const q = window.matchMedia(WIDE)
  q.addEventListener("change", notify)
  return () => q.removeEventListener("change", notify)
}
/** True from 1024 px: the panel sits beside the page. Below that the menu and the assistant are sheets. */
export const useWide = () => useSyncExternalStore(watchWide, () => window.matchMedia(WIDE).matches, () => false)
