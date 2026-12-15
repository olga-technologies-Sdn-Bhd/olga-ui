import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { Check, ChevronRight, CircleAlert, Contact, Link2, Mail } from 'lucide-react-native';
import { useEffect, useMemo, useState } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';
import { isUserCancelledLogin } from '../../auth/useEntraLogin';
import { BackHeader } from '../../components/BackHeader';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { showDialog } from '../../components/DialogHost';
import { Screen } from '../../components/Screen';
import { ConnectHero } from '../../components/sci/ConnectHero';
import { PressScale } from '../../components/sci/PressScale';
import { environment } from '../../config/environments/selected';
import { HomeStackParamList } from '../../navigation/types';
import { setConnectedContacts, useConnectedContacts, type ContactSource } from '../../sci/connectedContacts';
import { askForContactsAccess, openPhoneSettings, readDeviceContacts } from '../../sci/deviceContacts';
import { forgetSource, reconnectSources, rememberSource } from '../../sci/contactSources';
import { connectGoogleContacts, googleContactsReady } from '../../sci/googleContacts';
import { useAuth } from '../../context/AuthContext';
import { ThemeColors } from '../../theme/colors';
import { useTheme } from '../../theme/ThemeContext';
import { semibold, typeSize } from '../../theme/typography';
import { haptics } from '../../utils/haptics';

type Props = NativeStackScreenProps<HomeStackParamList, 'ConnectContacts'>;

