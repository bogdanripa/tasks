import { useRouter } from 'expo-router';
import { useEffect } from 'react';
import { launchPath } from '@/lib/lastView';

/**
 * Opens the view the person had open last, or the inbox. Not <Redirect>: that waits for this screen to get focus,
 * which never comes right after signing in, so the app stayed blank.
 */
export default function Index() {
  const router = useRouter();
  useEffect(() => {
    const [first, ...rest] = launchPath();
    router.replace(first as never);
    for (const path of rest) router.push(path as never);
  }, [router]);
  return null;
}
