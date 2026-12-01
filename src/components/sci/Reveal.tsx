import { createContext, useCallback, useContext, useEffect, useMemo, useRef } from 'react';
import { Animated, Easing, LayoutChangeEvent, StyleProp, useWindowDimensions, ViewStyle } from 'react-native';
import { useReduceMotion } from './useReduceMotion';

// Sections settle into place as they scroll into view: a short fade and a
// 16-point rise, once, with an ease that slows gently at the end. Nothing
// bounces, loops or moves again after it has arrived, and with "reduce
// motion" on everything is simply there.

type Entry = { y: number; show: (delay: number) => void; shown: boolean };
type Registry = { register: (id: number, entry: Entry) => () => void; check: () => void };

const RevealContext = createContext<Registry | null>(null);

// Wrap the scrolling content; pass the scroll position (0 at the top).
export function RevealProvider({ scrollY, children }: { scrollY: Animated.Value | null; children: React.ReactNode }) {
  const { height } = useWindowDimensions();
  const entries = useRef(new Map<number, Entry>()).current;
  const offset = useRef(0);

  const check = useCallback(() => {
    // Shown once its top is a little inside the bottom of the screen.
    const line = offset.current + height - 48;
    let order = 0;
    [...entries.values()]
      .filter((e) => !e.shown && e.y < line)
      .sort((a, b) => a.y - b.y)
      .forEach((e) => {
        e.shown = true;
        e.show(order++ * 70);
      });
  }, [entries, height]);

  useEffect(() => {
    if (!scrollY) return;
    const id = scrollY.addListener(({ value }) => {
      offset.current = value;
      check();
    });
    return () => scrollY.removeListener(id);
  }, [scrollY, check]);

  const registry = useMemo<Registry>(
    () => ({
      register: (id, entry) => {
        entries.set(id, entry);
        check();
        return () => entries.delete(id);
      },
      check,
    }),
    [entries, check]
  );

  return <RevealContext.Provider value={registry}>{children}</RevealContext.Provider>;
}

let nextId = 1;

// One section. Must be a direct child of the scrolling content, so its layout
// y is its position on the page.
export function Reveal({ children, style }: { children: React.ReactNode; style?: StyleProp<ViewStyle> }) {
  const registry = useContext(RevealContext);
  const reduceMotion = useReduceMotion();
  const progress = useRef(new Animated.Value(registry && !reduceMotion ? 0 : 1)).current;
  const id = useRef(nextId++).current;
  const unregister = useRef<(() => void) | null>(null);

  useEffect(() => () => unregister.current?.(), []);
  useEffect(() => {
    if (reduceMotion) progress.setValue(1);
  }, [reduceMotion, progress]);

  const entry = useRef<Entry | null>(null);
  const onLayout = (e: LayoutChangeEvent) => {
    if (!registry) return;
    // Content above may load later and push this down: keep the y current.
    if (entry.current) {
      entry.current.y = e.nativeEvent.layout.y;
      registry.check();
      return;
    }
    entry.current = {
      y: e.nativeEvent.layout.y,
      shown: false,
      show: (delay) =>
        Animated.timing(progress, {
          toValue: 1,
          duration: 520,
          delay,
          easing: Easing.bezier(0.22, 1, 0.36, 1),
          useNativeDriver: true,
        }).start(),
    };
    unregister.current = registry.register(id, entry.current);
  };

  return (
    <Animated.View
      onLayout={onLayout}
      style={[
        style,
        {
          opacity: progress,
          transform: [{ translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [16, 0] }) }],
        },
      ]}
    >
      {children}
    </Animated.View>
  );
}
