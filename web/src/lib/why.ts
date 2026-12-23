import { ApiError } from "@/lib/api"
import type { Key } from "@/lib/i18n"

const KNOWN: Record<number, Key> = { 404: "err_gone", 409: "err_stale", 429: "err_busy", 503: "err_data" }

/** Why a call failed, in the page's language. Anything unexpected keeps the words it came with. */
export function why(e: unknown, t: (key: Key) => string): string {
  if (e instanceof ApiError) return KNOWN[e.status] ? t(KNOWN[e.status]) : e.message
  // fetch itself failed: no connection, or the server is waking up
  return e instanceof TypeError ? t("err_offline") : e instanceof Error ? e.message : String(e)
}
