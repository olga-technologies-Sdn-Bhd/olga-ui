import { UserPlus } from 'lucide-react-native';
import { useRef, useState } from 'react';
import { ScrollView, StyleSheet, Text } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { apiSessionRevision, getApiSessionMemberId } from '../../auth/apiSession';
import { removeSetup } from '../../auth/setupProgress';
import { Button } from '../../components/Button';
import { showDialog } from '../../components/DialogHost';
import { setPhoneContacts } from '../../sci/connectedContacts';
import { rememberPhone } from '../../sci/contactSources';
import { askForContactsAccess, readDeviceContacts } from '../../sci/deviceContacts';
import { useTheme } from '../../theme/ThemeContext';
import { fonts, semibold } from '../../theme/typography';

type Props = { memberId: string; onDone: (id: string) => void };

export function ContactSetup({ memberId, onDone }: Props) {
  const { colors } = useTheme();
  const { top, bottom } = useSafeAreaInsets();
  const [busy, setBusy] = useState(false);
  const finishing = useRef(false);

  async function finish(connect: boolean) {
    if (finishing.current) return;
    finishing.current = true;
    setBusy(true);
    const revision = apiSessionRevision();
    const current = () => revision === apiSessionRevision() && getApiSessionMemberId() === memberId;
    try {
      // Match Connect contacts. Only the connection preference is persisted.
      if (connect && await askForContactsAccess() && current()) {
        const contacts = await readDeviceContacts();
        if (!current()) return;
        await rememberPhone(memberId);
        if (current()) setPhoneContacts(contacts);
      }
    } catch {
      if (current()) showDialog("Couldn't connect contacts", 'Your profile is saved. You can try again in Network.');
    }
    if (!current()) return;
    await removeSetup(memberId).catch(() => undefined);
    if (current()) onDone(memberId);
  }

  return (
    <ScrollView style={{ backgroundColor: colors.bg }}
      contentContainerStyle={[styles.content, { paddingTop: top + 32, paddingBottom: bottom + 32 }]}>
      <UserPlus color={colors.text} size={42} />
      <Text style={[styles.title, { color: colors.text }]} accessibilityRole="header">Find people you know</Text>
      <Text style={[styles.body, { color: colors.muted }]}>
        Your profile is saved. Connect your phone contacts to find people already on Ol-ga. To do this later, open Network, tap the person-plus icon and turn on Phone contacts.
      </Text>
      <Text style={[styles.body, { color: colors.muted }]}>
        Ol-ga checks phone numbers and email addresses for matches. Only contacts you invite are saved on our servers. No invitations are sent automatically.
      </Text>
      <Button track="setup_import_contacts" label="Import contacts" loading={busy} onPress={() => finish(true)} />
      <Button track="setup_skip_contacts" label="Skip for now" variant="ghost" disabled={busy} onPress={() => finish(false)} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { flexGrow: 1, justifyContent: 'center', paddingHorizontal: 26, gap: 18 },
  title: { fontFamily: fonts.headingExtraBold, fontWeight: semibold, fontSize: 26 },
  body: { fontSize: 16, lineHeight: 24 },
});
