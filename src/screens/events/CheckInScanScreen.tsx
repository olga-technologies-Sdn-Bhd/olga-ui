import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { CircleCheck, CircleAlert, X } from 'lucide-react-native';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Linking, PermissionsAndroid, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Pressable } from '../../components/Pressable';
import { OlgaSpinner } from '../../components/OlgaSpinner';
import CameraKit, { Camera, CameraType } from 'react-native-camera-kit';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ApiError, INVALID_RESPONSE, newIdempotencyKey } from '../../api/client';
import { coreApi } from '../../api/core';
import { Button } from '../../components/Button';
import { useEvents } from '../../context/EventsContext';
import { readCheckInCode } from '../../events/checkInCode';
import { EventsStackParamList } from '../../navigation/types';
import { ThemeColors } from '../../theme/colors';
import { useTheme } from '../../theme/ThemeContext';
import { fonts, semibold, typeSize } from '../../theme/typography';
import { haptics } from '../../utils/haptics';

type Props = NativeStackScreenProps<EventsStackParamList, 'CheckInScan'>;

type Phase = 'asking' | 'denied' | 'scanning' | 'checking' | 'done' | 'failed';

const FRAME = 240;

// What a check-in failure means for the member (Core's codes).
function problemFor(e: unknown): { title: string; body: string; retry: boolean } {
  const code = e instanceof ApiError ? e.code : undefined;
  switch (code) {
    case 'CHECK_IN_TOKEN_INVALID':
      return { title: "That code didn't work", body: 'Scan the check-in code shown at this event’s venue.', retry: true };
    case 'EVENT_REGISTRATION_REQUIRED':
      return { title: 'Register first', body: 'Register for this event, then scan the code again.', retry: false };
    case 'CHECK_IN_NOT_OPEN':
      return { title: 'Check-in isn’t open yet', body: 'It opens 2 hours before the event starts.', retry: false };
    case 'CHECK_IN_CLOSED':
      return { title: 'Check-in has closed', body: 'This event has ended.', retry: false };
    case 'EVENT_NOT_FOUND':
      return { title: 'Event not found', body: 'This event may have been cancelled.', retry: false };
    default:
      return e instanceof ApiError && e.status > 0
        ? { title: "Couldn't check you in", body: 'Something went wrong on our side. Try again in a moment.', retry: true }
        : { title: "Couldn't connect", body: 'Check your connection and try again.', retry: true };
  }
}

