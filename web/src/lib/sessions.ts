// The assistant's conversations as this browser keeps them. Two tabs may be open at once, so a write takes in what
// is there first, by the ids of the sessions and of their turns, and a session closed in one is closed in both.
import type { Session, Turn } from "@/components/AgentChat"
import { load, loadObject, objects, save } from "@/lib/storage"

const MOST = 30
const MOST_CLOSED = 60

export type Kept = { sessions: Session[]; closed: string[] }

const isTurn = (x: Record<string, unknown>) => ["id", "kind", "q"].every((k) => typeof x[k] === "string") && (x.status === "done" || x.status === "error")

/** An answer still on its way belongs to the tab that asked: a reload cuts it off, and another tab never gets it. */
export function kept(store: string): Kept {
  const saved = loadObject(store)
  const sessions = objects(saved.sessions)
    .filter((s) => typeof s.id === "string" && typeof s.title === "string" && typeof s.kind === "string")
    .map((s) => ({ ...s, turns: objects(s.turns).filter(isTurn) }) as unknown as Session)
    .filter((s) => s.turns.length)
  return { sessions, closed: Array.isArray(saved.closed) ? saved.closed.filter((x): x is string => typeof x === "string") : [] }
}

const newer = (a: Turn, b: Turn) => ((b.rev ?? 0) > (a.rev ?? 0) ? b : a)

/** Both lists as one, oldest first. Of the same turn, the one changed last counts. */
export function merged(mine: Session[], theirs: Session[], closed: string[]): Session[] {
  const all = new Map(mine.map((s) => [s.id, s]))
  for (const s of theirs) {
    const own = all.get(s.id)
    if (!own) {
      all.set(s.id, s)
      continue
    }
    const turns = own.turns.map((x) => newer(x, s.turns.find((y) => y.id === x.id) ?? x))
    const more = s.turns.filter((y) => !own.turns.some((x) => x.id === y.id))
    const at = Math.max(own.at ?? 0, s.at ?? 0) || undefined
    all.set(s.id, more.length || at !== own.at || turns.some((x, i) => x !== own.turns[i]) ? { ...own, at, turns: [...turns, ...more] } : own)
  }
  return Array.from(all.values())
    .filter((s) => !closed.includes(s.id))
    .sort((a, b) => (a.at ?? 0) - (b.at ?? 0))
}

/** Writes them with what another tab has added. Where the browser has no room for all, the oldest go. */
export function keep(store: string, mine: Session[], closed: string[]) {
  const there = kept(store)
  const gone = Array.from(new Set([...there.closed, ...closed])).slice(-MOST_CLOSED)
  const all = merged(mine, there.sessions, gone)
    .map((s) => ({ ...s, turns: s.turns.filter((x) => x.status !== "loading") }))
    .filter((s) => s.turns.length)
  for (let most = MOST; most >= 1; most = Math.floor(most / 2)) {
    const text = JSON.stringify({ sessions: all.slice(-most), closed: gone })
    // the same text again would only wake the other tabs
    if (text === load(store) || save(store, text)) return
  }
}
