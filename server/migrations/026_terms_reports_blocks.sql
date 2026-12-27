-- What the app stores ask of apps where people share content: accepted terms, reporting, and blocking.
alter table accounts add column terms_accepted_at timestamptz, add column terms_version text;

-- account_id doesn't want to hear from blocked_id: no notifications from them, and their comments are folded.
create table user_blocks (
  account_id uuid not null references accounts(id) on delete cascade,
  blocked_id uuid not null references accounts(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (account_id, blocked_id),
  check (account_id <> blocked_id)
);

-- Reports go to whoever runs this server. The excerpt is a copy, so a report still says what it was about
-- after the content is edited or deleted.
create table reports (
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid references accounts(id) on delete set null,
  kind text not null check (kind in ('item', 'comment', 'person')),
  reason text not null,
  details text not null default '',
  org_id uuid references orgs(id) on delete set null,
  item_id uuid references items(id) on delete set null,
  comment_id uuid references comments(id) on delete set null,
  reported_id uuid references accounts(id) on delete set null,
  excerpt text not null default '',
  created_at timestamptz not null default now(),
  handled_at timestamptz
);
create index on reports (created_at) where handled_at is null;
create index on reports (reporter_id, created_at);
