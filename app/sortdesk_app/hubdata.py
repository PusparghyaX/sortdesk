"""Brings in a hub's own data from CSV files (docs/your-data.md has the layout):

    python -m sortdesk_app.hubdata template FOLDER   writes a tiny set of files to start from
    python -m sortdesk_app.hubdata check FOLDER      says what is wrong with the files, changes nothing
    python -m sortdesk_app.hubdata load FOLDER       checks them and fills the database, all of it or nothing

It fills the same kpi tables that dbt builds from the simulator, so everything that reads the floor works
unchanged. It needs the owner of the database (SORTDESK_DSN) and is run by hand; the app never runs it. It is a
load of files, not a live feed: loading again replaces what was loaded before.
"""

import argparse
import codecs
import csv
import io
import os
import sys
from collections.abc import Iterator
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any, LiteralString, cast

import psycopg
from psycopg import sql

from . import db
from .clock import BANGKOK

DEFAULT_DSN = "postgresql://postgres:postgres@localhost:5432/sortdesk"
MARK = "loaded by sortdesk_app.hubdata"  # on kpi.truck, so that only its own data is ever replaced
SHOWN = 5  # rows named for each kind of mistake
AHEAD = timedelta(hours=3)  # how far the desk looks ahead

ROLES = ("unload", "induct", "manual_sort", "load")
EVENTS = ("arrive", "unload", "induct", "noread", "sort", "missort", "rework", "load", "depart")


@dataclass(frozen=True)
class Column:
    name: str
    kind: str = "text"  # text, time, count, or the words allowed, separated by |
    needed: bool = True


@dataclass(frozen=True)
class File:
    name: str
    columns: tuple[Column, ...]
    needed: bool = True
    key: tuple[str, ...] = ()  # what no two rows may share


def _c(name: str, kind: str = "text", needed: bool = True) -> Column:
    return Column(name, kind, needed)


FILES = (
    File(
        "trucks_out",
        (
            _c("truck"),
            _c("destination"),
            _c("destination_en", needed=False),
            _c("cutoff", "time"),
            _c("departure", "time"),
            _c("capacity", "count"),
        ),
        key=("truck",),
    ),
    File(
        "trucks_in",
        (
            _c("truck"),
            _c("origin"),
            _c("planned_arrival", "time"),
            _c("arrived_at", "time", needed=False),
            _c("dock", needed=False),
            _c("unload_start", "time", needed=False),
            _c("parcels", "count"),
        ),
        key=("truck",),
    ),
    File(
        "parcels",
        (
            _c("parcel"),
            _c("truck_in"),
            _c("destination"),
            _c("truck_out", needed=False),
            _c("size", "S|M|L", needed=False),
        ),
        key=("parcel",),
    ),
    File(
        "scans",
        (_c("parcel"), _c("time", "time"), _c("event", "|".join(EVENTS)), _c("truck_out", needed=False)),
    ),
    File("staff", (_c("role", "|".join(ROLES)), _c("from", "time"), _c("until", "time"))),
    File(
        "plan",
        (_c("role", "|".join(ROLES)), _c("shift_end", "time"), _c("people", "count")),
        key=("role", "shift_end"),
    ),
    File("hub", (_c("setting"), _c("value")), key=("setting",)),
    File("stops", (_c("from", "time"), _c("until", "time"), _c("state", "down|slow")), needed=False),
    File("forecast", (_c("hour", "time"), _c("parcels", "count")), needed=False, key=("hour",)),
)


@dataclass(frozen=True)
class Setting:
    least: float
    most: float
    default: float | None  # None: the hub has to say
    says: str


# What the staffing plan and the estimates count with (planner.use).
SETTINGS = {
    "induct_per_person": Setting(50, 10_000, None, "parcels one person puts on the belt in an hour"),
    "manual_sort_per_person": Setting(10, 5_000, None, "parcels one person sorts by hand in an hour"),
    "unload_per_dock": Setting(50, 20_000, None, "parcels two people unload at one dock in an hour"),
    "sorter_per_hour": Setting(100, 200_000, None, "parcels the sorter really gets through in an hour"),
    "docks": Setting(1, 200, None, "docks that can unload at once"),
    "induct_stations": Setting(1, 200, None, "places to put parcels on the belt"),
    "manual_sort_stations": Setting(1, 200, None, "places to sort by hand"),
    "hours_to_sort": Setting(0, 48, 2.5, "a parcel without a truck_out gets the first cut-off this long after arrival"),
}


@dataclass
class Report:
    errors: list[str] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)
    facts: list[str] = field(default_factory=list)


class Stop(Exception):
    """The files cannot be loaded; the report says why."""


Cur = psycopg.Cursor[Any]

