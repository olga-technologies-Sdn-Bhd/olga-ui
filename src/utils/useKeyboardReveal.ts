import { useCallback, useEffect, useRef } from 'react';
import { Keyboard, Platform, TextInput } from 'react-native';

type Scrollable = { scrollTo: (o: { y: number; animated?: boolean }) => void } | null;

// Keeps the field being typed in above the keyboard: when the keyboard opens
// (or the focus moves while it's open), the scroll view moves just enough to
// show the focused input with a little room below it. Android draws
// edge-to-edge, so the window doesn't resize for the keyboard on its own.
export function useKeyboardReveal<T extends Scrollable>(gap = 56) {
  const scrollRef = useRef<T>(null);
  const y = useRef(0);
  const keyboardTop = useRef<number | null>(null);

  const reveal = useCallback(() => {
    const top = keyboardTop.current;
    const input = TextInput.State.currentlyFocusedInput?.() as unknown as
      | { measureInWindow?: (cb: (x: number, iy: number, w: number, h: number) => void) => void }
      | null;
    if (top === null || !input?.measureInWindow) return;
    input.measureInWindow((_x, iy, _w, h) => {
      const overlap = iy + h + gap - top;
      if (overlap > 0) scrollRef.current?.scrollTo({ y: y.current + overlap, animated: true });
    });
  }, [gap]);

  useEffect(() => {
    const show = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow', (e) => {
      keyboardTop.current = e.endCoordinates.screenY;
      // Let the keyboard-avoiding view settle first.
      setTimeout(reveal, Platform.OS === 'ios' ? 300 : 120);
    });
    const hide = Keyboard.addListener('keyboardDidHide', () => {
      keyboardTop.current = null;
    });
    return () => {
      show.remove();
      hide.remove();
    };
  }, [reveal]);

  const onScroll = useCallback((e: { nativeEvent: { contentOffset: { y: number } } }) => {
    y.current = e.nativeEvent.contentOffset.y;
  }, []);

  // For a field focused while the keyboard is already up.
  const onFocusField = useCallback(() => setTimeout(reveal, 80), [reveal]);

  return { scrollRef, onScroll, onFocusField };
}
