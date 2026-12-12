import { useEffect, useRef } from 'react';
import { Animated, Easing, StyleSheet, View } from 'react-native';
import Svg, { Circle } from 'react-native-svg';
import { OlgaMark } from './OlgaMark';
import { useReduceMotion } from './sci/useReduceMotion';

const AnimatedCircle = Animated.createAnimatedComponent(Circle);
const circumference = 2 * Math.PI * 150;

export function ClosingOlgaMark({ size, color, dotColor }: { size: number; color: string; dotColor?: string }) {
  const reduceMotion = useReduceMotion();
  const progress = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (reduceMotion) {
      progress.setValue(1);
      return;
    }
    const draw = Animated.timing(progress, {
      toValue: 1,
      duration: 1200,
      easing: Easing.inOut(Easing.cubic),
      useNativeDriver: false,
    });
    draw.start();
    return () => draw.stop();
  }, [progress, reduceMotion]);

  return (
    <View style={{ width: size, height: size }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Animated.View style={[StyleSheet.absoluteFill, { opacity: progress.interpolate({ inputRange: [0, 0.65, 1], outputRange: [1, 1, 0] }) }]}>
        <OlgaMark size={size} color={color} />
      </Animated.View>
      <Svg width={size} height={size} viewBox="0 0 400 400">
        <AnimatedCircle
          cx={200}
          cy={200}
          r={150}
          rotation={-90}
          originX={200}
          originY={200}
          fill="none"
          stroke={color}
          strokeWidth={24}
          strokeLinecap="round"
          strokeDasharray={[circumference, circumference]}
          strokeDashoffset={progress.interpolate({ inputRange: [0, 1], outputRange: [circumference, 0] })}
        />
        <Circle cx={200} cy={200} r={30} fill={dotColor ?? color} />
      </Svg>
    </View>
  );
}