TIME = r"^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2}(\.\d{1,6})?)?(Z|[+-]\d{2}(:?\d{2})?)?$"
# what Excel in Thailand writes; the year may be the Buddhist one
DAY_FIRST = r"^(\d{1,2})[/-](\d{1,2})[/-](\d{4})[ T]+(\d{1,2}):(\d{2}(:\d{2})?)$"
OFFSET = r":\d{2}(\.\d{1,6})?(Z|[+-]\d{2}(:?\d{2})?)$"


def _text(column: str) -> sql.Composed:
    return sql.SQL("nullif(btrim({}), '')").format(sql.Identifier(column))


def _raw(name: str) -> sql.Identifier:
    return sql.Identifier(f"raw_{name}")


def _chunks(path: Path, skip: int) -> Iterator[bytes]:
    """The file after its header, refused when it is not UTF-8, which is how Excel saves Thai unless told."""
    decoder = codecs.getincrementaldecoder("utf-8")()
    with path.open("rb") as f:
        f.seek(skip)
        while part := f.read(1 << 20):
            decoder.decode(part)
            yield part
        decoder.decode(b"", final=True)


def _header(path: Path) -> tuple[list[str], str, int]:
    """The names in the first row, the separator, and the number of bytes the row takes."""
    with path.open("rb") as f:
        line = f.readline()
    text = line.decode("utf-8-sig").strip("\r\n")
    separator = max(",;\t", key=text.count)
    names = next(csv.reader(io.StringIO(text), delimiter=separator), [])
    return [n.strip().lower() for n in names], separator, len(line)


NOT_UTF8 = 'is not UTF-8. In Excel, save it as "CSV UTF-8 (Comma delimited)"'


def _read(cur: Cur, folder: Path, file: File, out: Report) -> None:
    """Copies one file as text into raw_<name>, with n = its row counted from the first one under the header."""
    path = folder / f"{file.name}.csv"
    wanted = [c.name for c in file.columns]
    cur.execute(
        sql.SQL("create temp table {} (n bigint generated always as identity, {}) on commit drop").format(
            _raw(file.name), sql.SQL(", ").join(sql.SQL("{} text").format(sql.Identifier(c)) for c in wanted)
        )
    )
    if not path.is_file():
        if file.needed:
            out.errors.append(f"{path.name} is missing")
        return
    try:
        names, separator, skip = _header(path)
    except UnicodeDecodeError:
        out.errors.append(f"{path.name} {NOT_UTF8}")
        return
    missing = [c.name for c in file.columns if c.needed and c.name not in names]
    if missing:
        out.errors.append(f"{path.name} has no column {', '.join(missing)} (it has: {', '.join(names) or 'nothing'})")
        return
    if twice := {n for n in names if n in wanted and names.count(n) > 1}:
        out.errors.append(f"{path.name} has the column {', '.join(sorted(twice))} twice")
        return
    # columns nobody asked for are read past
    extra = [f"extra {i}" for i, n in enumerate(names) if n not in wanted]
    for name in extra:
        cur.execute(sql.SQL("alter table {} add column {} text").format(_raw(file.name), sql.Identifier(name)))
    into = [n if n in wanted else f"extra {i}" for i, n in enumerate(names)]
    if ignored := [n for n in names if n and n not in wanted]:
        out.warnings.append(f"{path.name}: not used: {', '.join(ignored)}")
    query = sql.SQL("copy {} ({}) from stdin (format csv, delimiter {})").format(
        _raw(file.name), sql.SQL(", ").join(map(sql.Identifier, into)), sql.Literal(separator)
    )
    cur.execute("savepoint reading")
    try:
        with cur.copy(query) as copy:
            for part in _chunks(path, skip):
                copy.write(part)
    except UnicodeDecodeError:
        cur.execute("rollback to savepoint reading")
        out.errors.append(f"{path.name} {NOT_UTF8}")
    except psycopg.DataError as exc:
        cur.execute("rollback to savepoint reading")
        out.errors.append(f"{path.name}: {_where(exc)}{exc.diag.message_primary}")
    else:
        cur.execute("release savepoint reading")
        if file.needed and not cur.execute(sql.SQL("select 1 from {} limit 1").format(_raw(file.name))).fetchone():
            out.errors.append(f"{path.name} has no rows")


def _where(exc: psycopg.Error) -> str:
    """`row 12: ` from "COPY raw_scans, line 11, ...", whose lines are counted from under the header."""
    parts = (exc.diag.context or "").split("line ", 1)
    number = parts[1].split(",")[0].split(":")[0] if len(parts) == 2 else ""
    return f"row {int(number) + 1}: " if number.isdigit() else ""


