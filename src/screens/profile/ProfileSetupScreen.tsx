import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { ComponentRef, useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { ApiError } from '../../api/client';
import { coreApi } from '../../api/core';
import type { Profile } from '../../api/types';
import { BackHeader } from '../../components/BackHeader';
import { Button } from '../../components/Button';
import { IntentTextInput } from '../../components/IntentTextInput';
import { cleanIntentText } from '../../utils/intentText';
import { ChatBubble } from '../../components/ChatBubble';
import { ChatComposer } from '../../components/ChatComposer';
import { Screen, useTabContentBottom } from '../../components/Screen';
import { useAuth } from '../../context/AuthContext';
import { HomeStackParamList } from '../../navigation/types';
import { ThemeColors } from '../../theme/colors';
import { useTheme } from '../../theme/ThemeContext';

type Props = NativeStackScreenProps<HomeStackParamList, 'ProfileSetup'>;

type Step = 'loading' | 'unavailable' | 'headline' | 'summary' | 'saving' | 'done';

const HEADLINE_MAX = 240;

// Ol-ga asks for the two things matches see before a Commit is accepted:
// headline, then summary. Same chat pattern as sign-up. Role has no agreed
// list yet, so it is sent back unchanged.
export function ProfileSetupScreen({ navigation }: Props) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const paddingBottom = useTabContentBottom();
  const { name } = useAuth();
  const firstName = name?.trim().split(/\s+/)[0] ?? '';
  const [step, setStep] = useState<Step>('loading');
  const [profile, setProfile] = useState<Profile | null>(null);
  const [headline, setHeadline] = useState<string | null>(null);
  const [summary, setSummary] = useState<string | null>(null);
  const [summaryDraft, setSummaryDraft] = useState('');
  const [failed, setFailed] = useState(false);
  const scroller = useRef<ComponentRef<typeof ScrollView>>(null);

  useEffect(() => {
    let active = true;
    coreApi
      .getMyProfile()
      .then((loaded) => {
        if (!active) return;
        setProfile(loaded);
        setStep('headline');
      })
      .catch(() => {
        if (active) setStep('unavailable');
      });
    return () => {
      active = false;
    };
  }, []);

  function answerHeadline(value: string) {
    setHeadline(value.slice(0, HEADLINE_MAX));
    setSummaryDraft(profile?.professional_summary ?? '');
    setStep('summary');
  }

  async function answerSummary(value: string) {
    const next = cleanIntentText(value);
    if (!next) return;
    setSummary(next);
    await save(headline ?? '', next);
  }

  async function save(nextHeadline: string, nextSummary: string) {
    if (!profile) return;
    setStep('saving');
    setFailed(false);
    try {
      // Full replace: every field goes back, including the ones not asked here.
      await coreApi.updateMyProfile(
        {
          display_name: profile.display_name ?? '',
          headline: nextHeadline || undefined,
          professional_summary: nextSummary || undefined,
          role_category: profile.role_category,
          visibility: profile.visibility,
        },
        profile.etag
      );
      setStep('done');
    } catch (e) {
      if (e instanceof ApiError) console.warn(`Profile update failed (${e.code}), correlation_id=${e.correlationId}`);
      setFailed(true);
      setStep('summary');
    }
  }

  const currentHeadline = profile?.headline?.trim();
  const currentSummary = profile?.professional_summary?.trim();
  const askedSummary = step === 'summary' || step === 'saving' || step === 'done';

  return (
    <Screen scroll={false} style={styles.ground} contentStyle={styles.screen}>
      <BackHeader onBack={() => navigation.goBack()} title="Your introduction" />

      <ScrollView
        ref={scroller}
        style={styles.thread}
        contentContainerStyle={[styles.chatStack, { paddingBottom }]}
        keyboardShouldPersistTaps="handled"
        onContentSizeChange={() => scroller.current?.scrollToEnd({ animated: true })}
      >
        <View style={styles.messages}>
          <ChatBubble
            from="them"
            text={`${firstName ? `${firstName}, let` : 'Let'} me help you with your introduction. Two quick questions, and relevant people will know who they're meeting.`}
          />
          {step === 'loading' && <ChatBubble from="them" text="One moment while I find what you've told me so far…" />}
          {step === 'unavailable' && (
            <ChatBubble from="them" text="I'm having trouble reaching your introduction right now. Please come back to this in a moment." />
          )}

          {profile && (
            <ChatBubble
              from="them"
              text={
                currentHeadline
                  ? `First, your work. Right now it says “${currentHeadline}”. Send me a new line, or keep it as it is.`
                  : "First, your work. What's your role, and what do you work on?"
              }
            />
          )}
          {headline !== null && <ChatBubble from="me" text={headline} />}

          {askedSummary && (
            <ChatBubble
              from="them"
              text={
                currentSummary
                  ? 'Lovely. Your current introduction is below. You can update it to describe who you help and what you offer.'
                  : 'Lovely. Now tell me what you offer so I can help relevant people find you.'
              }
            />
          )}
          {summary !== null && <ChatBubble from="me" text={summary} />}

          {failed && <ChatBubble from="them" text="That needs another try. Please check your connection and send it again." />}
          {step === 'done' && (
            <ChatBubble from="them" text="All set. That's what relevant people will see. Your name stays private until you both accept a Commit." />
          )}
        </View>

        {step === 'headline' && (
          <>
            <ChatComposer key="role" inputLabel="Your role" placeholder="What do you work on?" submitLabel="Continue" onSubmit={answerHeadline} />
            {currentHeadline && <Button track="keep_my_current_role" label="Keep my current role" variant="ghost" small onPress={() => answerHeadline(currentHeadline)} />}
          </>
        )}
        {step === 'summary' && (
          <>
            <IntentTextInput kind="offer" label="About you and what you offer" value={summaryDraft} onChangeText={setSummaryDraft} />
            <Button track="save_introduction" label="Save introduction" disabled={!cleanIntentText(summaryDraft)} onPress={() => answerSummary(summaryDraft)} />
          </>
        )}
        {step === 'saving' && <Text style={styles.sub}>Updating your introduction…</Text>}
        {step === 'done' && <Button track="done" label="Done" onPress={() => navigation.goBack()} />}
      </ScrollView>
    </Screen>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    screen: { paddingBottom: 0 },
    ground: { backgroundColor: colors.chatGround },
    thread: { flex: 1, marginHorizontal: -20 },
    chatStack: { gap: 16, paddingTop: 6, paddingHorizontal: 20 },
    messages: { gap: 10 },
    sub: { fontSize: 12, lineHeight: 17, color: colors.muted },
  });
