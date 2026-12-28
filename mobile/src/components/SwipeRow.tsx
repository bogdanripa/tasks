import type { ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Swipeable from 'react-native-gesture-handler/ReanimatedSwipeable';
import { useColors } from '@/lib/theme';

export type SwipeAction = { name: string; label: string; tone?: 'ok' | 'accent'; onPress: () => void };

/** A list row that shows its actions when swiped left. Give the row itself swipeA11y(actions), so VoiceOver and TalkBack have them too. */
export function SwipeRow({ actions, children }: { actions: SwipeAction[]; children: ReactNode }) {
  const c = useColors();
  if (!actions.length) return <>{children}</>;
  return (
    <Swipeable
      friction={1.5}
      rightThreshold={40}
      overshootRight={false}
      renderRightActions={(_progress, _translation, row) => (
        <View style={{ flexDirection: 'row' }} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
          {actions.map((a) => (
            <Pressable
              key={a.name}
              onPress={() => {
                row.close();
                a.onPress();
              }}
              style={({ pressed }) => [styles.action, { opacity: pressed ? 0.7 : 1, backgroundColor: a.tone === 'ok' ? c.ok : a.tone === 'accent' ? c.brand : c.surface2 }]}
            >
              <Text style={{ color: a.tone === 'ok' ? c.bg : a.tone === 'accent' ? c.brandInk : c.text, fontSize: 14, fontWeight: '600' }}>{a.label}</Text>
            </Pressable>
          ))}
        </View>
      )}
    >
      {children}
    </Swipeable>
  );
}

export const swipeA11y = (actions: SwipeAction[]) => ({
  accessibilityActions: actions.map((a) => ({ name: a.name, label: a.label })),
  onAccessibilityAction: (e: { nativeEvent: { actionName: string } }) => actions.find((a) => a.name === e.nativeEvent.actionName)?.onPress(),
});

const styles = StyleSheet.create({
  action: { width: 84, alignItems: 'center', justifyContent: 'center' },
});
