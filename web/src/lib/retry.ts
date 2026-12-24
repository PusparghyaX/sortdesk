// Trying again by itself, so that nobody has to stand by a page and press a button.

/** Seconds between tries: soon at first, then often enough for a server that takes a minute to wake up. */
const WAITS = [1, 2, 4, 8, 15]
export const waitMs = (failed: number) => WAITS[Math.min(failed, WAITS.length) - 1] * 1000

/** Calls back when it is worth trying at once: the connection is back, or somebody looks at the page again. */
export function onChance(now: () => void): () => void {
  const seen = () => document.visibilityState === "visible" && now()
  window.addEventListener("online", now)
  document.addEventListener("visibilitychange", seen)
  return () => {
    window.removeEventListener("online", now)
    document.removeEventListener("visibilitychange", seen)
  }
}

/** Runs `ask` until it answers. Returns the way to stop it. */
export function untilAnswered<T>(ask: () => Promise<T>, answered: (x: T) => void, failed: (e: unknown) => void = () => {}): () => void {
  let stopped = false
  let busy = false
  let tries = 0
  let timer: ReturnType<typeof setTimeout>
  const run = () => {
    if (stopped || busy) return
    clearTimeout(timer)
    busy = true
    ask().then(
      (x) => {
        if (stopped) return
        stop()
        answered(x)
      },
      (e: unknown) => {
        busy = false
        if (stopped) return
        failed(e)
        timer = setTimeout(run, waitMs(++tries))
      },
    )
  }
  const off = onChance(run)
  const stop = () => {
    stopped = true
    clearTimeout(timer)
    off()
  }
  run()
  return stop
}
