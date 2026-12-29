import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { Check, CircleAlert, Ellipsis, Trash2 } from 'lucide-react-native';
import { type NavigationProp, useFocusEffect } from '@react-navigation/native';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, FlatList, Keyboard, Share, StyleSheet, Text, TextInput, View } from 'react-native';
import { Pressable } from '../../components/Pressable';
import { newIdempotencyKey, withRetries } from '../../api/client';
import { coreApi } from '../../api/core';
import type { ImportedContact, InvitationStatus, Meeting } from '../../api/types';
import { maskPhone } from '../../auth/phone';
import { BackHeader } from '../../components/BackHeader';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { InvitedRow } from '../../components/sci/InvitedRow';
import { InviteQrSheet } from '../../components/sci/InviteQrSheet';
import { showDialog } from '../../components/DialogHost';
import { Screen } from '../../components/Screen';
import { HomeStackParamList, MainTabParamList } from '../../navigation/types';
import {
  attemptSignature,
  buildInviteAttempt,
  DeviceContact,
  deviceContactsFrom,
  DIAL_CODES,
  guessDialCode,
  INVITE_BATCH_MAX,
  INVITE_VALID_DAYS,
  InviteAttempt,
  RawContact,
} from '../../sci/contacts';
import { checkContacts } from '../../sci/contactMatches';
import { askForContactsAccess, openPhoneSettings, readDeviceContacts } from '../../sci/deviceContacts';
import {
  canWithdraw,
  INVITE_STATUS_LABEL,
  inviteMessage,
  invitedName,
  inviteProblem,
  loadImportedContacts,
  removeProblem,
  resendProblem,
  withdrawProblem,
} from '../../sci/invitations';
import { useConnectedContacts } from '../../sci/connectedContacts';
import { useAuth } from '../../context/AuthContext';
import { inviteUrl } from '../../sci/inviteLink';
import { safeLogLine } from '../../sci/problems';
import { radius, ThemeColors } from '../../theme/colors';
import { useTheme } from '../../theme/ThemeContext';
import { semibold, typeSize } from '../../theme/typography';

type Props = NativeStackScreenProps<HomeStackParamList, 'Invite'>;

type Phase = 'intro' | 'reading' | 'denied' | 'pick' | 'done';
type Link = { link_id: string; invitation_id: string; name: string; url: string; status?: InvitationStatus };
// Someone who can be withdrawn or removed: from the list or a new batch.
type Person = { link_id: string; invitation_id?: string | null; name: string; status?: InvitationStatus | null };

