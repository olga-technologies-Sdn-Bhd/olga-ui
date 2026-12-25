import { useEffect, useRef } from 'react';
import { Animated, Image, StyleSheet, Text, View } from 'react-native';
import { fonts, semibold } from '../theme/typography';
import { ClosingOlgaMark } from './ClosingOlgaMark';
import { useReduceMotion } from './sci/useReduceMotion';

const LOGO = require('../assets/images/olga-lockup.png');

export const SPLASH_MIN_MS = 1650;
export const SPLASH_FADE_MS = 300;

export function Splash() {
  const reduceMotion = useReduceMotion();
  const wordmark = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (reduceMotion) return;
    const reveal = Animated.timing(wordmark, { toValue: 1, delay: 1000, duration: 500, useNativeDriver: true });
    reveal.start();
    return () => reveal.stop();
  }, [reduceMotion, wordmark]);

  return (
    <View style={styles.wrap}>
      {reduceMotion ? (
        <>
          <Image source={LOGO} resizeMode="contain" style={styles.logo} accessibilityLabel="Ol-ga" />
          <Text style={styles.tagline}>Build your 150.</Text>
        </>
      ) : (
        <>
          <ClosingOlgaMark size={160} color="#171310" />
          <Animated.View style={{ opacity: wordmark, transform: [{ translateY: wordmark.interpolate({ inputRange: [0, 1], outputRange: [16, 0] }) }] }}>
            <Text style={styles.wordmark}>Ol-ga</Text>
          </Animated.View>
          <Animated.Text style={[styles.tagline, { opacity: wordmark }]}>Build your 150.</Animated.Text>
        </>
      )}
    </View>
  );
}

// The wordmark artwork is black on white across all themes.
const styles = StyleSheet.create({
  wrap: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: '#FFFFFF' },
  logo: { width: 320, height: 146 },
  wordmark: { color: '#171310', fontFamily: fonts.headingExtraBold, fontWeight: semibold, fontSize: 52 },
  // The prototype's line under the mark.
  tagline: { color: '#536471', fontSize: 18, marginTop: 8 },
});
