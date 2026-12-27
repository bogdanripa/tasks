import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../api';
import { useSession } from '../App';
import { Avatar, CopyField, EditableMarkdown, ErrorNote, KindBadge, Modal, SkillChip, SkillsEditor, Tabs, timeAgo, useFetch, useTab } from '../ui';
import { AgentKeyReveal } from './Agent';
import { FormModal, NotConnected } from './Org';
import { ProvidersSection } from './Providers';
import { GithubSection } from './Github';
import { ConnectorsSection } from './Connectors';

const ORG_TABS = ['general', 'guidelines', 'people', 'agents', 'ai', 'connectors', 'github'] as const;

export default function OrgSettings() {
  const { org } = useParams();
  const { me, refreshMe } = useSession();
  const { data, error, reload } = useFetch<any>(`/api/orgs/${org}`);
  const navigate = useNavigate();
  const [modal, setModal] = useState<'invite' | 'agent' | 'delete' | null>(null);
  const [newAgent, setNewAgent] = useState<any>(null);
  const [resent, setResent] = useState<InviteResult | null>(null);
  const [tab, setTab] = useTab(ORG_TABS);

  if (error) return <div className="page"><ErrorNote error={error} /></div>;
  if (!data) return <div className="page muted">Loading…</div>;
  const { org: o } = data;
  if (o.role === 'member') return <div className="page"><ErrorNote error="Only admins can change organization settings." /></div>;
  const humans = data.members.filter((m: any) => m.kind === 'human');
  const agents = data.members.filter((m: any) => m.kind === 'agent');
  const canRemove = (m: any) => m.id !== me.id && (m.role === 'member' || o.role === 'owner');
  const remove = async (m: any) => {
    if (!confirm(`Remove ${m.name} from ${o.name}? Their open items here will be unassigned.`)) return;
    try {
      await api('DELETE', `/api/orgs/${org}/members/${m.id}`);
      reload();
    } catch (e) {
      alert((e as Error).message);
    }
  };
  const setMember = async (m: any, patch: Record<string, unknown>) => {
    await api('PATCH', `/api/orgs/${org}/members/${m.id}`, patch);
    reload();
  };
  const skillsFor = (m: any) => <SkillsEditor value={m.skills} suggestions={data.skills} onSave={(skills) => setMember(m, { skills })} />;
  const update = async (patch: Record<string, string>) => {
    await api('PATCH', `/api/orgs/${org}`, patch);
    await Promise.all([reload(), refreshMe()]);
  };

  return (
    <div className="page narrow settings">
      <h1>Settings</h1>
      <Tabs tabs={ORG_TABS} labels={{ general: 'General', guidelines: 'Guidelines', people: 'People', agents: 'Agents', ai: 'AI providers', connectors: 'Connectors', github: 'GitHub' }} current={tab} onSelect={setTab} />

      {tab === 'general' && (
      <section>
        <h2>General</h2>
        <NameField label="Organization name" value={o.name} onSave={(name) => update({ name })} />
        <p className="muted small">Slug: <code>{o.slug}</code> (used in links and item references; can’t be changed)</p>
      </section>
      )}

      {tab === 'guidelines' && (
      <section>
        <p className="muted small">
          How to work in this organization, for people and agents. Sent to agents with every run in any project here; project guidelines
          take precedence.
        </p>
        <EditableMarkdown
          value={o.guidelines}
          placeholder="Add organization-wide guidelines…"
          editPlaceholder="e.g. Never touch production data on Fridays. Ask in a comment before spending money."
          onSave={(guidelines) => update({ guidelines })}
        />
      </section>
      )}

      {tab === 'people' && (
      <section>
        <div className="section-head">
          <h2>People</h2>
          <button className="small" onClick={() => setModal('invite')}>Invite</button>
        </div>
        <ul className="people">
          {humans.map((m: any) => (
            <li key={m.id}>
              <Avatar name={m.name} url={m.avatarUrl} />
              <span>{m.name}</span>
              <span className="muted small">{m.email}</span>
              {skillsFor(m)}
              {o.role === 'owner' && m.id !== me.id ? (
                <select className="role-select" value={m.role} onChange={(e) => setMember(m, { role: e.target.value }).catch((err) => alert(err.message))}>
                  <option value="member">member</option>
                  <option value="admin">admin</option>
                  <option value="owner">owner</option>
                </select>
              ) : (
                <span className="role">{m.role}</span>
              )}
              {canRemove(m) && <button className="ghost small danger" onClick={() => remove(m)}>Remove</button>}
            </li>
          ))}
          {data.invites.map((i: any) => (
            <li key={i.email} className="pending">
              <Avatar />
              <span>{i.email}</span>
              <span className="muted small">invited {timeAgo(i.sentAt ?? i.createdAt)}</span>
              <span className="role">{i.role}</span>
              <button
                className="ghost small"
                title="Email a new link (the old one stops working)"
                onClick={async () => {
                  setResent(await api('POST', `/api/orgs/${org}/invites/${encodeURIComponent(i.email)}/resend`, undefined, { toast: 'Sent again' }));
                  reload();
                }}
              >
                Resend
              </button>
              <button
                className="ghost small danger"
                onClick={async () => {
                  await api('DELETE', `/api/orgs/${org}/invites/${encodeURIComponent(i.email)}`);
                  reload();
                }}
              >
                Cancel
              </button>
            </li>
          ))}
        </ul>
      </section>
      )}

      {tab === 'agents' && (
      <section>
        <p className="muted small">
          Skills route work: an unassigned item that needs a skill (or sits in a column with a default skill) goes to the least busy member
          who has it.
        </p>
        <div className="section-head">
          <h2>Agents</h2>
          <button className="small" onClick={() => setModal('agent')}>New agent</button>
        </div>
        {(!data.agentReady || agents.some((m: any) => STARTER.includes(m.name) && !m.connected)) && (
          <StarterTeam org={org!} onDone={reload} missing={STARTER.filter((n) => !agents.some((m: any) => m.name === n))} />
        )}
        {agents.length === 0 && <p className="muted">No agents yet. Each agent gets its own identity and works through a Claude routine, a webhook or the MCP.</p>}
        <ul className="people">
          {agents.map((m: any) => (
            <li key={m.id} className="agent-row">
              <Avatar name={m.name} kind="agent" />
              <Link to={`/agents/${m.id}`}>{m.name}</Link>
              <span className="agent-skills">
                {m.skills.length ? m.skills.map((sk: string) => <SkillChip key={sk} skill={sk} />) : <span className="muted small">no skills</span>}
              </span>
              <span className="agent-end">
                {m.connected ? (
                  <span className="muted small">{m.delivery === 'builtin' ? 'runs in Mustered' : m.delivery === 'routine' ? 'Claude routine' : m.delivery === 'webhook' ? 'webhook' : 'MCP'}</span>
                ) : (
                  <NotConnected agent={m} admin />
                )}
                <Link to={`/agents/${m.id}`} className="small">edit</Link>
              </span>
            </li>
          ))}
        </ul>
      </section>
      )}

      {tab === 'ai' && (
        <section>
          <ProvidersSection org={org!} />
        </section>
      )}

      {tab === 'connectors' && (
        <section>
          <ConnectorsSection base={`/api/orgs/${org}`} level="org" />
        </section>
      )}

      {tab === 'github' && (
        <section>
          <GithubSection org={org!} />
        </section>
      )}

      {tab === 'general' && o.role === 'owner' && (
        <section className="danger-zone">
          <div>
            <h2>Delete organization</h2>
            <p className="muted small">Permanently removes every project, item, comment, history entry and agent in {o.name}. Links from other organizations’ items to these items are removed too.</p>
          </div>
          <button className="danger" onClick={() => setModal('delete')}>Delete…</button>
        </section>
      )}

      {modal === 'invite' && <InviteModal org={org!} orgName={o.name} onClose={() => setModal(null)} onDone={reload} />}
      {resent && (
        <Modal title={`Invite sent again to ${resent.email}`} onClose={() => setResent(null)}>
          <div className="stack">
            <p className="muted small">The earlier link no longer works. {resent.emailed ? 'This one was emailed, and you can share it yourself too:' : 'This server doesn’t send email, so send them this link yourself:'}</p>
            <CopyField value={resent.link!} />
          </div>
        </Modal>
      )}
      {modal === 'agent' && (
        <FormModal
          title="New agent"
          fields={[{ name: 'name', label: 'Name', placeholder: 'Ops' }]}
          note="Next, open the agent to choose how it gets work: a Claude routine, a webhook or the MCP."
          onClose={() => setModal(null)}
          onSubmit={async (v) => {
            setNewAgent(await api('POST', `/api/orgs/${org}/agents`, { name: v.name }));
            reload();
          }}
        />
      )}
      {newAgent && (
        <Modal title={`${newAgent.agent.name} is ready`} onClose={() => setNewAgent(null)}>
          <AgentKeyReveal apiKey={newAgent.key.key} />
          <div className="actions" style={{ marginTop: 12 }}>
            <button className="primary" onClick={() => navigate(`/agents/${newAgent.agent.id}`)}>Set up {newAgent.agent.name}</button>
          </div>
        </Modal>
      )}
      {modal === 'delete' && (
        <FormModal
          title={`Delete ${o.name}?`}
          fields={[{ name: 'confirm', label: `Type "${o.slug}" to confirm`, placeholder: o.slug }]}
          submitLabel="Delete permanently"
          danger
          note="This cannot be undone. The organization's agents stop working immediately."
          onClose={() => setModal(null)}
          onSubmit={async (v) => {
            await api('DELETE', `/api/orgs/${org}`, { confirm: v.confirm });
            await refreshMe();
            navigate('/');
          }}
        />
      )}
    </div>
  );
}

