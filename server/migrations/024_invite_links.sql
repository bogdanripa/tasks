-- Invitations get a link (sent by email, and shown to the admin to share), so the invitee lands on a page
-- that says who invited them where, and signs in with the invited Google account. Accepted invites are kept
-- (not deleted), so the link still says where it leads after the invitee has joined.
alter table invites
  add column token_hash text unique,
  add column sent_at timestamptz,
  add column accepted_at timestamptz;
