import { useRef, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View, type GestureResponderEvent, type PressableProps } from 'react-native';
import Swipeable, { type SwipeableMethods } from 'react-native-gesture-handler/ReanimatedSwipeable';
import { useColors } from '@/lib/theme';

export type SwipeAction = { name: string; label: string; tone?: 'ok' | 'accent'; onPress: () => void };

type Props = Pick<PressableProps, 'style' | 'accessibilityLabel'> & { actions: SwipeAction[]; onPress: () => void; children: ReactNode };

/** A list row you can tap, and swipe left for its actions. VoiceOver and TalkBack offer the actions too. */
export function SwipeRow({ actions, onPress, children, ...props }: Props) {
  const c = useColors();
  const row = useRef<SwipeableMethods>(null);
  const open = useRef(false);
  // The swipe doesn't cancel the row's press, so letting go after one would open the row. Ignore that press.
  const touch = useRef<{ x: number; wasOpen: boolean; dragged: boolean } | null>(null);
  const dragging = () => {
    if (touch.current) touch.current.dragged = true;
  };
  const press = (e: GestureResponderEvent) => {
    const t = touch.current;
    touch.current = null;
    if (t?.dragged || (t && Math.abs((e.nativeEvent.pageX ?? t.x) - t.x) > 8)) return;
    if (t?.wasOpen) row.current?.close();
    else onPress();
  };

  const body = (
    <Pressable
      {...props}
      accessibilityRole="button"
      accessibilityActions={actions.map((a) => ({ name: a.name, label: a.label }))}
      onAccessibilityAction={(e) => actions.find((a) => a.name === e.nativeEvent.actionName)?.onPress()}
      onPressIn={(e) => (touch.current = { x: e.nativeEvent.pageX, wasOpen: open.current, dragged: false })}
      onPress={press}
    >
      {children}
    </Pressable>
  );
  if (!actions.length) return body;
  return (
    <Swipeable
      ref={row}
      friction={1.5}
      rightThreshold={40}
      overshootRight={false}
      onSwipeableOpenStartDrag={dragging}
      onSwipeableCloseStartDrag={dragging}
      onSwipeableWillOpen={() => (open.current = true)}
      onSwipeableWillClose={() => (open.current = false)}
      renderRightActions={(_progress, _translation, methods) => (
        <View style={{ flexDirection: 'row' }} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
          {actions.map((a) => (
            <Pressable
              key={a.name}
              onPress={() => {
                methods.close();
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
      {body}
    </Swipeable>
  );
}

const styles = StyleSheet.create({
  action: { width: 84, alignItems: 'center', justifyContent: 'center' },
});
