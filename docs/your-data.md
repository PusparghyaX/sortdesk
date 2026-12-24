# A hub's own data

sortdesk reads a handful of tables about the floor. This fills them from CSV files, so that the page shows a
hub of your own instead of the simulated one.

```bash
make hub-files FOLDER=my-hub   # nine small files to start from
make hub-check FOLDER=my-hub   # names every mistake, changes nothing
make hub-load  FOLDER=my-hub   # checks again, then loads all of it or nothing
SORTDESK_DATABASE=sortdesk_hub SORTDESK_CLOCK=2026-12-13T20:40 make app
```

The load goes into a database of its own, `sortdesk_hub` (`HUB_DB=` for another name), and refuses one that
holds other data. It ends by printing the two settings for the last line. Loading again replaces the files'
data and keeps the accounts, the notes and the messages; start the app again afterwards.

## The files

Any order of columns, separated by commas, semicolons or tabs. Columns that are not listed are passed over.
In Excel, save as "CSV UTF-8", or the Thai is lost. Names are yours: a truck or parcel may be called anything, as
long as every file calls it the same.

Times are written `2026-12-13 20:40`, with seconds if there are any, and are Bangkok times. `13/12/2026 20:40`
and `13/12/2569 20:40`, as Excel in Thailand saves them, are read too, always with the day first; the check says
so. For any other way, give the cells the custom format `yyyy-mm-dd hh:mm` before saving. Times may carry a
time zone (`2026-12-13T20:40:00+07:00`), but then all times in that file must.

| file | columns | one row for |
| --- | --- | --- |
| `trucks_out.csv` | `truck`, `destination`, `destination_en`\*, `cutoff`, `departure` (as planned), `capacity` (parcels) | a truck that leaves, also those still to come |
| `trucks_in.csv` | `truck`, `origin`, `planned_arrival`, `arrived_at`\*, `dock`\*, `unload_start`\*, `parcels` | a truck that brings parcels, also those still to come |
| `parcels.csv` | `parcel`, `truck_in`, `destination`, `truck_out`\* (the one it should make), `size`\* (`L` is sorted by hand) | a parcel |
| `scans.csv` | `parcel`, `time`, `event`, `truck_out`\* (needed for `depart`) | a scan |
| `staff.csv` | `role`, `from`, `until` (the end of the shift) | a person on a shift, without a name |
| `plan.csv` | `role`, `shift_end`, `people` | how many people a role should have in a shift |
| `hub.csv` | `setting`, `value` | a rate or a number of stations, below |
| `stops.csv`, may be left out | `from`, `until`, `state` (`down` or `slow`) | a time the sorter stood still or ran slow |
| `forecast.csv`, may be left out | `hour`, `parcels` | the parcels expected to come in during an hour |

\* may be empty, or the column left out.

- `event` is `arrive`, `unload`, `induct`, `noread`, `sort`, `missort`, `rework`, `load` or `depart`. The desk
  counts from `arrive`, `unload`, `induct`, `sort` and `depart`; without one of them that part of the floor
  stays empty.
- `role` is `unload`, `induct`, `manual_sort` or `load`.
- A parcel without a `truck_out` gets the first truck to its destination whose cut-off is `hours_to_sort`
  (2.5 unless `hub.csv` says otherwise) or more after its planned arrival.

`hub.csv` is what the staffing plan counts with, so it has to be your hub's:

| setting | |
| --- | --- |
| `induct_per_person` | parcels one person puts on the belt in an hour |
| `manual_sort_per_person` | parcels one person sorts by hand in an hour |
| `unload_per_dock` | parcels two people unload at one dock in an hour |
| `sorter_per_hour` | parcels the sorter really gets through in an hour |
| `docks`, `induct_stations`, `manual_sort_stations` | how many can work at once |

After a check, "Found" shows what the busy hours in the scans reached beside these, and "Worth knowing" what
the desk will miss: trucks without a depart scan, parcels that never arrived, nobody on shift at the last scan.

## What this does not do

- **It is not a live feed.** The page shows the hub as it was up to the last scan in the files. For a hub whose
  scans arrive as they happen, something has to keep filling the `kpi` tables, with `SORTDESK_CLOCK=real`; that
  is not built.
- **Shifts are fixed** at 07:00, 15:00 and 23:00, in Bangkok time.
- **The estimates were measured on the simulated hub only.** How often they are right at yours is not known until
  it has been compared with what happened there.
- **The plan assumes** that one parcel in twenty is large and that people can do any of three jobs.
- **LINE and the assistant's instructions still call the figures simulated.** That has to change before a real
  hub uses them, and the assistant has to be tested again when it does.
