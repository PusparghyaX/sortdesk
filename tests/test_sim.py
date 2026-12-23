from datetime import datetime, time, timedelta
from pathlib import Path

import numpy as np
import pytest
from sortdesk_sim.engine import EV, simulate
from sortdesk_sim.live import DAYS, PLAY_FROM, PLAY_UNTIL, START, live_scenario
from sortdesk_sim.scenario import Scenario, default_incidents


@pytest.fixture(scope="module")
def res():
    return simulate(Scenario(days=7, base_daily=30_000, incidents=default_incidents()))


def test_same_seed_same_data(res):
    again = simulate(Scenario(days=7, base_daily=30_000, incidents=default_incidents()))
    assert np.array_equal(res.tables["events"]["ts"], again.tables["events"]["ts"])


def test_events_in_order_per_parcel(res):
    ev = res.tables["events"]
    same = ev["parcel"][1:] == ev["parcel"][:-1]
    assert (ev["ts"][1:][same] >= ev["ts"][:-1][same]).all()


def test_nothing_after_the_period(res):
    assert res.tables["events"]["ts"].max() < 7 * 86400


def test_stage_order(res):
    d = res.tables["_debug"]
    out = d["has_out"] & (d["depart"] < 7 * 86400)
    assert (d["final"][out] < d["depart"][out]).all()
    assert (d["unload"][d["unload"] >= 0] >= d["arrive"][d["unload"] >= 0]).all()
    ind = d["induct"] >= 0
    assert (d["induct"][ind] > d["unload"][ind]).all()


def test_trucks_never_overloaded(res):
    for tr in res.tables["out_trips"]:
        assert tr.get("loaded", 0) <= tr["capacity"]
        if tr["cancelled"]:
            assert tr.get("loaded", 0) == 0


def test_every_parcel_scanned_on_arrival(res):
    ev = res.tables["events"]
    n = len(res.tables["parcels"]["trip"])
    arrive = ev["parcel"][ev["event"] == EV["arrive"]]
    assert len(np.unique(arrive)) == n


def test_quiet_day_mostly_on_time(res):
    d = res.tables["_debug"]
    day1 = (d["arrive"] // 86400) == 1  # 1 Dec: no incident
    assert d["missed"][day1].mean() < 0.05


def test_causes_only_for_missed_parcels(res):
    d = res.tables["_debug"]
    assert d["missed"][res.tables["causes"]["parcel"]].all()


def test_parcels_in_equal_parcels_out_plus_parcels_in_the_hub_at_every_minute(res):
    """No parcel appears or disappears: at every minute each stage holds zero or more parcels, and
    everything that arrived is either in a stage or gone."""
    ev, minutes = res.tables["events"], res.scenario.days * 1440
    n = len(res.tables["parcels"]["trip"])

    def first_time(name):
        at = np.full(n, np.inf)
        of = ev["event"] == EV[name]
        np.minimum.at(at, ev["parcel"][of], ev["ts"][of])
        return at

    def by_minute(at):
        return np.cumsum(np.bincount((at[np.isfinite(at)] // 60).astype(int), minlength=minutes))

    arrive, unload, sort, load, depart = (first_time(e) for e in ("arrive", "unload", "sort", "load", "depart"))
    assert (np.bincount(ev["parcel"][ev["event"] == EV["depart"]], minlength=n) <= 1).all()  # nobody leaves twice
    passed = [by_minute(at) for at in (arrive, unload, sort, load, depart)]
    stock = [before - after for before, after in zip(passed, passed[1:], strict=False)]
    assert all((s >= 0).all() for s in stock)
    assert (passed[0] == sum(stock) + passed[-1]).all()
    # the parcels left at the end, counted one by one instead of from the running totals
    assert sum(s[-1] for s in stock) == n - np.isfinite(depart).sum() == (np.isfinite(arrive) & np.isinf(depart)).sum()


def test_people_moved_in_a_what_if_run_change_the_flow_and_nothing_else(res):
    move = {"from_min": 3 * 1440 + 960, "until_min": 3 * 1440 + 1380, "from_role": "induct", "to_role": "unload"}
    moved = Scenario(days=7, base_daily=30_000, incidents=default_incidents(), staff_moves=[{**move, "people": 3}])
    a, b = res.tables["_debug"], simulate(moved).tables["_debug"]
    assert np.array_equal(a["arrive"], b["arrive"]) and np.array_equal(a["promised"], b["promised"])
    inducted = [
        int(((d["induct"] >= move["from_min"] * 60) & (d["induct"] < move["until_min"] * 60)).sum()) for d in (a, b)
    ]
    assert inducted[1] < inducted[0]


def test_the_live_days_always_have_trucks_to_make():
    """The online demo plays these days at the real time, so no hour may be empty."""
    sc = live_scenario(base_daily=5_000)
    tables = simulate(sc).tables
    cutoffs = np.array([t["cutoff_min"] for t in tables["out_trips"] if not t["cancelled"]])
    begin, until = (
        (datetime.fromisoformat(t) - datetime.combine(START, time())) // timedelta(minutes=1)
        for t in (PLAY_FROM, PLAY_UNTIL)
    )
    ahead = [((cutoffs >= m) & (cutoffs < m + 180)).sum() for m in range(begin, until, 30)]
    assert min(ahead) >= 5
    # whole weeks, so that a recorded Monday is played on a Monday; and days left after the end to look ahead to
    assert (until - begin) % (7 * 1440) == 0
    assert until + 1440 <= DAYS * 1440


def test_every_live_truck_arrives_inside_the_days():
    tables = simulate(live_scenario(base_daily=5_000)).tables
    assert tables["trips_in"]["actual"].max() < DAYS * 1440
    assert (tables["events"]["event"] == EV["arrive"]).sum() == len(tables["parcels"]["trip"])


def test_the_live_demo_plays_the_days_the_simulator_makes():
    """render.yaml and the Makefile name the same stretch as the scenario."""
    root = Path(__file__).parent.parent
    for name in ("render.yaml", "Makefile"):
        assert f"{PLAY_FROM}/{PLAY_UNTIL}" in (root / name).read_text()
