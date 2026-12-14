import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useEffect, useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Avatar } from '../../components/Avatar';
import { BackHeader } from '../../components/BackHeader';
import { Button } from '../../components/Button';
import { Pill } from '../../components/Pill';
import { Screen } from '../../components/Screen';
import { useLive } from '../../context/LiveContext';
import { GoLiveStackParamList } from '../../navigation/types';
import { ThemeColors } from '../../theme/colors';
import { useTheme } from '../../theme/ThemeContext';
import { fonts, semibold, typeSize } from '../../theme/typography';

type Props = NativeStackScreenProps<GoLiveStackParamList, 'EmptyRoom'>;

export function EmptyRoomScreen({ navigation }: Props) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { activeEvent, matches } = useLive();

  // A new search (e.g. after "Adjust filters") found someone: show them.
  const found = (matches?.length ?? 0) > 0;
  useEffect(() => {
    if (found) navigation.replace('LiveMatches');
  }, [found, navigation]);

  return (
    <Screen>
      <BackHeader onBack={() => navigation.goBack()} />
      <View style={styles.topline}>
        <Text style={styles.h2Header}>{activeEvent?.name ?? 'This room'}</Text>
        {typeof activeEvent?.liveCount === 'number' && <Pill label={`● ${activeEvent.liveCount} live`} tone="positive" />}
      </View>

      <View style={styles.center}>
        <Avatar initials="…" size="lg" />
        <Text style={styles.h2}>No matches right now</Text>
        <Text style={styles.sub}>Adjust your filters to see more people.</Text>
        <View style={styles.actions}>
          <Button track="adjust_filters" label="Adjust filters" variant="secondary" onPress={() => navigation.navigate('Filters')} />
        </View>
      </View>
    </Screen>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  topline: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  h2Header: { flexShrink: 1, fontFamily: fonts.headingExtraBold, fontSize: 18, fontWeight: semibold, color: colors.text },
  center: { alignItems: 'center', marginTop: 40, gap: 10 },
  h2: { fontFamily: fonts.headingExtraBold, fontSize: typeSize.title, fontWeight: semibold, color: colors.text, marginTop: 8, textAlign: 'center' },
  sub: { fontSize: typeSize.supporting, lineHeight: 21, color: colors.muted, textAlign: 'center', maxWidth: 280 },
  actions: { width: '100%', gap: 10, marginTop: 20 },
});
