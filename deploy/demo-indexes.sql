-- Indexes for kpi.parcel_progress in the demo database, for a copy made before dbt built
-- them (dbt/models/parcel_progress.sql). A column that already has an index is skipped,
-- so this is safe to run again.
do $$
declare
    col text;
begin
    foreach col in array array['promised_trip_id', 'arrived_at', 'unloaded_at', 'inducted_at', 'departed_at'] loop
        if not exists (
            select 1
            from pg_index i
            join pg_attribute a on a.attrelid = i.indrelid and a.attnum = i.indkey[0]
            where i.indrelid = 'kpi.parcel_progress'::regclass and i.indnatts = 1 and a.attname = col
        ) then
            execute format('create index on kpi.parcel_progress (%I)', col);
        end if;
    end loop;
end
$$;

analyze kpi.parcel_progress;
