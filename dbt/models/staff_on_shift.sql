-- TODO(Narinthon): PLACEHOLDER KPI SQL, just enough for the move suggestions to run.
-- One row per person per shift they turned up for, with when they were there.
with turned_up as (
    select
        s.role,
        a.minutes_worked,
        (a.shift_date + case a.shift when 'day' then time '07:00' when 'evening' then time '15:00' else time '23:00' end)
            at time zone 'Asia/Bangkok' as shift_start
    from ops.attendance a
    join ref.staff s using (staff_id)
    where a.status <> 'absent'
)

select
    role,
    -- a late arrival worked fewer than the shift's 480 minutes; the data has no early leavers,
    -- which this would misread as arriving late
    shift_start + make_interval(mins => 480 - minutes_worked) as from_ts,
    shift_start + interval '8 hours' as until_ts
from turned_up
