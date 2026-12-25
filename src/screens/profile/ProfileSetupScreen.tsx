import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { ComponentRef, useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { ApiError } from '../../api/client';
import { coreApi } from '../../api/core';
import type { Profile, ProfessionalDetails, ProfileOffering } from '../../api/types';
import { newId } from '../../sci/ids';
import { businessesFrom, type SavedBusiness } from '../../sci/business';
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

type Step = 'loading' | 'unavailable' | 'headline' | 'summary' | 'details' | 'saving' | 'done';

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
  const [details, setDetails] = useState<ProfessionalDetails>({});
  const [showMoreDetails, setShowMoreDetails] = useState(false);
  const [offerings, setOfferings] = useState<ProfileOffering[]>([]);
  const [offerDraft, setOfferDraft] = useState('');
  const [editingOffering, setEditingOffering] = useState<string | null>(null);
  const [offeringIndustry, setOfferingIndustry] = useState('');
  const [offeringBuyers, setOfferingBuyers] = useState('');
  const [offeringMarkets, setOfferingMarkets] = useState('');
  const [offeringTargetMarkets, setOfferingTargetMarkets] = useState('');
  const [businesses, setBusinesses] = useState<SavedBusiness[]>([]);
  const [offeringVentureId, setOfferingVentureId] = useState<string | undefined>();
  const [addingBusiness, setAddingBusiness] = useState(false);
  const [newBusinessName, setNewBusinessName] = useState('');
  const [creatingBusiness, setCreatingBusiness] = useState(false);
  const ventureAttempt = useRef<{ name: string; id: string } | null>(null);
  const scroller = useRef<ComponentRef<typeof ScrollView>>(null);

  useEffect(() => {
    let active = true;
    Promise.all([coreApi.getMyProfile(), coreApi.listVentures().catch(() => [])])
      .then(([loaded, ventures]) => {
        if (!active) return;
        setProfile(loaded);
        setDetails(loaded.professional_details ?? {});
        setOfferings(loaded.offerings ?? []);
        setBusinesses(businessesFrom(ventures));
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
    if (!offerings.length && !offerDraft) setOfferDraft(next);
    setStep('details');
  }

  async function addBusiness() {
    const name = newBusinessName.trim();
    if (!name || creatingBusiness) return;
    if (ventureAttempt.current?.name !== name) ventureAttempt.current = { name, id: newId('venture') };
    const { id } = ventureAttempt.current;
    setCreatingBusiness(true);
    setFailed(false);
    try {
      const created = await coreApi.createVenture({ venture_id: id, name }, { idempotencyKey: id });
      setBusinesses(current => [...current.filter(item => item.venture_id !== created.venture_id), { venture_id: created.venture_id, name: created.name }]);
      setOfferingVentureId(created.venture_id);
      setNewBusinessName('');
      setAddingBusiness(false);
      ventureAttempt.current = null;
    } catch {
      setFailed(true);
    } finally {
      setCreatingBusiness(false);
    }
  }

  function appendOffering() {
    const description = cleanIntentText(offerDraft);
    if (!description) return;
    const previous = offerings.find(item => item.offering_id === editingOffering);
    const offering = {
      ...previous,
      offering_id: previous?.offering_id ?? newId('offer'),
      description,
      industry: offeringIndustry.trim() || details.industry?.slice(0, 128),
      buyer_industries: offeringBuyers.trim() || details.customer_segments,
      markets: offeringMarkets.trim() ? offeringMarkets.split(',').map(value => value.trim().slice(0, 120)).filter(Boolean).slice(0, 20) : details.current_markets,
      target_markets: offeringTargetMarkets.trim() ? offeringTargetMarkets.split(',').map(value => value.trim().slice(0, 120)).filter(Boolean).slice(0, 20) : details.target_markets,
      venture_id: offeringVentureId ?? previous?.venture_id ?? businesses[0]?.venture_id,
    };
    setOfferings(items => previous ? items.map(item => item.offering_id === previous.offering_id ? offering : item) : [...items, offering]);
    setOfferDraft('');
    setEditingOffering(null);
    setOfferingIndustry('');
    setOfferingBuyers('');
    setOfferingMarkets('');
    setOfferingTargetMarkets('');
    setOfferingVentureId(undefined);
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
          role_category: details.role_title?.slice(0, 64) ?? profile.role_category,
          visibility: profile.visibility,
          professional_details: details,
          offerings,
        },
        profile.etag
      );
      setStep('done');
    } catch (e) {
      if (e instanceof ApiError) console.warn(`Profile update failed (${e.code}), correlation_id=${e.correlationId}`);
      setFailed(true);
      setStep('details');
    }
  }

  const currentHeadline = profile?.headline?.trim();
  const currentSummary = profile?.professional_summary?.trim();
  const askedSummary = step === 'summary' || step === 'details' || step === 'saving' || step === 'done';
  const professionalRole = `${details.member_type ?? ''} ${details.role_title ?? ''}`.toLowerCase();

  return (
    <Screen scroll={false} style={styles.ground} contentStyle={styles.screen}>
      <BackHeader onBack={() => navigation.goBack()} title="Your professional profile" />

      <ScrollView
        ref={scroller}
        style={styles.thread}
        contentContainerStyle={[styles.chatStack, { paddingBottom }]}
        keyboardShouldPersistTaps="handled"
        onContentSizeChange={() => { if (step !== 'details') scroller.current?.scrollToEnd({ animated: true }); }}
      >
        <View style={styles.messages}>
          <ChatBubble
            from="them"
            text={`${firstName ? `${firstName}, let` : 'Let'} me help you with your introduction. Tell me about your work and offerings so I can find relevant people.`}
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
            <Button track="continue_introduction" label="Continue" disabled={!cleanIntentText(summaryDraft)} onPress={() => answerSummary(summaryDraft)} />
          </>
        )}
        {step === 'details' && (
          <View style={styles.messages}>
            <Text style={{ color: colors.text, fontWeight: '600' }}>Your professional details</Text>
            {([
              ['role_title', 'Role title'], ['organization', 'Company'], ['industry', 'Industry'],
              ['city', 'City'], ['stage', 'Business stage'], ['customer_segments', 'Customers'],
              ...(showMoreDetails ? [
                ['country', 'Country'], ['member_type', 'Member type'], ['function', 'Professional function'],
                ['seniority', 'Seniority'], ['expertise', 'Areas of expertise'],
                ...(professionalRole.includes('buyer') || professionalRole.includes('procurement') ? [
                  ['buying_remit', 'What you buy'], ['buying_authority', 'Buying responsibility'],
                ] as const : []),
                ...(professionalRole.includes('investor') ? [
                  ['investment_sectors', 'Investment sectors'], ['investment_stages', 'Investment stages'], ['investment_range', 'Typical investment range'],
                ] as const : []),
              ] as const : []),
            ] as const).map(([key, label]) => (
              <View key={key}>
                <Text style={styles.sub}>{label}</Text>
                <TextInput accessibilityLabel={label} value={details[key] ?? ''} maxLength={key === 'industry' ? 128 : 250}
                  onChangeText={value => setDetails(current => ({ ...current, [key]: value }))}
                  style={styles.detailInput} />
              </View>
            ))}
            <Button track="more_professional_details" label={showMoreDetails ? 'Fewer details' : 'More professional details'} variant="ghost" small
              onPress={() => setShowMoreDetails(value => !value)} />
            {showMoreDetails && <>
              <Text style={styles.sub}>Current markets (comma separated)</Text>
              <TextInput accessibilityLabel="Current markets" defaultValue={details.current_markets?.join(', ') ?? ''}
                onChangeText={value => setDetails(current => ({ ...current, current_markets: value.split(',').map(item => item.trim().slice(0, 120)).filter(Boolean).slice(0, 20) }))}
                style={styles.detailInput} />
            </>}
            <Text style={styles.sub}>Target markets (comma separated)</Text>
            <TextInput accessibilityLabel="Target markets" defaultValue={details.target_markets?.join(', ') ?? ''}
              onChangeText={value => setDetails(current => ({ ...current, target_markets: value.split(',').map(item => item.trim().slice(0, 120)).filter(Boolean).slice(0, 20) }))}
              style={styles.detailInput} />
            <Text style={{ color: colors.text, fontWeight: '600' }}>What you offer</Text>
            <Text style={styles.sub}>Add each product, service or capability separately to improve matching.</Text>
            {offerings.map(item => (
              <View key={item.offering_id} style={{ borderWidth: 1, borderColor: colors.line, padding: 12, borderRadius: 10, gap: 8 }}>
                <Text style={{ color: colors.text }}>{item.description}</Text>
                <Button track="edit_offering" label="Edit" variant="ghost" small onPress={() => { setOfferDraft(item.description); setEditingOffering(item.offering_id); setOfferingIndustry(item.industry ?? ''); setOfferingBuyers(item.buyer_industries ?? ''); setOfferingMarkets(item.markets?.join(', ') ?? ''); setOfferingTargetMarkets(item.target_markets?.join(', ') ?? ''); setOfferingVentureId(item.venture_id); }} />
                <Button track="remove_offering" label="Remove" variant="ghost" small onPress={() => {
                  setOfferings(current => current.filter(offer => offer.offering_id !== item.offering_id));
                  if (editingOffering === item.offering_id) { setOfferDraft(''); setEditingOffering(null); }
                }} />
              </View>
            ))}
            {(offerings.length < 20 || editingOffering !== null) && (
              <>
                <IntentTextInput kind="offer" label={editingOffering ? 'Edit offering' : 'Add an offering'} value={offerDraft} onChangeText={setOfferDraft} />
                <TextInput accessibilityLabel="Offering industry" placeholder="Offering industry (optional)" placeholderTextColor={colors.muted}
                  value={offeringIndustry} onChangeText={setOfferingIndustry} maxLength={128}
                  style={styles.detailInput} />
                <TextInput accessibilityLabel="Buyer industries" placeholder="Who buys this? (optional)" placeholderTextColor={colors.muted}
                  value={offeringBuyers} onChangeText={setOfferingBuyers} maxLength={250}
                  style={styles.detailInput} />
                <Button track="add_offering_business" label="Add a business or project" variant="ghost" small onPress={() => setAddingBusiness(value => !value)} />
                {addingBusiness && <>
                  <TextInput accessibilityLabel="Business name" placeholder="Business or project name" placeholderTextColor={colors.muted}
                    value={newBusinessName} onChangeText={setNewBusinessName} maxLength={250}
                    style={styles.detailInput} />
                  <Button track="create_offering_business" label="Add business" variant="secondary" loading={creatingBusiness}
                    disabled={!newBusinessName.trim()} onPress={() => void addBusiness()} />
                </>}
                {businesses.length > 1 && <>
                  <Text style={styles.sub}>Business or project</Text>
                  {businesses.map(business => <Button key={business.venture_id} track="choose_offering_business" label={business.name}
                    variant={(offeringVentureId ?? businesses[0]?.venture_id) === business.venture_id ? 'primary' : 'secondary'}
                    small onPress={() => setOfferingVentureId(business.venture_id)} />)}
                </>}
                <TextInput accessibilityLabel="Offering markets" placeholder="Current markets, separated by commas (optional)" placeholderTextColor={colors.muted}
                  value={offeringMarkets} onChangeText={setOfferingMarkets}
                  style={styles.detailInput} />
                <TextInput accessibilityLabel="Offering target markets" placeholder="Target markets, separated by commas (optional)"
                  placeholderTextColor={colors.muted} value={offeringTargetMarkets} onChangeText={setOfferingTargetMarkets}
                  style={styles.detailInput} />
                <Button track="save_offering" label={editingOffering ? 'Update offering' : 'Add offering'} variant="secondary" disabled={!cleanIntentText(offerDraft)} onPress={appendOffering} />
              </>
            )}
            <Button track="save_profile" label="Save profile" disabled={creatingBusiness || !!offerDraft.trim()} onPress={() => void save(headline ?? '', summary ?? '')} />
          </View>
        )}
        {step === 'saving' && <Text style={styles.sub}>Updating your profile…</Text>}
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
    detailInput: { borderWidth: 1, borderColor: colors.line, borderRadius: 10, color: colors.text, padding: 12 },
    sub: { fontSize: 12, lineHeight: 17, color: colors.muted },
  });
