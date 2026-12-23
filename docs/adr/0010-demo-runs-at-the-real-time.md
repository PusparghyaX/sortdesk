# 10. The online demo runs at the real time

Status: accepted (Dec 2026)

## Problem

The demo opened on one recorded evening, 13 Dec at 20:40. Someone who opened it at 10:00 saw a night
shift, LINE replayed another stretch than the page, and the recorded days had no truck to decide about
for about nine hours of every day.

## Decision

- **One clock.** The server says what time it is (`SORTDESK_CLOCK`, `app/sortdesk_app/clock.py`). The
  page, the assistant, LINE and the shift summary ask it, and none of them looks later than now.
- **Recorded weeks, real dates.** Two recorded weeks play over and over at real speed. The database
  connection moves every time it reads or sends by a whole number of weeks, so a Monday is played on a
  Monday and no other code knows that the days are recorded. Nothing has to be refreshed.
- **Days made for it.** `sim/sortdesk_sim/live.py` simulates a hub that ships around the clock, with
  problems spread over all shifts and calm hours between them.
- **A database of its own.** Those days are in `sortdesk_live`. The benchmark days, and every number
  published from them, stay as they are, and the demo goes back by changing two lines of `render.yaml`.

## Considered

- **Making data as time passes.** Real streaming, but it needs a worker that never sleeps, and the free
  plans sleep.
- **Reloading the database every week with new dates.** Somebody, or a job with the owner's password,
  has to do it, and the demo is wrong on the day it fails.
- **Mixing the new days into the benchmark data.** It would change the published results.

## Consequences

- The days repeat every two weeks. At the restart, Wednesday 07:00, yesterday's figures come from the
  recorded days before the stretch.
- A plan can be confirmed only within 15 minutes of the moment it was made for. Older moments are history.
- A confirmed move changes who stands where, not what happens next: the days are recorded.
