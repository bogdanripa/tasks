import { useState } from 'react';
import { api } from '../api';
import { useSession } from '../App';
import { Avatar, Modal, Time, useFetch } from '../ui';
import { AgentKeyReveal } from './Agent';
import { FormModal } from './Org';

export default function Settings() {
  const { me } = useSession();
  const keys = useFetch<any[]>('/api/me/keys');
  const [newKey, setNewKey] = useState<string | null>(null);
  return (
    <div className="page narrow">
      <div className="profile">
        <Avatar name={me.name} url={me.avatarUrl} size={48} />
        <div>
          <h1>{me.name}</h1>
          <span className="muted">{me.email}</span>
        </div>
      </div>
      {me.kind === 'human' && <EmailSection />}
      <AlertsSection />
      <section>
        <div className="section-head">
          <h2>Personal API keys</h2>
          <button
            className="small"
            onClick={async () => {
              const k = await api('POST', '/api/me/keys', { name: `key ${(keys.data?.length ?? 0) + 1}` });
              setNewKey(k.key);
              keys.reload();
            }}
          >
            New key
          </button>
        </div>
        <p className="muted small">Use the MCP as yourself, e.g. from Claude Code. Agents get their own keys on the organization page.</p>
        <ul className="rows">
          {keys.data?.map((k) => (
            <li key={k.id}>
              <code>{k.prefix}…</code>
              <span>{k.name}</span>
              <span className="muted small">{k.lastUsedAt ? <>used <Time iso={k.lastUsedAt} /></> : 'never used'}</span>
              <button
                className="ghost small danger"
                onClick={async () => {
                  if (!confirm(`Revoke ${k.name}?`)) return;
                  await api('DELETE', `/api/keys/${k.id}`);
                  keys.reload();
                }}
              >
                Revoke
              </button>
            </li>
          ))}
        </ul>
      </section>
      <BlockedSection />
      {me.kind === 'human' && <DeleteAccountSection />}
      {newKey && (
        <Modal title="New API key" onClose={() => setNewKey(null)}>
          <AgentKeyReveal apiKey={newKey} />
        </Modal>
      )}
    </div>
  );
}

