import { useFocusEffect } from '@react-navigation/native';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { coreApi } from '../../api/core';
import type { Meeting } from '../../api/types';
import { BackHeader } from '../../components/BackHeader';
import { Screen } from '../../components/Screen';
import { useEvents } from '../../context/EventsContext';
import { usePrefs } from '../../context/PrefsContext';
import { HomeStackParamList } from '../../navigation/types';
import { ThemeColors } from '../../theme/colors';
import { useTheme } from '../../theme/ThemeContext';
import { unseenUpdates, UpdateRow, useUpdates, useUpdatesFeed } from './updates';

type Props = NativeStackScreenProps<HomeStackParamList, 'Updates'>;

// Every update in one list, as in X's notifications: opened from the bell or
// from See all on Home.
export function UpdatesScreen({ navigation }: Props) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { refresh: refreshEvents } = useEvents();
  const [meetings, setMeetings] = useState<Meeting[]>([]);
  const [loaded, setLoaded] = useState(false);
  const { feed, notices, waitlistNotices, pendingMeetings, load: loadFeed } = useUpdatesFeed();

  const load = useCallback(async () => {
    const [page] = await Promise.all([coreApi.getMeetings().catch(() => null), loadFeed()]);
    if (page) setMeetings(page.items);
    setLoaded(true);
  }, [loadFeed]);
  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );
  const updates = useUpdates(meetings, feed, notices, waitlistNotices, pendingMeetings);

  // Everything shown here counts as seen: the bell's dot goes away.
  const { prefs, markUpdatesSeen } = usePrefs();
  const unseenKeys = unseenUpdates(updates, prefs.seenUpdates).map((u) => u.key).join('|');
  useEffect(() => {
    if (unseenKeys) markUpdatesSeen(unseenKeys.split('|'));
  }, [unseenKeys, markUpdatesSeen]);

  return (
    <Screen onRefresh={async () => { await Promise.all([refreshEvents(), load()]); }}>
      <BackHeader onBack={() => navigation.goBack()} title="Updates" />
      {updates.length > 0 ? (
        <View>
          {updates.map((u, i) => (
            <UpdateRow key={u.key} update={u} first={i === 0} />
          ))}
        </View>
      ) : (
        loaded && <Text style={styles.empty}>You’re all caught up. New updates will appear here.</Text>
      )}
    </Screen>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    empty: { fontSize: 13, color: colors.muted, textAlign: 'center', paddingVertical: 32 },
  });
