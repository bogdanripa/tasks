import { Stack } from 'expo-router';
import { useColors } from '@/lib/theme';

export default function Layout() {
  const c = useColors();
  return (
    <Stack screenOptions={{ headerLargeTitle: true, headerTintColor: c.accent, headerTitleStyle: { color: c.text }, headerLargeTitleStyle: { color: c.text }, headerShadowVisible: false, headerStyle: { backgroundColor: c.bg }, contentStyle: { backgroundColor: c.bg } }}>
      <Stack.Screen name="index" options={{ title: 'Projects' }} />
    </Stack>
  );
}
