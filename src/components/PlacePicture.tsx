import { StyleSheet, View, ViewStyle } from 'react-native';
import LinearGradient from 'react-native-linear-gradient';

// A warm, soft-lit placeholder for a venue's photo: a dark gradient in the
// place's tones with two blurred "lamp" glows. Shown until, or unless, the venue
// has a photo (see VenuePicture).
export function PlacePicture({ tones, style, glow = 1 }: { tones: [string, string]; style?: ViewStyle; glow?: number }) {
  return (
    <LinearGradient colors={tones} start={{ x: 0.2, y: 0 }} end={{ x: 0.8, y: 1 }} style={[styles.box, style]}>
      <View style={[styles.lamp, styles.lampA, { transform: [{ scale: glow }] }]} />
      <View style={[styles.lamp, styles.lampSmall, { transform: [{ scale: glow }] }]} />
      <View style={styles.core} />
    </LinearGradient>
  );
}

const styles = StyleSheet.create({
  box: { overflow: 'hidden' },
  lampA: { top: '12%', left: '18%' },
  lamp: { position: 'absolute', width: '46%', aspectRatio: 1, borderRadius: 999, backgroundColor: 'rgba(255,220,170,0.18)' },
  lampSmall: { top: '8%', right: '10%', width: '38%', backgroundColor: 'rgba(255,230,190,0.14)' },
  core: { position: 'absolute', top: '24%', left: '30%', width: '20%', aspectRatio: 1, borderRadius: 999, backgroundColor: 'rgba(255,235,200,0.22)' },
});