// Scan the venue's QR to check in. The camera only reads Ol-ga check-in
// codes for this event; nothing is saved. Then a clear success or a reason.
export function CheckInScanScreen({ navigation, route }: Props) {
  const { eventId } = route.params;
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const insets = useSafeAreaInsets();
  const { getEvent, confirmCheckIn } = useEvents();
  const event = getEvent(eventId);
  const [phase, setPhase] = useState<Phase>('asking');
  const [problem, setProblem] = useState<{ title: string; body: string; retry: boolean } | null>(null);
  const [hint, setHint] = useState<string | null>(null);
  const handled = useRef(false);
  const returningFromSettings = useRef(false);
  // One key per token, so a retry of the same scan is the same check-in.
  const keys = useRef<Record<string, string>>({});

  // Android asks here; iOS asks the first time the camera opens.
  useEffect(() => {
    let live = true;
    const checkCamera = async (request: boolean) => {
      let ok = true;
      try {
        if (Platform.OS === 'android') {
          const permission = PermissionsAndroid.PERMISSIONS.CAMERA;
          ok = request
            ? (await PermissionsAndroid.request(permission)) === PermissionsAndroid.RESULTS.GRANTED
            : await PermissionsAndroid.check(permission);
        } else {
          ok = await CameraKit.requestDeviceCameraAuthorization?.() ?? true;
        }
      } catch {
        ok = false;
      }
      if (live) setPhase(ok ? 'scanning' : 'denied');
    };
    void checkCamera(true);
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'active' || !returningFromSettings.current) return;
      returningFromSettings.current = false;
      void checkCamera(false);
    });
    return () => {
      live = false;
      subscription.remove();
    };
  }, []);

  const checkIn = useCallback(
    async (token: string) => {
      setPhase('checking');
      keys.current[token] ??= newIdempotencyKey();
      try {
        const result = await coreApi.checkInToEvent(eventId, token, { idempotencyKey: keys.current[token], timeoutMs: 20000 });
        if (result?.event_id !== eventId || result.status !== 'CHECKED_IN') {
          throw new ApiError(200, INVALID_RESPONSE, 'Unexpected check-in response');
        }
        haptics.success();
        setPhase('done');
        confirmCheckIn(eventId);
      } catch (e) {
        const line = e instanceof ApiError ? `Check-in failed (${e.code}), correlation_id=${e.correlationId}` : 'Check-in failed (network)';
        console.warn(line);
        setProblem(problemFor(e));
        setPhase('failed');
      }
    },
    [eventId, confirmCheckIn]
  );

  const onRead = (raw: string) => {
    if (handled.current) return;
    const code = readCheckInCode(raw);
    if (!code) {
      setHint('Scan the Ol-ga check-in QR code at the venue.');
      return;
    }
    if (code.eventId !== eventId) {
      setHint('That code is for a different event.');
      return;
    }
    handled.current = true;
    haptics.tick();
    checkIn(code.token);
  };

  const scanAgain = () => {
    handled.current = false;
    setProblem(null);
    setHint(null);
    setPhase('scanning');
  };

  const close = () => navigation.goBack();

  if (phase === 'done' || phase === 'failed') {
    const ok = phase === 'done';
    return (
      <ScrollView
        style={styles.result}
        contentContainerStyle={[styles.resultContent, { paddingTop: insets.top + 24, paddingBottom: insets.bottom + 24 }]}
      >
        <View style={styles.resultBody} accessibilityLiveRegion="polite">
          <View style={[styles.badge, ok ? styles.badgeOk : styles.badgeBad]}>
            {ok ? <CircleCheck size={40} color={colors.positive} strokeWidth={2} /> : <CircleAlert size={40} color={colors.danger} strokeWidth={2} />}
          </View>
          <Text style={styles.resultTitle}>{ok ? 'Checked in' : problem?.title}</Text>
          <Text style={styles.resultText}>
            {ok ? [event?.venue, event?.name].filter(Boolean).join(' · ') : problem?.body}
          </Text>
        </View>
        <View style={styles.resultActions}>
          {!ok && problem?.retry && <Button track="scan_again" label="Scan again" onPress={scanAgain} />}
          <Button track="close" label={ok ? 'Done' : 'Close'} variant={ok ? 'primary' : 'secondary'} onPress={close} />
        </View>
      </ScrollView>
    );
  }

  return (
    <View style={styles.page}>
      {phase === 'scanning' || phase === 'checking' ? (
        <Camera
          style={StyleSheet.absoluteFill}
          cameraType={CameraType.Back}
          scanBarcode={phase === 'scanning'}
          allowedBarcodeTypes={['qr']}
          onReadCode={(e) => onRead(e.nativeEvent.codeStringValue)}
          showFrame={false}
        />
      ) : null}

      {/* A dimmed surround with a clear square to aim at. */}
      <View style={StyleSheet.absoluteFill} pointerEvents="none">
        <View style={styles.dim} />
        <View style={styles.middle}>
          <View style={styles.dim} />
          <View style={styles.frame}>
            <View style={[styles.corner, styles.tl]} />
            <View style={[styles.corner, styles.tr]} />
            <View style={[styles.corner, styles.bl]} />
            <View style={[styles.corner, styles.br]} />
          </View>
          <View style={styles.dim} />
        </View>
        <View style={styles.dim} />
      </View>

      <View style={[styles.top, { paddingTop: insets.top + 8 }]}>
        <Pressable track="close" onPress={close} hitSlop={12} style={styles.closeBtn} accessibilityRole="button" accessibilityLabel="Close">
          <X size={22} color="#FFFFFF" />
        </Pressable>
      </View>

      <View style={[styles.bottom, { paddingBottom: insets.bottom + 32 }]}>
        <Text style={styles.title}>Check in</Text>
        {phase === 'asking' && <Text style={styles.text}>Waiting for camera access…</Text>}
        {phase === 'denied' && (
          <>
            <Text style={styles.text}>Ol-ga needs the camera to scan the check-in code. Allow it in Settings.</Text>
            {hint && <Text style={styles.text} accessibilityLiveRegion="polite">{hint}</Text>}
            <Button track="open_settings" label="Open Settings" variant="secondary" style={styles.settings} onPress={() => {
              returningFromSettings.current = true;
              setHint(null);
              Linking.openSettings().catch(() => {
                returningFromSettings.current = false;
                setHint("Couldn't open Settings. Open your phone’s Settings to allow camera access.");
              });
            }} />
          </>
        )}
        {phase === 'scanning' && <Text style={styles.text}>{hint ?? 'Scan the Ol-ga code at the entrance.'}</Text>}
        {phase === 'checking' && (
          <View style={styles.checking}>
            <OlgaSpinner color="#FFFFFF" />
            <Text style={styles.text}>Checking you in…</Text>
          </View>
        )}
      </View>
    </View>
  );
}