/** Only there once you've blocked someone. */
function BlockedSection() {
  const blocks = useFetch<{ id: string; name: string }[]>('/api/me/blocks');
  if (!blocks.data?.length) return null;
  return (
    <section>
      <h2>Blocked people</h2>
      <p className="muted small">You get no notifications or emails from them, their comments are folded, and they can’t add you to organizations.</p>
      <ul className="rows">
        {blocks.data.map((b) => (
          <li key={b.id}>
            <Avatar name={b.name} size={20} />
            <span className="grow">{b.name}</span>
            <button
              className="ghost small"
              onClick={async () => {
                await api('DELETE', `/api/me/blocks/${b.id}`, undefined, { toast: `${b.name} is unblocked` });
                blocks.reload();
              }}
            >
              Unblock
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

type DeletionPlan = { deletes: { name: string }[]; handsOver: { name: string; to: string }[] };

function DeleteAccountSection() {
  const [plan, setPlan] = useState<DeletionPlan | null>(null);
  return (
    <section className="danger-zone">
      <div>
        <h2>Delete account</h2>
        <p className="muted small">
          Removes your profile, sign-in, keys and notifications for good. What you wrote in organizations you share stays there, signed “Deleted user”.
        </p>
      </div>
      <button className="danger" onClick={async () => setPlan(await api('GET', '/api/me/deletion'))}>Delete…</button>
      {plan && (
        <FormModal
          title="Delete your account?"
          fields={[{ name: 'confirm', label: 'Type "DELETE" to confirm', placeholder: 'DELETE' }]}
          submitLabel="Delete permanently"
          danger
          note={[
            'This cannot be undone.',
            ...(plan.deletes.length ? [`Deleted with everything in them, because nobody else is there: ${plan.deletes.map((o) => o.name).join(', ')}.`] : []),
            ...plan.handsOver.map((o) => `${o.to} becomes the owner of ${o.name}.`),
          ].join(' ')}
          onClose={() => setPlan(null)}
          onSubmit={async (v) => {
            await api('DELETE', '/api/me', { confirm: v.confirm });
            window.location.href = '/';
          }}
        />
      )}
    </section>
  );
}

/** Telegram alerts for what needs you: stalled work the watchdog gave up on, and things agents hand you. */
function AlertsSection() {
  const { data, reload } = useFetch<{ telegram: { chatId: string } | null }>('/api/me/alerts');
  const [botToken, setBotToken] = useState('');
  const [chatId, setChatId] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <section>
      <h2>Alerts</h2>
      <p className="muted small">
        Get a Telegram message when something needs you: an agent asks you something or hands you a task, or the watchdog finds work
        stuck and can’t restart it. Everything else stays in your inbox.
      </p>
      {data?.telegram ? (
        <div className="row-gap" style={{ alignItems: 'center' }}>
          <span>Sending to Telegram chat <code>{data.telegram.chatId}</code>.</span>
          <button
            className="ghost small danger"
            onClick={async () => {
              await api('PUT', '/api/me/alerts/telegram', { telegram: null }, { toast: 'Alerts off' });
              reload();
            }}
          >
            Turn off
          </button>
        </div>
      ) : (
        <form
          className="stack"
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            setError(null);
            try {
              await api('PUT', '/api/me/alerts/telegram', { telegram: { botToken, chatId } }, { toast: 'Test message sent; alerts on' });
              setBotToken('');
              reload();
            } catch (err) {
              setError((err as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          <div className="branch-fields">
            <label>
              Bot token <span className="muted small">(from @BotFather; stored encrypted)</span>
              <input type="password" value={botToken} onChange={(e) => setBotToken(e.target.value)} placeholder="123456:ABC…" required />
            </label>
            <label>
              Chat id <span className="muted small">(message your bot, then read it from getUpdates)</span>
              <input value={chatId} onChange={(e) => setChatId(e.target.value)} placeholder="e.g. 123456789" required />
            </label>
          </div>
          {error && <p className="error-text small">{error}</p>}
          <div><button className="primary" disabled={busy}>{busy ? 'Sending a test…' : 'Send a test and turn on'}</button></div>
        </form>
      )}
    </section>
  );
}

/** The daily assigned-items summary: on/off and the time zone its 07:00 is measured in. */
function EmailSection() {
  const { refreshMe } = useSession();
  const { data, reload } = useFetch<{
    timezone: string | null;
    topics: {
      assignedSummary: boolean;
      projectDigest?: { enabled: boolean; projects: { id: string; orgSlug: string; key: string; name: string; enabled: boolean }[] };
    };
  }>('/api/me/email');
  const [tz, setTz] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const zones: string[] = (Intl as any).supportedValuesOf?.('timeZone') ?? [];
  const shown = tz ?? data?.timezone ?? '';
  const save = async (body: { timezone?: string; assignedSummary?: boolean; projectDigest?: boolean }) => {
    setError(null);
    try {
      await api('PUT', '/api/me/email', body, { toast: 'Saved' });
      setTz(null);
      reload();
      refreshMe();
    } catch (err) {
      setError((err as Error).message);
    }
  };
  const digest = data?.topics.projectDigest;
  const saveProject = async (id: string, enabled: boolean) => {
    setError(null);
    try {
      await api('PUT', `/api/me/email/projects/${id}`, { enabled }, { toast: 'Saved' });
      reload();
    } catch (err) {
      setError((err as Error).message);
    }
  };
  return (
    <section>
      <h2>Email</h2>
      <label className="check-row">
        <input
          type="checkbox"
          checked={data?.topics.assignedSummary ?? false}
          disabled={!data}
          onChange={(e) => save({ assignedSummary: e.target.checked })}
        />
        <span>Daily summary of my open assigned items</span>
      </label>
      <p className="muted small">Sent at 07:00 in your time zone, only when you have open items. Every email also has an unsubscribe link.</p>
      {digest && (
        <>
          <label className="check-row">
            <input
              type="checkbox"
              checked={digest.enabled}
              onChange={(e) => save({ projectDigest: e.target.checked })}
            />
            <span>Daily project changes (06:00)</span>
          </label>
          {digest.projects.map((p) => (
            <label key={p.id} className="check-row check-row-indent">
              <input
                type="checkbox"
                checked={digest.enabled && p.enabled}
                disabled={!digest.enabled}
                onChange={(e) => saveProject(p.id, e.target.checked)}
              />
              <span>{p.name} <span className="muted small">({p.orgSlug}/{p.key})</span></span>
            </label>
          ))}
          <p className="muted small">
            Sent at 06:00 in the time zone below, only when something changed, for projects in organizations you own or administer. Turning the master switch on subscribes you to all of them.
          </p>
        </>
      )}
      <form
        className="row-gap"
        style={{ alignItems: 'end' }}
        onSubmit={(e) => {
          e.preventDefault();
          if (shown) save({ timezone: shown });
        }}
      >
        <label>
          Time zone
          <input list="tz-list" value={shown} onChange={(e) => setTz(e.target.value)} placeholder="e.g. Europe/Bucharest" />
          <datalist id="tz-list">{zones.map((z) => <option key={z} value={z} />)}</datalist>
        </label>
        <button className="small" disabled={!shown || shown === data?.timezone}>Save</button>
      </form>
      {error && <p className="error-text small">{error}</p>}
    </section>
  );
}
