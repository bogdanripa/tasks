import { router } from 'expo-router';
import { Pressable, Text, View } from 'react-native';
import { itemHref } from '@/lib/api';
import { describeEvent, timeAgo } from '@/lib/format';
import { useColors } from '@/lib/theme';
import type { Event } from '@/lib/types';
import { Avatar } from './ui';

export function EventRow({ e, showItem, compact }: { e: Event; showItem: boolean; compact?: boolean }) {
  const c = useColors();
  const text = describeEvent(e, showItem);
  // The title on its own line only when the sentence doesn't already quote it.
  const titleLine = showItem && e.itemTitle && !text.includes(e.itemTitle) ? e.itemTitle : null;
  return (
    <Pressable
      disabled={!showItem || !e.itemRef}
      accessibilityRole={showItem && e.itemRef ? 'link' : 'text'}
      onPress={() => e.itemRef && router.push(itemHref(e.itemRef))}
      style={({ pressed }) => ({ flexDirection: 'row', gap: 10, paddingVertical: compact ? 6 : 10, opacity: pressed ? 0.6 : 1 })}
    >
      <Avatar name={e.actorName} kind={e.actorKind} size={compact ? 22 : 28} />
      <View style={{ flex: 1 }}>
        <Text style={{ color: c.text, fontSize: compact ? 14 : 15, lineHeight: compact ? 19 : 21 }} numberOfLines={4}>
          <Text style={{ fontWeight: '600' }}>{e.actorName}</Text>
          {' '}{text}
          <Text style={{ color: c.muted }}> · {timeAgo(e.createdAt)}</Text>
        </Text>
        {titleLine && <Text style={{ color: c.muted, fontSize: 13 }} numberOfLines={1}>{titleLine}</Text>}
      </View>
    </Pressable>
  );
}

