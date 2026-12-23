"use client"

// A truck pressed on the 3D floor opens the same detail as its row on the board.
import { doorName, doorNo } from "@/components/board/shared"
import { InboundDetail, LoadingDetail, TripDetail } from "@/components/board/Detail"
import { panel } from "@/components/board/Row"
import { Popover, PopoverAnchor, PopoverContent } from "@/components/Popover"
import type { Overview } from "@/lib/api"
import { useI18n } from "@/lib/i18n"
import { truckKey } from "@/lib/truck"
import type { Box } from "./layout"

export function TruckPanel({ data, id, at, onClose, onAsk }: { data: Overview; id: string; at: Box; onClose: () => void; onAsk: (question: string) => void }) {
  const { t, lang } = useI18n()
  const asOf = data.as_of
  const trip = data.trips.find((x) => truckKey("out", x.trip_id) === id)
  const loading = data.loading.find((x) => truckKey("out", x.trip_id) === id)
  const inbound = data.inbound.find((x) => truckKey("in", x.trip_id) === id)
  const hub = trip ?? loading
  const name = hub ? (lang === "th" ? hub.hub_th : hub.hub_en) : inbound ? t("in_from", { o: inbound.origin_code }) : null
  if (!name) return null
  return (
    <Popover open onOpenChange={(open) => !open && onClose()}>
      <PopoverAnchor className="pointer-events-none absolute w-px" style={{ left: at.x, top: at.top, height: at.bottom - at.top }} />
      <PopoverContent
        align="center"
        sideOffset={8}
        collisionPadding={12}
        aria-label={name}
        // a press on the floor is the floor's to answer: it may open the next truck
        onInteractOutside={(e) => (e.target as HTMLElement).tagName === "CANVAS" && e.preventDefault()}
        className={panel}
      >
        {trip ? (
          <TripDetail trip={trip} asOf={asOf} onAsk={onAsk} />
        ) : loading ? (
          <LoadingDetail truck={loading} asOf={asOf} />
        ) : (
          inbound && <InboundDetail truck={inbound} asOf={asOf} door={doorName(t, doorNo(inbound.dock))} />
        )}
      </PopoverContent>
    </Popover>
  )
}