// The member picks where their contacts come from. Nothing is read until they
// tap Connect, and nothing is sent until they continue.
export function ConnectContactsScreen({ navigation, route }: Props) {
  const { ventureId } = route.params;
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { sources, all } = useConnectedContacts();
  const [busy, setBusy] = useState<ContactSource | null>(null);
  const { memberId } = useAuth();
  // Sources connected before are read again, without asking.
  const [refreshing, setRefreshing] = useState(true);
  useEffect(() => {
    if (!memberId) return setRefreshing(false);
    reconnectSources(memberId, sources).finally(() => setRefreshing(false));
    // Once per visit; sources already in memory are skipped.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [memberId]);

  const connect = async (source: ContactSource) => {
    if (busy) return;
    setBusy(source);
    try {
      if (source === 'phone' && !(await askForContactsAccess())) {
        showDialog('Contacts are turned off', 'Allow Ol-ga to access your contacts in Settings, then come back here.', [
          { text: 'Not now', style: 'cancel' },
          { text: 'Open settings', onPress: () => openPhoneSettings() },
        ]);
        return;
      }
      if (source === 'phone') {
        setConnectedContacts('phone', await readDeviceContacts());
        if (memberId) await rememberSource(memberId, 'phone');
      } else {
        const read = await connectGoogleContacts();
        setConnectedContacts('google', read.contacts);
        if (memberId) await rememberSource(memberId, 'google', read.renewal);
      }
      haptics.success();
    } catch (e) {
      if (source === 'google' && isUserCancelledLogin(e)) return;
      showDialog(source === 'phone' ? "Couldn't read your contacts" : "Couldn't connect Google", 'Please try again.', undefined, { icon: CircleAlert, tone: 'danger' });
    } finally {
      setBusy(null);
    }
  };

  const disconnect = (source: ContactSource, title: string) =>
    showDialog(`Disconnect ${title}?`, 'Ol-ga stops reading them. You can connect again at any time.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Disconnect', style: 'destructive', onPress: () => memberId && forgetSource(memberId, source) },
    ]);

  const row = (source: ContactSource, title: string, detail: string, icon: React.ReactNode, ready = true) => {
    const count = sources[source]?.length;
    const done = count !== undefined;
    return (
      <View style={styles.row}>
        {icon}
        <View style={styles.text}>
          <Text style={styles.name}>{title}</Text>
          <Text style={styles.sub}>{done ? `${count.toLocaleString('en-GB')} ${count === 1 ? 'contact' : 'contacts'}` : detail}</Text>
        </View>
        {done ? (
          <PressScale
            track={source === 'phone' ? 'disconnect_phone_contacts' : 'disconnect_google_contacts'}
            onPress={() => disconnect(source, title)}
            style={styles.done}
            accessibilityRole="button"
            accessibilityLabel={`${title} connected`}
            accessibilityHint="Disconnect"
          >
            <Check size={16} color={colors.positive} strokeWidth={2.5} />
            <Text style={styles.doneText}>Connected</Text>
          </PressScale>
        ) : refreshing && ready ? (
          <Text style={styles.sub}>Checking…</Text>
        ) : ready ? (
          <Button
            track={source === 'phone' ? 'connect_phone_contacts' : 'connect_google_contacts'}
            label="Connect"
            accessibilityLabel={`Connect ${title}`}
            small
            variant="secondary"
            loading={busy === source}
            disabled={!!busy && busy !== source}
            onPress={() => connect(source)}
          />
        ) : (
          <Text style={styles.sub}>Coming soon</Text>
        )}
      </View>
    );
  };

  return (
    <Screen>
      <BackHeader onBack={() => navigation.goBack()} />
      <ConnectHero />
      <View style={styles.head}>
        <Text style={styles.title} accessibilityRole="header">
          Find people you know
        </Text>
        <Text style={styles.lead}>Connect your contacts to see who is already on Ol-ga, and invite the people who aren’t.</Text>
      </View>

      <Card>
        {row(
          'phone',
          Platform.OS === 'ios' ? 'Apple Contacts' : 'Phone contacts',
          Platform.OS === 'ios' ? 'From your address book' : 'On this phone',
          <View style={[styles.icon, { backgroundColor: colors.tintGreen }]}>
            <Contact size={20} color={colors.onTintGreen} strokeWidth={2} />
          </View>,
        )}
        {(googleContactsReady || environment.name !== 'prod') && (
          <>
            <View style={styles.rule} />
            {row(
              'google',
              'Google contacts',
              'In your account',
              <View style={[styles.icon, { backgroundColor: colors.tintPeach }]}>
                <Mail size={20} color={colors.onTintPeach} strokeWidth={2} />
              </View>,
              googleContactsReady,
            )}
          </>
        )}
      </Card>

      {/* Placeholder wording: to be confirmed by Ol-ga before release. */}
      <Text style={styles.note}>
        When you continue, Ol-ga looks up these numbers and emails to find members who allow it. They aren’t saved. Only people you invite are kept. Tap Connected to disconnect.
      </Text>

      <Button track="continue" label="Continue" disabled={all.length === 0 || !!busy} onPress={() => navigation.navigate('PeopleYouMayKnow', { ventureId })} />

      <PressScale track="invitation_links" onPress={() => navigation.navigate('Invite', { ventureId, manage: true })} style={styles.linkRow} accessibilityRole="button">
        <Link2 size={18} color={colors.accent} strokeWidth={2} />
        <Text style={styles.linkText}>Invitations you’ve made</Text>
        <ChevronRight size={18} color={colors.muted} />
      </PressScale>
    </Screen>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    head: { gap: 6 },
    title: { fontSize: typeSize.title, fontWeight: semibold, color: colors.text, textAlign: 'center' },
    lead: { fontSize: typeSize.body, lineHeight: 20, color: colors.muted, textAlign: 'center' },
    row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56 },
    icon: { width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center' },
    text: { flex: 1, gap: 2 },
    name: { fontSize: typeSize.body, fontWeight: semibold, color: colors.text },
    sub: { fontSize: typeSize.supporting, color: colors.muted },
    done: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: colors.positiveSoft, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 6 },
    doneText: { fontSize: typeSize.supporting, fontWeight: semibold, color: colors.positive },
    rule: { height: StyleSheet.hairlineWidth, backgroundColor: colors.line, marginVertical: 8 },
    note: { fontSize: typeSize.caption, lineHeight: 18, color: colors.muted },
    // Clear of the Go Live button, which rises above the tab bar.
    linkRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, minHeight: 44, marginBottom: 28 },
    linkText: { fontSize: typeSize.body, fontWeight: semibold, color: colors.accent },
  });
