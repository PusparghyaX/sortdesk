-- What the app's two roles may do in one demo database. Run by deploy/load-demo-db.sh after setup-roles.sql, and
-- alone by deploy/load-live-db.sh: the roles belong to the whole server, so a second database needs no new
-- passwords. On the demo the outbox_writer may also delete: the app removes confirmed messages after
-- SORTDESK_OUTBOX_KEEP_MINUTES so that one visitor's moves do not stay on the floor for the next.

do $$ begin
  execute format('alter database %I set timezone to %L', current_database(), 'Asia/Bangkok');
  execute format('revoke temporary on database %I from public', current_database());
end $$;

grant usage on schema kpi to agent_ro;
grant select on all tables in schema kpi to agent_ro;

grant usage on schema app to outbox_writer;
grant select, insert, delete on app.outbox to outbox_writer;
grant update (sent_at) on app.outbox to outbox_writer;

-- the accounts, in a database that has them (db/init/03_accounts.sql)
do $$ begin
  if to_regclass('app.handover_note') is not null then
    grant select, insert, update on app.account, app.hub, app.handover_note to outbox_writer;
    grant select, insert, delete on app.login to outbox_writer;
  end if;
end $$;
