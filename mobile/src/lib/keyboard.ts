import { useEffect, useState, type RefObject } from 'react';
import { Keyboard, Platform, TextInput, type ScrollViewInstance } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

/**
 * Keeps the field being typed in above the keyboard, in a vertical scroll view.
 *
 * iOS does it itself (automaticallyAdjustKeyboardInsets), but only turn it on once the screen has settled: a keyboard
 * still closing from the screen before resets the scroll position, and the page opens with its top under the header.
 * Android has no such setting: `room` is extra space for the end of the content, and the field is scrolled into view.
 */
export function useKeyboardRoom(scroll: RefObject<ScrollViewInstance | null>, y: RefObject<number>) {
  const insets = useSafeAreaInsets();
  const [adjust, setAdjust] = useState(false);
  const [height, setHeight] = useState(0);
  useEffect(() => {
    if (Platform.OS === 'ios') {
      const t = setTimeout(() => setAdjust(true), 800);
      return () => clearTimeout(t);
    }
    let t: ReturnType<typeof setTimeout>;
    const show = Keyboard.addListener('keyboardDidShow', (e) => {
      setHeight(e.endCoordinates.height);
      clearTimeout(t);
      // After the extra space is laid out.
      t = setTimeout(() => {
        TextInput.State.currentlyFocusedInput()?.measureInWindow((_x, top, _w, h) => {
          const hidden = top + h + BELOW - e.endCoordinates.screenY;
          if (hidden > 0) scroll.current?.scrollTo({ y: y.current + hidden, animated: true });
        });
      }, 100);
    });
    const hide = Keyboard.addListener('keyboardDidHide', () => setHeight(0));
    return () => {
      clearTimeout(t);
      show.remove();
      hide.remove();
    };
  }, [scroll, y]);
  return { adjust, room: height ? height + insets.bottom : 0 };
}

/** Room for the buttons under a field. */
const BELOW = 64;
