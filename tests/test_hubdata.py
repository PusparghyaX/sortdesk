"""Bringing in a hub's own files: what is refused and how it is said, and that the simulated hub, written out as
files and loaded, gives the same tables that dbt builds for it."""

import csv
import os
import shutil
import uuid
from datetime import datetime
from pathlib import Path

import psycopg
import pytest
from sortdesk_app import hubdata, planner, tools

ADMIN_DSN = os.environ.get("SORTDESK_DSN", "postgresql://postgres:postgres@localhost:5432/sortdesk")
INIT = Path(__file__).parents[1] / "db" / "init"

pytestmark = pytest.mark.db

SHIFT = "case a.shift when 'day' then 7 when 'evening' then 15 else 23 end"
# the simulated hub as the files a hub would send
EXPORT = {
    "trucks_out": "select t.trip_id as truck, h.name_th as destination, h.name_en as destination_en, t.cutoff, "
    "t.planned_departure as departure, r.capacity from ops.outbound_trip t join ref.dest_hub h "
    "on h.hub_id = t.dest_hub_id join ref.outbound_route r using (route_id) order by t.trip_id",
    "trucks_in": "select t.trip_id as truck, t.origin_code as origin, t.planned_arrival, "
    "t.actual_arrival as arrived_at, s.code as dock, t.unload_start, t.parcel_count as parcels from ops.inbound_trip t "
    "left join ref.station s on s.station_id = t.dock_station_id order by t.trip_id",
    "parcels": "select p.parcel_id as parcel, p.inbound_trip_id as truck_in, h.name_th as destination, "
    "p.promised_trip_id as truck_out, p.size_class as size from ops.parcel p "
    "join ref.dest_hub h on h.hub_id = p.dest_hub_id order by p.parcel_id",
    "scans": "select parcel_id as parcel, ts as time, event, trip_id as truck_out from ops.scan_event",
    "staff": f"select s.role, a.shift_date + make_interval(hours => {SHIFT}, mins => 480 - a.minutes_worked) as from, "
    f"a.shift_date + make_interval(hours => {SHIFT} + 8) as until "
    "from ops.attendance a join ref.staff s using (staff_id) where a.status <> 'absent'",
    "plan": f"select a.role, a.shift_date + make_interval(hours => {SHIFT} + 8) as shift_end, "
    "a.planned_heads as people from ops.labor_plan a",
    "stops": 'select start_ts as "from", end_ts as until, state from ops.sorter_state '
    "where state in ('down', 'slow')",
    "forecast": "select forecast_hour as hour, parcels from ops.volume_forecast",
}
HUB = {
    "induct_per_person": 1700,
    "manual_sort_per_person": 500,
    "unload_per_dock": 1500,
    "sorter_per_hour": 11050,
    "docks": 8,
    "induct_stations": 6,
    "manual_sort_stations": 6,
}
# the hubs are numbered in another order, so a truck is compared by its destination's name
SAME = {
    "truck": "select trip_id, hub_th, hub_en, cutoff, planned_departure, departed_at, capacity from kpi.truck",
    "inbound_truck": "select trip_id, origin_code, planned_arrival, actual_arrival, dock, unload_start, parcel_count "
    "from kpi.inbound_truck",
    "parcel_progress": "select parcel_id, inbound_trip_id, (select min(hub_th) from kpi.truck t "
    "where t.hub_id = dest_hub_id) as hub, promised_trip_id, arrived_at, first_sorted_at, sorted_at, "
    "departed_trip_id, departed_at, unloaded_at, inducted_at, exception_at, is_large from kpi.parcel_progress",
    "staff_on_shift": "select role, from_ts, until_ts from kpi.staff_on_shift",
    "planned_staff": "select role, planned_heads, until_ts from kpi.planned_staff",
    "sorter_outage": "select start_ts, end_ts, state from kpi.sorter_outage",
    "volume_plan": "select forecast_hour, parcels from kpi.volume_plan",
}


@pytest.fixture(scope="module")
def empty():
    """A database of its own, set up and with nothing in it."""
    name = f"sortdesk_test_{uuid.uuid4().hex[:8]}"
    with psycopg.connect(ADMIN_DSN, autocommit=True) as admin:
        admin.execute(f"create database {name}")
    dsn = psycopg.conninfo.make_conninfo(ADMIN_DSN, dbname=name)
    with psycopg.connect(dsn, autocommit=True) as conn:
        for path in sorted(INIT.glob("*.sql")):
            conn.execute(path.read_text())
    yield dsn
    with psycopg.connect(ADMIN_DSN, autocommit=True) as admin:
        admin.execute(f"drop database {name} with (force)")


@pytest.fixture
def conn(empty):
    """Everything a test does is taken back."""
    with psycopg.connect(empty) as c:
        yield c
        c.rollback()


