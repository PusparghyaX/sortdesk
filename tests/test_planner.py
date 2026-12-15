from datetime import datetime
from zoneinfo import ZoneInfo

import pytest
from sortdesk_app.planner import after_moves, shift_end, still_behind, suggest_moves


def test_moves_a_spare_person_to_the_stage_that_is_behind():
    queues = {"unload": 0, "induct": 7000, "manual_sort": 0}
    heads = {"unload": 4, "induct": 3, "manual_sort": 2}
    moves = suggest_moves(queues, heads)
    # the sorter's spare comes first; an unloader follows because one more person is not enough
    assert [(m["from_role"], m["to_role"], m["people"]) for m in moves] == [
        ("manual_sort", "induct", 1),
        ("unload", "induct", 1),
    ]
    assert moves[0]["hours_after"] < moves[0]["hours_before"]


def test_unloaders_move_in_pairs_because_a_dock_needs_two():
    queues = {"unload": 9000, "induct": 0, "manual_sort": 0}
    heads = {"unload": 4, "induct": 3, "manual_sort": 1}
    [move] = suggest_moves(queues, heads)
    assert (move["from_role"], move["to_role"], move["people"]) == ("induct", "unload", 2)


def test_tries_the_next_stage_when_the_worst_one_cannot_be_helped():
    queues = {"unload": 31000, "induct": 7096, "manual_sort": 3}
    heads = {"unload": 10, "induct": 4, "manual_sort": 2}
    [move] = suggest_moves(queues, heads)
    assert (move["from_role"], move["to_role"], move["people"]) == ("manual_sort", "induct", 1)


def test_no_move_when_every_stage_clears_within_the_hour():
    heads = {"unload": 4, "induct": 3, "manual_sort": 2}
    assert suggest_moves({"unload": 100, "induct": 100, "manual_sort": 10}, heads) == []


def test_no_move_when_nobody_can_be_spared():
    queues = {"unload": 9000, "induct": 9000, "manual_sort": 900}
    assert suggest_moves(queues, {"unload": 4, "induct": 3, "manual_sort": 1}) == []


def test_an_unstaffed_stage_has_no_hours_before():
    queues = {"unload": 0, "induct": 500, "manual_sort": 0}
    [move] = suggest_moves(queues, {"unload": 4, "manual_sort": 2})
    assert move["to_role"] == "induct" and move["hours_before"] is None


def test_unload_keeps_enough_people_to_open_a_dock():
    queues = {"unload": 0, "induct": 7000, "manual_sort": 0}
    assert suggest_moves(queues, {"unload": 2, "induct": 3, "manual_sort": 1}) == []


def test_nobody_is_moved_into_and_out_of_the_same_stage():
    queues = {"unload": 2000, "induct": 6000, "manual_sort": 0}
    moves = suggest_moves(queues, {"unload": 3, "induct": 3, "manual_sort": 3})
    assert not {m["from_role"] for m in moves} & {m["to_role"] for m in moves}


def test_two_stations_can_each_spare_one_unloader():
    queues = {"unload": 9000, "induct": 0, "manual_sort": 0}
    moves = suggest_moves(queues, {"unload": 4, "induct": 2, "manual_sort": 2})
    assert sorted(m["from_role"] for m in moves) == ["induct", "manual_sort"]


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
