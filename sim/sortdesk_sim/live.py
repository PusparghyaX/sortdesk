"""The days the online demo plays at the real time (app/sortdesk_app/clock.py).

The benchmark load (scenario.py) is built around one sale evening: nearly every truck leaves between 20:30
and 04:00, so at 14:00 there is nothing to decide. This hub ships around the clock, as one with several
departures a day to each region does, and something goes wrong in most shifts. The benchmark load and every
number published from it stay as they are.

The demo plays PLAY_FROM to PLAY_UNTIL, two whole weeks, over and over. The days before let the queues and the
"same time yesterday" figures settle; the days after are the trucks that are still to come at the very end.
"""

from datetime import date

from .scenario import Scenario

START = date(2026, 11, 2)
DAYS = 18
PLAY_FROM, PLAY_UNTIL = "2026-11-04T07:00", "2026-11-18T07:00"

# quietest before dawn, busiest in the evening, never empty
HOURLY = [4.5, 4.5, 4, 3.5, 3.5, 3.5, 3.5, 3.5, 3.5, 4, 4.5, 4.5, 4.5, 4.5, 4.5, 4.5, 5, 5, 5, 5, 5, 5, 5, 4.5]


def _at(*times: str) -> tuple[int, ...]:
    """'25:30' is half past one in the night after the operating day, as in reference.REGION_DEPART."""
    return tuple(int(t[:2]) * 60 + int(t[3:]) for t in times)


WAVES = {
    "SOUTH": _at("20:30", "05:30"),
    "NORTH": _at("21:30", "10:00"),
    "NORTHEAST": _at("22:00", "06:30"),
    "EAST": _at("24:30", "15:30"),
    "CENTRAL": _at("25:30", "11:30"),
    "METRO": _at("27:00", "08:00", "14:00", "18:30"),
    "BKK": _at("28:00", "09:00", "13:00", "17:00"),
}


def incidents() -> list[dict]:
    def stop(start, minutes, reason):
        return dict(type="sorter_down", start=f"2026-11-{start}", minutes=minutes, reason=reason)

    def slow(start, minutes, speed):
        return dict(
            type="sorter_slow", start=f"2026-11-{start}", minutes=minutes, speed=speed, reason="scanner_degraded"
        )

    def short(day, shift, role, extra):
        return dict(type="absenteeism", day=f"2026-11-{day}", shift=shift, role=role, extra_absent=extra)

    def late(day, n, hours):
        return dict(type="late_inbound", day=f"2026-11-{day}", n_trips=n, delay=(60, 150), hours=hours)

    def more(day, factor):
        return dict(type="forecast_miss", day=f"2026-11-{day}", factor=factor)

    def cancel(day, hub):
        return dict(type="trip_cancelled", day=f"2026-11-{day}", hub=hub)

    return [
        # Wed 4
        short("04", "day", "induct", 0.25),
        stop("04 19:10", 40, "belt_jam"),
        slow("04 23:30", 90, 0.6),
        # Thu 5
        late("05", 3, (10, 14)),
        slow("05 16:30", 120, 0.6),
        stop("05 23:50", 30, "motor_overheat"),
        # Fri 6: the night of the 5th runs into its morning
        stop("06 03:20", 35, "power_dip"),
        more("06", 0.9),
        slow("06 14:20", 100, 0.6),
        # Sat 7
        cancel("07", "CMI"),
        stop("07 09:40", 35, "belt_jam"),
        short("07", "evening", "unload", 0.12),
        # Sun 8
        stop("08 11:40", 35, "motor_overheat"),
        late("08", 3, (18, 22)),
        # Mon 9
        slow("09 02:30", 120, 0.6),
        slow("09 13:00", 120, 0.6),
        stop("09 20:15", 35, "belt_jam"),
        # Tue 10
        dict(type="mislabel", day="2026-11-10", noread_share=0.4),
        stop("10 07:50", 30, "power_dip"),
        short("10", "evening", "induct", 0.12),
        # Wed 11
        slow("11 04:10", 110, 0.6),
        stop("11 13:20", 40, "belt_jam"),
        late("11", 2, (16, 20)),
        # Thu 12
        dict(type="chute_overflow", start="2026-11-12 15:30", minutes=150, hub="KKN"),
        slow("12 19:20", 100, 0.6),
        short("12", "night", "induct", 0.25),
        # Fri 13
        stop("13 10:30", 40, "belt_jam"),
        stop("13 21:00", 25, "motor_overheat"),
        # Sat 14
        short("14", "day", "unload", 0.25),
        slow("14 17:30", 120, 0.6),
        # Sun 15
        cancel("15", "SKA"),
        stop("15 02:40", 35, "power_dip"),
        late("15", 3, (12, 16)),
        # Mon 16
        more("16", 0.92),
        stop("16 14:10", 40, "belt_jam"),
        # Tue 17
        stop("17 04:40", 30, "power_dip"),
        short("17", "evening", "induct", 0.12),
    ]


def live_scenario(base_daily: int = 100_000, seed: int = 11) -> Scenario:
    return Scenario(
        start=START,
        days=DAYS,
        base_daily=base_daily,
        seed=seed,
        incidents=incidents(),
        hourly_arrival=HOURLY,
        campaign={},
        waves=WAVES,
        plan_leaves=1000,
        least_heads={"unload": 6, "induct": 3, "manual_sort": 3},
    )
