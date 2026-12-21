import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useEffect, useMemo, useState } from 'react';
import { Ban, Bell, BriefcaseBusiness, Camera, ChevronRight, Download, Eye, FileText, Hash, LogOut, LucideIcon, Mail, Phone, Search, Server, ShieldCheck } from 'lucide-react-native';
import { Platform, StyleSheet, Text, View } from 'react-native';
import { Pressable } from '../../components/Pressable';
import { coreApi } from '../../api/core';
import type { ContactProvider, Profile } from '../../api/types';
import { ContactVerificationSheet } from './ContactVerificationSheet';
import { Avatar } from '../../components/Avatar';
import { BackHeader } from '../../components/BackHeader';
import { BottomSheet, SheetGroup, SheetOption } from '../../components/BottomSheet';
import { Card } from '../../components/Card';
import { Screen } from '../../components/Screen';
import { ThemePicker } from '../../components/ThemePicker';
import { APP_ENV, PRIVACY_URL, TEAM_TOOLS, TERMS_URL } from '../../config/env';
import { useAuth } from '../../context/AuthContext';
import { useLive } from '../../context/LiveContext';
import { cleanIntentText } from '../../utils/intentText';
import { clearPictureError, PictureSource, pickMyPicture, removeMyPicture, useMyPicture } from '../../profile/myPicture';
import { HomeStackParamList } from '../../navigation/types';
import { ThemeColors } from '../../theme/colors';
import { useTheme } from '../../theme/ThemeContext';
import { fonts, semibold } from '../../theme/typography';
import { showDialog } from '../../components/DialogHost';
import { openLink } from '../../errors/openLink';
import { downloadMyData } from '../../profile/exportMyData';

type Props = NativeStackScreenProps<HomeStackParamList, 'Profile'>;

