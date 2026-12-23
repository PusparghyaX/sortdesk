-- Who may sign in, and who ordered what. Safe to run again, and on a database that is already in use:
-- it only adds. Without it the page works as before, with nobody signed in (app/sortdesk_app/accounts.py).
-- The agent's role gets nothing here, so the assistant cannot see who works at the hub.
create table if not exists app.account (
  account_id bigint generated always as identity primary key,
  username   text not null unique check (username ~ '^[a-z0-9._-]{2,40}$'),
  name       text not null check (length(name) between 1 and 60),
  role       text not null default 'lead' check (role in ('lead', 'manager')),
  password   text not null,            -- scrypt, with its own salt
  disabled   boolean not null default false,
  created_at timestamptz not null default now()
);
create table if not exists app.login (
  token_hash bytea primary key,        -- the cookie holds the token, this table only its hash
  account_id bigint not null references app.account on delete cascade,
  expires_at timestamptz not null
);
create table if not exists app.hub (
  only_row boolean primary key default true check (only_row),
  name     text not null check (length(name) <= 60)
);
-- the name as it was when the order was confirmed
alter table app.outbox add column if not exists ordered_by text;
-- the order itself, so that everyone at the hub sees what it should bring (app/sortdesk_app/outcome.py)
alter table app.outbox add column if not exists given jsonb;

-- what one shift writes to the next (app/sortdesk_app/notes.py). Made last: the app takes the accounts as there
-- once this table is.
create table if not exists app.handover_note (
  shift_end  timestamptz primary key,
  note       text not null check (length(note) <= 2000),
  written_by text not null,
  written_at timestamptz not null default clock_timestamp(),
  read_by    text,
  read_at    timestamptz
);

grant select, insert, update on app.handover_note to outbox_writer;
grant select, insert, update on app.account to outbox_writer;
grant select, insert, delete on app.login to outbox_writer;
grant select, insert, update on app.hub to outbox_writer;
