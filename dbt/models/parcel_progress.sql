-- One row per parcel: which truck it was promised, when it reached the hub, when
-- it was sorted into a chute, and which truck it actually left on. First and last
-- sort differ when a parcel was mis-sorted and sorted again after rework.
--
-- Known limit: a parcel keeps the truck it was promised. One that missed it leaves on a later truck
-- (9% of the parcels that leave, over the 28 days) and is not counted in that truck's "promised", which
-- is what was promised to it, not everything it will carry. The app counts what is really there for a
-- truck by destination (tools.SPACE_SQL).
--
-- The app looks parcels up by truck and by time, and the agent's role stops any query after
-- 5 s. Without these, every lookup reads the whole table, which is slow on a cold cache.
{{ config(indexes=[
    {'columns': ['promised_trip_id']},
    {'columns': ['arrived_at']},
    {'columns': ['unloaded_at']},
    {'columns': ['inducted_at']},
    {'columns': ['departed_at']},
]) }}

with scans as (
    select
        parcel_id,
        min(ts) filter (where event = 'arrive') as arrived_at,
        min(ts) filter (where event = 'sort') as first_sorted_at,
        max(ts) filter (where event = 'sort') as sorted_at,
        max(trip_id) filter (where event = 'depart') as departed_trip_id,
        min(ts) filter (where event = 'depart') as departed_at,
        min(ts) filter (where event = 'unload') as unloaded_at,
        min(ts) filter (where event = 'induct') as inducted_at,
        -- from this moment the parcel is waiting for a person at manual sort
        min(ts) filter (where event in ('noread', 'missort')) as exception_at
    from ops.scan_event
    group by parcel_id
)

select
    p.parcel_id,
    p.inbound_trip_id,
    p.dest_hub_id,
    p.promised_trip_id,
    s.arrived_at,
    s.first_sorted_at,
    s.sorted_at,
    s.departed_trip_id,
    s.departed_at,
    s.unloaded_at,
    s.inducted_at,
    s.exception_at,
    p.size_class = 'L' as is_large
from ops.parcel p
left join scans s using (parcel_id)
