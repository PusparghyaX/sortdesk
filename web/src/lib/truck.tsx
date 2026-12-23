"use client"

// The truck pointed at. The 3D floor and the board are two views of the same trucks: point at one in either
// and it lights up in the other. A context of its own, so a moving pointer redraws only those two.
import { createContext, useContext, useMemo, useState } from "react"

export type Side = "in" | "out"
/** Inbound and outbound trucks are numbered apart, so the side is part of the name. */
export const truckKey = (side: Side, id: number) => `${side}:${id}`

type Ctx = { lit: string | null; setLit: (key: string | null) => void }
const Lit = createContext<Ctx | null>(null)

export function LitTruckProvider({ children }: { children: React.ReactNode }) {
  const [lit, setLit] = useState<string | null>(null)
  const value = useMemo(() => ({ lit, setLit }), [lit])
  return <Lit.Provider value={value}>{children}</Lit.Provider>
}

export function useLitTruck(): Ctx {
  const ctx = useContext(Lit)
  if (!ctx) throw new Error("LitTruckProvider is missing")
  return ctx
}
