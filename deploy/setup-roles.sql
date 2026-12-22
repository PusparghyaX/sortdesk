-- The app's two roles on the demo database, as in db/init/02_roles.sql but with real
-- passwords (the database is on the internet) and no eval role (the answer key is not copied).
-- Run by deploy/load-demo-db.sh with -v agent_pw=... -v outbox_pw=...
-- On the demo the outbox_writer may also delete: the app removes confirmed messages after
-- SORTDESK_OUTBOX_KEEP_MINUTES so that one visitor's moves do not stay on the floor for the next.

select format('create role %I login password %L', 'agent_ro', :'agent_pw')
where not exists (select from pg_roles where rolname = 'agent_ro') \gexec
select format('create role %I login password %L', 'outbox_writer', :'outbox_pw')
where not exists (select from pg_roles where rolname = 'outbox_writer') \gexec
alter role agent_ro password :'agent_pw';
alter role outbox_writer password :'outbox_pw';

do $$ begin
  execute format('alter database %I set timezone to %L', current_database(), 'Asia/Bangkok');
  execute format('revoke temporary on database %I from public', current_database());
end $$;

grant usage on schema kpi to agent_ro;
grant select on all tables in schema kpi to agent_ro;

grant usage on schema app to outbox_writer;
grant select, insert, delete on app.outbox to outbox_writer;
grant update (sent_at) on app.outbox to outbox_writer;

alter role agent_ro set statement_timeout = '5s';
alter role agent_ro set default_transaction_read_only = on;
-- The app's queries are short: compiling them (jit) takes longer than running them. The disk is an SSD,
-- so an index lookup costs about as much as a sequential read.
alter role agent_ro set jit = off;
alter role agent_ro set random_page_cost = 1.1;
alter role outbox_writer set statement_timeout = '5s';
