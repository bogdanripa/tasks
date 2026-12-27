import { Alert } from 'react-native';
import type { useOptionSheet } from '@/components/OptionSheet';
import { api } from './api';

type Sheet = ReturnType<typeof useOptionSheet>;
type Author = { id: string; name: string };
type Content = { label: string; body: { kind: 'item'; ref: string } | { kind: 'comment'; commentId: string } };

const REASONS = [
  { value: 'spam', label: 'Spam or a scam' },
  { value: 'harassment', label: 'Harassment or bullying' },
  { value: 'hate', label: 'Hate speech' },
  { value: 'sexual', label: 'Sexual content' },
  { value: 'violence', label: 'Violence or threats' },
  { value: 'illegal', label: 'Something illegal' },
  { value: 'ai', label: 'Harmful or offensive AI output' },
  { value: 'other', label: 'Something else' },
];

async function report(sheet: Sheet, title: string, body: Record<string, string>) {
  const reason = await sheet.open({
    title,
    message: 'Reports go to the people who run Mustered, not to your organization’s admins. The author isn’t told.',
    options: REASONS,
  });
  if (!reason) return;
  let details: string | undefined;
  if (reason === 'other') {
    details = await sheet.open({ title, custom: { placeholder: 'What’s wrong with it?' }, options: [{ value: '', label: 'Send without details' }] });
    if (details === undefined) return;
  }
  try {
    await api('POST', '/api/reports', { ...body, reason, ...(details ? { details } : {}) });
    Alert.alert('Report sent', 'Thanks. We’ll look at it.');
  } catch (e) {
    Alert.alert('Couldn’t send the report', (e as Error).message);
  }
}

function block(author: Author, onDone: () => void) {
  Alert.alert(`Block ${author.name}?`, 'You won’t get notifications or emails from them, their comments are folded, and they can’t add you to organizations. They aren’t told.', [
    { text: 'Cancel', style: 'cancel' },
    {
      text: 'Block',
      style: 'destructive',
      onPress: async () => {
        try {
          await api('PUT', `/api/me/blocks/${author.id}`);
          onDone();
        } catch (e) {
          Alert.alert(`Couldn’t block ${author.name}`, (e as Error).message);
        }
      },
    },
  ]);
}

export async function unblock(id: string, name: string) {
  try {
    await api('DELETE', `/api/me/blocks/${id}`);
  } catch (e) {
    Alert.alert(`Couldn’t unblock ${name}`, (e as Error).message);
  }
}

/** What someone can do about another person's content, as options for a sheet. */
export const moderationOptions = (content: Content, author: Author, blocked?: boolean) => [
  { value: 'report', label: `Report ${content.label}` },
  { value: 'report-person', label: `Report ${author.name}` },
  blocked ? { value: 'unblock', label: `Unblock ${author.name}` } : { value: 'block', label: `Block ${author.name}`, destructive: true },
];

/** Carries out a choice made from moderationOptions(); anything else is ignored. */
export async function moderate(choice: string | undefined, sheet: Sheet, content: Content, author: Author, onDone: () => void) {
  if (choice === 'report') await report(sheet, `Report ${content.label}`, content.body);
  if (choice === 'report-person') await report(sheet, `Report ${author.name}`, { kind: 'person', accountId: author.id });
  if (choice === 'block') block(author, onDone);
  if (choice === 'unblock') {
    await unblock(author.id, author.name);
    onDone();
  }
}
