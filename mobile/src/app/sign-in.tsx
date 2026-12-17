import { useState } from 'react';
import { KeyboardAvoidingView, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Logo } from '@/components/Logo';
import { Button, ErrorNote } from '@/components/ui';
import { SignInCancelled } from '@/lib/auth';
import { DEFAULT_SERVER, useSession } from '@/lib/session';
import { useColors } from '@/lib/theme';

export default function SignIn() {
  const { signIn } = useSession();
  const c = useColors();
  // Always mustered.dev unless the person chooses another server here, even if they used one before.
  const [server, setServer] = useState('');
  const [custom, setCustom] = useState(false);
  const target = custom && server.trim() ? server : DEFAULT_SERVER;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const go = async () => {
    setBusy(true);
    setError(null);
    try {
      await signIn(target);
    } catch (e) {
      if (!(e instanceof SignInCancelled)) setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
      <KeyboardAvoidingView behavior="padding" style={styles.wrap}>
        <View style={{ alignItems: 'center', gap: 14 }}>
          <Logo size={72} />
          <Text style={{ color: c.text, fontSize: 32, fontWeight: '800', letterSpacing: -0.5 }}>Mustered</Text>
          <Text style={{ color: c.muted, fontSize: 16, textAlign: 'center', lineHeight: 22 }}>
            The task tracker where people and AI agents work together.
          </Text>
        </View>

        <View style={{ gap: 12, alignSelf: 'stretch' }}>
          {custom && (
            <TextInput
              autoFocus
              value={server}
              onChangeText={setServer}
              placeholder="https://mustered.example.com"
              placeholderTextColor={c.muted}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
              style={[styles.input, { backgroundColor: c.surface, borderColor: c.border, color: c.text }]}
            />
          )}
          <Button title="Sign in with Google" kind="primary" onPress={go} busy={busy} disabled={custom && !server.trim()} />
          <Text style={{ color: c.muted, fontSize: 13, textAlign: 'center' }}>
            {custom && !server.trim() ? 'Enter your server’s address' : `Signing in to ${target.trim().replace(/^https?:\/\//, '').replace(/\/+$/, '')}`}
          </Text>
          <ErrorNote error={error} />
          <Pressable onPress={() => { setCustom(!custom); setServer(''); }} hitSlop={10} style={{ alignSelf: 'center' }}>
            <Text style={{ color: c.accent, fontSize: 14 }}>{custom ? `Use ${DEFAULT_SERVER.replace('https://', '')}` : 'Use another server'}</Text>
          </Pressable>
          <Text style={{ color: c.muted, fontSize: 12, textAlign: 'center', lineHeight: 17 }}>
            You’ll sign in on the web and allow the app. It gets its own key, which you can revoke any time in Settings → Personal API keys.
          </Text>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1, justifyContent: 'space-around', alignItems: 'center', paddingHorizontal: 28 },
  input: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 14, paddingVertical: 12, fontSize: 16 },
});
