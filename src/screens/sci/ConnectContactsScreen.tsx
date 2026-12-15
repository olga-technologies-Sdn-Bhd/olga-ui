import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { Check, ChevronRight, CircleAlert, Contact, Link2, Plus } from 'lucide-react-native';
import { useEffect, useMemo, useState } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';
import { isUserCancelledLogin } from '../../auth/useEntraLogin';
import { BackHeader } from '../../components/BackHeader';
import { Button } from '../../components/Button';
import { showDialog } from '../../components/DialogHost';
import { Screen } from '../../components/Screen';
import { ConnectHero } from '../../components/sci/ConnectHero';
import { PressScale } from '../../components/sci/PressScale';
import { AppleContactsMark, GoogleMark } from '../../components/sci/SourceIcons';
import { environment } from '../../config/environments/selected';
import { useAuth } from '../../context/AuthContext';
import { HomeStackParamList } from '../../navigation/types';
import type { RawContact } from '../../sci/contacts';
import { setGoogleContacts, setPhoneContacts, useConnectedContacts } from '../../sci/connectedContacts';
import { forgetGoogle, forgetPhone, reconnectSources, rememberGoogle, rememberPhone } from '../../sci/contactSources';
import { askForContactsAccess, openPhoneSettings, readDeviceContacts } from '../../sci/deviceContacts';
import { connectGoogleContacts, googleContactsReady } from '../../sci/googleContacts';
import { radius, ThemeColors } from '../../theme/colors';
import { useTheme } from '../../theme/ThemeContext';
import { semibold, typeSize } from '../../theme/typography';
import { haptics } from '../../utils/haptics';

type Props = NativeStackScreenProps<HomeStackParamList, 'ConnectContacts'>;

const PHONE_TITLE = Platform.OS === 'ios' ? 'Apple Contacts' : 'Phone contacts';
const count = (n: number) => `${n.toLocaleString('en-GB')} ${n === 1 ? 'contact' : 'contacts'}`;
const people = (n: number) => `${n.toLocaleString('en-GB')} ${n === 1 ? 'person' : 'people'}`;

// What was found in Google, by where: one person counted once (by email).
function googleSummary(list: RawContact[]): string {
  const seen = new Set<string>();
  const by = { contacts: 0, mail: 0, calendar: 0 };
  for (const c of list) {
    const key = c.emailAddresses?.[0]?.email?.toLowerCase() ?? c.recordID;
    if (seen.has(key)) continue;
    seen.add(key);
    if (c.recordID.startsWith('google:mail:')) by.mail += 1;
    else if (c.recordID.startsWith('google:calendar:')) by.calendar += 1;
    else by.contacts += 1;
  }
  return [people(seen.size), by.mail ? `${by.mail} from Gmail` : '', by.calendar ? `${by.calendar} from Calendar` : ''].filter(Boolean).join(' · ');
}

