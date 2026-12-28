import * as AppleAuthentication from 'expo-apple-authentication';
import * as WebBrowser from 'expo-web-browser';
import { useEffect, useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, TextInput, useColorScheme, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Logo } from '@/components/Logo';
import { Button, ErrorNote } from '@/components/ui';
import { SignInCancelled } from '@/lib/auth';
import { clearLocal } from '@/lib/local';
import { DEFAULT_SERVER, useSession } from '@/lib/session';
import { radius, useColors } from '@/lib/theme';

export default function SignIn() {
  const { signIn } = useSession();
  useEffect(clearLocal, []); // nobody is signed in: drop the last person's drafts, stars and recent items
  const c = useColors();
  // Always mustered.dev unless the person chooses another server here, even if they used one before.
  const [server, setServer] = useState('');
  const [custom, setCustom] = useState(false);
  const target = custom && server.trim() ? server : DEFAULT_SERVER;
  const scheme = useColorScheme();
  const [key, setKey] = useState<string | null>(null); // null: not signing in with a key
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const go = async (method: Parameters<typeof signIn>[1] = 'google') => {
    setBusy(true);
    setError(null);
    try {
      await signIn(target, method);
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
          {key === null ? (
            <>
              <Button title="Sign in with Google" kind="primary" onPress={() => go()} busy={busy} disabled={custom && !server.trim()} />
              {Platform.OS === 'ios' && !(custom && !server.trim()) && (
                <AppleAuthentication.AppleAuthenticationButton
                  buttonType={AppleAuthentication.AppleAuthenticationButtonType.SIGN_IN}
                  buttonStyle={scheme === 'dark' ? AppleAuthentication.AppleAuthenticationButtonStyle.WHITE : AppleAuthentication.AppleAuthenticationButtonStyle.BLACK}
                  cornerRadius={radius}
                  style={{ height: 46, alignSelf: 'stretch' }}
                  onPress={() => { if (!busy) go('apple'); }}
                />
              )}
            </>
          ) : (
            <>
              <TextInput
                autoFocus
                value={key}
                onChangeText={setKey}
                placeholder="API key (tsk_…)"
                placeholderTextColor={c.muted}
                autoCapitalize="none"
                autoCorrect={false}
                secureTextEntry
                // Not a password, so iOS shouldn't offer to save it as one.
                textContentType="oneTimeCode"
                autoComplete="off"
                style={[styles.input, { backgroundColor: c.surface, borderColor: c.border, color: c.text }]}
              />
              <Button title="Sign in" kind="primary" onPress={() => go({ key })} busy={busy} disabled={!key.trim() || (custom && !server.trim())} />
            </>
          )}
          <Text style={{ color: c.muted, fontSize: 13, textAlign: 'center' }}>
            {custom && !server.trim() ? 'Enter your server’s address' : `Signing in to ${target.trim().replace(/^https?:\/\//, '').replace(/\/+$/, '')}`}
          </Text>
          <ErrorNote error={error} />
          <Pressable onPress={() => { setCustom(!custom); setServer(''); }} hitSlop={10} style={{ alignSelf: 'center' }}>
            <Text style={{ color: c.accent, fontSize: 14 }}>{custom ? `Use ${DEFAULT_SERVER.replace('https://', '')}` : 'Use another server'}</Text>
          </Pressable>
          <Pressable onPress={() => { setKey(key === null ? '' : null); setError(null); }} hitSlop={10} style={{ alignSelf: 'center' }}>
            <Text style={{ color: c.accent, fontSize: 14 }}>{key === null ? 'Use an API key' : Platform.OS === 'ios' ? 'Use Google or Apple' : 'Use Google'}</Text>
          </Pressable>
          <Text style={{ color: c.muted, fontSize: 12, textAlign: 'center', lineHeight: 17 }}>
            By signing in you agree to the{' '}
            <Text accessibilityRole="link" style={{ textDecorationLine: 'underline' }} onPress={() => WebBrowser.openBrowserAsync('https://mustered.dev/terms/')}>terms of use</Text>
            {' '}and have read the{' '}
            <Text accessibilityRole="link" style={{ textDecorationLine: 'underline' }} onPress={() => WebBrowser.openBrowserAsync('https://mustered.dev/privacy/')}>privacy policy</Text>.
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