def _wrong(column: Column) -> tuple[sql.Composable, str]:
    """When a filled-in value of the column is wrong, and what it should have been."""
    v = _text(column.name)
    if column.kind == "time":
        return (
            sql.SQL(
                "(({v} !~ {form}) or not pg_input_is_valid({v}, 'timestamptz') "
                "or left({v}, 4) not between '2000' and '2100')"
            ).format(v=v, form=sql.Literal(TIME)),
            "is not a time like 2026-12-13 20:40 or 13/12/2026 20:40",
        )
    if column.kind == "count":
        return sql.SQL("({v} !~ '^[0-9]{{1,9}}$')").format(v=v), "is not a whole number like 1500"
    if column.kind == "text":
        return sql.SQL("(length({v}) > 200)").format(v=v), "is longer than 200 letters"
    words = column.kind.split("|")
    return sql.SQL("({v} <> all({w}))").format(v=v, w=sql.Literal(words)), f"is not one of {', '.join(words)}"


def _rows(name: str, rows: list[tuple[Any, ...]], count: int, what: str) -> str:
    """`scans.csv: 12 rows ... : row 3 (x), row 9 (y), ...` with each row as the spreadsheet numbers it."""
    some = ", ".join(f"row {n + 1}" + (f' ("{v}")' if v is not None else "") for n, v in rows)
    return f"{name}.csv: {count:,} row{'s' if count != 1 else ''} {what}: {some}{', ...' if count > len(rows) else ''}"


def _day_first(cur: Cur, file: File, out: Report) -> None:
    """Rewrites 13/12/2026 8:05 and 13/12/2569 8:05 as 2026-12-13 08:05, and says so: 1/12 could mean January."""
    for c in file.columns:
        if c.kind != "time":
            continue
        changed = cur.execute(
            sql.SQL(
                "with was as (select n, {v} as old, regexp_match({v}, {form}) as m from {table} where {v} ~ {form}), "
                "done as (update {table} t set {column} = format('%s-%s-%s %s:%s', "
                "case when m[3]::int >= 2400 then m[3]::int - 543 else m[3]::int end, lpad(m[2], 2, '0'), "
                "lpad(m[1], 2, '0'), lpad(m[4], 2, '0'), m[5]) from was where was.n = t.n returning t.n, t.{column}) "
                "select old, done.{column}, count(*) over () from was join done using (n) order by n limit 1"
            ).format(v=_text(c.name), form=sql.Literal(DAY_FIRST), table=_raw(file.name), column=sql.Identifier(c.name))
        ).fetchone()
        if changed:
            old, new, count = changed
            out.warnings.append(
                f"{file.name}.csv: {count:,} times in {c.name} have the day first; {old} was read as {new}"
            )


def _check_values(cur: Cur, file: File, out: Report) -> None:
    """Every value by itself. One pass over the file; only a column with mistakes is read again."""
    tests: list[tuple[Column, sql.Composable, str]] = []
    for c in file.columns:
        if c.needed:
            tests.append((c, sql.SQL("({} is null)").format(_text(c.name)), f"without {c.name}"))
        wrong, says = _wrong(c)
        tests.append((c, wrong, f"where {c.name} {says}"))
    counts = cur.execute(
        sql.SQL("select {} from {}").format(
            sql.SQL(", ").join(sql.SQL("count(*) filter (where {})").format(t) for _, t, _ in tests), _raw(file.name)
        )
    ).fetchone()
    for (c, test, says), count in zip(tests, counts or (), strict=True):
        if count:
            found = cur.execute(
                sql.SQL("select n, left({}, 40) from {} where {} order by n limit {}").format(
                    _text(c.name), _raw(file.name), test, sql.Literal(SHOWN)
                )
            ).fetchall()
            out.errors.append(_rows(file.name, found, count, says))
            if c.kind == "time" and any(str(v).startswith("25") for _, v in found):
                out.errors.append(f"{file.name}.csv: {c.name} looks like a Buddhist year; write 2026, not 2569")
    times = [c.name for c in file.columns if c.kind == "time"]
    if times:
        whole = sql.SQL(" + ").join(sql.SQL("count({})").format(_text(c)) for c in times)
        given = sql.SQL(" + ").join(
            sql.SQL("count(*) filter (where {} ~ {})").format(_text(c), sql.Literal(OFFSET)) for c in times
        )
        row = cur.execute(sql.SQL("select {}, {} from {}").format(whole, given, _raw(file.name))).fetchone()
        if row and 0 < row[1] < row[0]:
            out.errors.append(
                f"{file.name}.csv: {row[1]:,} of {row[0]:,} times say their time zone and the others do not. "
                "Give it for all of them, or for none (then they are Bangkok times)"
            )


