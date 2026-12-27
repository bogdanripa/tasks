import { useRouter } from 'expo-router';
import { useEffect } from 'react';

/** Opens the inbox. Not <Redirect>: that waits for this screen to get focus, which never comes right after signing in, so the app stayed blank. */
export default function Index() {
  const router = useRouter();
  useEffect(() => router.replace('/inbox'), [router]);
  return null;
}
