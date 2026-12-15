-- TODO(Narinthon): PLACEHOLDER KPI SQL, just enough for the end-of-shift summary.
-- Every time the sorter was stopped or slow. The reason code stays out: it is the
-- simulator's label, not something a lead would see.
select start_ts, end_ts, state
from ops.sorter_state
where state in ('down', 'slow')
