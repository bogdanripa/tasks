import { useState } from 'react';
import { api } from '../api';
import { toast } from '../toast';
import { ErrorNote, Modal } from '../ui';

export type ReportTarget = { kind: 'item'; ref: string } | { kind: 'comment'; commentId: string };

const REASONS = [
  ['spam', 'Spam or a scam'],
  ['harassment', 'Harassment or bullying'],
  ['hate', 'Hate speech'],
  ['sexual', 'Sexual content'],
  ['violence', 'Violence or threats'],
  ['illegal', 'Something illegal'],
  ['ai', 'Harmful or offensive AI output'],
  ['other', 'Something else'],
] as const;

/** Reports go to the people who run Mustered, not to the organization's admins. */
export function ReportModal({ target, what, author, onClose }: { target: ReportTarget; what: string; author: { id: string; name: string }; onClose: () => void }) {
  const [person, setPerson] = useState(false);
  const [reason, setReason] = useState('');
  const [details, setDetails] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Modal title="Report" onClose={onClose}>
      <form
        className="stack"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          try {
            await api('POST', '/api/reports', { ...(person ? { kind: 'person', accountId: author.id } : target), reason, details }, { toast: 'Report sent' });
            onClose();
          } catch (err) {
            setError((err as Error).message);
            setBusy(false);
          }
        }}
      >
        <label>
          What are you reporting?
          <select value={person ? 'person' : 'content'} onChange={(e) => setPerson(e.target.value === 'person')}>
            <option value="content">This {what}</option>
            <option value="person">{author.name}</option>
          </select>
        </label>
        <label>
          What’s wrong?
          <select required value={reason} onChange={(e) => setReason(e.target.value)}>
            <option value="" disabled>Choose a reason</option>
            {REASONS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        <label>
          <span>Details <span className="muted">(optional)</span></span>
          <textarea rows={3} maxLength={2000} value={details} onChange={(e) => setDetails(e.target.value)} />
        </label>
        <p className="muted small">This goes to the people who run Mustered{person ? '.' : ','}{!person && ' with a copy of the content.'} {author.name} isn’t told.</p>
        <ErrorNote error={error} />
        <button className="primary" disabled={busy || !reason}>Send report</button>
      </form>
    </Modal>
  );
}

export async function blockPerson(id: string, name: string) {
  if (!confirm(`Block ${name}? You won’t get notifications or emails from them, their comments are folded, and they can’t add you to organizations. They aren’t told.`)) return false;
  await api('PUT', `/api/me/blocks/${id}`, undefined, { toast: false });
  toast(`${name} is blocked. Unblock them in Settings.`);
  return true;
}
