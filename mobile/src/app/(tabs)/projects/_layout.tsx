import { Stack } from 'expo-router';
import { tabHeader, useColors } from '@/lib/theme';

export default function Layout() {
  const c = useColors();
  return (
    <Stack screenOptions={tabHeader(c)}>
      <Stack.Screen name="index" options={{ title: 'Projects' }} />
    </Stack>
  );
}
