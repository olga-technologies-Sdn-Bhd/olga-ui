import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useMemo, useRef, useState } from 'react';
import { Trash2 } from 'lucide-react-native';
import { StyleSheet, Text, View } from 'react-native';
import { ApiError, newIdempotencyKey } from '../../api/client';
import { coreApi } from '../../api/core';
import type { DeletionProof, Profile } from '../../api/types';
import { ContactVerificationSheet } from './ContactVerificationSheet';
import { BackHeader } from '../../components/BackHeader';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { Dialog, type DialogAction } from '../../components/Dialog';
import { Screen } from '../../components/Screen';
import { useAuth } from '../../context/AuthContext';
import { HomeStackParamList } from '../../navigation/types';
import { reportDeletionFailure } from '../../errors/deletionReports';
import { useDataExport, type ExportNotice } from '../../profile/useDataExport';
import { radius, ThemeColors } from '../../theme/colors';
import { useTheme } from '../../theme/ThemeContext';
import { fonts, semibold, typeSize } from '../../theme/typography';

type Props = NativeStackScreenProps<HomeStackParamList, 'DeleteAccount'>;

// DS 14.21 isn't in the corrected screens yet: built from the app's cards and
// copy rules. Says only what Core does today: the account leaves Ol-ga at once
// (hidden from matches, events and Commits) and the data is erased within 30 days.
const DELETED = [
  'Your profile and contact details',
  "What you're looking for",
  'Your requests and connections',
  'Your messages',
];

export function DeleteAccountScreen({ navigation }: Props) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { deleteAccount, memberId } = useAuth();
  const [prompt, setPrompt] = useState<'confirm' | ExportNotice | null>(null);
  const { exporting, chooseFormat } = useDataExport(memberId, setPrompt);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // One request: a retry or a double tap reuses the same key.
  const requestKey = useRef(newIdempotencyKey());
  const busy = useRef(false);
  const [profile, setProfile] = useState<Profile | null>(null);
  const lastProof = useRef<DeletionProof | null>(null);

  async function send(proof: DeletionProof) {
    if (busy.current) return;
    busy.current = true;
    setDeleting(true);
    setError(null);
    try {
      if (lastProof.current && lastProof.current.verification_token !== proof.verification_token)
        requestKey.current = newIdempotencyKey();
      lastProof.current = proof;
      // On success the app signs out and this screen goes away.
      await deleteAccount(requestKey.current, proof);
    } catch (e) {
      busy.current = false;
      setDeleting(false);
      setError(
        e instanceof ApiError && e.code === 'DELETION_STORAGE_UNAVAILABLE'
          ? 'This device could not save the deletion receipt. Please try again.'
          : "We couldn't confirm your deletion request. Try again."
      );
      throw e;
    }
  }

  async function verify() {
    setDeleting(true);
    setError(null);
    try { setProfile(await coreApi.getMyProfile()); }
    catch (e) {
      reportDeletionFailure('profile', 'none', e);
      setError('Could not load your account. Check your connection and try again.');
    }
    finally { setDeleting(false); }
  }

  function confirm() {
    if (!busy.current && !exporting && memberId) setPrompt('confirm');
  }

  const result = prompt === 'confirm' ? null : prompt;
  const dismiss = () => setPrompt(null);
  const actions: DialogAction[] = [];
  if (result?.status !== 'saved') {
    actions.push({
      label: result?.status === 'failed' ? 'Retry download' : result?.status === 'empty' ? 'Choose another format' : 'Download my data',
      kind: 'primary',
      onPress: () => { dismiss(); chooseFormat(); },
    });
  }
  actions.push(
    { label: 'Continue to verification', kind: 'destructive', onPress: () => { dismiss(); void verify(); } },
    { label: 'Cancel', kind: 'secondary', onPress: dismiss },
  );

  return (
    <Screen>
      <BackHeader onBack={() => navigation.goBack()} title="Delete account" />

      <Card>
        <Text style={styles.label}>What's deleted</Text>
        {DELETED.map((item) => (
          <View key={item} style={styles.item}>
            <View style={styles.dot} />
            <Text style={styles.body}>{item}</Text>
          </View>
        ))}
      </Card>

      <View style={styles.note}>
        <Text style={styles.body}>After you verify your identity, your account is deactivated and deletion starts automatically. You'll be signed out on this phone.</Text>
        <Text style={[styles.body, styles.strong]}>This can't be undone.</Text>
      </View>

      {exporting && <Text style={styles.body} accessibilityLiveRegion="polite">Preparing your data…</Text>}
      {error && <Text style={styles.error}>{error}</Text>}
      <Button track="delete_account_confirm" label={error ? 'Try again' : 'Delete account'} variant="danger" loading={deleting} disabled={exporting || !memberId} onPress={confirm} />
      <Button track="keep_my_account" label="Keep my account" variant="secondary" disabled={deleting || exporting} onPress={() => navigation.goBack()} />

      <Dialog
        visible={prompt !== null}
        icon={Trash2}
        tone={result?.status === 'saved' ? 'info' : 'warning'}
        title={result?.title ?? 'Delete your account?'}
        message={result
          ? `${result.message} Would you like to continue with account deletion?`
          : "Downloading your data is optional. After you verify your identity, deletion starts and can't be undone."}
        actions={actions}
        onDismiss={dismiss}
      />
      {profile && <ContactVerificationSheet provider={profile.email_verified ? 'EMAIL' : 'PHONE'} profile={profile}
        onConfirmed={send} onClose={() => { if (!busy.current) setProfile(null); }} />}
    </Screen>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    label: { fontFamily: fonts.monoBold, fontSize: 10, letterSpacing: 1.2, textTransform: 'uppercase', color: colors.muted, fontWeight: semibold, marginBottom: 6 },
    item: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 5 },
    dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: colors.danger },
    body: { fontSize: typeSize.supporting, lineHeight: 21, color: colors.text },
    strong: { fontFamily: fonts.bodyBold, fontWeight: semibold, marginTop: 6 },
    note: { backgroundColor: colors.accentSoft, borderRadius: radius.md, padding: 14 },
    error: { fontSize: 12, lineHeight: 18, color: colors.danger, textAlign: 'center' },
  });
