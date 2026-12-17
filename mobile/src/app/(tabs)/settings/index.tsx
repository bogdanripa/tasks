import Constants from 'expo-constants';
import * as WebBrowser from 'expo-web-browser';
import { Alert, ScrollView, Text, View } from 'react-native';
import { Avatar, Button, Card, FieldRow, SectionHead } from '@/components/ui';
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
          me.orgs.map((o, i) => <FieldRow key={o.id} label={o.role} value={o.name} last={i === me.orgs.length - 1} />)
        ) : (
          <FieldRow label="None" value="Create one on the web" last />
        )}
      </Card>

      <SectionHead title="On the web" />
      <Card>
        <FieldRow label="Server" value={server.replace(/^https?:\/\//, '')} onPress={() => WebBrowser.openBrowserAsync(`${server}/app/`)} />
        <FieldRow label="Settings" value="Keys, alerts, email" onPress={() => WebBrowser.openBrowserAsync(`${server}/app/settings`)} last />
      </Card>
      <Text style={{ color: c.muted, fontSize: 13, marginTop: 8, lineHeight: 18 }}>
        Organization and project settings, agents, connectors and schedules are managed on the web.
      </Text>

      <Button
        title="Sign out"
        kind="danger"
        style={{ marginTop: 28 }}
        onPress={() =>
          Alert.alert('Sign out?', 'The app forgets its key. To revoke the key too, delete “Mustered for iOS” in Settings → Personal API keys on the web.', [
            { text: 'Cancel', style: 'cancel' },
            { text: 'Sign out', style: 'destructive', onPress: signOut },
          ])
        }
      />
      <Text style={{ color: c.muted, fontSize: 12, textAlign: 'center', marginTop: 16 }}>Mustered {Constants.expoConfig?.version}</Text>
    </ScrollView>
  );
}
