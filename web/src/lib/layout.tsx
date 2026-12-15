"use client"

// The shell's state: the left sidebar (full or icon rail), the right agent panel (open or closed, how wide),
// and on narrow screens which of the two is showing as a sheet. The choice is saved in localStorage.
// The visible effect is carried by attributes on <html> (see `layoutScript` and globals.css), so a saved
// layout is already right on the first paint; React state only mirrors it for buttons and aria.
import { createContext, useCallback, useContext, useEffect, useMemo, useState, useSyncExternalStore } from "react"

import { CHAT_MAX, CHAT_MIN, KEYS } from "@/lib/layout-script"

export type Nav = "open" | "rail"
export type Chat = "open" | "closed"
export type Sheet = "nav" | "chat" | null

const root = () => document.documentElement

type Ctx = {
  nav: Nav
  chat: Chat
  sheet: Sheet
  setSheet: (s: Sheet) => void
  toggleNav: () => void
  toggleChat: () => void
  chatWidth: number
  setChatWidth: (px: number, save: boolean) => void
}
const Layout = createContext<Ctx | null>(null)

export function LayoutProvider({ children }: { children: React.ReactNode }) {
  const [nav, setNavState] = useState<Nav>("open")
  const [chat, setChatState] = useState<Chat>("open")
  const [chatWidth, setWidthState] = useState(360)
  const [sheet, setSheet] = useState<Sheet>(null)

  // take over what the inline script wrote on <html>
  useEffect(() => {
    const d = root().dataset
    setNavState(d.nav === "rail" ? "rail" : "open")
    setChatState(d.chat === "closed" ? "closed" : "open")
    const x = parseInt(root().style.getPropertyValue("--chat-size"), 10)
    if (x) setWidthState(x)
  }, [])

  const toggleNav = useCallback(() => {
    const next: Nav = root().dataset.nav === "rail" ? "open" : "rail"
    root().dataset.nav = next
    localStorage.setItem(KEYS.nav, next)
    setNavState(next)
  }, [])
  const toggleChat = useCallback(() => {
    const next: Chat = root().dataset.chat === "open" ? "closed" : "open"
    root().dataset.chat = next
    localStorage.setItem(KEYS.chat, next)
    setChatState(next)
  }, [])
  const setChatWidth = useCallback((px: number, save: boolean) => {
    const w = Math.round(Math.min(CHAT_MAX, Math.max(CHAT_MIN, px, 0)))
    root().style.setProperty("--chat-size", `${w}px`)
    setWidthState(w)
    if (save) localStorage.setItem(KEYS.chatWidth, String(w))
  }, [])

  // Cmd/Ctrl+B and Cmd/Ctrl+L, as in VS Code and Cursor (the same keys fold the sidebar and the chat)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey) return
      const key = e.key.toLowerCase()
      if (key !== "b" && key !== "l") return
      e.preventDefault()
      if (key === "b") toggleNav()
      else toggleChat()
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [toggleNav, toggleChat])

  const value = useMemo(
    () => ({ nav, chat, sheet, setSheet, toggleNav, toggleChat, chatWidth, setChatWidth }),
    [nav, chat, sheet, toggleNav, toggleChat, chatWidth, setChatWidth],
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
/** True from 1024 px: the panels sit beside the desk. Below that they are sheets. */
export const useWide = () => useSyncExternalStore(watchWide, () => window.matchMedia(WIDE).matches, () => false)
