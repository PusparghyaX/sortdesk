from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

import pytest
from sortdesk_app.agent import _moves_text, _moves_text_en
from sortdesk_app.planner import ROLES, advise, after_moves, plan, shift_end, still_behind

AT = datetime(2026, 12, 13, 20, 40, tzinfo=ZoneInfo("Asia/Bangkok"))


def floor(unload, induct, manual_sort):
    return {"unload": unload, "induct": induct, "manual_sort": manual_sort}


def outlook(trucks=(), arrivals=(), down=False, rate=None):
    return {"trucks": list(trucks), "arrivals": list(arrivals), "sorter_down": down, "sorter_rate": rate}


def truck(minutes, waiting, ahead):
    return {"cutoff": AT + timedelta(minutes=minutes), "waiting": waiting, "ahead": ahead}


def pairs(best):
    return [(m["from_role"], m["to_role"], m["people"]) for m in best["moves"]]


def test_a_spare_person_goes_to_the_belt_when_a_truck_would_be_missed():
    # 3 people sort 5,100 an hour, so 1,900 of the 7,000 ahead would be left at the cut-off, half of them the truck's
    due = outlook([truck(60, 3500, 7000)])
    best = plan(floor(0, 7000, 0), floor(4, 3, 2), AT, due)
    assert ("manual_sort", "induct", 1) in pairs(best)
    assert best["missed_before"] == 950
    assert best["missed_after"] < best["missed_before"]


def test_nobody_moves_when_nothing_is_gained():
    assert plan(floor(0, 0, 0), floor(4, 3, 2), AT)["moves"] == []
    due = outlook([truck(60, 100, 1000)])
    best = plan(floor(0, 1000, 0), floor(4, 3, 2), AT, due)
    assert best["moves"] == [] and best["missed_before"] == best["missed_after"] == 0


def test_unloaders_move_in_pairs_because_a_dock_needs_two():
    [move] = plan(floor(9000, 0, 0), floor(4, 3, 1), AT)["moves"]
    assert (move["from_role"], move["to_role"], move["people"]) == ("induct", "unload", 2)
    assert move["hours_after"] < move["hours_before"]


def test_an_unstaffed_stage_with_parcels_gets_somebody():
    [move] = plan(floor(0, 500, 0), {"unload": 4, "manual_sort": 2}, AT)["moves"]
    assert move["to_role"] == "induct" and move["hours_before"] is None


def test_the_plan_keeps_everybody_and_leaves_no_stage_empty():
    heads = floor(10, 4, 2)
    due = outlook([truck(50, 800, 6000), truck(120, 2000, 20000)], [2300] * 12)
    best = plan(floor(31000, 7096, 3), heads, AT, due)
    assert after_moves(heads, best["moves"]) == best["steps"][0]["heads"]
    for step in best["steps"]:
        assert sum(step["heads"].values()) == sum(heads.values())
        assert step["heads"]["unload"] >= 2 and step["heads"]["induct"] in range(1, 7) and step["heads"]["manual_sort"]


def test_nobody_is_moved_into_and_out_of_the_same_stage():
    moves = plan(floor(2000, 6000, 900), floor(5, 3, 3), AT, outlook([truck(60, 500, 6000)]))["moves"]
    assert not {m["from_role"] for m in moves} & {m["to_role"] for m in moves}


def test_people_at_the_belt_do_not_help_past_the_sorters_own_speed():
    due = [truck(60, 3000, 6000)]
    slow = plan(floor(0, 9000, 0), floor(4, 3, 2), AT, outlook(due, rate=5000))
    assert slow["moves"] == []  # three people already feed a sorter running at 5,000 an hour
    assert plan(floor(0, 9000, 0), floor(4, 3, 2), AT, outlook(due))["moves"]


def test_a_stopped_sorter_costs_the_first_step():
    due = [truck(60, 5000, 5000)]
    running = plan(floor(0, 9000, 0), floor(4, 3, 1), AT, outlook(due))
    stopped = plan(floor(0, 9000, 0), floor(4, 3, 1), AT, outlook(due, down=True))
    assert (running["missed_before"], stopped["missed_before"]) == (0, 1175)


def test_the_plan_ends_with_the_shift():
    best = plan(floor(0, 100, 0), floor(4, 3, 2), AT, outlook([truck(200, 50, 9000)]))
    assert best["until"] == shift_end(AT)
    assert best["missed_before"] == 0  # a truck after the shift is the next lead's to judge
    assert [s["at"].hour for s in best["steps"]] == [20, 21, 22]


def test_the_same_floor_gets_the_same_plan():
    ask = (floor(31000, 7096, 3), floor(10, 4, 2), AT, outlook([truck(50, 800, 6000)], [2300] * 10))
    assert plan(*ask) == plan(*ask)
    assert set(plan(*ask)["steps"][0]["heads"]) == set(ROLES)


def test_a_full_stage_is_reported_as_full_and_hours_round_up():
    queues = {"unload": 0, "induct": 10300, "manual_sort": 0}
    [stage] = still_behind(queues, {"unload": 10, "induct": 6, "manual_sort": 3}, [])
    assert stage == {"role": "induct", "hours": 1.1, "full": True}


@pytest.mark.parametrize(
    ("at", "end"),
    [
        ((13, 7, 0), (13, 15)),
        ((13, 14, 59), (13, 15)),
        ((13, 15, 0), (13, 23)),
        ((13, 23, 0), (14, 7)),
        ((14, 6, 59), (14, 7)),
    ],
)
def test_a_shift_ends_at_the_next_changeover(at, end):
    bangkok = ZoneInfo("Asia/Bangkok")
    day, hour, minute = at
    assert shift_end(datetime(2026, 12, day, hour, minute, tzinfo=bangkok)) == datetime(2026, 12, *end, tzinfo=bangkok)


def test_moves_change_who_is_where_without_touching_the_original():
    heads = {"induct": 3, "manual_sort": 2}
    move = {"from_role": "manual_sort", "to_role": "induct", "people": 1, "hours_before": 1.4, "hours_after": 1.0}
    assert after_moves(heads, [move]) == {"induct": 4, "manual_sort": 1}
    assert heads == {"induct": 3, "manual_sort": 2}


def test_nobody_is_asked_to_move_for_a_queue_that_clears_within_the_hour():
    # the planner would send the third manual sorter to the docks; no truck gains from it
    ask = floor(4000, 0, 0), floor(6, 3, 3), AT, outlook([truck(170, 50, 4000)], [1000] * 12)
    assert plan(*ask)["moves"] and plan(*ask)["missed_before"] == 0
    best = advise(*ask)
    assert best["moves"] == [] and best["steps"][0]["heads"] == floor(6, 3, 3)


def test_a_move_that_saves_parcels_or_a_long_queue_is_still_advised():
    late = floor(0, 7000, 0), floor(4, 3, 2), AT, outlook([truck(60, 3500, 7000)])
    assert advise(*late) == plan(*late) and advise(*late)["moves"]
    long = floor(9000, 0, 0), floor(4, 3, 1), AT
    assert advise(*long) == plan(*long) and advise(*long)["moves"]


@pytest.mark.parametrize("write", [_moves_text, _moves_text_en])
def test_no_move_never_hides_parcels_that_will_miss(write):
    best = plan(floor(0, 0, 0), floor(4, 3, 2), AT) | {"missed_before": 40, "missed_after": 40}
    assert "40" in write("20:40", [], [], best)