def _check_keys(cur: Cur, file: File, out: Report) -> None:
    if not file.key:
        return
    # the same moment may be written in two ways
    kinds = {c.name: c.kind for c in file.columns}
    parts = [
        sql.SQL("{}::timestamptz").format(_text(k)) if kinds[k] == "time" else sql.SQL("{}").format(_text(k))
        for k in file.key
    ]
    rows = cur.execute(
        sql.SQL(
            "select n, v, count(*) over () from (select n, left({shown}, 40) as v, "
            "row_number() over (partition by {key} order by n) as nth from {table}) x "
            "where nth > 1 order by n limit {some}"
        ).format(
            shown=_text(file.key[0]),
            key=sql.SQL(", ").join(parts),
            table=_raw(file.name),
            some=sql.Literal(SHOWN),
        )
    ).fetchall()
    if rows:
        said = " and ".join(file.key)
        out.errors.append(_rows(file.name, [r[:2] for r in rows], rows[0][2], f"with the same {said} as a row above"))


def _typed(cur: Cur, file: File) -> None:
    """in_<name>: the values with their types. The row number is the id the app will use."""
    cast_to = {"time": "::timestamptz", "count": "::int"}
    columns = [
        sql.SQL("{}{} as {}").format(
            _text(c.name), sql.SQL(cast(LiteralString, cast_to.get(c.kind, ""))), sql.Identifier(c.name)
        )
        for c in file.columns
    ]
    cur.execute(
        sql.SQL("create temp table {} on commit drop as select n, {} from {}").format(
            sql.Identifier(f"in_{file.name}"), sql.SQL(", ").join(columns), _raw(file.name)
        )
    )
    cur.execute(sql.SQL("drop table {}").format(_raw(file.name)))
    cur.execute(sql.SQL("analyze {}").format(sql.Identifier(f"in_{file.name}")))


# Rows that do not fit the other rows: the file, what is wrong, and the rows as (n, value).
MISFITS: tuple[tuple[str, str, LiteralString], ...] = (
    (
        "trucks_out",
        "where the cutoff is after the departure",
        "select n, truck from in_trucks_out where cutoff > departure",
    ),
    (
        "trucks_out",
        "that give a destination another destination_en than a row above",
        "select n, destination from (select n, destination, coalesce(destination_en, '') as en, "
        "first_value(coalesce(destination_en, '')) over (partition by destination order by n) as first "
        "from in_trucks_out) x where en <> first",
    ),
    (
        "trucks_in",
        "where unloading starts before the truck arrives",
        "select n, truck from in_trucks_in where unload_start < arrived_at",
    ),
    (
        "parcels",
        "whose truck_in is not in trucks_in.csv",
        "select p.n, p.truck_in from in_parcels p left join in_trucks_in t on t.truck = p.truck_in where t.n is null",
    ),
    (
        "parcels",
        "to a destination no truck in trucks_out.csv goes to",
        "select n, destination from in_parcels where destination not in (select destination from in_trucks_out)",
    ),
    (
        "parcels",
        "whose truck_out is not in trucks_out.csv",
        "select p.n, p.truck_out from in_parcels p left join in_trucks_out t on t.truck = p.truck_out "
        "where p.truck_out is not null and t.n is null",
    ),
    (
        "parcels",
        "whose truck_out goes somewhere else",
        "select p.n, p.truck_out from in_parcels p join in_trucks_out t on t.truck = p.truck_out "
        "where t.destination <> p.destination",
    ),
    (
        "scans",
        "of a parcel that is not in parcels.csv",
        "select s.n, s.parcel from in_scans s left join in_parcels p using (parcel) where p.n is null",
    ),
    (
        "scans",
        "that say depart without a truck_out",
        "select n, parcel from in_scans where event = 'depart' and truck_out is null",
    ),
    (
        "scans",
        "whose truck_out is not in trucks_out.csv",
        "select s.n, s.truck_out from in_scans s left join in_trucks_out t on t.truck = s.truck_out "
        "where s.truck_out is not null and t.n is null",
    ),
    ("staff", "where until is not after from", 'select n, role from in_staff where until <= "from"'),
    ("stops", "where until is not after from", 'select n, state from in_stops where until <= "from"'),
    (
        "plan",
        "where shift_end is not 07:00, 15:00 or 23:00 in Bangkok, when the desk's shifts end",
        "select n, shift_end::text from in_plan "
        "where (shift_end at time zone 'Asia/Bangkok')::time not in ('07:00', '15:00', '23:00')",
    ),
    (
        "forecast",
        "where hour is not a full hour",
        "select n, hour::text from in_forecast where hour <> date_trunc('hour', hour)",
    ),
)


def _check_together(cur: Cur, out: Report) -> None:
    for name, says, query in MISFITS:
        rows = cur.execute(
            sql.SQL("select n, v, count(*) over () from ({}) x (n, v) order by n limit {}").format(
                sql.SQL(query), sql.Literal(SHOWN)
            )
        ).fetchall()
        if rows:
            out.errors.append(_rows(name, [r[:2] for r in rows], rows[0][2], says))


