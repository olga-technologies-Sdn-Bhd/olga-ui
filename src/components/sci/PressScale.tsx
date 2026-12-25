import { useRef } from 'react';
import { Animated, StyleProp, ViewStyle } from 'react-native';
import { Pressable, PressableProps } from '../Pressable';
import { useReduceMotion } from './useReduceMotion';

type Props = Omit<PressableProps, 'style'> & { style?: StyleProp<ViewStyle>; pressedStyle?: StyleProp<ViewStyle>; scaleTo?: number };

// A Pressable that sinks a touch under the finger and springs back, so a tap
// feels physical. Transform only, on the native driver; still with reduce
// motion on.
export function PressScale({ style, pressedStyle, scaleTo = 0.97, onPressIn, onPressOut, children, ...rest }: Props) {
  const reduceMotion = useReduceMotion();
  const scale = useRef(new Animated.Value(1)).current;
  const to = (v: number) => {
    if (reduceMotion) return;
    Animated.spring(scale, { toValue: v, useNativeDriver: true, speed: 40, bounciness: v === 1 ? 6 : 0 }).start();
  };
  return (
    <Pressable
      {...rest}
      onPressIn={(e) => {
        to(scaleTo);
        onPressIn?.(e);
      }}
      onPressOut={(e) => {
        to(1);
        onPressOut?.(e);
      }}
    >
      {(state) => (
        <Animated.View style={[style, state.pressed && pressedStyle, { transform: [{ scale }] }]}>
          {typeof children === 'function' ? children(state) : children}
        </Animated.View>
      )}
    </Pressable>
  );
}
