import { Alert, Text } from 'react-native';
import { Card, FieldRow, SectionHead } from '@/components/ui';
import { useFetch } from '@/lib/hooks';
import { unblock } from '@/lib/moderation';
import { useColors } from '@/lib/theme';

/** The people you've blocked. Only there once you've blocked someone. */
export function Blocked() {
  const c = useColors();
  const { data, reload } = useFetch<{ id: string; name: string }[]>('/api/me/blocks');
  if (!data?.length) return null;
  const ask = (id: string, name: string) =>
    Alert.alert(`Unblock ${name}?`, 'You’ll get notifications from them again and see their comments.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Unblock', onPress: () => unblock(id, name).then(reload) },
    ]);
  return (
    <>
      <SectionHead title="Blocked people" />
      <Card>
        {data.map((b, i) => <FieldRow key={b.id} label={b.name} value="Unblock" onPress={() => ask(b.id, b.name)} last={i === data.length - 1} />)}
      </Card>
      <Text style={{ color: c.muted, fontSize: 13, marginTop: 8, lineHeight: 18 }}>
        You get no notifications or emails from them, and they can’t add you to organizations.
      </Text>
    </>
  );
}