def _settings(cur: Cur, out: Report) -> dict[str, float]:
    given = dict(cur.execute("select setting, value from in_hub").fetchall())
    for name in given.keys() - SETTINGS.keys():
        out.errors.append(f"hub.csv: there is no setting {name} (there are: {', '.join(SETTINGS)})")
    values: dict[str, float] = {}
    for name, s in SETTINGS.items():
        if name not in given:
            if s.default is None:
                out.errors.append(f"hub.csv does not say {name}: {s.says}")
            else:
                values[name] = s.default
            continue
        try:
            value = float(given[name])
        except ValueError:
            value = float("nan")
        if not s.least <= value <= s.most or (name != "hours_to_sort" and value % 1):
            kind = "number" if name == "hours_to_sort" else "whole number"
            out.errors.append(f'hub.csv: {name} "{given[name]}" is not a {kind} from {s.least:,.0f} to {s.most:,.0f}')
        else:
            values[name] = value
    return values


# Built as the dbt models of the same names build them (dbt/models).
BUILD: tuple[LiteralString, ...] = (
    "create temp table hub_no on commit drop as "
    "select destination, row_number() over (order by min(n))::int as hub_id, "
    "coalesce(max(destination_en), destination) as en from in_trucks_out group by destination",
    # of the sorts, the first says when the sorter touched the parcel, the last when it was in the right chute
    "create temp table scanned on commit drop as "
    "select parcel, min(time) filter (where event = 'arrive') as arrived_at, "
    "min(time) filter (where event = 'sort') as first_sorted_at, "
    "max(time) filter (where event = 'sort') as sorted_at, "
    "min(time) filter (where event = 'depart') as departed_at, "
    "(array_agg(truck_out order by time desc) filter (where event = 'depart'))[1] as truck_out, "
    "min(time) filter (where event = 'unload') as unloaded_at, "
    "min(time) filter (where event = 'induct') as inducted_at, "
    "min(time) filter (where event in ('noread', 'missort')) as exception_at "
    "from in_scans group by parcel",
    "create table kpi.truck as "
    "select t.n::int as trip_id, h.hub_id, h.en as hub_en, t.destination as hub_th, t.cutoff, "
    "t.departure as planned_departure, d.departed_at, t.capacity "
    "from in_trucks_out t join hub_no h using (destination) "
    "left join (select truck_out, min(time) as departed_at from in_scans where event = 'depart' group by 1) d "
    "on d.truck_out = t.truck",
    "create table kpi.inbound_truck as "
    "select n::int as trip_id, origin as origin_code, planned_arrival, arrived_at as actual_arrival, dock, "
    "unload_start, parcels as parcel_count from in_trucks_in",
    "create table kpi.parcel_progress as "
    "select p.n as parcel_id, i.n::int as inbound_trip_id, h.hub_id as dest_hub_id, "
    "coalesce(o.n, first.n)::int as promised_trip_id, s.arrived_at, s.first_sorted_at, s.sorted_at, "
    "g.n::int as departed_trip_id, s.departed_at, s.unloaded_at, s.inducted_at, s.exception_at, "
    "coalesce(p.size = 'L', false) as is_large "
    "from in_parcels p join in_trucks_in i on i.truck = p.truck_in join hub_no h using (destination) "
    "left join in_trucks_out o on o.truck = p.truck_out "
    "left join scanned s using (parcel) left join in_trucks_out g on g.truck = s.truck_out "
    "left join pg_temp.first_truck first on first.truck_in = p.truck_in and first.destination = p.destination",
    'create table kpi.staff_on_shift as select role, "from" as from_ts, until as until_ts from in_staff',
    "create table kpi.planned_staff as select role, people as planned_heads, shift_end as until_ts from in_plan",
    'create table kpi.sorter_outage as select "from" as start_ts, until as end_ts, state from in_stops',
    "create table kpi.volume_plan as select hour as forecast_hour, parcels from in_forecast",
    "create table kpi.hub_setting (setting text primary key, value double precision not null)",
    "create index on kpi.parcel_progress (promised_trip_id)",
    "create index on kpi.parcel_progress (arrived_at)",
    "create index on kpi.parcel_progress (unloaded_at)",
    "create index on kpi.parcel_progress (inducted_at)",
    "create index on kpi.parcel_progress (departed_at)",
    "grant usage on schema kpi to agent_ro",
    "grant select on all tables in schema kpi to agent_ro",
)
TABLES = (
    "truck",
    "inbound_truck",
    "parcel_progress",
    "staff_on_shift",
    "planned_staff",
    "sorter_outage",
    "volume_plan",
    "hub_setting",
)

# the first truck to the destination whose cut-off leaves the hub time to sort what came in
FIRST_TRUCK: LiteralString = """
create temp table first_truck on commit drop as
select w.truck_in, w.destination, (
    select t.n from in_trucks_out t
    where t.destination = w.destination and t.cutoff >= i.planned_arrival + make_interval(secs => %s)
    order by t.cutoff, t.n limit 1
) as n
from (select distinct truck_in, destination from in_parcels where truck_out is null) w
join in_trucks_in i on i.truck = w.truck_in
"""


