import { useEffect, useRef } from 'react';
import { Animated, Easing, View, type StyleProp, type ViewStyle } from 'react-native';
import { OlgaMark } from './OlgaMark';
import { useReduceMotion } from './sci/useReduceMotion';

type Props = {
  animating?: boolean;
  color: string;
  style?: StyleProp<ViewStyle>;
};

export function OlgaSpinner({ animating = true, color, style }: Props) {
  const reduceMotion = useReduceMotion();
  const progress = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    progress.setValue(0);
    if (!animating || reduceMotion) return;
    const spin = Animated.loop(
      Animated.timing(progress, {
        toValue: 1,
        duration: 1200,
        easing: Easing.linear,
        isInteraction: false,
        useNativeDriver: true,
      }),
    );
    spin.start();
    return () => spin.stop();
  }, [animating, progress, reduceMotion]);

  const rotate = progress.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] });

  return (
    <View
      accessible={animating}
      accessibilityRole="progressbar"
      accessibilityLabel="Loading"
      accessibilityState={{ busy: animating }}
      style={[{ alignItems: 'center', justifyContent: 'center' }, style]}
    >
      <Animated.View
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={{ transform: [{ rotate }] }}
      >
        <OlgaMark color={color} size={20} />
      </Animated.View>
    </View>
  );
}
