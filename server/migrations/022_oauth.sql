-- OAuth for MCP clients (e.g. Claude's connectors): clients register themselves, a signed-in person approves,
-- and the client gets a personal API key named after it (revocable in Settings like any other key).
create table oauth_clients (
  id text primary key,
  name text not null,
  redirect_uris text[] not null,
  created_at timestamptz not null default now()
);
create table oauth_codes (
  code_hash text primary key,
  client_id text not null references oauth_clients(id) on delete cascade,
  account_id uuid not null references accounts(id) on delete cascade,
  redirect_uri text not null,
  code_challenge text not null,
  expires_at timestamptz not null,
  used_at timestamptz
);