def _build(cur: Cur, settings: dict[str, float]) -> None:
    cur.execute(FIRST_TRUCK, (settings["hours_to_sort"] * 3600,))
    for table in TABLES:
        cur.execute(sql.SQL("drop table if exists kpi.{}").format(sql.Identifier(table)))
    for step in BUILD:
        cur.execute(step)
    cur.executemany("insert into kpi.hub_setting values (%s, %s)", list(settings.items()))
    cur.execute(sql.SQL("comment on table kpi.truck is {}").format(sql.Literal(MARK)))
    for table in TABLES:
        cur.execute(sql.SQL("analyze kpi.{}").format(sql.Identifier(table)))


def _one(cur: Cur, query: LiteralString, args: tuple[Any, ...] = ()) -> tuple[Any, ...]:
    return cur.execute(query, args).fetchone() or ()


def _local(ts: datetime) -> str:
    return ts.astimezone(BANGKOK).strftime("%Y-%m-%d %H:%M")


# parcels an hour for each head (or for the sorter) in the busy hours, to hold against what hub.csv says
BUSY: tuple[tuple[str, str, LiteralString], ...] = (
    (
        "induct_per_person",
        "a person at induct",
        "with p as (select date_trunc('hour', inducted_at) as h, count(*) as c from kpi.parcel_progress "
        "where inducted_at is not null group by 1), s as (select p.h, p.c, (select count(*) from kpi.staff_on_shift "
        "where role = 'induct' and from_ts <= p.h and until_ts >= p.h + interval '1 hour') as heads from p) "
        "select percentile_cont(0.9) within group (order by c::float / heads), count(*) from s where heads > 0",
    ),
    (
        "unload_per_dock",
        "two people unloading",
        "with p as (select date_trunc('hour', unloaded_at) as h, count(*) as c from kpi.parcel_progress "
        "where unloaded_at is not null group by 1), s as (select p.h, p.c, (select count(*) from kpi.staff_on_shift "
        "where role = 'unload' and from_ts <= p.h and until_ts >= p.h + interval '1 hour') / 2 as docks from p) "
        "select percentile_cont(0.9) within group (order by c::float / docks), count(*) from s where docks > 0",
    ),
    (
        "sorter_per_hour",
        "the sorter",
        "with p as (select count(*) as c from kpi.parcel_progress where inducted_at is not null "
        "group by date_trunc('hour', inducted_at)) "
        "select percentile_cont(0.99) within group (order by c::float), count(*) from p",
    ),
)
LEAST_HOURS = 24  # fewer hours of work say little about a rate


