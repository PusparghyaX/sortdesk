-- One row per outbound truck, with only what is known before it leaves. The final
-- status and load stay out, so an "as of" question cannot see the future.
-- departed_at is the first depart scan of the truck; null means no scan yet.
-- capacity is what the route is planned with. The trip's own is 0 when it was cancelled, which
-- nobody knows beforehand.
with departures as (
    select trip_id, min(ts) as departed_at
    from ops.scan_event
    where event = 'depart'
    group by trip_id
)

select
    t.trip_id,
    t.dest_hub_id as hub_id,
    h.name_en as hub_en,
    h.name_th as hub_th,
    t.cutoff,
    t.planned_departure,
    d.departed_at,
    r.capacity
from ops.outbound_trip t
join ref.dest_hub h on h.hub_id = t.dest_hub_id
join ref.outbound_route r using (route_id)
left join departures d using (trip_id)
