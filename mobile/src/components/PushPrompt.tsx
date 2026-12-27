import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { Button, Card } from '@/components/ui';
import { enablePush, pushState, pushUnavailable } from '@/lib/push';
import { storage } from '@/lib/storage';
import { useColors } from '@/lib/theme';

const DISMISSED = 'mustered.pushPrompt';

/** Asks once, in context, before the system's own permission dialog. "Not now" hides it for good; Settings has the switch. */
export function PushPrompt() {
  const c = useColors();
  const [show, setShow] = useState(false);
  useEffect(() => {
    if (pushUnavailable()) return;
    Promise.all([storage.get(DISMISSED), pushState()]).then(([dismissed, s]) => setShow(!dismissed && !s.on && !s.denied), () => {});
  }, []);
  if (!show) return null;
  const done = () => {
    setShow(false);
    storage.set(DISMISSED, '1');
  };
  return (
    <Card style={{ padding: 14, gap: 10 }}>
      <Text style={{ color: c.text, fontSize: 15, fontWeight: '600' }}>Get notified when work lands on you</Text>
      <Text style={{ color: c.muted, fontSize: 14, lineHeight: 19 }}>
        Agents hand you questions, reviews and stuck work. Turn on notifications to hear about them without opening the app.
      </Text>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Button title="Turn on" kind="primary" onPress={() => enablePush('all').finally(done)} style={{ flex: 1 }} />
        <Button title="Not now" kind="ghost" onPress={done} style={{ flex: 1 }} />
      </View>
    </Card>
  );
}