def _look(cur: Cur, settings: dict[str, float], out: Report) -> datetime:
    """What the loaded floor shows: the facts to compare with what the hub knows, and what will be missing."""
    trucks, first_cut, last_cut = _one(cur, "select count(*), min(cutoff), max(cutoff) from kpi.truck")
    parcels, unpromised = _one(
        cur, "select count(*), count(*) filter (where promised_trip_id is null) from kpi.parcel_progress"
    )
    scans, last = _one(cur, "select count(*), max(time) from in_scans")
    inbound = _one(cur, "select count(*) from kpi.inbound_truck")[0]
    out.facts += [
        f"{parcels:,} parcels, {scans:,} scans, {inbound:,} trucks in, {trucks:,} trucks out",
        f"cut-offs from {_local(first_cut)} to {_local(last_cut)}, last scan {_local(last)}",
    ]
    left, on_time = _one(
        cur,
        "select count(*), count(*) filter (where departed_trip_id = promised_trip_id) from kpi.parcel_progress p "
        "where departed_at is not null and promised_trip_id is not null",
    )
    if left:
        out.facts.append(
            f"{on_time / left:.1%} of the {left:,} parcels that left went with the truck they were meant for"
        )

    assigned = _one(cur, "select count(*) from in_parcels where truck_out is null")[0]
    if assigned:
        out.warnings.append(
            f"parcels.csv: {assigned:,} parcels have no truck_out. Each gets the first cut-off "
            f"{settings['hours_to_sort']:g} hours or more after its planned arrival"
        )
    if unpromised:
        out.warnings.append(f"{unpromised:,} parcels have no truck to make, and count for no truck on the desk")
    backwards = _one(
        cur,
        "select count(*) from kpi.parcel_progress where unloaded_at < arrived_at or inducted_at < unloaded_at "
        "or first_sorted_at < coalesce(inducted_at, unloaded_at, arrived_at) or departed_at < sorted_at",
    )[0]
    if backwards:
        out.warnings.append(
            f"scans.csv: {backwards:,} parcels were scanned in an impossible order, such as sorted before unloaded"
        )
    unseen = _one(
        cur,
        "select count(*) from kpi.parcel_progress p join kpi.inbound_truck t on t.trip_id = p.inbound_trip_id "
        "where p.arrived_at is null and t.actual_arrival <= %s",
        (last,),
    )[0]
    if unseen:
        out.warnings.append(
            f"scans.csv: {unseen:,} parcels have no arrive scan although their truck arrived. "
            "The desk does not count them"
        )
    unlike = _one(
        cur,
        "select count(*) from kpi.inbound_truck t left join "
        "(select inbound_trip_id, count(*) as c from kpi.parcel_progress group by 1) p "
        "on p.inbound_trip_id = t.trip_id "
        "where abs(coalesce(p.c, 0) - t.parcel_count) > greatest(5, t.parcel_count * 0.1)",
    )[0]
    if unlike:
        out.warnings.append(
            f"trucks_in.csv: for {unlike:,} trucks, parcels is far from the number listed in parcels.csv"
        )
    wrong_way = _one(
        cur,
        "select count(*) from kpi.parcel_progress p join kpi.truck t on t.trip_id = p.departed_trip_id "
        "where t.hub_id <> p.dest_hub_id",
    )[0]
    if wrong_way:
        out.warnings.append(f"scans.csv: {wrong_way:,} parcels left on a truck to another destination")
    never = _one(
        cur,
        "select count(*) from kpi.truck where departed_at is null and planned_departure < %s - interval '2 hours'",
        (last,),
    )[0]
    if never:
        out.warnings.append(
            f"{never:,} trucks were due out 2 hours or more before the last scan and have no depart scan. "
            "They show as not left"
        )

    for name, who, query in BUSY:
        rate, hours = _one(cur, query)
        if rate and hours >= LEAST_HOURS:
            out.facts.append(
                f"in busy hours {who} gets through about {rate:,.0f} parcels an hour; "
                f"hub.csv says {settings[name]:,.0f}"
            )
            # a sorter that is never full says nothing about how much it could do
            if settings[name] * 1.2 < rate or (name != "sorter_per_hour" and settings[name] > rate * 1.5):
                out.warnings.append(
                    f"hub.csv: {name} is far from what the scans show, and the staffing plan counts with it"
                )

    ahead, trucks_after = last + AHEAD, _one(cur, "select count(*) from kpi.truck where cutoff > %s", (last,))[0]
    if not trucks_after:
        out.warnings.append(
            "no truck has its cut-off after the last scan, so the desk has nothing to look ahead to at that time"
        )
    elif last_cut < ahead:
        out.warnings.append(f"the trucks end at {_local(last_cut)}, less than 3 hours after the last scan")
    here = dict(
        cur.execute(
            "select role, count(*) from kpi.staff_on_shift where from_ts <= %s and until_ts > %s group by role",
            (last, last),
        ).fetchall()
    )
    if absent := [r for r in ROLES if r not in here]:
        out.warnings.append(f"staff.csv: nobody is there at the last scan for {', '.join(absent)}")
    if not _one(cur, "select count(*) from kpi.planned_staff where until_ts > %s", (last,))[0]:
        out.warnings.append("plan.csv says nothing about the shift of the last scan")
    if not _one(cur, "select count(*) from kpi.volume_plan where forecast_hour > %s", (last,))[0]:
        out.warnings.append("no forecast after the last scan: the staffing plan counts with no more parcels coming in")
    return cast(datetime, last)


def run(conn: psycopg.Connection[Any], folder: Path, out: Report) -> datetime:
    """Checks the files and fills the tables in the open transaction. The caller commits, or takes it back.
    Returns the time of the last scan. Raises Stop when a file has mistakes; `out` then names all it found."""
    with conn.cursor() as cur:
        # whoever loads may have a session in another zone; times without one are Bangkok's
        cur.execute("set local timezone to 'Asia/Bangkok'")
        cur.execute("set local datestyle to 'ISO, YMD'")
        there = _one(
            cur,
            "select to_regclass('app.outbox') is not null, to_regclass('kpi.truck') is null, "
            "obj_description(to_regclass('kpi.truck'), 'pg_class')",
        )
        if not there[0]:
            out.errors.append("this database is not set up yet: run db/init/*.sql on it first")
            raise Stop
        if not there[1] and there[2] != MARK:
            out.errors.append("this database holds data that did not come from hub files. Load into one of its own")
            raise Stop
        for file in FILES:
            _read(cur, folder, file, out)
        if out.errors:
            raise Stop
        for file in FILES:
            _day_first(cur, file, out)
            _check_values(cur, file, out)
        if out.errors:
            raise Stop
        for file in FILES:
            _check_keys(cur, file, out)
            _typed(cur, file)
        settings = _settings(cur, out)
        _check_together(cur, out)
        if out.errors:
            raise Stop
        _build(cur, settings)
        last = _look(cur, settings, out)
        # orders given on the data before say nothing about this one
        cur.execute("update app.outbox set moves = null, moves_from = null, moves_until = null where moves is not null")
        if _one(cur, "select count(*) from pg_attribute where attrelid = 'app.outbox'::regclass and attname = 'given'")[
            0
        ]:
            cur.execute("update app.outbox set given = null where given is not null")
    return last


