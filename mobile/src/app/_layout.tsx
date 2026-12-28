import { DarkTheme, DefaultTheme, Stack, ThemeProvider, usePathname, useRouter } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useRef } from 'react';
import { useColorScheme } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { TermsGate } from '@/components/TermsGate';
import { SessionProvider, useSession } from '@/lib/session';
import { useColors } from '@/lib/theme';
import { api, itemHref } from '@/lib/api';
import { rememberView } from '@/lib/lastView';
import { clearTapped, useTapped } from '@/lib/push';

SplashScreen.preventAutoHideAsync();

export default function RootLayout() {
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SessionProvider>
        <Root />
      </SessionProvider>
    </GestureHandlerRootView>
  );
}

function Root() {
  const { ready, signedIn } = useSession();
  const scheme = useColorScheme();
  const c = useColors();
  useEffect(() => {
    if (ready) SplashScreen.hideAsync();
  }, [ready]);
  if (!ready) return null;

  const base = scheme === 'dark' ? DarkTheme : DefaultTheme;
  const theme = { ...base, colors: { ...base.colors, primary: c.accent, background: c.bg, card: c.surface, text: c.text, border: c.border } };
  return (
    <ThemeProvider value={theme}>
      <StatusBar style="auto" />
      {signedIn && <RememberView />}
      {signedIn && <OpenTapped />}
      {signedIn && <TermsGate />}
      <Stack screenOptions={{ headerTintColor: c.accent, headerTitleStyle: { color: c.text }, contentStyle: { backgroundColor: c.bg }, headerBackButtonDisplayMode: 'minimal' }}>
        <Stack.Protected guard={signedIn}>
          <Stack.Screen name="index" options={{ headerShown: false }} />
          <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
          <Stack.Screen name="board/[org]/[key]/index" options={{ title: '' }} />
          <Stack.Screen name="board/[org]/[key]/timeline" options={{ title: 'Timeline' }} />
          <Stack.Screen name="item/[org]/[ref]" options={{ title: '' }} />
          <Stack.Screen name="new-item" options={{ presentation: 'modal', title: 'New issue' }} />
          <Stack.Screen name="new-project" options={{ presentation: 'modal', title: 'New project' }} />
          <Stack.Screen name="link-item" options={{ presentation: 'modal', title: 'Link to another item' }} />
        </Stack.Protected>
        <Stack.Protected guard={!signedIn}>
          <Stack.Screen name="sign-in" options={{ headerShown: false }} />
        </Stack.Protected>
      </Stack>
    </ThemeProvider>
  );
}

/** Remembers the view on screen, for the next launch. */
function RememberView() {
  const path = usePathname();
  useEffect(() => rememberView(path), [path]);
  return null;
}

/** A tapped push notification opens its item and marks it read. */
function OpenTapped() {
  const tapped = useTapped();
  const launching = usePathname() === '/'; // the index route is still opening the first view, which would land on top of the item
  const router = useRouter();
  const { refreshMe } = useSession();
  const handled = useRef<string | null>(null);
  useEffect(() => {
    if (!tapped || launching || handled.current === tapped.key) return;
    handled.current = tapped.key;
    clearTapped();
    if (tapped.notificationId) api('POST', '/api/inbox/read', { ids: [Number(tapped.notificationId)] }).then(refreshMe, () => {});
    router.push(tapped.ref ? (itemHref(tapped.ref) as never) : ('/inbox' as never));
  }, [tapped, launching, router, refreshMe]);
  return null;
}