const CORNER = 28;
const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    page: { flex: 1, backgroundColor: '#000000' },
    dim: { flex: 1, backgroundColor: 'rgba(0,0,0,0.55)' },
    middle: { flexDirection: 'row', height: FRAME },
    frame: { width: FRAME, height: FRAME },
    corner: { position: 'absolute', width: CORNER, height: CORNER, borderColor: '#FFFFFF' },
    tl: { top: 0, left: 0, borderTopWidth: 3, borderLeftWidth: 3, borderTopLeftRadius: 16 },
    tr: { top: 0, right: 0, borderTopWidth: 3, borderRightWidth: 3, borderTopRightRadius: 16 },
    bl: { bottom: 0, left: 0, borderBottomWidth: 3, borderLeftWidth: 3, borderBottomLeftRadius: 16 },
    br: { bottom: 0, right: 0, borderBottomWidth: 3, borderRightWidth: 3, borderBottomRightRadius: 16 },
    top: { position: 'absolute', top: 0, left: 0, right: 0, paddingHorizontal: 16 },
    closeBtn: { width: 40, height: 40, borderRadius: 20, backgroundColor: 'rgba(0,0,0,0.4)', alignItems: 'center', justifyContent: 'center' },
    bottom: { position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: 28, alignItems: 'center', gap: 8 },
    title: { fontFamily: fonts.headingBold, fontSize: 20, fontWeight: semibold, color: '#FFFFFF', textAlign: 'center' },
    text: { fontSize: 14, lineHeight: 20, color: 'rgba(255,255,255,0.85)', textAlign: 'center' },
    checking: { flexDirection: 'row', alignItems: 'center', gap: 10 },
    settings: { marginTop: 8, alignSelf: 'stretch' },
    result: { flex: 1, backgroundColor: colors.bg },
    resultContent: { flexGrow: 1, paddingHorizontal: 24, gap: 24 },
    resultBody: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', gap: 12 },
    badge: { width: 84, height: 84, borderRadius: 42, alignItems: 'center', justifyContent: 'center', marginBottom: 8 },
    badgeOk: { backgroundColor: colors.positiveSoft },
    badgeBad: { backgroundColor: colors.surface2 },
    resultTitle: { fontFamily: fonts.headingBold, fontSize: typeSize.title, fontWeight: semibold, color: colors.text, textAlign: 'center' },
    resultText: { fontSize: 15, lineHeight: 22, color: colors.muted, textAlign: 'center', maxWidth: 320 },
    resultActions: { gap: 10 },
  });