@pytest.fixture
def files(tmp_path):
    hubdata.template(tmp_path)
    return tmp_path


def rows_of(folder: Path, name: str) -> list[dict[str, str]]:
    with (folder / f"{name}.csv").open(encoding="utf-8-sig", newline="") as f:
        return list(csv.DictReader(f))


def write(folder: Path, name: str, rows: list[dict[str, str]]) -> None:
    with (folder / f"{name}.csv").open("w", encoding="utf-8", newline="") as f:
        out = csv.DictWriter(f, rows[0].keys())
        out.writeheader()
        out.writerows(rows)


def put(folder: Path, name: str, row: int, **values: str) -> None:
    """Changes one row, numbered as a spreadsheet numbers it."""
    rows = rows_of(folder, name)
    rows[row - 2].update(values)
    write(folder, name, rows)


def mistakes(conn, folder: Path) -> list[str]:
    out = hubdata.Report()
    with pytest.raises(hubdata.Stop):
        hubdata.run(conn, folder, out)
    return out.errors


def test_the_files_to_start_from_load_as_they_are(conn, files):
    out = hubdata.Report()
    hubdata.run(conn, files, out)
    assert not out.errors
    late, soon = conn.execute(
        "select count(*) filter (where t.hub_en = 'Khon Kaen'), count(*) filter (where t.hub_en = 'Chiang Mai') "
        "from kpi.parcel_progress p join kpi.truck t on t.trip_id = p.promised_trip_id"
    ).fetchone()
    assert (late, soon) == (4, 4)  # no truck_out in the files: each parcel got the first truck there


@pytest.mark.parametrize(
    ("name", "row", "values", "says"),
    [
        (
            "scans",
            3,
            {"time": "12/13/2026 8:40 PM"},
            'time is not a time like 2026-12-13 20:40 or 13/12/2026 20:40: row 3 ("12/13/2026 8:40 PM")',
        ),  # fmt: skip
        ("scans", 4, {"time": "2026-02-30 20:40"}, "row 4"),
        ("scans", 4, {"time": "12/13/2026 20:40"}, "row 4"),  # the month first
        ("scans", 5, {"event": "sorted"}, "is not one of arrive, unload"),
        ("scans", 5, {"parcel": ""}, "scans.csv: 1 row without parcel: row 5"),
        ("scans", 5, {"parcel": "TH9999"}, 'that is not in parcels.csv: row 5 ("TH9999")'),
        ("scans", 5, {"event": "depart"}, "that say depart without a truck_out"),
        ("scans", 6, {"time": "2026-12-13 20:40+07:00"}, "1 of 26 times say their time zone and the others do not"),
        ("parcels", 3, {"parcel": "TH0001"}, 'with the same parcel as a row above: row 3 ("TH0001")'),
        ("parcels", 2, {"destination": "ภูเก็ต"}, "to a destination no truck in trucks_out.csv goes to"),
        ("parcels", 2, {"truck_out": "OUT-2"}, "whose truck_out goes somewhere else"),
        ("parcels", 2, {"truck_in": "IN-7"}, "whose truck_in is not in trucks_in.csv"),
        ("trucks_out", 2, {"capacity": "1,500"}, "is not a whole number like 1500"),
        ("trucks_out", 2, {"cutoff": "2026-12-13 23:59"}, "where the cutoff is after the departure"),
        ("plan", 2, {"shift_end": "2026-12-13 22:00"}, "when the desk's shifts end"),
        ("hub", 2, {"value": "fast"}, 'hub.csv: induct_per_person "fast" is not a whole number from 50 to 10,000'),
        ("hub", 2, {"value": "nan"}, 'induct_per_person "nan" is not'),
        ("hub", 2, {"setting": "induct"}, "hub.csv does not say induct_per_person"),
    ],
)
def test_a_mistake_is_named_with_its_row(conn, files, name, row, values, says):
    put(files, name, row, **values)
    assert says in "\n".join(mistakes(conn, files))


@pytest.mark.parametrize("year", [2026, 2569])
def test_times_as_excel_in_thailand_writes_them_are_read(conn, files, year):
    rows = rows_of(files, "scans")
    want = max(datetime.fromisoformat(r["time"]).replace(tzinfo=hubdata.BANGKOK) for r in rows)
    for r in rows:
        day, clock = r["time"].split(" ")
        r["time"] = f"{int(day[8:])}/{int(day[5:7])}/{year} {int(clock[:2])}{clock[2:]}"
    write(files, "scans", rows)
    out = hubdata.Report()
    assert hubdata.run(conn, files, out) == want
    assert any("26 times in time have the day first" in w and "was read as 2026-12-13 " in w for w in out.warnings)


def test_a_buddhist_year_is_explained(conn, files):
    put(files, "trucks_in", 2, planned_arrival="2569-12-13 19:35")
    assert any("Buddhist year" in e for e in mistakes(conn, files))


