import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, get, type Me } from '../api';
import { ErrorNote } from '../ui';
import { Logo } from '../Logo';

type Invite =
  | { status: 'unknown' }
  | { status: 'pending' | 'accepted'; email: string; role: string; org: { name: string; slug: string }; inviter: string };

/**
 * Where an invite email's link lands, signed in or not. Joining happens at Google sign-in, for the invited
 * address, so this page's job is to get the person signed in with the right account and say what happened.
 */
export default function InvitePage({ me, refreshMe }: { me: Me | null; refreshMe: () => Promise<void> }) {
  const { token = '' } = useParams();
  const navigate = useNavigate();
  const [invite, setInvite] = useState<Invite | null>(null);
  const [cfg, setCfg] = useState<{ google: boolean; dev: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    get<Invite>(`/api/invites/${encodeURIComponent(token)}`).then(setInvite, (e) => setError((e as Error).message));
    get('/auth/config').then(setCfg);
  }, [token]);

  const member = !!(invite && invite.status !== 'unknown' && me?.orgs.some((o) => o.slug === invite.org.slug));
  useEffect(() => {
    if (member && invite && 'org' in invite) navigate(`/${invite.org.slug}`, { replace: true });
  }, [member, invite, navigate]);

  const signIn = (email?: string) => {
    const q = new URLSearchParams({ next: `/app/invite/${token}` });
    if (email) q.set('hint', email);
    window.location.href = `/auth/google?${q}`;
  };
  const devSignIn = async (email: string) => {
    try {
      await api('POST', '/auth/dev', { email }, { toast: false });
      await refreshMe();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const switchAccount = async (email: string) => {
    await api('POST', '/auth/logout', undefined, { toast: false });
    if (cfg?.google) signIn(email);
    else await devSignIn(email);
  };

  let body;
  if (!invite) body = error ? null : <p className="muted">Loading…</p>;
  else if (invite.status === 'unknown') {
    body = (
      <>
        <h2>This invite link doesn’t work anymore</h2>
        <p className="muted">It was canceled, or sent again with a new link. Ask the person who invited you to send it again.</p>
        {me ? <Link className="button" to="/">Go to Mustered</Link> : cfg?.google && <button onClick={() => signIn()}>Sign in with Google</button>}
      </>
    );
  } else if (member) body = <p className="muted">You’re in {invite.org.name}. Opening it…</p>;
  else {
    const mismatch = me && me.email?.toLowerCase() !== invite.email.toLowerCase();
    body = (
      <>
        <h2>{invite.inviter} invited you to {invite.org.name}</h2>
        <p className="muted">
          Mustered is a task tracker shared by people and AI agents. You’ll join {invite.org.name} as {invite.role === 'admin' ? 'an admin' : 'a member'}.
        </p>
        {mismatch ? (
          <>
            <p className="warn-note">
              This invite is for <b>{invite.email}</b>, but you’re signed in as <b>{me!.email}</b>. Sign in with the invited account, or ask
              {' '}{invite.inviter} to invite {me!.email} instead.
            </p>
            <button className="primary" onClick={() => switchAccount(invite.email)}>Switch to {invite.email}</button>
            <Link to="/" className="button ghost">Stay as {me!.email}</Link>
          </>
        ) : invite.status === 'accepted' ? (
          <>
            <p>This invite has been accepted. Sign in as <b>{invite.email}</b> to open {invite.org.name}.</p>
            {cfg?.google && <button className="primary google" onClick={() => signIn(invite.email)}>Sign in with Google</button>}
          </>
        ) : (
          <>
            <p>Sign in with the Google account for <b>{invite.email}</b> to join.</p>
            {cfg?.google && <button className="primary google" onClick={() => signIn(invite.email)}>Sign in with Google</button>}
            {cfg?.dev && <button onClick={() => devSignIn(invite.email)}>Continue as {invite.email} (dev login)</button>}
            {cfg && !cfg.google && !cfg.dev && <p className="error">Google sign-in is not configured on this server.</p>}
          </>
        )}
      </>
    );
  }

  return (
    <div className="login">
      <div className="login-card invite-card">
        <h1><Logo size={40} />Mustered</h1>
        {body}
        <ErrorNote error={error} />
        {!me && <p className="muted small">By signing in you agree to the <a href="/terms/">terms of use</a> and have read the <a href="/privacy/">privacy policy</a>.</p>}
      </div>
    </div>
  );
}