def _example(now: datetime) -> dict[str, list[list[str]]]:
    """A few rows for each file that load as they are: one truck in, two out, an evening shift."""

    def at(minutes: int) -> str:
        return (now + timedelta(minutes=minutes)).strftime("%Y-%m-%d %H:%M")

    end = now.replace(hour=23, minute=0)
    parcels = [[f"TH{i:04}", "IN-1", "เชียงใหม่" if i % 2 else "ขอนแก่น", "", "L" if i == 4 else "M"] for i in range(1, 9)]
    scans: list[list[str]] = []
    for i, p in enumerate(parcels):
        steps = [("arrive", -60), ("unload", -50 + i), ("induct", -35 + i), ("sort", -30 + i)]
        scans += [[p[0], at(m), e, ""] for e, m in steps[: 4 if i < 5 else 2]]
    return {
        "trucks_out": [
            ["OUT-1", "เชียงใหม่", "Chiang Mai", at(60), at(100), "1500"],
            ["OUT-2", "ขอนแก่น", "Khon Kaen", at(200), at(240), "1500"],
        ],
        "trucks_in": [
            ["IN-1", "FM-01", at(-65), at(-60), "DOCK-01", at(-55), "8"],
            ["IN-2", "FM-02", at(30), "", "", "", "0"],
        ],
        "parcels": parcels,
        "scans": scans,
        "staff": [
            [r, end.replace(hour=15).strftime("%Y-%m-%d %H:%M"), end.strftime("%Y-%m-%d %H:%M")]
            for r in (*ROLES, "unload")
        ],
        "plan": [[r, end.strftime("%Y-%m-%d %H:%M"), "2"] for r in ROLES],
        "hub": [
            ["induct_per_person", "1700"],
            ["manual_sort_per_person", "500"],
            ["unload_per_dock", "1500"],
            ["sorter_per_hour", "11000"],
            ["docks", "8"],
            ["induct_stations", "6"],
            ["manual_sort_stations", "6"],
            ["hours_to_sort", "1.5"],
        ],
        "stops": [[at(-20), at(-15), "down"]],
        "forecast": [[now.replace(hour=h, minute=0).strftime("%Y-%m-%d %H:%M"), "100"] for h in (20, 21, 22)],
    }


def template(folder: Path) -> None:
    folder.mkdir(parents=True, exist_ok=True)
    if there := [f.name for f in FILES if (folder / f"{f.name}.csv").exists()]:
        sys.exit(f"{folder} already has {', '.join(there)}. Choose an empty folder.")
    rows = _example(datetime(2026, 12, 13, 20, 40))
    for file in FILES:
        # the mark at the front makes Excel read the Thai as UTF-8
        with (folder / f"{file.name}.csv").open("w", encoding="utf-8-sig", newline="") as f:
            csv.writer(f).writerows([[c.name for c in file.columns], *rows[file.name]])
    print(f"Wrote {len(FILES)} files to {folder}. Put your own rows in their place, then check them.")


def main() -> None:
    parser = argparse.ArgumentParser(prog="python -m sortdesk_app.hubdata")
    parser.add_argument("command", choices=["template", "check", "load"])
    parser.add_argument("folder", type=Path, help="where the CSV files are")
    a = parser.parse_args()
    if a.command == "template":
        return template(a.folder)
    if not a.folder.is_dir():
        sys.exit(f"There is no folder {a.folder}.")
    out, last = Report(), None
    with psycopg.connect(db.with_database(os.environ.get("SORTDESK_DSN", DEFAULT_DSN))) as conn:
        name = conn.info.dbname
        try:
            last = run(conn, a.folder, out)
        except Stop:
            pass
        if out.errors or a.command == "check":
            conn.rollback()
    for title, lines in (("Mistakes", out.errors), ("Found", out.facts), ("Worth knowing", out.warnings)):
        if lines:
            print(f"\n{title}:", *lines, sep="\n  ")
    if last is None:
        sys.exit("\nNothing was changed. Correct the mistakes and try again.")
    if a.command == "check":
        print("\nThe files can be loaded. Nothing was changed.")
    else:
        moment = last.astimezone(BANGKOK).strftime("%Y-%m-%dT%H:%M")
        print(f"\nLoaded into {name}. Start the app again with SORTDESK_DATABASE={name} and SORTDESK_CLOCK={moment}.")


if __name__ == "__main__":
    main()
