import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useLive } from '../context/LiveContext';
import { useNearby } from '../context/NearbyContext';
import { usePrefs } from '../context/PrefsContext';
import { useTheme } from '../theme/ThemeContext';
import { semibold } from '../theme/typography';
import { BottomSheet } from './BottomSheet';
import { Button } from './Button';
import { Pressable } from './Pressable';

export function DiscoveryGuide() {
  const [open, setOpen] = useState(false);
  const { colors } = useTheme();
  const { isLive, activeUntil, generalUntil } = useLive();
  const { available } = useNearby();
  const { prefs: { privacy } } = usePrefs();
  const until = (date: Date) => date.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  const modes = [
    isLive && activeUntil ? 'Event Live until ' + until(activeUntil) : null,
    generalUntil && generalUntil.getTime() > Date.now() ? 'Anywhere until ' + until(generalUntil) : null,
    available ? 'Bluetooth Nearby while Ol-ga is open' : null,
  ].filter(Boolean);
  const text = [styles.text, { color: colors.muted }];
  return <View style={styles.wrap}>
    <Text style={text} accessibilityLiveRegion="polite">{privacy.paused
      ? 'Discovery is paused in Who can see me. Mode timers may still be running.'
      : modes.length ? 'On: ' + modes.join('. ') + '.' : 'No active discovery mode is currently shown on this device. Review a mode to check its sharing status.'}</Text>
    <Pressable track="discovery_guide" accessibilityRole="button" accessibilityLabel="Who can see me? Review discovery modes and stop controls" onPress={() => setOpen(true)} style={styles.guideLink}><Text style={[styles.text, { color: colors.accent }]}>Who can see me?</Text></Pressable>
    <BottomSheet visible={open} onClose={() => setOpen(false)} title="Who can see me?">
      <Text style={[styles.heading, { color: colors.text }]}>Event Live</Text>
      <Text style={text}>Eligible members at your selected event may see your role and intent while you are live. Check-in requirements depend on the event. Use Stop Event Live to end this mode; it also expires at the time shown.</Text>
      <Text style={[styles.heading, { color: colors.text }]}>Anywhere</Text>
      <Text style={text}>Eligible members beyond your event may find your role and intent until the date shown, including when Ol-ga is closed.</Text>
      <Text style={[styles.heading, { color: colors.text }]}>Bluetooth Nearby</Text>
      <Text style={text}>Members close by may discover your role and intent over Bluetooth while Ol-ga is open and can reach your privacy settings. Closing the app pauses Bluetooth discovery, but does not end Anywhere sharing.</Text>
      <Text style={[styles.heading, { color: colors.text }]}>Matching consent</Text>
      <Text style={text}>Consent allows Ol-ga to use your intent and offers for matching. It does not turn a discovery mode on by itself. Each mode has its own duration and stop control.</Text>
      <Text style={[styles.heading, { color: colors.text }]}>Stopping and privacy</Text>
      <Text style={text}>Stop Anywhere & Nearby ends those two modes. Stop Event Live ends the event mode separately. Wait for confirmation; if stopping fails, try again. Review Profile → Who can see me for visibility preferences. Your name and photo stay hidden in discovery until you connect.</Text>
      <Button track="close_discovery_guide" label="Got it" onPress={() => setOpen(false)} />
    </BottomSheet>
  </View>;
}
const styles = StyleSheet.create({ wrap: { gap: 4, marginVertical: 8 }, guideLink: { minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start' }, text: { fontSize: 14, lineHeight: 22, flexShrink: 1 }, heading: { fontSize: 16, fontWeight: semibold, marginTop: 12, marginBottom: 4 } });
