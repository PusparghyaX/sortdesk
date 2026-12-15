"use client"

import { Badge } from "@/components/Badge"
import { Card } from "@/components/Card"
import { ProgressBar } from "@/components/ProgressBar"
import { Table, TableBody, TableCell, TableHead, TableHeaderCell, TableRoot, TableRow } from "@/components/Table"
import { hhmm, minutesBetween, num } from "@/lib/format"
import { useI18n } from "@/lib/i18n"
import type { Trip } from "@/lib/api"
import { TruckOutIcon } from "@/components/icons"

/** Trucks about to cut off, most parcels still waiting first. The bar is the share of the worst truck's queue. */
export function TrucksCard({ trips, asOf }: { trips: Trip[]; asOf: string }) {
  const { t, lang } = useI18n()
  const worst = Math.max(1, ...trips.map((x) => x.waiting_sort))
  const status = (i: number, waiting: number) =>
    i === 0 ? (
      <Badge variant="error">{t("risk_top")}</Badge>
    ) : waiting >= worst * 0.7 ? (
      <Badge variant="warning">{t("risk_watch")}</Badge>
    ) : (
      <Badge variant="success">{t("risk_ok")}</Badge>
    )
  return (
    <Card id="trips" className="p-0">
      <div className="px-6 pt-6">
        <h2 className="flex items-center gap-2 font-semibold text-gray-900 dark:text-gray-50">
          <TruckOutIcon className="size-4 text-gray-500 dark:text-gray-400" />
          {t("trucks_title")}
        </h2>
        <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">{t("trucks_hint")}</p>
      </div>
      {trips.length === 0 ? (
        <div className="flex flex-col items-center gap-2 px-6 py-10 text-center text-sm text-gray-500 dark:text-gray-400">
          <TruckOutIcon className="size-8 text-gray-300 dark:text-gray-700" />
          <span className="font-medium text-gray-700 dark:text-gray-300">{t("no_truck")}</span>
        </div>
      ) : (
        <TableRoot className="mt-4">
          <Table className="[&_td]:whitespace-nowrap [&_td]:px-3 [&_th]:whitespace-nowrap [&_th]:px-3">
            <TableHead>
              <TableRow>
                <TableHeaderCell>{t("col_dest")}</TableHeaderCell>
                <TableHeaderCell>{t("col_cutoff")}</TableHeaderCell>
                <TableHeaderCell className="hidden text-right md:table-cell">{t("col_promised")}</TableHeaderCell>
                <TableHeaderCell>{t("col_waiting")}</TableHeaderCell>
                <TableHeaderCell className="hidden text-right md:table-cell">{t("col_not_arrived")}</TableHeaderCell>
                <TableHeaderCell className="hidden text-right md:table-cell">{t("col_sorted")}</TableHeaderCell>
                <TableHeaderCell>{t("col_status")}</TableHeaderCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {trips.map((trip, i) => (
                <TableRow key={trip.trip_id}>
                  <TableCell className="w-full font-medium text-gray-900 dark:text-gray-50">
                    {lang === "th" ? trip.hub_th : trip.hub_en}
                  </TableCell>
                  <TableCell className="num">
                    {hhmm(trip.cutoff)}
                    <span className="ml-1.5 text-xs text-gray-500 dark:text-gray-400">
                      {t("minutes_short", { n: minutesBetween(asOf, trip.cutoff) })}
                    </span>
                  </TableCell>
                  <TableCell className="num hidden text-right md:table-cell">{num(trip.promised)}</TableCell>
                  <TableCell>
                    <div className="flex items-center gap-3">
                      <span className="num w-10 text-right font-semibold text-gray-900 dark:text-gray-50">
                        {num(trip.waiting_sort)}
                      </span>
                      <ProgressBar
                        value={(trip.waiting_sort / worst) * 100}
                        variant={i === 0 ? "error" : trip.waiting_sort >= worst * 0.7 ? "warning" : "success"}
                        className="hidden w-20 sm:flex lg:w-40 [&>*]:h-2"
                        aria-hidden
                      />
                    </div>
                  </TableCell>
                  <TableCell className="num hidden text-right md:table-cell">{num(trip.not_arrived)}</TableCell>
                  <TableCell className="num hidden text-right md:table-cell">{num(trip.sorted)}</TableCell>
                  <TableCell >{status(i, trip.waiting_sort)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableRoot>
      )}
    </Card>
  )
}
