"""The look ahead over the floor: when what waits now gets sorted. No database."""

from datetime import datetime, timedelta

import pytest
from sortdesk_app.agent import BANGKOK
from sortdesk_app.floor import Floor, Pile, Shift, Some, Truck, unload

AT = datetime(2026, 12, 24, 14, 30, tzinfo=BANGKOK)
FAST = Shift(0, 4, 25, 150, 25)


def floor(trucks=(), piles=None, some=(), shifts=(FAST,)) -> Floor:
    return Floor(AT, list(trucks), piles or {}, list(some), list(shifts))


def after(minutes: float) -> datetime:
    return AT + timedelta(minutes=minutes)


def test_one_big_truck_takes_one_dock_however_many_are_free():
    f = floor([Truck(1, 0, 2975, 0, True)], some=[Some(9, 5, "unload", 1, 100)])
    assert f.missed(9, after(61.5)) == 50  # half of it is off after an hour, and two minutes to the chute
    done = f.finish(9)
    assert done is not None and after(118) < done < after(121)


def test_a_truck_waits_for_a_free_dock_in_the_order_they_came():
    trucks = [Truck(1, -30, 500, 0, True), Truck(3, -5, 250, 0, False), Truck(2, -9, 250, 0, False)]
    assert unload(trucks, [FAST._replace(docks=1)]) == {1: (0, 20), 2: (20, 30), 3: (30, 40)}


def test_the_next_shift_takes_over_with_its_own_people():
    trucks = [Truck(1, -30, 1000, 0, True), Truck(2, -9, 250, 0, False)]
    nobody, more = FAST._replace(docks=1), FAST._replace(start=30.0, docks=2)
    assert unload(trucks, [nobody, more])[2] == (30, 40)
    # and a queue at the belt goes on at the speed of the people who take over
    pile = {("induct", 1): Pile(-20, 0, 3000)}
    some = [Some(9, 5, "induct", 1, 3000)]
    slow = floor(piles=pile, some=some, shifts=[FAST._replace(belt=50.0)])
    helped = floor(piles=pile, some=some, shifts=[FAST._replace(belt=50.0), FAST._replace(start=30.0, belt=150.0)])
    assert slow.missed(9, after(42)) == 1000 and helped.missed(9, after(42)) == 0


def test_what_waits_at_the_belt_goes_first_in_first_out():
    piles = {("induct", 1): Pile(-20, -10, 1500), ("induct", 2): Pile(-10, 0, 1500)}
    some = [Some(8, 5, "induct", 1, 100), Some(9, 5, "induct", 2, 100)]
    f = floor(piles=piles, some=some)
    assert f.missed(8, after(12)) == 0 and f.missed(9, after(12)) == 100
    assert f.coming(5, after(17)) == 150


def test_large_parcels_go_by_the_people_at_manual_sort():
    f = floor(
        [Truck(1, 0, 0, 250, True)], some=[Some(9, 5, "unload_large", 1, 250)], shifts=[FAST._replace(by_hand=10)]
    )
    assert f.missed(9, after(10.5)) == pytest.approx(150, abs=1)


def test_nobody_there_means_nothing_gets_sorted():
    f = floor([Truck(1, 0, 100, 0, False)], some=[Some(9, 5, "unload", 1, 100)], shifts=[FAST._replace(docks=0)])
    assert f.finish(9) is None and f.missed(9, after(500)) == 100
    assert f.finish(10) is None  # it has nothing here


def test_the_forecast_does_not_jump_from_one_moment_to_the_next():
    some = [Some(9, 5, "unload", 1, 400)]
    f = floor([Truck(1, 0, 400, 0, True)], some=some)
    missed = [f.missed(9, after(m)) for m in range(20)]
    assert missed == sorted(missed, reverse=True) and max(a - b for a, b in zip(missed, missed[1:], strict=False)) <= 26


def test_orders_change_only_what_they_are_about():
    piles = {("induct", 1): Pile(-20, -10, 1500), ("induct", 2): Pile(-10, 0, 1500)}
    some = [Some(8, 5, "induct", 1, 1500), Some(9, 5, "induct", 2, 1500)]
    f = floor(piles=piles, some=some)
    cut = {8: after(9.5), 9: after(17)}
    plain = {t: f.missed(t, c) for t, c in cut.items()}
    assert plain == {8: 375, 9: 750}
    assert f.with_orders(cut, {}, {}) == plain
    assert f.with_orders(cut, {8: 200, 9: 200}, {}) == {8: 175, 9: 550}  # 200 more get through
    first = f.with_orders(cut, {}, {9: 0})
    assert first[9] == 0 and first[8] == 1500  # the line was at work on the others' parcels all that time
