-- Sign in with Apple in the iPhone app. apple_sub is Apple's id for the person; the refresh token is kept
-- (encrypted) only so deleting the account can revoke Mustered's access at Apple too.
alter table accounts add column apple_sub text unique, add column apple_refresh_token_enc text;
