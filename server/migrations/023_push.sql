-- Push notifications to people's phones (the Mustered iOS app, through Expo's push service).
create table push_devices (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references accounts(id) on delete cascade,
  token text not null unique,
  platform text not null default 'ios',
  name text,
  scope text not null default 'all' check (scope in ('all', 'needs_me')),
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);
create index on push_devices (account_id);

-- When a person's notification should reach their phones (after the same quiet period as other deliveries), and when it did.
alter table notifications add column push_at timestamptz, add column pushed_at timestamptz;
create index on notifications (push_at) where pushed_at is null and push_at is not null;
