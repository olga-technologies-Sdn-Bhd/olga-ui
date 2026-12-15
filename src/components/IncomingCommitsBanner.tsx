import { useFocusEffect } from '@react-navigation/native';
import { useCallback, useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { coreApi } from '../api/core';
import { navigationRef } from '../navigation/navigationRef';
import { ThemeColors } from '../theme/colors';
import { useTheme } from '../theme/ThemeContext';
import { fonts, semibold } from '../theme/typography';
import { Pressable } from './Pressable';
import { Silhouette } from './Silhouette';

const EVERY_MS = 20 * 1000;

// "2 people sent you a Commit · Review" (prototype), while live at an event.
// Opens Chat > Requests, where they are accepted or declined.
export function IncomingCommitsBanner({ eventId }: { eventId: string }) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const [count, setCount] = useState(0);

  useFocusEffect(
    useCallback(() => {
      let live = true;
      const read = () =>
        coreApi
          .getIncomingCommits()
          .then((all) => {
            const now = Date.now();
            const here = (Array.isArray(all) ? all : []).filter((c) => c.context_id === eventId && new Date(c.expires_at).getTime() > now);
            if (live) setCount(here.length);
          })
          .catch(() => {});
      read();
      const timer = setInterval(read, EVERY_MS);
      return () => {
        live = false;
        clearInterval(timer);
      };
    }, [eventId])
  );

  if (!count) return null;
  const review = () =>
    navigationRef.isReady() && navigationRef.navigate('ChatTab', { screen: 'ChatHome', params: { tab: 'commits' }, initial: false });
  return (
    <Pressable track="incoming_commits_review" onPress={review} accessibilityRole="button" style={({ pressed }) => [styles.banner, pressed && styles.pressed]}>
      <View style={styles.faces}>
        {Array.from({ length: Math.min(2, count) }, (_, i) => (
          <View key={i} style={[styles.face, i > 0 && styles.faceNext]}>
            <Silhouette size="sm" />
          </View>
        ))}
      </View>
      <Text style={styles.text}>
        {count === 1 ? '1 person sent you a Commit' : `${count} people sent you a Commit`}
      </Text>
      <Text style={styles.review}>Review</Text>
    </Pressable>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    banner: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8, paddingHorizontal: 10, borderRadius: 16, backgroundColor: colors.ink },
    pressed: { opacity: 0.8 },
    faces: { flexDirection: 'row' },
    face: { borderRadius: 18, borderWidth: 2, borderColor: colors.ink },
    faceNext: { marginLeft: -12 },
    text: { flex: 1, fontFamily: fonts.bodyBold, fontSize: 13, fontWeight: semibold, color: colors.onInk },
    review: { fontFamily: fonts.bodyBold, fontSize: 13, fontWeight: semibold, color: '#1D9BF0' },
  });
