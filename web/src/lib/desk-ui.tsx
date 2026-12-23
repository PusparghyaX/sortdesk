"use client"

// What is picked on the desk right now, shared by the parts that react to each other: the assistant's
// briefing can turn the truck board to arrivals, and a plan can be walked through on the floor.
import { createContext, useContext, useMemo, useState } from "react"
import type { Station } from "@/components/floor/layout"
import type { Move, Overview } from "@/lib/api"

export type BoardTab = "out" | "in"
type Ctx = {
  board: BoardTab
  setBoard: (b: BoardTab) => void
  /** the station on the floor whose card is open */
  station: Station | null
  setStation: (s: Station | null) => void
  /** moves the floor acts out before anything is confirmed */
  preview: Move[] | null
  setPreview: (m: Move[] | null) => void
  /** moves just confirmed: people stay where the preview put them until the figures read after `on` are here */
  settled: { moves: Move[]; on: Overview | null } | null
  setSettled: (s: { moves: Move[]; on: Overview | null } | null) => void
}
const DeskUi = createContext<Ctx | null>(null)

export function DeskUiProvider({ children }: { children: React.ReactNode }) {
  const [board, setBoard] = useState<BoardTab>("out")
  const [station, setStation] = useState<Station | null>(null)
  const [preview, setPreview] = useState<Move[] | null>(null)
  const [settled, setSettled] = useState<Ctx["settled"]>(null)
  const value = useMemo(() => ({ board, setBoard, station, setStation, preview, setPreview, settled, setSettled }), [board, station, preview, settled])
  return <DeskUi.Provider value={value}>{children}</DeskUi.Provider>
}

export function useDeskUi(): Ctx {
  const ctx = useContext(DeskUi)
  if (!ctx) throw new Error("DeskUiProvider is missing")
  return ctx
}
