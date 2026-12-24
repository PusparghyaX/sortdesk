import { ApiError } from "@/lib/api"
import type { Key } from "@/lib/i18n"

const KNOWN: Record<number, Key> = { 0: "err_offline", 404: "err_gone", 409: "err_stale", 413: "err_input", 422: "err_input", 429: "err_busy", 503: "err_data" }

/** Why a call failed, in the page's language, never in the browser's or the server's own terms. */
export function why(e: unknown, t: (key: Key) => string): string {
  if (!(e instanceof ApiError)) return t("err_odd")
  return t(KNOWN[e.status] ?? "err_server")
}

/** Whether nobody was there to answer, as while the server starts, rather than somebody refusing. */
export const nobodyThere = (e: unknown) => e instanceof ApiError && [0, 502, 504].includes(e.status)
