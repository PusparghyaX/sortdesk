-- TODO(Narinthon): PLACEHOLDER KPI SQL, just enough for the end-of-shift summary.
-- How many people the plan wanted in each role, with the same shift end as staff_on_shift.
select
    role,
    planned_heads,
    (shift_date + case shift when 'day' then interval '15 hours' when 'evening' then interval '23 hours' else interval '31 hours' end)
        at time zone 'Asia/Bangkok' as until_ts
from ops.labor_plan
