export type Priority = 'urgent' | 'high' | 'medium' | 'low';
export const PRIORITIES: Priority[] = ['urgent', 'high', 'medium', 'low'];
export const PRIORITY_LABEL: Record<Priority, string> = { urgent: 'Urgent', high: 'High', medium: 'Medium', low: 'Low' };

// Due dates are plain YYYY-MM-DD days, with "today" being this phone's. All arithmetic is on local dates.
const pad = (n: number) => String(n).padStart(2, '0');
export const toDay = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export function fromDay(day: string) {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y, m - 1, d);
}
export function dayFromNow(n: number) {
  const d = new Date();
  return toDay(new Date(d.getFullYear(), d.getMonth(), d.getDate() + n));
}
/** Rounded, as a day is 23 or 25 hours when the clocks change. */
const daysUntil = (day: string) => Math.round((fromDay(day).getTime() - fromDay(toDay(new Date())).getTime()) / 86400_000);

/** "Dec 31", with the year when it isn't this one. */
export function formatDay(day: string) {
  const d = fromDay(day);
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', ...(d.getFullYear() !== new Date().getFullYear() && { year: 'numeric' }) });
}

export function dueLabel(day: string) {
  const n = daysUntil(day);
  return n === 0 ? 'Today' : n === 1 ? 'Tomorrow' : n === -1 ? 'Yesterday' : formatDay(day);
}

export function dueTone(day: string, done?: boolean): 'danger' | 'warn' | undefined {
  if (done) return undefined;
  const n = daysUntil(day);
  return n < 0 ? 'danger' : n <= 1 ? 'warn' : undefined;
}
