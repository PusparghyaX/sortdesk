// After a new version is put online, a page left open since yesterday runs old code against the new server. When
// something goes wrong the page looks whether that is why, and reads itself again, at most once in a while.
const KEY = "sortdesk.reloaded"
const ONCE_IN_MS = 10 * 60_000

/** The name of the build, which Next writes into every page; in the page's scripts its quotes are escaped. */
const build = (text: string) => /\\?"buildId\\?":\\?"([^"\\]+)/.exec(text)?.[1]
const mine = () => build(Array.from(document.scripts, (s) => s.text).join("\n"))

function reloadOnce(): boolean {
  try {
    if (Date.now() - Number(sessionStorage.getItem(KEY) ?? 0) < ONCE_IN_MS) return false
    sessionStorage.setItem(KEY, String(Date.now()))
  } catch {
    return false // without a mark of having tried, it could go on for ever
  }
  location.reload()
  return true
}

/** Reads the page again when the server has another version of it. */
export async function reloadIfNew(): Promise<void> {
  const own = mine()
  const now = await fetch("/", { cache: "no-store" }).then((r) => (r.ok ? r.text() : ""), () => "")
  const theirs = build(now)
  if (own && theirs && own !== theirs) reloadOnce()
}

/** A page that cannot be shown at all is read again once, whatever the reason. */
export const reloadBroken = reloadOnce