def test_mistakes_in_several_files_are_told_at_once(conn, files):
    put(files, "trucks_out", 2, cutoff="soon")
    put(files, "staff", 3, role="driver")
    found = mistakes(conn, files)
    assert len(found) == 2 and found[0].startswith("trucks_out.csv") and found[1].startswith("staff.csv")


def test_files_that_cannot_be_read_say_how_to_save_them(conn, files):
    text = (files / "trucks_out.csv").read_text(encoding="utf-8-sig")
    (files / "trucks_out.csv").write_bytes(text.encode("cp874"))
    (files / "staff.csv").write_text("who,from\nunload,2026-12-13 15:00\n")
    (files / "plan.csv").unlink()
    (files / "hub.csv").write_text("setting,value\ndocks,8,9\n")
    found = mistakes(conn, files)
    assert any(e.startswith("trucks_out.csv is not UTF-8") for e in found)
    assert "staff.csv has no column role, until (it has: who, from)" in found
    assert "plan.csv is missing" in found
    assert any(e.startswith("hub.csv: row 2:") for e in found)


def test_what_excel_makes_of_a_file_is_read(conn, files):
    # semicolons, another order, a column of their own, spaces and no optional files
    rows = [{"note": "x", **{k: f" {v} " for k, v in r.items()}} for r in rows_of(files, "trucks_out")]
    with (files / "trucks_out.csv").open("w", encoding="utf-8-sig", newline="") as f:
        out = csv.DictWriter(f, rows[0].keys(), delimiter=";")
        out.writeheader()
        out.writerows(rows)
    (files / "stops.csv").unlink()
    (files / "forecast.csv").unlink()
    report = hubdata.Report()
    hubdata.run(conn, files, report)
    assert "trucks_out.csv: not used: note" in report.warnings
    assert conn.execute("select hub_th from kpi.truck where trip_id = 1").fetchone() == ("เชียงใหม่",)


def test_a_refused_file_leaves_what_was_loaded(empty, files, tmp_path_factory, monkeypatch, capsys):
    monkeypatch.setenv("SORTDESK_DSN", empty)
    monkeypatch.delenv("SORTDESK_DATABASE", raising=False)
    monkeypatch.setattr("sys.argv", ["hubdata", "load", str(files)])
    hubdata.main()
    assert "SORTDESK_CLOCK=2026-12-13T20:14" in capsys.readouterr().out
    put(files, "scans", 3, time="now")
    with pytest.raises(SystemExit, match="Nothing was changed"):
        hubdata.main()
    with psycopg.connect(empty) as c:
        assert c.execute("select count(*) from kpi.parcel_progress").fetchone() == (8,)


def test_data_from_elsewhere_is_never_replaced(files):
    with psycopg.connect(ADMIN_DSN) as c:
        assert mistakes(c, files) == [
            "this database holds data that did not come from hub files. Load into one of its own"
        ]
        c.rollback()


def test_the_plan_counts_with_the_hubs_own_rates(conn, files, monkeypatch):
    for name in ("RATE", "MAX_HEADS"):
        monkeypatch.setattr(planner, name, dict(getattr(planner, name)))
    for name in ("DOCK_RATE", "SORTER_RATE"):
        monkeypatch.setattr(planner, name, getattr(planner, name))
    monkeypatch.setattr(tools, "_hub_asked", False)
    put(files, "hub", 2, value="900")
    hubdata.run(conn, files, hubdata.Report())
    conn.row_factory = psycopg.rows.dict_row
    tools.use_hub(conn)
    assert planner.RATE["induct"] == 900
    assert planner.MAX_HEADS == {"unload": 16, "induct": 6, "manual_sort": 6}


def test_the_simulated_hub_sent_as_files_gives_the_tables_dbt_builds(conn, tmp_path):
    if shutil.disk_usage(tmp_path).free < 2 << 30:
        pytest.skip("not enough disk for the files")
    with psycopg.connect(ADMIN_DSN) as sim:
        if sim.execute("select count(*) from ops.parcel").fetchone()[0] > 600_000:
            pytest.skip("the simulated hub is too big for this test; CI has a small one")
        for name, query in EXPORT.items():
            with (tmp_path / f"{name}.csv").open("wb") as f, sim.cursor() as cur:
                with cur.copy(f"copy ({query}) to stdout (format csv, header)") as copy:
                    for part in copy:
                        f.write(part)
        write(tmp_path, "hub", [{"setting": k, "value": str(v)} for k, v in HUB.items()])
        report = hubdata.Report()
        hubdata.run(conn, tmp_path, report)
        print(*report.facts, *report.warnings, sep="\n")
        for table, query in SAME.items():
            summed = f"select count(*), sum(hashtextextended(x::text, 0)) from ({query}) x"
            assert conn.execute(summed).fetchone() == sim.execute(summed).fetchone(), table
