import type { Item } from './api';

export type Priority = 'urgent' | 'high' | 'medium' | 'low';
export const PRIORITIES: Priority[] = ['urgent', 'high', 'medium', 'low'];
export const PRIORITY_LABEL: Record<Priority, string> = { urgent: 'Urgent', high: 'High', medium: 'Medium', low: 'Low' };
const MARK: Record<Priority, string> = { urgent: '‼', high: '↑', medium: '=', low: '↓' };

/** Most urgent first; items without a priority last. */
export const priorityRank = (p?: string | null) => (p ? PRIORITIES.indexOf(p as Priority) : PRIORITIES.length);

/** Days from today (in this browser's time zone) to a YYYY-MM-DD date. */
function daysUntil(day: string) {
  const [y, m, d] = day.split('-').map(Number);
  const now = new Date();
  return Math.round((Date.UTC(y, m - 1, d) - Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())) / 86400_000);
}

/** "Dec 31", with the year when it isn't this one. */
export function formatDay(day: string) {
  const [y, m, d] = day.split('-').map(Number);
  const date = new Date(y, m - 1, d);
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', ...(y !== new Date().getFullYear() && { year: 'numeric' }) });
}

export function PriorityChip({ priority }: { priority?: Priority | null }) {
  if (!priority) return null;
  return <span className={`pill priority ${priority}`} title={`${PRIORITY_LABEL[priority]} priority`}>{MARK[priority]} {PRIORITY_LABEL[priority]}</span>;
}

export function DueChip({ due, done }: { due?: string | null; done?: boolean }) {
  if (!due) return null;
  const n = daysUntil(due);
  const tone = done ? '' : n < 0 ? 'overdue' : n <= 1 ? 'soon' : '';
  const label = done || n < -1 || n > 1 ? formatDay(due) : n === 0 ? 'Today' : n === 1 ? 'Tomorrow' : 'Yesterday';
  return <span className={`pill due ${tone}`} title={`${tone === 'overdue' ? 'Overdue: was due' : 'Due'} ${formatDay(due)}`}>◷ {label}</span>;
}

export function PlanningChips({ item }: { item: Pick<Item, 'priority' | 'dueOn' | 'done'> }) {
  return <>{!item.done && <PriorityChip priority={item.priority} />}<DueChip due={item.dueOn} done={item.done} /></>;
}

export function PrioritySelect({ value, onChange }: { value: Priority | null; onChange: (v: Priority | null) => void }) {
  return (
    <select value={value ?? ''} onChange={(e) => onChange((e.target.value || null) as Priority | null)}>
      <option value="">None</option>
      {PRIORITIES.map((p) => <option key={p} value={p}>{PRIORITY_LABEL[p]}</option>)}
    </select>
  );
}
