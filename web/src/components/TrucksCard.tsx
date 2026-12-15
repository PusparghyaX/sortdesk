"use client"

import { Section } from "@/components/Section"
import { Table, TableBody, TableCell, TableHead, TableHeaderCell, TableRoot, TableRow } from "@/components/Table"
import { hhmm, minutesBetween, num } from "@/lib/format"
import { useI18n } from "@/lib/i18n"
import type { Trip } from "@/lib/api"
import { cx } from "@/lib/utils"

type Level = "high" | "mid" | "ok"
const dot: Record<Level, string> = { high: "bg-danger", mid: "bg-caution", ok: "bg-gray-300 dark:bg-gray-600" }

/** Trucks about to cut off, most parcels still waiting first. The thin bar is the share of the worst truck's queue. */
export function TrucksCard({ trips, asOf }: { trips: Trip[]; asOf: string }) {
  const { t, lang } = useI18n()
  const worst = Math.max(1, ...trips.map((x) => x.waiting_sort))
  const level = (i: number, waiting: number): Level => (i === 0 ? "high" : waiting >= worst * 0.7 ? "mid" : "ok")
  const label = { high: t("risk_top"), mid: t("risk_watch"), ok: t("risk_ok") }
  return (
    <Section id="trips" title={t("trucks_title")} info={t("trucks_hint")}>
      {trips.length === 0 ? (
        <p className="py-6 text-[13px] text-gray-500 dark:text-gray-400">{t("no_truck")}</p>
      ) : (
        <TableRoot>
          <Table className="[&_td]:whitespace-nowrap [&_th]:whitespace-nowrap">
            <TableHead>
              <TableRow>
                <TableHeaderCell>{t("col_dest")}</TableHeaderCell>
                <TableHeaderCell>{t("col_cutoff")}</TableHeaderCell>
                <TableHeaderCell className="hidden text-right md:table-cell">{t("col_promised")}</TableHeaderCell>
                <TableHeaderCell>{t("col_waiting")}</TableHeaderCell>
                <TableHeaderCell className="hidden text-right lg:table-cell">{t("col_not_arrived")}</TableHeaderCell>
                <TableHeaderCell className="hidden text-right lg:table-cell">{t("col_sorted")}</TableHeaderCell>
                <TableHeaderCell>{t("col_status")}</TableHeaderCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {trips.map((trip, i) => {
                const lv = level(i, trip.waiting_sort)
                return (
                  <TableRow key={trip.trip_id}>
                    <TableCell className="w-full font-medium text-gray-900 dark:text-gray-50">{lang === "th" ? trip.hub_th : trip.hub_en}</TableCell>
                    <TableCell className="num">
                      {hhmm(trip.cutoff)}
                      <span className="ml-2 text-xs text-gray-500 dark:text-gray-400">{t("minutes_short", { n: minutesBetween(asOf, trip.cutoff) })}</span>
                    </TableCell>
                    <TableCell className="num hidden text-right md:table-cell">{num(trip.promised)}</TableCell>
                    <TableCell>
                      <div className="flex items-center gap-3">
                        <span className="num w-10 text-right font-medium text-gray-900 dark:text-gray-50">{num(trip.waiting_sort)}</span>
                        <span className="hidden h-0.5 w-20 rounded-full bg-gray-200 sm:block lg:w-32 dark:bg-gray-800" aria-hidden="true">
                          <span className={cx("block h-full rounded-full", lv === "ok" ? "bg-gray-400 dark:bg-gray-500" : dot[lv])} style={{ width: `${(trip.waiting_sort / worst) * 100}%` }} />
                        </span>
                      </div>
                    </TableCell>
                    <TableCell className="num hidden text-right lg:table-cell">{num(trip.not_arrived)}</TableCell>
                    <TableCell className="num hidden text-right lg:table-cell">{num(trip.sorted)}</TableCell>
                    <TableCell>
                      <span className="inline-flex items-center gap-2 text-xs">
                        <span className={cx("size-1.5 rounded-full", dot[lv])} aria-hidden="true" />
                        {label[lv]}
                      </span>
                    </TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        </TableRoot>
      )}
    </Section>
  )
}