/** A labelled text input that saves on Enter or the Save button, only when changed. */
export function NameField({ label, value, onSave, allowEmpty }: { label: string; value: string; onSave: (v: string) => Promise<unknown>; allowEmpty?: boolean }) {
  const [draft, setDraft] = useState(value);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const dirty = draft.trim() !== value && (allowEmpty || draft.trim() !== '');
  return (
    <form
      className="stack"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!dirty) return;
        try {
          await onSave(draft.trim());
          setError(null);
          setSaved(true);
          setTimeout(() => setSaved(false), 1500);
        } catch (err) {
          setError((err as Error).message);
        }
      }}
    >
      <label>
        {label}
        <div className="inline-form" style={{ marginTop: 0 }}>
          <input value={draft} onChange={(e) => setDraft(e.target.value)} />
          <button className="primary" disabled={!dirty}>{saved ? 'Saved' : 'Save'}</button>
        </div>
      </label>
      <ErrorNote error={error} />
    </form>
  );
}

/** For an org without the product → build → QA team: add PM, Lead, Dev and QA, optionally run by Mustered. */
const STARTER = ['PM', 'Lead', 'Dev', 'QA'];

function StarterTeam({ org, onDone, missing }: { org: string; onDone: () => void; missing: string[] }) {
  const providers = useFetch<any[]>(`/api/orgs/${org}/ai-providers`).data ?? [];
  const [providerId, setProviderId] = useState('');
  const [model, setModel] = useState('');
  const models = useFetch<string[]>(providerId ? `/api/orgs/${org}/ai-providers/${providerId}/models` : null).data ?? [];
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <form
      className="starter-team stack"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        try {
          await api('POST', `/api/orgs/${org}/starter-team`, { runtime: providerId ? { providerId, model } : null });
          onDone();
        } catch (err) {
          setError((err as Error).message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <div>
        <b>{missing.length ? 'Add the starter team' : 'Run the starter team in Mustered'}</b>
        <p className="muted small">
          {missing.length
            ? <>PM (product), Lead (architecture, review), Dev (frontend, backend, db) and QA (qa), with their roles. New projects then come set up for them: Todo goes to the PM, Review to the Lead, and the guidelines describe the flow. </>
            : <>Connect PM, Lead, Dev and QA in one go. </>}
          Step limits are set per role (QA 120, Dev 100, PM and Lead 60).
        </p>
      </div>
      <div className="branch-fields">
        <label>
          Run them in Mustered with
          <select value={providerId} onChange={(e) => setProviderId(e.target.value)}>
            {missing.length > 0 && <option value="">Don’t run them yet (connect each later)</option>}
            {!missing.length && <option value="">Choose a provider…</option>}
            {providers.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
          </select>
        </label>
        {providerId && (
          <label>
            Model <span className="muted small">(needs tools; vision for QA screenshots)</span>
            <input list="starter-models" value={model} onChange={(e) => setModel(e.target.value)} placeholder="e.g. gpt-5.6-luna" required />
            <datalist id="starter-models">{models.map((m) => <option key={m} value={m} />)}</datalist>
          </label>
        )}
      </div>
      <ErrorNote error={error} />
      <div>
        <button className="primary" disabled={busy || (!missing.length && !providerId)}>
          {busy ? 'Working…' : missing.length ? `Add ${missing.join(', ')}` : 'Connect the team'}
        </button>
      </div>
    </form>
  );
}

type InviteResult = { email: string; status: 'invited' | 'added' | 'member'; role: string; link?: string; emailed?: boolean };

/** Invite one or more people by email, then show what happened to each, with links to share. */
function InviteModal({ org, orgName, onClose, onDone }: { org: string; orgName: string; onClose: () => void; onDone: () => void }) {
  const [text, setText] = useState('');
  const [role, setRole] = useState<'member' | 'admin'>('member');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [results, setResults] = useState<InviteResult[] | null>(null);
  const emails = [...new Set(text.split(/[\s,;]+/).map((e) => e.trim()).filter(Boolean))];

  if (results) {
    const unsent = results.some((r) => r.status === 'invited' && !r.emailed);
    return (
      <Modal title="Invites" onClose={onClose}>
        <div className="stack">
          <ul className="invite-results">
            {results.map((r) => (
              <li key={r.email}>
                <span>
                  <b>{r.email}</b>{' '}
                  <span className="muted small">
                    {r.status === 'invited' ? (r.emailed ? 'invited by email' : 'invited') : r.status === 'added' ? 'had an account, so they’re in now' : 'is already a member'}
                  </span>
                </span>
                {r.link && <CopyField value={r.link} />}
              </li>
            ))}
          </ul>
          <p className="muted small">
            {unsent
              ? 'This server doesn’t send email, so send each person their link. '
              : 'You can also share a link yourself. '}
            They sign in with Google as the invited address and land in {orgName}.
          </p>
          <button className="primary" onClick={onClose}>Done</button>
        </div>
      </Modal>
    );
  }
  return (
    <Modal title={`Invite people to ${orgName}`} onClose={onClose}>
      <form
        className="stack"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError(null);
          try {
            const r = await api<{ results: InviteResult[] }>('POST', `/api/orgs/${org}/invites`, { emails, role }, { toast: false });
            setResults(r.results);
            onDone();
          } catch (err) {
            setError((err as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        <label>
          <span>Google account emails</span>
          <textarea
            autoFocus
            rows={3}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="ana@example.com, ben@example.com"
          />
        </label>
        <label>
          <span>Role</span>
          <select value={role} onChange={(e) => setRole(e.target.value as 'member' | 'admin')}>
            <option value="member">Member: works on the boards</option>
            <option value="admin">Admin: also manages people, agents and settings</option>
          </select>
        </label>
        <p className="muted small">Each person gets an email with a link to join. People who already use Mustered are added right away.</p>
        <ErrorNote error={error} />
        <button className="primary" disabled={busy || !emails.length}>
          {busy ? 'Inviting…' : emails.length > 1 ? `Invite ${emails.length} people` : 'Invite'}
        </button>
      </form>
    </Modal>
  );
}