// "Make your network searchable" (the Happenstance flow): connect the phone's
// contacts and Google accounts once; they are read again by themselves after.
export function ConnectContactsScreen({ navigation, route }: Props) {
  const { ventureId } = route.params;
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { phone, googleAccounts, all } = useConnectedContacts();
  const state = useConnectedContacts();
  const { memberId } = useAuth();
  const [busy, setBusy] = useState<'phone' | 'google' | null>(null);
  // Sources connected before are read again, without asking.
  const [refreshing, setRefreshing] = useState(true);
  useEffect(() => {
    if (!memberId) return setRefreshing(false);
    reconnectSources(memberId, { phone: !!phone, googleAccounts }).finally(() => setRefreshing(false));
    // Once per visit; sources already in memory are skipped.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [memberId]);

  const connectPhone = async () => {
    if (busy) return;
    setBusy('phone');
    try {
      if (!(await askForContactsAccess())) {
        showDialog('Contacts are turned off', 'Allow Ol-ga to access your contacts in Settings, then come back here.', [
          { text: 'Not now', style: 'cancel' },
          { text: 'Open settings', onPress: () => openPhoneSettings() },
        ]);
        return;
      }
      setPhoneContacts(await readDeviceContacts());
      if (memberId) await rememberPhone(memberId);
      haptics.success();
    } catch {
      showDialog("Couldn't read your contacts", 'Please try again.', undefined, { icon: CircleAlert, tone: 'danger' });
    } finally {
      setBusy(null);
    }
  };

  const connectGoogle = async () => {
    if (busy) return;
    setBusy('google');
    try {
      const read = await connectGoogleContacts();
      setGoogleContacts(read.email, read.contacts);
      if (memberId && read.renewal) await rememberGoogle(memberId, { email: read.email, renewal: read.renewal });
      haptics.success();
    } catch (e) {
      if (!isUserCancelledLogin(e)) showDialog("Couldn't connect Google", 'Please try again.', undefined, { icon: CircleAlert, tone: 'danger' });
    } finally {
      setBusy(null);
    }
  };

  const disconnect = (title: string, run: () => Promise<void>) =>
    showDialog(`Disconnect ${title}?`, 'Ol-ga stops reading these contacts. You can connect again at any time.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Disconnect', style: 'destructive', onPress: () => run().catch(() => undefined) },
    ]);

  const connected = (track: string, label: string, onPress: () => void) => (
    <PressScale track={track} onPress={onPress} style={styles.connected} accessibilityRole="button" accessibilityLabel={`${label} connected`} accessibilityHint="Disconnect">
      <Check size={16} color={colors.positive} strokeWidth={2.5} />
      <Text style={styles.connectedText}>Connected</Text>
    </PressScale>
  );

  const showGoogle = googleContactsReady || environment.name !== 'prod';

  return (
    <Screen>
      <BackHeader onBack={() => navigation.goBack()} />
      <View style={styles.head}>
        <Text style={styles.title} accessibilityRole="header">
          Make your network searchable
        </Text>
        <Text style={styles.lead}>Connect {PHONE_TITLE === 'Apple Contacts' ? 'Apple Contacts' : 'your phone contacts'} or Google to see who you can reach.</Text>
      </View>
      <ConnectHero />

      <View style={styles.card}>
        <View style={styles.row}>
          {Platform.OS === 'ios' ? (
            <AppleContactsMark size={50} />
          ) : (
            <View style={[styles.icon, { backgroundColor: colors.tintGreen }]}>
              <Contact size={20} color={colors.onTintGreen} strokeWidth={2} />
            </View>
          )}
          <View style={styles.text}>
            <Text style={styles.name}>{PHONE_TITLE}</Text>
            <Text style={styles.sub}>{phone ? count(phone.length) : 'People from your address book'}</Text>
          </View>
        </View>
        {phone ? (
          connected('disconnect_phone_contacts', PHONE_TITLE, () => memberId && disconnect(PHONE_TITLE, () => forgetPhone(memberId)))
        ) : refreshing ? (
          <Text style={styles.checking}>Checking…</Text>
        ) : (
          <Button track="connect_phone_contacts" label="Share contacts" accessibilityLabel={`Share ${PHONE_TITLE}`} loading={busy === 'phone'} disabled={busy === 'google'} onPress={connectPhone} />
        )}
      </View>

      {showGoogle && (
        <View style={styles.card}>
          <View style={styles.row}>
            <View style={styles.tile}>
              <GoogleMark size={26} />
            </View>
            <View style={styles.text}>
              <Text style={styles.name}>Google</Text>
              <Text style={styles.sub}>{googleAccounts.length ? googleSummary(state.google) : googleContactsReady ? 'Gmail, Calendar and Contacts' : 'Coming soon'}</Text>
            </View>
          </View>
          {googleAccounts.map((email) => (
            <View key={email} style={styles.account}>
              <Text style={styles.email} numberOfLines={1}>
                {email}
              </Text>
              {connected('disconnect_google_contacts', email, () => memberId && disconnect(email, () => forgetGoogle(memberId, email)))}
            </View>
          ))}
          {googleContactsReady &&
            (refreshing && !googleAccounts.length ? (
              <Text style={styles.checking}>Checking…</Text>
            ) : googleAccounts.length ? (
              <PressScale track="add_google_account" onPress={connectGoogle} disabled={!!busy} style={styles.another} accessibilityRole="button">
                <Plus size={16} color={colors.text} strokeWidth={2} />
                <Text style={styles.anotherText}>{busy === 'google' ? 'Connecting…' : 'Add another Google account'}</Text>
              </PressScale>
            ) : (
              <Button track="connect_google_contacts" label="Connect Google" loading={busy === 'google'} disabled={busy === 'phone'} onPress={connectGoogle} />
            ))}
        </View>
      )}

      {/* Placeholder wording: to be confirmed by Ol-ga before release. */}
      <Text style={styles.note}>
        From Google, Ol-ga reads your contacts, who was in your meetings and who you emailed (names and addresses only, never subjects or messages). It looks them up to find members who allow it. Nothing is saved, and nobody is contacted without your approval. Tap Connected to disconnect.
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
    title: { fontSize: typeSize.title, fontWeight: semibold, color: colors.text },
    lead: { fontSize: typeSize.body, lineHeight: 20, color: colors.muted },
    card: { backgroundColor: colors.surface, borderRadius: radius.md, borderWidth: 1, borderColor: colors.line, padding: 14, gap: 12 },
    row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
    // Brand marks sit on white, as on Google's own buttons, in every theme.
    tile: { width: 50, height: 50, borderRadius: 12, backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: colors.line, alignItems: 'center', justifyContent: 'center' },
    icon: { width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center' },
    text: { flex: 1, gap: 2 },
    name: { fontSize: typeSize.body, fontWeight: semibold, color: colors.text },
    sub: { fontSize: typeSize.supporting, color: colors.muted },
    checking: { fontSize: typeSize.supporting, color: colors.muted, textAlign: 'center', paddingVertical: 10 },
    account: { gap: 8 },
    email: { fontSize: typeSize.supporting, color: colors.text },
    connected: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, backgroundColor: colors.positiveSoft, borderRadius: radius.md, minHeight: 44 },
    connectedText: { fontSize: typeSize.body, fontWeight: semibold, color: colors.positive },
    another: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, backgroundColor: colors.surface2, borderRadius: radius.md, minHeight: 44 },
    anotherText: { fontSize: typeSize.body, fontWeight: semibold, color: colors.text },
    note: { fontSize: typeSize.caption, lineHeight: 18, color: colors.muted },
    // Clear of the Go Live button, which rises above the tab bar.
    linkRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, minHeight: 44, marginBottom: 28 },
    linkText: { fontSize: typeSize.body, fontWeight: semibold, color: colors.accent },
  });
