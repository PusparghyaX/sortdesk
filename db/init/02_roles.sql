-- agent_ro      SELECT on the kpi schema and nothing else, 5 s per statement.
-- outbox_writer adds approved messages to app.outbox; used only after the lead confirms.
-- eval_ro       reads everything, including the answer key in truth.
do $$ begin
  create role agent_ro login password 'agent_ro';
exception when duplicate_object then null; end $$;
do $$ begin
  create role outbox_writer login password 'outbox_writer';
exception when duplicate_object then null; end $$;
do $$ begin
  create role eval_ro login password 'eval_ro';
exception when duplicate_object then null; end $$;

-- no scratch tables for the app roles
do $$ begin
  execute format('revoke temporary on database %I from public', current_database());
end $$;

grant usage on schema kpi to agent_ro;
grant select on all tables in schema kpi to agent_ro;
alter default privileges in schema kpi grant select on tables to agent_ro;

grant usage on schema app to outbox_writer;
grant select, insert on app.outbox to outbox_writer;
grant update (sent_at) on app.outbox to outbox_writer;  -- a message can be marked sent, never reworded

grant usage on schema ref, ops, mart, kpi, truth to eval_ro;
grant select on all tables in schema ref, ops, mart, kpi, truth to eval_ro;
alter default privileges in schema ref, ops, mart, kpi, truth grant select on tables to eval_ro;

alter role agent_ro set statement_timeout = '5s';
alter role agent_ro set default_transaction_read_only = on;
-- The app's queries are short: compiling them (jit) takes longer than running them. The disk is an SSD,
-- so an index lookup costs about as much as a sequential read.
alter role agent_ro set jit = off;
alter role agent_ro set random_page_cost = 1.1;
alter role outbox_writer set statement_timeout = '5s';
