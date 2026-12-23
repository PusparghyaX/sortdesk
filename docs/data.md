# The data

Everything here is simulated. No public scan data from a sort center turned up, so the project makes its own hub,
with an answer key that a real one would not have.

## The sort center

A fictional mid-size hub with one cross-belt sorter, eight unloading docks, six
induct stations and 60 destination hubs (real Thai provinces, made-up volumes).
It runs from 30 Nov to 27 Dec 2026, around 100,000 parcels on a normal day and
about twice that when the 12.12 sale reaches the hub on 13 and 14 Dec.

The sorter is rated 13,000 parcels/hour, which is enough on a normal day and not
enough during 12.12. Backlog in that week comes from the capacity limit, not from
a script. Where a number comes from a source it is cited in
[assumptions.md](assumptions.md); the rest are labelled as assumptions.

## Incidents with an answer key

The simulator injects 19 incidents: sorter stops and slowdowns, late inbound
trucks, staff no-shows, full chutes, sellers with unreadable labels, cancelled
trucks and a forecast that missed 12.12. They change how the simulated floor
behaves, and the effects show up in the data the way they would in real life.

Each incident is recorded in `truth.incident`, and every parcel that missed its
truck because of one is linked in `truth.parcel_cause`. The agent's database
role cannot read the `truth` schema. The evals use it as the answer key.

Some days have no incident at all. Mondays still miss more parcels than other
days, because the weekend's orders arrive at once. That is part of the data on
purpose: not every bad day has a single cause.

## Tables

| schema | what |
| --- | --- |
| `ref` | hubs, chutes, stations, staff, outbound routes |
| `ops` | inbound trucks, parcels, every scan, outbound trucks, sorter state, attendance, labour plan, volume forecast |
| `truth` | injected incidents and the parcels they made late (hidden from the agent) |
| `kpi` | dbt models that answer "as of" a time, the only thing the agent reads |
| `app` | messages the lead approved, and when each was sent |
| `staging` | dbt views that clean up `ref` and `ops` |
| `mart` | dbt KPI tables after the fact (final truck status), for reports and evals; the agent can't read them |

A parcel's life is in `ops.scan_event`: `arrive`, `unload`, `induct`, `sort`,
`load`, `depart`, plus `noread`, `missort` and `rework` when something goes wrong.
A parcel is late when it leaves on a later truck than `ops.parcel.promised_trip_id`,
the first truck whose cut-off is at least 2.5 hours after the inbound truck was
planned to arrive.

## KPI models in `mart`

Each table has one row per thing in the second column. They use each truck's final
status, so they say what happened, not what was known at a given time. "As of" tables
for the agent go in `kpi`.

| model | one row per | used for |
| --- | --- | --- |
| `fct_parcel_journey` | parcel | time in each stage, `sla_status` (on_time, missed, not_due) |
| `fct_outbound_trip` | outbound truck | parcels promised to it and how many made it |
| `fct_hourly_flow` | hour | parcels in and through each stage, backlog, sorter down minutes |
| `fct_shift_staffing` | shift and role | heads planned vs heads who showed up, overtime |
| `fct_daily_kpi` | day | on-time rate, dwell p50/p90, missort and no-read rates, forecast error |
