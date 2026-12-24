// What the page keeps in this browser. Storage may be switched off, full, or hold something an older version of
// the page wrote, and none of that may stop the shift desk: reading then finds nothing and writing does nothing.

export function load(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

/** Whether it was kept. */
export function save(key: string, value: string): boolean {
  try {
    localStorage.setItem(key, value)
    return true
  } catch {
    return false
  }
}

export function drop(key: string) {
  try {
    localStorage.removeItem(key)
  } catch {}
}

/** What is kept as an object, whatever is in it: the caller checks each part. */
export function loadObject(key: string): Record<string, unknown> {
  try {
    const got: unknown = JSON.parse(load(key) ?? "null")
    return isObject(got) ? got : {}
  } catch {
    return {}
  }
}

export const isObject = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x)
/** The objects of a list, or none when it is not a list. */
export const objects = (x: unknown): Record<string, unknown>[] => (Array.isArray(x) ? x.filter(isObject) : [])

/** Calls back when another tab of this browser changes `key`. */
export function onOtherTab(key: string, changed: () => void): () => void {
  // no key: the other tab cleared everything
  const hear = (e: StorageEvent) => (e.key === key || e.key === null) && changed()
  window.addEventListener("storage", hear)
  return () => window.removeEventListener("storage", hear)
}