// Not in the client prototype — built from the same cards, eyebrow labels and
// `.switch` toggle used on the Filters screen so it reads as the same app.
export function ProfileScreen({ navigation }: Props) {
  const { name, email, mobile, memberId, logOut, contactUpdated } = useAuth();
  const { colors } = useTheme();
  const { intentText } = useLive();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const [loggingOut, setLoggingOut] = useState(false);
  // The server only ever returns the masked number, so that is what a
  // reinstall, a new device or a fresh sign-in shows.
  const [contactProfile, setContactProfile] = useState<Profile | null>(null);
  const [contactProvider, setContactProvider] = useState<ContactProvider | null>(null);
  const [loadingContact, setLoadingContact] = useState(false);
  const picture = useMyPicture(memberId);
  const [photoSheet, setPhotoSheet] = useState(false);
  const photoBusy = picture.busy !== null;
  const [exporting, setExporting] = useState(false);

  async function exportData() {
    setExporting(true);
    try {
      if ((await downloadMyData()) === 'saved') {
        showDialog('Done', Platform.OS === 'android' ? 'Your data is in your Downloads folder.' : 'Your data file was saved or shared.', undefined, { icon: Download });
      }
    } catch {
      showDialog("Couldn't download your data", 'Check your connection and try again.');
    } finally {
      setExporting(false);
    }
  }

  useEffect(() => {
    if (!memberId) return;
    let active = true;
    coreApi
      .getMyProfile()
      .then((profile) => {
        if (active) setContactProfile(profile);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [memberId]);

  async function openContact(provider: ContactProvider) {
    if (loadingContact || !memberId) return;
    setLoadingContact(true);
    try {
      const profile = await coreApi.getMyProfile();
      setContactProfile(profile);
      setContactProvider(provider);
    } catch {
      showDialog('Could not load account details', 'Check your connection and try again.');
    } finally {
      setLoadingContact(false);
    }
  }

  async function contactSaved(profile: Profile, provider: ContactProvider, value: string) {
    setContactProfile(profile);
    setContactProvider(null);
    let signedOut = false;
    try {
      signedOut = await contactUpdated(profile, provider, value);
    } catch {
      await logOut().catch(() => {});
      signedOut = true;
    }
    showDialog('Contact verified', signedOut ? 'Your details are updated. Sign in again with your registered contact.' : 'Your account details have been updated.', undefined, { icon: ShieldCheck });
  }

  function openPhotoSheet() {
    if (photoBusy) return;
    clearPictureError();
    setPhotoSheet(true);
  }

  // iOS can't present the picker while the sheet is still sliding away.
  function choosePhoto(source: PictureSource) {
    setPhotoSheet(false);
    setTimeout(() => pickMyPicture(source), Platform.OS === 'ios' ? 500 : 0);
  }

  function confirmRemovePhoto() {
    setPhotoSheet(false);
    setTimeout(
      () =>
        showDialog('Remove your photo?', 'Your initials will show instead.', [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Remove', style: 'destructive', onPress: () => removeMyPicture() },
        ]),
      Platform.OS === 'ios' ? 400 : 0
    );
  }

  function confirmLogOut() {
    showDialog('Sign out?', 'You can sign back in with the same sign-in method.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Sign out',
        style: 'destructive',
        onPress: async () => {
          setLoggingOut(true);
          try {
            await logOut();
          } finally {
            setLoggingOut(false);
          }
        },
      },
    ], { icon: LogOut });
  }

  return (
    <Screen>
      <BackHeader onBack={() => navigation.goBack()} title="Account" />

      <View style={styles.identity}>
        <Pressable track="profile_photo"
          onPress={openPhotoSheet}
          accessibilityRole="button"
          accessibilityLabel={picture.hasPicture ? 'Change your photo' : 'Add a photo'}
          style={({ pressed }) => pressed && styles.pressed}
        >
          <Avatar
            own
            initials={(name ?? '?').slice(0, 1).toUpperCase()}
            size="xl"
            previewUri={picture.preview}
            busy={photoBusy}
          />
          <View style={styles.cameraBadge}>
            <Camera size={14} color={colors.onBrand} strokeWidth={2.2} />
          </View>
        </Pressable>
        <View style={styles.who}>
          <Text style={styles.h2}>{name ?? 'Your profile'}</Text>
          {email && <Text style={styles.sub}>{email}</Text>}
        {picture.busy === 'uploading' && <Text style={styles.sub}>Uploading your photo…</Text>}
        {picture.busy === 'processing' && <Text style={styles.sub}>Checking your photo…</Text>}
        {picture.busy === 'removing' && <Text style={styles.sub}>Removing your photo…</Text>}
        {picture.slow && !photoBusy && <Text style={styles.sub}>Your photo is still being prepared. It will appear shortly.</Text>}
        {picture.error && (
          <Text style={styles.photoError} accessibilityLiveRegion="polite">
            {picture.error}
          </Text>
        )}
        </View>
      </View>

      <BottomSheet visible={photoSheet} onClose={() => setPhotoSheet(false)} title="Your photo" subtitle="Other members see it next to your name once you are connected.">
        <SheetGroup>
          <SheetOption track="take_a_photo" label="Take a photo" onPress={() => choosePhoto('camera')} />
          <SheetOption track="choose_from_your_photos" label="Choose from your photos" onPress={() => choosePhoto('library')} />
          {picture.hasPicture && <SheetOption track="remove_photo" label="Remove photo" danger onPress={confirmRemovePhoto} />}
        </SheetGroup>
      </BottomSheet>

      <Text style={styles.sectionTitle}>Profile</Text>
      <Card style={styles.list}>
        <Pressable track="profile_setup"
          onPress={() => navigation.navigate('ProfileSetup')}
          accessibilityRole="button"
          style={({ pressed }) => [styles.row, pressed && styles.pressed]}
        >
          <RowIcon icon={BriefcaseBusiness} styles={styles} colors={colors} />
          <View style={styles.rowText}>
            <Text style={styles.label}>Edit profile</Text>
          </View>
          <ChevronRight size={18} color={colors.muted} />
        </Pressable>
        <View style={styles.divider} />
        <Pressable track="how_you_appear"
          onPress={() => navigation.navigate('HowYouAppear')}
          accessibilityRole="button"
          style={({ pressed }) => [styles.row, pressed && styles.pressed]}
        >
          <RowIcon icon={Eye} styles={styles} colors={colors} />
          <View style={styles.rowText}>
            <Text style={styles.label}>How you appear</Text>
          </View>
          <ChevronRight size={18} color={colors.muted} />
        </Pressable>
        <View style={styles.divider} />
        {/* Intent is edited in the Go Live filter. */}
        <Pressable track="profile_go_live"
          onPress={() => navigation.getParent()?.navigate('GoLiveTab', { screen: 'Filters' })}
          accessibilityRole="button"
          style={({ pressed }) => [styles.row, pressed && styles.pressed]}
        >
          <RowIcon icon={Search} styles={styles} colors={colors} />
          <View style={styles.rowText}>
            <Text style={styles.label}>Intent</Text>
            {!cleanIntentText(intentText) && <Text style={styles.rowSub}>{intentText.trim() ? 'Update your intent before going live' : 'Who you want to meet'}</Text>}
          </View>
          <ChevronRight size={18} color={colors.muted} />
        </Pressable>
      </Card>

      <Text style={styles.sectionTitle}>Account details</Text>
      <Card style={styles.list}>
        <ContactRow icon={Mail} label="Email" value={contactProfile?.email_hint ?? email} verified={contactProfile?.email_verified} onPress={() => openContact('EMAIL')} styles={styles} colors={colors} />
        <View style={styles.divider} />
        <ContactRow icon={Phone} label="Mobile" value={contactProfile?.phone_hint ?? mobile} verified={contactProfile?.phone_verified} onPress={() => openContact('PHONE')} styles={styles} colors={colors} />
        <View style={styles.divider} />
        <Row icon={Hash} label="Member ID" value={memberId} styles={styles} colors={colors} small />
        {/* Which backend this build talks to. For the team only: production
            builds never show it. */}
        {TEAM_TOOLS && (
          <>
            <View style={styles.divider} />
            <Row icon={Server} label="Environment" value={APP_ENV} styles={styles} colors={colors} small />
          </>
        )}
      </Card>

      <Text style={styles.sectionTitle}>Privacy and safety</Text>
      <Card style={styles.list}>
        <Pressable track="notifications"
          onPress={() => navigation.navigate('Notifications')}
          accessibilityRole="button"
          style={({ pressed }) => [styles.row, pressed && styles.pressed]}
        >
          <RowIcon icon={Bell} styles={styles} colors={colors} />
          <View style={styles.rowText}>
            <Text style={styles.label}>Notifications</Text>
          </View>
          <ChevronRight size={18} color={colors.muted} />
        </Pressable>
        <View style={styles.divider} />
        <Pressable track="blocked_members"
          onPress={() => navigation.navigate('BlockedMembers')}
          accessibilityRole="button"
          style={({ pressed }) => [styles.row, pressed && styles.pressed]}
        >
          <RowIcon icon={Ban} styles={styles} colors={colors} />
          <View style={styles.rowText}>
            <Text style={styles.label}>Blocked people</Text>
          </View>
          <ChevronRight size={18} color={colors.muted} />
        </Pressable>
        <View style={styles.divider} />
        <Pressable track="discovery"
          onPress={() => navigation.navigate('Discovery')}
          accessibilityRole="button"
          style={({ pressed }) => [styles.row, pressed && styles.pressed]}
        >
          <RowIcon icon={Search} styles={styles} colors={colors} />
          <View style={styles.rowText}>
            <Text style={styles.label}>Who can see me</Text>
          </View>
          <ChevronRight size={18} color={colors.muted} />
        </Pressable>
        {[
          { icon: ShieldCheck, label: 'Privacy notice', sub: 'What Ol-ga collects and why', url: PRIVACY_URL },
          { icon: FileText, label: 'Terms of use', sub: 'The rules for using Ol-ga', url: TERMS_URL },
        ].map((link) => (
          <View key={link.url}>
            <View style={styles.divider} />
            <Pressable track="profile_link"
              onPress={() => openLink(link.url)}
              accessibilityRole="link"
              style={({ pressed }) => [styles.row, pressed && styles.pressed]}
            >
              <RowIcon icon={link.icon} styles={styles} colors={colors} />
              <View style={styles.rowText}>
                <Text style={styles.label}>{link.label}</Text>
              </View>
              <ChevronRight size={18} color={colors.muted} />
            </Pressable>
          </View>
        ))}
        {/* Dev builds only until Core checks the member's token on this route. */}
        {TEAM_TOOLS && (
          <>
            <View style={styles.divider} />
            <Pressable track="download_my_data"
              onPress={exportData}
              disabled={exporting}
              accessibilityRole="button"
              accessibilityState={{ busy: exporting }}
              style={({ pressed }) => [styles.row, (pressed || exporting) && styles.pressed]}
            >
              <RowIcon icon={Download} styles={styles} colors={colors} />
              <View style={styles.rowText}>
                <Text style={styles.label}>{exporting ? 'Preparing your data…' : 'Download my data'}</Text>
              </View>
              <ChevronRight size={18} color={colors.muted} />
            </Pressable>
          </>
        )}
      </Card>

      <Text style={styles.sectionTitle}>Display</Text>
      <Card style={styles.list}>
        <ThemePicker />
      </Card>

      <Card style={styles.list}>
        <Pressable track="sign_out"
          onPress={confirmLogOut}
          disabled={loggingOut}
          accessibilityRole="button"
          style={({ pressed }) => [styles.row, pressed && styles.pressed]}
        >
          <View style={styles.rowIcon}>
            <LogOut size={18} color={colors.danger} strokeWidth={2} />
          </View>
          <Text style={[styles.label, styles.flex, { color: colors.danger }]}>{loggingOut ? 'Signing out…' : 'Sign out'}</Text>
        </Pressable>
      </Card>
      {contactProvider && contactProfile && (
        <ContactVerificationSheet provider={contactProvider} profile={contactProfile} onClose={() => setContactProvider(null)} onSaved={contactSaved} />
      )}
      <Pressable track="delete_account"
        onPress={() => navigation.navigate('DeleteAccount')}
        accessibilityRole="button"
        hitSlop={8}
        style={({ pressed }) => [styles.delete, pressed && styles.pressed]}
      >
        <Text style={styles.deleteLabel}>Delete account</Text>
      </Pressable>
    </Screen>
  );
}

function ContactRow({ icon, label, value, verified, onPress, styles, colors }: {
  icon: LucideIcon;
  label: string;
  value: string | null;
  verified?: boolean;
  onPress: () => void;
  styles: ReturnType<typeof makeStyles>;
  colors: ThemeColors;
}) {
  const action = value ? (verified ? 'Change' : 'Verify now') : 'Add & verify';
  return (
    <Pressable track={`profile_${label.toLowerCase()}_contact`} onPress={onPress} accessibilityRole="button" accessibilityLabel={`${label}: ${action}`} style={({ pressed }) => [styles.row, pressed && styles.pressed]}>
      <RowIcon icon={icon} styles={styles} colors={colors} />
      <View style={styles.rowText}>
        <Text style={styles.label}>{label}{verified === true ? ' · Verified' : value && verified === false ? ' · Unverified' : ''}</Text>
        <Text style={styles.rowSub} numberOfLines={1} ellipsizeMode="middle">{value ?? 'Not added'}</Text>
      </View>
      <Text style={{ color: colors.brand, fontSize: 13 }}>{action}</Text>
      <ChevronRight size={18} color={colors.muted} />
    </Pressable>
  );
}

function Row({
  icon,
  label,
  value,
  styles,
  colors,
  small,
}: {
  icon: LucideIcon;
  label: string;
  value: string | null;
  styles: ReturnType<typeof makeStyles>;
  colors: ThemeColors;
  small?: boolean;
}) {
  return (
    <View style={styles.row}>
      <RowIcon icon={icon} styles={styles} colors={colors} />
      <Text style={styles.label}>{label}</Text>
      <Text style={[styles.value, small && styles.valueSmall]} numberOfLines={1} ellipsizeMode="middle">
        {value ?? '—'}
      </Text>
    </View>
  );
}

// A menu row's leading icon, in the brand colour (like a settings list).
function RowIcon({ icon: Icon, styles, colors }: { icon: LucideIcon; styles: ReturnType<typeof makeStyles>; colors: ThemeColors }) {
  return (
    <View style={styles.rowIcon}>
      <Icon size={18} color={colors.text} strokeWidth={1.9} />
    </View>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  // Compact, like a settings page in X or Revolut: photo beside the name.
  identity: { alignItems: 'center', gap: 6, marginTop: 4 },
  who: { alignItems: 'center', gap: 2, marginTop: 6 },
  h2: { fontFamily: fonts.headingExtraBold, fontSize: 22, fontWeight: semibold, color: colors.text },
  sub: { fontSize: 13, color: colors.muted, textAlign: 'center' },
  cameraBadge: {
    position: 'absolute',
    right: 0,
    bottom: 0,
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: colors.accent,
    borderWidth: 2,
    borderColor: colors.bg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  photoError: { fontSize: 12, color: colors.danger, textAlign: 'center' },
  sectionTitle: { fontFamily: fonts.bodyBold, fontSize: 13, letterSpacing: 0.2, color: colors.text, fontWeight: semibold, marginTop: 6, marginBottom: -10, marginLeft: 4 },
  list: { paddingVertical: 0 },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, paddingVertical: 11, minHeight: 44 },
  rowText: { flex: 1 },
  flex: { flex: 1 },
  rowSub: { fontSize: 12, color: colors.muted, marginTop: 1 },
  rowIcon: { width: 20, alignItems: 'center' },
  pressed: { opacity: 0.7 },
  label: { fontSize: 14, color: colors.text },
  // Takes the rest of the row, so the label stays beside its icon.
  value: { flex: 1, fontSize: 12.5, color: colors.muted, textAlign: 'right' },
  valueSmall: { fontSize: 11 },
  divider: { height: StyleSheet.hairlineWidth, backgroundColor: colors.line, marginLeft: 32 },
  delete: { alignSelf: 'center', paddingVertical: 4 },
  deleteLabel: { fontSize: 12.5, color: colors.muted },
});
