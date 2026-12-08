import { Image, StyleSheet, View } from 'react-native';

const LOGO = require('../assets/images/olga-logo.png');

export const SPLASH_MIN_MS = 350;
export const SPLASH_FADE_MS = 220;

export function Splash() {
  return (
    <View style={styles.wrap}>
      <Image source={LOGO} resizeMode="contain" style={styles.logo} accessibilityLabel="Ol-ga" />
    </View>
  );
}

// The wordmark artwork is black on white across all themes.
const styles = StyleSheet.create({
  wrap: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: '#FFFFFF' },
  logo: { width: 220, height: 220 },
});
