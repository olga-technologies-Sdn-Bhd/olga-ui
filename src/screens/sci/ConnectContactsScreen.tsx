import type { NavigationProp } from '@react-navigation/native';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { CircleAlert, Contact, Plus } from 'lucide-react-native';
import { useEffect, useMemo, useState } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';
import { isUserCancelledLogin } from '../../auth/useEntraLogin';
import { BackHeader } from '../../components/BackHeader';
import { Button } from '../../components/Button';
import { showDialog } from '../../components/DialogHost';
import { Screen } from '../../components/Screen';
import { InvitedPeople } from '../../components/sci/InvitedPeople';
import { OlgaMark } from '../../components/OlgaMark';
import { PressScale } from '../../components/sci/PressScale';
import { ToggleSwitch } from '../../components/ToggleSwitch';
import { AppleContactsMark, GoogleMark } from '../../components/sci/SourceIcons';
import { environment } from '../../config/environments/selected';
import { useAuth } from '../../context/AuthContext';
import { HomeStackParamList, MainTabParamList } from '../../navigation/types';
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

const PHONE_TITLE = 'Phone contacts';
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

// Ol-ga asks where to look for the people the member already knows: the phone's
// contacts and Google accounts, connected once and read again by themselves
// after. The people already invited are listed underneath.
export function ConnectContactsScreen({ navigation, route }: Props) {
  const { ventureId } = route.params;
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { phone, googleAccounts, all } = useConnectedContacts();
  const state = useConnectedContacts();
  const { memberId, name } = useAuth();
  const first = name?.trim().split(/\s+/)[0];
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

  const togglePhone = () => {
    if (!phone) return connectPhone();
    if (memberId) disconnect(PHONE_TITLE, () => forgetPhone(memberId));
  };
  const disconnectGoogle = (email: string) => memberId && disconnect(email, () => forgetGoogle(memberId, email));
  // With several accounts, each has its own Disconnect underneath.
  const toggleGoogle = () => {
    if (!googleAccounts.length) return connectGoogle();
    if (googleAccounts.length === 1) disconnectGoogle(googleAccounts[0]);
  };

  const showGoogle = googleContactsReady || environment.name !== 'prod';

  return (
    <Screen>
      <BackHeader
        onBack={() => navigation.goBack()}
        left={
          <View style={styles.olga}>
            <View style={styles.olgaMark}>
              <OlgaMark size={22} color={colors.onInk} />
            </View>
            <View>
              <Text style={styles.olgaName}>Ol-ga</Text>
              <Text style={styles.olgaSub}>Building your network</Text>
            </View>
          </View>
        }
      />
      <View style={styles.bubble}>
        <Text style={styles.bubbleText}>{first ? `Hi ${first}, let’s` : 'Let’s'} find the people you already know.</Text>
      </View>

      <View style={styles.card}>
        <Text style={styles.question} accessibilityRole="header">
          Where should I look?
        </Text>
        <View style={styles.row}>
          {Platform.OS === 'ios' ? (
            <AppleContactsMark size={44} />
          ) : (
            <View style={[styles.icon, { backgroundColor: colors.tintGreen }]}>
              <Contact size={20} color={colors.onTintGreen} strokeWidth={2} />
            </View>
          )}
          <View style={styles.text}>
            <Text style={styles.name}>{PHONE_TITLE}</Text>
            <Text style={styles.sub}>{phone ? count(phone.length) : refreshing ? 'Checking…' : 'People from your address book'}</Text>
          </View>
          <ToggleSwitch track={phone ? 'disconnect_phone_contacts' : 'connect_phone_contacts'} on={!!phone} label={PHONE_TITLE} busy={busy === 'phone'} disabled={!!busy || (refreshing && !phone)} onToggle={togglePhone} />
        </View>

        {showGoogle && (
          <>
            <View style={styles.row}>
              <View style={styles.tile}>
                <GoogleMark size={24} />
              </View>
              <View style={styles.text}>
                <Text style={styles.name}>Google</Text>
                <Text style={styles.sub}>
                  {googleAccounts.length
                    ? googleSummary(state.google)
                    : !googleContactsReady
                      ? 'Coming soon'
                      : busy === 'google'
                        ? 'Connecting…'
                        : refreshing
                          ? 'Checking…'
                          : 'Gmail, Calendar and Contacts'}
                </Text>
              </View>
              {googleContactsReady && googleAccounts.length < 2 && (
                <ToggleSwitch track={googleAccounts.length ? 'disconnect_google_contacts' : 'connect_google_contacts'} on={googleAccounts.length > 0} label="Google" busy={busy === 'google'} disabled={!!busy || (refreshing && !googleAccounts.length)} onToggle={toggleGoogle} />
              )}
            </View>
            {googleAccounts.map((email) => (
              <View key={email} style={styles.account}>
                <Text style={styles.email} numberOfLines={1}>
                  {email}
                </Text>
                {googleAccounts.length > 1 && (
                  <PressScale track="disconnect_google_contacts" onPress={() => disconnectGoogle(email)} style={styles.accountAction} accessibilityRole="button" accessibilityLabel={`Disconnect ${email}`}>
                    <Text style={styles.accountActionText}>Disconnect</Text>
                  </PressScale>
                )}
              </View>
            ))}
            {googleContactsReady && googleAccounts.length > 0 && (
              <PressScale track="add_google_account" onPress={connectGoogle} disabled={!!busy} style={styles.another} accessibilityRole="button">
                <Plus size={16} color={colors.text} strokeWidth={2} />
                <Text style={styles.anotherText}>{busy === 'google' ? 'Connecting…' : 'Add another Google account'}</Text>
              </PressScale>
            )}
          </>
        )}

        <Button track="continue" label="Build my SCI" disabled={all.length === 0 || !!busy} onPress={() => navigation.navigate('PeopleYouMayKnow', { ventureId })} />
      </View>

      {/* Placeholder wording: to be confirmed by Ol-ga before release. */}
      <Text style={styles.note}>
        From Google, Ol-ga reads your contacts, who was in your meetings and who you emailed (names and addresses only, never subjects or messages). It looks them up to find members who allow it. Nothing is saved, and nobody is contacted without your approval.
      </Text>

      <InvitedPeople
        onSeeAll={() => navigation.navigate('Invite', { ventureId, manage: true })}
        onMessage={(conversationId, peerId) => navigation.getParent<NavigationProp<MainTabParamList>>()?.navigate('ChatTab', { screen: 'Conversation', params: { conversationId, memberId: peerId }, initial: false })}
      />
    </Screen>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    olga: { flexDirection: 'row', alignItems: 'center', gap: 10 },
    olgaMark: { width: 38, height: 38, borderRadius: 19, backgroundColor: colors.ink, alignItems: 'center', justifyContent: 'center' },
    olgaName: { fontSize: typeSize.body, fontWeight: semibold, color: colors.text },
    olgaSub: { fontSize: 12, color: colors.muted },
    bubble: { alignSelf: 'flex-start', maxWidth: '88%', backgroundColor: colors.surface2, borderRadius: 18, borderBottomLeftRadius: 6, paddingHorizontal: 15, paddingVertical: 12 },
    bubbleText: { fontSize: typeSize.body, lineHeight: 21, color: colors.text },
    card: { backgroundColor: colors.surface, borderRadius: 22, borderWidth: 1, borderColor: colors.line, padding: 16, gap: 12 },
    question: { fontSize: typeSize.body, fontWeight: semibold, color: colors.text },
    row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
    // Brand marks sit on white, as on Google's own buttons, in every theme.
    tile: { width: 44, height: 44, borderRadius: 12, backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: colors.line, alignItems: 'center', justifyContent: 'center' },
    icon: { width: 44, height: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
    text: { flex: 1, gap: 2 },
    name: { fontSize: typeSize.body, fontWeight: semibold, color: colors.text },
    sub: { fontSize: typeSize.supporting, color: colors.muted },
    account: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingLeft: 56 },
    email: { flex: 1, fontSize: typeSize.supporting, color: colors.text },
    accountAction: { minHeight: 44, justifyContent: 'center' },
    accountActionText: { fontSize: typeSize.supporting, fontWeight: semibold, color: colors.accent },
    another: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, backgroundColor: colors.surface2, borderRadius: radius.md, minHeight: 44 },
    anotherText: { fontSize: typeSize.body, fontWeight: semibold, color: colors.text },
    note: { fontSize: typeSize.caption, lineHeight: 18, color: colors.muted, textAlign: 'center', paddingHorizontal: 6 },
  });
