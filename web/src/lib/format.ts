const nf = new Intl.NumberFormat("en-US");
export const num = (n: number) => nf.format(n);

const zone = "Asia/Bangkok";
export const hhmm = (iso: string) =>
  new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: zone });

export const dayMonth = (iso: string, lang: string) =>
  new Date(iso).toLocaleDateString(lang === "th" ? "th-TH" : "en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: zone });

/** Share of a truck's parcels still waiting to be sorted, with the bands the page colours by. */
export function risk(t: { promised: number; waiting_sort: number }): { share: number; level: "high" | "mid" | "ok" } {
  const share = t.promised ? t.waiting_sort / t.promised : 0;
  return { share, level: share > 0.5 ? "high" : share > 0.2 ? "mid" : "ok" };
}

/** Whole minutes from `from` to `to` (negative when `to` is earlier). */
export const minutesBetween = (from: string, to: string) =>
  Math.round((new Date(to).getTime() - new Date(from).getTime()) / 60000);

/** The `YYYY-MM-DDTHH:mm` a datetime-local input takes, in Bangkok time. */
export const localInput = (iso: string) =>
  new Date(iso).toLocaleString("sv-SE", { timeZone: zone }).replace(" ", "T").slice(0, 16);

/** Moves a `YYYY-MM-DDTHH:mm` value by whole minutes. The value has no zone, so it is shifted as plain clock time. */
export const shiftLocal = (value: string, minutes: number) =>
  new Date(new Date(`${value}:00Z`).getTime() + minutes * 60000).toISOString().slice(0, 16);

export const clockMinutes = (value: string) => new Date(`${value}:00Z`).getTime() / 60000;