// Invite people the member knows: they pick up to 20 contacts, Ol-ga imports
// those people and makes an invitation link for each, and the member sends each
// link themselves. Contact details stay in memory and are never logged.
export function InviteScreen({ navigation, route }: Props) {
  const { memberId } = useAuth();
  const { ventureId, manage: manageOnly } = route.params;
  const { all: connected } = useConnectedContacts();
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const [phase, setPhase] = useState<Phase>(connected.length && !manageOnly ? 'pick' : 'intro');
  // Everyone on the phone, as read; who can be invited depends on the
  // country code used for numbers saved without one.
  const [raw, setRaw] = useState<RawContact[]>(connected);
  const [chosenCode, setChosenCode] = useState<string | null>(null);
  const dialCode = useMemo(() => chosenCode ?? guessDialCode(raw), [chosenCode, raw]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [retry, setRetry] = useState(0);
  const [checked, setChecked] = useState<{
    raw: RawContact[]; code: string; retry: number; contacts: DeviceContact[]; limited: boolean; failed: boolean;
  } | null>(null);
  const current = checked?.raw === raw && checked.code === dialCode && checked.retry === retry ? checked : null;
  const contacts = useMemo(() => current?.contacts ?? [], [current]);
  useEffect(() => {
    if (phase !== 'pick' || manageOnly) return;
    let active = true;
    setSelected(new Set());
    checkContacts(raw, dialCode, retry > 0).then(({ excluded, limited }) => {
      if (!active) return;
      const eligible = deviceContactsFrom(raw, dialCode).filter(c => !excluded.has(c.id));
      setChecked({ raw, code: dialCode, retry, contacts: eligible, limited, failed: false });
    }).catch(() => {
      if (active) setChecked({ raw, code: dialCode, retry, contacts: [], limited: false, failed: true });
    });
    return () => { active = false; };
  }, [phase, manageOnly, raw, dialCode, retry]);
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState(false);
  const [links, setLinks] = useState<Link[]>([]);
  const [qr, setQr] = useState<{ name: string; url: string } | null>(null);
  // The same people picked again reuse the same IDs and keys (a retry of one
  // action); a different pick is a new action.
  const attempt = useRef<InviteAttempt | null>(null);
  // People already invited (any business), from Ol-ga; null until loaded.
  const [invited, setInvited] = useState<ImportedContact[] | null>(null);
  // For the Ol-ga names of the people who accepted.
  const [chats, setChats] = useState<Meeting[]>([]);
  const [batchId, setBatchId] = useState<string | null>(null);
  const [resending, setResending] = useState<string | null>(null);
  // One key per invitation being sent again, kept until it works.
  const resendKeys = useRef<Record<string, string>>({});
  // A withdraw or remove under way (link_id), and one key per action, kept
  // until it works.
  const [working, setWorking] = useState<string | null>(null);
  const actionKeys = useRef<Record<string, string>>({});

  const loadInvited = useCallback(() => {
    loadImportedContacts()
      .then((list) => {
        setInvited(list);
        if (!list.some((p) => p.invitation_status === 'ACCEPTED')) return;
        return coreApi.getMeetings().then((page) => setChats(page?.items ?? []));
      })
      .catch((e) => {
        const line = safeLogLine('Load invitations', e);
        if (line) console.warn(line);
      });
  }, []);

  useFocusEffect(
    useCallback(() => {
      loadInvited();
    }, [loadInvited]),
  );

  // Where each new invitation stands, read again when the member comes back
  // from sending the links.
  const loadBatch = useCallback(() => {
    if (!batchId) return;
    coreApi
      .getInviteBatch(batchId)
      .then((b) => {
        const status: Record<string, InvitationStatus> = {};
        for (const i of b.invitations) status[i.link_id] = i.status;
        setLinks((prev) => prev.map((l) => ({ ...l, status: status[l.link_id] ?? l.status })));
      })
      .catch((e) => {
        const line = safeLogLine('Load invitation batch', e);
        if (line) console.warn(line);
      });
  }, [batchId]);

  useEffect(() => {
    if (phase !== 'done') return;
    loadBatch();
    const sub = AppState.addEventListener('change', (state) => state === 'active' && loadBatch());
    return () => sub.remove();
  }, [phase, loadBatch]);

  // The tab bar hides under the keyboard, so its space is given to the list
  // while typing; otherwise only a row or two of results would show.
  const [typing, setTyping] = useState(false);
  useEffect(() => {
    const shown = Keyboard.addListener('keyboardDidShow', () => setTyping(true));
    const hidden = Keyboard.addListener('keyboardDidHide', () => setTyping(false));
    return () => {
      shown.remove();
      hidden.remove();
    };
  }, []);

  // Invited people by name, to mark them in the picker.
  const invitedByName = useMemo(() => {
    const map = new Map<string, InvitationStatus>();
    for (const c of invited ?? []) if (c.invitation_status && !map.has(c.label)) map.set(c.label, c.invitation_status);
    return map;
  }, [invited]);

  const start = async () => {
    setPhase('reading');
    try {
      if (!(await askForContactsAccess())) return setPhase('denied');
      setRaw(await readDeviceContacts());
      setPhase('pick');
    } catch {
      setPhase('intro');
      showDialog("Couldn't read your contacts", 'Please try again.', undefined, { icon: CircleAlert, tone: 'danger' });
    }
  };

  const toggle = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else if (next.size < INVITE_BATCH_MAX) next.add(id);
      return next;
    });

  // By name, email or number (digits only, so "+91 98" finds "+9198...").
  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return contacts;
    const digits = q.replace(/\D/g, '');
    // Best matches first: a name starting with the search, or a number ending
    // with the digits typed; then any other match. Stable within each group.
    const rank = (c: DeviceContact): number => {
      const name = c.name.toLowerCase();
      const phone = digits.length >= 3 && c.phone ? c.phone.replace(/\D/g, '') : '';
      if (name.startsWith(q) || (phone && phone.endsWith(digits))) return 0;
      if (name.includes(q) || (!!c.email && c.email.toLowerCase().includes(q)) || (phone && phone.includes(digits))) return 1;
      return 2;
    };
    return contacts
      .map((c) => ({ c, r: rank(c) }))
      .filter((x) => x.r < 2)
      .sort((x, y) => x.r - y.r)
      .map((x) => x.c);
  }, [contacts, search]);

  const pickDialCode = () =>
    showDialog(
      'Country code',
      'Used for numbers saved without one.',
      [
        ...DIAL_CODES.map((d) => ({
          text: `${d.country} (${d.code})`,
          onPress: () => {
            // The same people now have other numbers: a new attempt.
            attempt.current = null;
            setChosenCode(d.code);
          },
        })),
        { text: 'Cancel', style: 'cancel' as const },
      ],
    );
  const dialName = DIAL_CODES.find((d) => d.code === dialCode)?.country ?? '';

  const send = async () => {
    const people = contacts.filter((c) => selected.has(c.id));
    if (!people.length || busy) return;
    if (attempt.current?.signature !== attemptSignature(ventureId, people)) attempt.current = buildInviteAttempt(ventureId, people, Date.now(), memberId ?? undefined);
    const a = attempt.current;
    setBusy(true);
    try {
      if (!a.imported) {
        await withRetries((timeoutMs) => coreApi.importContacts(a.importRequest, { idempotencyKey: a.importKey, timeoutMs }));
        a.imported = true;
      }
      const batch = await withRetries((timeoutMs) => coreApi.createInviteBatch(a.batch, { idempotencyKey: a.batchKey, timeoutMs }));
      setLinks(batch.invitations.map((i) => ({ link_id: i.link_id, invitation_id: i.invitation_id, name: a.names[i.link_id] ?? '', url: inviteUrl(i.token), status: 'APPROVED' })));
      setBatchId(batch.batch_id);
      attempt.current = null;
      setSelected(new Set());
      setPhase('done');
    } catch (e) {
      const problem = inviteProblem(e);
      if (problem.restart) {
        attempt.current = null;
        setRetry(n => n + 1);
      }
      const line = safeLogLine('Send invitations', e);
      if (line) console.warn(line);
      showDialog("Couldn't create invitation links", problem.message, undefined, { icon: CircleAlert, tone: 'danger' });
    } finally {
      setBusy(false);
    }
  };

  const share = (link: Link) => {
    Share.share({ message: inviteMessage(link.url) }).catch(() => undefined);
  };

  // A new link for someone already invited: the old link stops working.
  const resend = async (person: ImportedContact) => {
    const invitationId = person.invitation_id;
    if (!invitationId || resending) return;
    const key = (resendKeys.current[invitationId] ??= newIdempotencyKey());
    setResending(invitationId);
    try {
      const sent = await withRetries((timeoutMs) => coreApi.resendInvitation(invitationId, INVITE_VALID_DAYS, { idempotencyKey: key, timeoutMs }));
      delete resendKeys.current[invitationId];
      loadInvited();
      share({ link_id: sent.link_id, invitation_id: sent.invitation_id, name: person.label, url: inviteUrl(sent.token) });
    } catch (e) {
      const line = safeLogLine('Resend invitation', e);
      if (line) console.warn(line);
      showDialog("Couldn't create a new link", resendProblem(e), undefined, { icon: CircleAlert, tone: 'danger' });
    } finally {
      setResending(null);
    }
  };

  // Withdraw: the link stops working and it leaves their inbox.
  const withdraw = async (person: Person) => {
    const invitationId = person.invitation_id;
    if (!invitationId || working) return;
    const keyName = `withdraw:${invitationId}`;
    const key = (actionKeys.current[keyName] ??= newIdempotencyKey());
    setWorking(person.link_id);
    try {
      await withRetries((timeoutMs) => coreApi.revokeInvitation(invitationId, { idempotencyKey: key, timeoutMs }));
      delete actionKeys.current[keyName];
      setLinks((prev) => prev.map((l) => (l.link_id === person.link_id ? { ...l, status: 'REVOKED' } : l)));
    } catch (e) {
      const line = safeLogLine('Withdraw invitation', e);
      if (line) console.warn(line);
      showDialog("Couldn't withdraw it", withdrawProblem(e), undefined, { icon: CircleAlert, tone: 'danger' });
    } finally {
      setWorking(null);
      loadInvited();
      loadBatch();
    }
  };

  // Remove: deletes the contact from Ol-ga for good.
  const remove = async (person: Person) => {
    if (working) return;
    const keyName = `remove:${person.link_id}`;
    const key = (actionKeys.current[keyName] ??= newIdempotencyKey());
    setWorking(person.link_id);
    try {
      await withRetries((timeoutMs) => coreApi.removeContact(person.link_id, { idempotencyKey: key, timeoutMs }));
      delete actionKeys.current[keyName];
      setLinks((prev) => prev.filter((l) => l.link_id !== person.link_id));
      setInvited((prev) => prev?.filter((c) => c.link_id !== person.link_id) ?? prev);
    } catch (e) {
      const line = safeLogLine('Remove contact', e);
      if (line) console.warn(line);
      showDialog("Couldn't remove them", removeProblem(e), undefined, { icon: CircleAlert, tone: 'danger' });
    } finally {
      setWorking(null);
      loadInvited();
    }
  };

  const confirmRemove = (person: Person) =>
    showDialog(
      `Remove ${person.name || 'this contact'}?`,
      'This removes the imported contact, their invitation link, and their scores from your network. Your existing chat stays.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Remove', style: 'destructive', onPress: () => remove(person) },
      ],
      { icon: Trash2, tone: 'danger' },
    );

  const manage = (person: Person) =>
    showDialog(person.name || 'Contact', undefined, [
      ...(canWithdraw(person.status) ? [{ text: 'Withdraw invite', onPress: () => withdraw(person) }] : []),
      { text: 'Remove contact', style: 'destructive' as const, onPress: () => confirmRemove(person) },
      { text: 'Cancel', style: 'cancel' as const },
    ]);

  const moreButton = (person: Person) => (
    <Pressable track="invite_person_more"
      onPress={() => manage(person)}
      disabled={!!working}
      hitSlop={10}
      style={styles.more}
      accessibilityRole="button"
      accessibilityLabel={`More for ${person.name}`}
    >
      <Ellipsis size={20} color={working === person.link_id ? colors.line : colors.muted} />
    </Pressable>
  );

  const message = (conversationId: string, memberId: string) =>
    navigation.getParent<NavigationProp<MainTabParamList>>()?.navigate('ChatTab', { screen: 'Conversation', params: { conversationId, memberId }, initial: false });

  const sentList =
    invited && invited.length > 0 ? (
      <View>
        {!manageOnly && <Text style={styles.section}>People you invited</Text>}
        {invited.map((p) => (
          <InvitedRow
            key={p.link_id}
            person={p}
            chats={chats}
            resending={resending}
            onResend={resend}
            onMessage={message}
            trailing={moreButton({ link_id: p.link_id, invitation_id: p.invitation_id, name: invitedName(p, chats), status: p.invitation_status })}
          />
        ))}
        <Text style={styles.footnote}>Resending cancels the old link.</Text>
      </View>
    ) : null;

  const header = <BackHeader onBack={() => navigation.goBack()} title={manageOnly ? 'People you invited' : phase === 'pick' ? 'Invite your contacts' : 'Invite people'} />;

  if (manageOnly) {
    return (
      <Screen>
        {header}
        {sentList ?? <Text style={styles.note}>{invited ? 'You haven’t invited anyone yet.' : 'Loading…'}</Text>}
      </Screen>
    );
  }

  if (phase === 'intro' || phase === 'reading') {
    return (
      <Screen>
        {header}
        <Card>
          <Text style={styles.title}>Invite people you know</Text>
          <Text style={styles.body}>
            Ol-ga checks phone numbers and email addresses to exclude existing members. Only the people you pick, up to {INVITE_BATCH_MAX} at a time, are imported with their
            name, their email or phone number, and their job title, company and city if you have them saved. Ol-ga uses them to show how well each person fits your business, and keeps them as long as its policy says.
          </Text>
        </Card>
        <Button track="continue" label="Continue" loading={phase === 'reading'} onPress={start} />
        {sentList}
      </Screen>
    );
  }

  if (phase === 'denied') {
    return (
      <Screen>
        {header}
        <Card>
          <Text style={styles.title}>Contacts are turned off</Text>
          <Text style={styles.body}>Allow Ol-ga to access your contacts in Settings, then return here to choose who to invite.</Text>
        </Card>
        <Button track="open_settings" label="Open settings" onPress={() => openPhoneSettings()} />
      </Screen>
    );
  }

  if (phase === 'done') {
    return (
      <Screen>
        {header}
        <Text style={styles.lead}>
          {links.length > 0 ? 'Your links are ready to share.' : 'No links to share.'}
        </Text>
        {links.map((l) => (
          <Card key={l.link_id}>
            <View>
              <Text style={styles.name}>{l.name}</Text>
              {l.status && <Text style={styles.note}>{INVITE_STATUS_LABEL[l.status]}</Text>}
            </View>
            <View style={styles.row}>
              {l.status !== 'REVOKED' && <Button track="invite_share_link" label="Share link" accessibilityLabel={`Share link for ${l.name}`} small onPress={() => share(l)} />}
              {l.status !== 'REVOKED' && <Button track="invite_show_qr" label="QR code" accessibilityLabel={`QR code for ${l.name}`} small variant="secondary" onPress={() => setQr({ name: l.name, url: l.url })} />}
              {moreButton({ link_id: l.link_id, invitation_id: l.invitation_id, name: l.name, status: l.status })}
            </View>
          </Card>
        ))}
        {links.length > 0 && <Text style={styles.note}>The links are shown only here. If you leave, use Resend to get a new one.</Text>}
        <Button track="done" label="Done" variant="secondary" onPress={() => navigation.goBack()} />
        <InviteQrSheet link={qr} onClose={() => setQr(null)} />
      </Screen>
    );
  }

  return (
    <Screen scroll={false} contentStyle={typing ? styles.typing : undefined}>
      {header}
      {!typing && <Text style={styles.lead}>Invite people you know to join Ol-ga and grow your network.</Text>}
      <TextInput
        value={search}
        onChangeText={setSearch}
        placeholder="Search by name, email or number"
        placeholderTextColor={colors.muted}
        style={styles.input}
        autoCorrect={false}
        accessibilityLabel="Search your contacts"
      />
      <Text style={styles.note}>
        {!current ? 'Checking who you can invite…'
          : current.failed ? 'Couldn’t check your contacts. Try again before inviting.'
          : contacts.length === 0 ? 'No eligible contacts to invite.'
          : `Pick up to ${INVITE_BATCH_MAX} people. ${selected.size} picked.`}
      </Text>
      {current?.failed && <Button track="try_again" label="Try again" onPress={() => setRetry(n => n + 1)} />}
      {current?.limited && <Text style={styles.note}>Only contacts checked within the lookup limit are shown.</Text>}
      <Pressable track="invite_country_code" onPress={pickDialCode} accessibilityRole="button" accessibilityLabel={`Country code for numbers without one: ${dialName} ${dialCode}. Change`}>
        <Text style={styles.note}>
          Numbers without a country code use {dialCode} ({dialName}). <Text style={styles.link}>Change</Text>
        </Text>
      </Pressable>
      <FlatList
        style={styles.flex}
        data={shown}
        keyExtractor={(c) => c.id}
        keyboardShouldPersistTaps="handled"
        renderItem={({ item }) => {
          const on = selected.has(item.id);
          const already = invitedByName.get(item.name);
          return (
            <Pressable track="invite_person_select"
              onPress={() => toggle(item.id)}
              style={styles.person}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: on }}
              accessibilityLabel={item.name}
            >
              <View style={[styles.box, on && styles.boxOn]}>{on && <Check size={14} color={colors.surface} strokeWidth={3} />}</View>
              <View style={styles.flex}>
                <Text style={styles.name}>
                  {item.name}
                </Text>
                <Text style={styles.note}>
                  {already
                    ? INVITE_STATUS_LABEL[already]
                    : item.email ?? (item.phone ? `${maskPhone(item.phone)}${item.assumedCode ? ` · ${dialCode} added` : ''}` : '')}
                </Text>
              </View>
            </Pressable>
          );
        }}
      />
      {/* Hidden while typing so the results get the room; back when the keyboard closes. */}
      {!typing && (
        <Button track="invite_create_links"
          label={selected.size ? `Create links (${selected.size})` : 'Select contacts'}
          loading={busy}
          disabled={!current || current.failed || selected.size === 0}
          onPress={send}
        />
      )}
    </Screen>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    flex: { flex: 1 },
    link: { color: colors.brand, fontWeight: semibold },
    typing: { paddingBottom: 12 },
    section: { fontSize: 14, fontWeight: semibold, color: colors.text, marginTop: 8 },
    lead: { fontSize: 14, lineHeight: 20, color: colors.text },
    title: { fontSize: 16, fontWeight: semibold, color: colors.text, marginBottom: 6 },
    body: { fontSize: 13, lineHeight: 19, color: colors.text },
    note: { fontSize: typeSize.supporting, lineHeight: 20, color: colors.muted },
    name: { fontSize: typeSize.body, fontWeight: semibold, color: colors.text },
    row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'flex-end', gap: 8, marginTop: 6 },
    more: { paddingVertical: 8, paddingLeft: 4 },
    footnote: { fontSize: typeSize.supporting, lineHeight: 20, color: colors.muted, marginTop: 16 },
    input: {
      backgroundColor: colors.surface,
      borderWidth: 1,
      borderColor: colors.line,
      borderRadius: radius.md,
      paddingHorizontal: 14,
      paddingVertical: 12,
      color: colors.text,
      fontSize: 15,
    },
    person: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10 },
    box: { width: 22, height: 22, borderRadius: 6, borderWidth: 1.5, borderColor: colors.outline, alignItems: 'center', justifyContent: 'center' },
    boxOn: { backgroundColor: colors.brand, borderColor: colors.brand },
  });
