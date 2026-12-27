import { useState } from 'react';
import { Alert } from 'react-native';
import { Button } from '@/components/ui';
import { api, get } from '@/lib/api';
import { useSession } from '@/lib/session';

type Plan = { deletes: { name: string }[]; handsOver: { name: string; to: string }[] };

/** Deletes the account on the server, after saying exactly what goes with it. */
export function DeleteAccount() {
  const { signOut } = useSession();
  const [busy, setBusy] = useState(false);

  const run = async () => {
    setBusy(true);
    try {
      await api('DELETE', '/api/me', { confirm: 'DELETE' });
      await signOut();
      Alert.alert('Your account is deleted');
    } catch (e) {
      Alert.alert('Couldn’t delete your account', (e as Error).message);
      setBusy(false);
    }
  };
  const ask = async () => {
    setBusy(true);
    try {
      const plan = await get<Plan>('/api/me/deletion');
      const lines = [
        'This can’t be undone. Your profile, sign-in, keys and notifications are removed now.',
        ...(plan.deletes.length ? [`Deleted with everything in them, because nobody else is there: ${plan.deletes.map((o) => o.name).join(', ')}.`] : []),
        ...plan.handsOver.map((o) => `${o.to} becomes the owner of ${o.name}.`),
        'What you wrote in organizations you share stays there, signed “Deleted user”.',
      ];
      Alert.alert('Delete your account?', lines.join('\n\n'), [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Delete account', style: 'destructive', onPress: run },
      ]);
    } catch (e) {
      Alert.alert('Couldn’t check your account', (e as Error).message);
    }
    setBusy(false);
  };
  return <Button title="Delete account" kind="danger" onPress={ask} busy={busy} />;
}
