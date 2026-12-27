import * as WebBrowser from 'expo-web-browser';
import { useState } from 'react';
import { Modal, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Logo } from '@/components/Logo';
import { Button, ErrorNote } from '@/components/ui';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { useColors } from '@/lib/theme';

/**
 * Covers the app until the person accepts the terms of use: once after their first sign-in, and again when the
 * terms change. Servers from before the terms existed don't send termsAccepted, so they never show it.
 */
export function TermsGate() {
  const { me, server, refreshMe, signOut } = useSession();
  const c = useColors();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const accept = async () => {
    setBusy(true);
    setError(null);
    try {
      await api('POST', '/api/me/terms');
      await refreshMe();
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy(false);
  };

  return (
    <Modal visible={me?.termsAccepted === false} animationType="fade" onRequestClose={() => {}}>
      <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
        <ScrollView contentContainerStyle={{ flexGrow: 1, padding: 28, justifyContent: 'center', gap: 20 }}>
          <Logo size={56} />
          <Text accessibilityRole="header" style={{ color: c.text, fontSize: 26, fontWeight: '800' }}>Before you start</Text>
          <Text style={{ color: c.text, fontSize: 16, lineHeight: 23 }}>
            Mustered is shared with other people, so everyone agrees to the same rules: no harassment, hate, sexual or violent content, spam or
            anything illegal. We remove content that breaks them and close the accounts behind it.
          </Text>
          <Text style={{ color: c.text, fontSize: 16, lineHeight: 23 }}>You can report or block anyone from the ••• menu on their issues and comments.</Text>
          <View style={{ flexDirection: 'row', gap: 20 }}>
            <Text accessibilityRole="link" onPress={() => WebBrowser.openBrowserAsync(`${server}/terms/`)} style={{ color: c.accent, fontSize: 16 }}>Terms of use</Text>
            <Text accessibilityRole="link" onPress={() => WebBrowser.openBrowserAsync(`${server}/privacy/`)} style={{ color: c.accent, fontSize: 16 }}>Privacy policy</Text>
          </View>
          <ErrorNote error={error} />
          <View style={{ gap: 8 }}>
            <Button title="I agree to the terms" kind="primary" onPress={accept} busy={busy} />
            <Button title="Sign out" kind="ghost" onPress={signOut} disabled={busy} />
          </View>
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}
