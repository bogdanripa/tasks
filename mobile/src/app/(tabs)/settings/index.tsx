import Constants from 'expo-constants';
import * as WebBrowser from 'expo-web-browser';
import { useCallback, useEffect, useState } from 'react';
import { Alert, Linking, ScrollView, Switch, Text, View } from 'react-native';
import { Avatar, Button, Card, FieldRow, SectionHead, Segmented } from '@/components/ui';
import { Blocked } from '@/components/Blocked';
import { DeleteAccount } from '@/components/DeleteAccount';
import { CLIENT_NAME } from '@/lib/auth';
import { disablePush, enablePush, pushState, pushUnavailable, setPushScope, type PushScope } from '@/lib/push';
import { useSession } from '@/lib/session';
import { useColors } from '@/lib/theme';

export default function Settings() {
  const c = useColors();
  const { me, server, signOut } = useSession();
  return (
    <ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={{ padding: 16, paddingBottom: 48 }}>
      <View style={{ alignItems: 'center', gap: 8, paddingVertical: 12 }}>
        <Avatar name={me?.name} kind={me?.kind} size={72} />
        <Text style={{ color: c.text, fontSize: 22, fontWeight: '700' }}>{me?.name}</Text>
        {me?.email && <Text style={{ color: c.muted }}>{me.email}</Text>}
      </View>

      <SectionHead title="Organizations" />
      <Card>
        {me?.orgs.length ? (
          me.orgs.map((o, i) => <FieldRow key={o.id} label={o.name} value={o.role} last={i === me.orgs.length - 1} />)
        ) : (
          <FieldRow label="None" value="Create one in Projects" last />
        )}
      </Card>

      <Notifications />
      <Blocked />

      <SectionHead title="On the web" />
      <Card>
        <FieldRow external label="Server" value={server.replace(/^https?:\/\//, '')} onPress={() => WebBrowser.openBrowserAsync(`${server}/app/`)} />
        <FieldRow external label="Settings" value="Keys, alerts, email" onPress={() => WebBrowser.openBrowserAsync(`${server}/app/settings`)} />
        <FieldRow external label="Privacy" value="Privacy policy" onPress={() => WebBrowser.openBrowserAsync('https://mustered.dev/privacy/')} />
        <FieldRow external label="Terms" value="Terms of use" onPress={() => WebBrowser.openBrowserAsync('https://mustered.dev/terms/')} last />
      </Card>
      <Text style={{ color: c.muted, fontSize: 13, marginTop: 8, lineHeight: 18 }}>
        Organization and project settings, agents, connectors and schedules are managed on the web.
      </Text>

      <Button
        title="Sign out"
        kind="danger"
        style={{ marginTop: 28 }}
        onPress={() =>
          Alert.alert('Sign out?', `This phone stops getting notifications and the app forgets its key. To revoke the key too, delete “${CLIENT_NAME}” in Settings → Personal API keys on the web.`, [
            { text: 'Cancel', style: 'cancel' },
            { text: 'Sign out', style: 'destructive', onPress: signOut },
          ])
        }
      />
      <DeleteAccount />
      <Text style={{ color: c.muted, fontSize: 12, textAlign: 'center', marginTop: 16 }}>Mustered {Constants.expoConfig?.version}</Text>
    </ScrollView>
  );
}

function Notifications() {
  const c = useColors();
  const [state, setState] = useState<{ on: boolean; scope: PushScope; denied: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const unavailable = pushUnavailable();
  const load = useCallback(() => pushState().then(setState, () => setState({ on: false, scope: 'all', denied: false })), []);
  useEffect(() => {
    load();
  }, [load]);

  const run = async (f: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await f();
    } catch (e) {
      Alert.alert('Couldn’t change notifications', (e as Error).message);
    } finally {
      setBusy(false);
      load();
    }
  };
  const toggle = (on: boolean) =>
    run(async () => {
      if (!on) return disablePush();
      if (!(await enablePush(state?.scope ?? 'all')))
        Alert.alert('Notifications are off for Mustered', 'Turn them on in the Settings app to get notified here.', [
          { text: 'Not now', style: 'cancel' },
          { text: 'Open Settings', onPress: () => Linking.openSettings() },
        ]);
    });

  return (
    <>
      <SectionHead title="Notifications" />
      <Card>
        <FieldRow label="Push" last={!state?.on}>
          <Switch
            value={!!state?.on}
            disabled={!!unavailable || busy || !state}
            onValueChange={toggle}
            trackColor={{ true: c.accent }}
            accessibilityLabel="Push notifications"
          />
        </FieldRow>
        {state?.on && (
          <View style={{ padding: 12, gap: 8 }}>
            <Segmented<PushScope>
              value={state.scope}
              options={[
                { value: 'all', label: 'Everything' },
                { value: 'needs_me', label: 'Only what needs me' },
              ]}
              onChange={(scope) => run(() => setPushScope(scope))}
            />
          </View>
        )}
      </Card>
      <Text style={{ color: c.muted, fontSize: 13, marginTop: 8, lineHeight: 18 }}>
        {unavailable ??
          (state?.denied
            ? 'Notifications are turned off for Mustered in the Settings app.'
            : state?.scope === 'needs_me' && state.on
              ? 'Hand-offs from agents, reviews and stalled work. Everything else waits in your inbox.'
              : 'What lands in your inbox, a couple of minutes after people stop editing. Agents’ hand-offs come right away.')}
      </Text>
    </>
  );
}
