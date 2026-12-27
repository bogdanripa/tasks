import { useEffect, useState, type RefObject } from 'react';
import { Keyboard, TextInput, type ScrollViewInstance } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

/**
 * Keeps the field being typed in above the keyboard: returns the space to add at the end of a scroll view's content,
 * and with `scroll` and its current offset `y`, scrolls the field and the buttons under it into view.
 *
 * Not automaticallyAdjustKeyboardInsets: Android ignores it, and on iOS it resets the scroll position when the keyboard
 * opens or closes, which leaves the top of the page under the header.
 */
export function useKeyboardRoom(scroll?: RefObject<ScrollViewInstance | null>, y?: RefObject<number>) {
  const insets = useSafeAreaInsets();
  const [height, setHeight] = useState(0);
  useEffect(() => {
    let timers: ReturnType<typeof setTimeout>[] = [];
    const show = Keyboard.addListener('keyboardDidShow', (e) => {
      setHeight(e.endCoordinates.height);
      timers.forEach(clearTimeout);
      const reveal = () =>
        TextInput.State.currentlyFocusedInput()?.measureInWindow((_x, top, _w, h) => {
          const hidden = top + h + BELOW - e.endCoordinates.screenY;
          if (hidden > 1) scroll?.current?.scrollTo({ y: (y?.current ?? 0) + hidden, animated: true });
        });
      // Once the extra space is laid out, and again in case Android's own scroll to the field came in between.
      timers = [setTimeout(reveal, 100), setTimeout(reveal, 600)];
    });
    const hide = Keyboard.addListener('keyboardDidHide', () => setHeight(0));
    return () => {
      timers.forEach(clearTimeout);
      show.remove();
      hide.remove();
    };
  }, [scroll, y]);
  return height ? height + insets.bottom : 0;
}

/** Room for the buttons under a field. */
const BELOW = 64;
