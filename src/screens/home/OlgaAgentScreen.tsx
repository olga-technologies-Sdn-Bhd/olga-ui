import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { CalendarDays, TrendingUp, UsersRound, X } from 'lucide-react-native';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView, ScrollViewInstance, StyleSheet, Text, View } from 'react-native';
import { Pressable } from '../../components/Pressable';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Avatar } from '../../components/Avatar';
import { ChatBubble } from '../../components/ChatBubble';
import { ChatComposer } from '../../components/ChatComposer';
import { Button } from '../../components/Button';
import { OlgaMark } from '../../components/OlgaMark';
import { Screen } from '../../components/Screen';
import { useAuth } from '../../context/AuthContext';
import { HomeStackParamList } from '../../navigation/types';
import { ThemeColors } from '../../theme/colors';
import { useTheme } from '../../theme/ThemeContext';
import { fonts, semibold, typeSize } from '../../theme/typography';

type Props = NativeStackScreenProps<HomeStackParamList, 'OlgaAgent'>;

type Suggestion = { label: string; destination: 'events' | 'goal' };
type Message = { id: number; from: 'olga' | 'me'; text: string; suggestions?: Suggestion[]; goal?: string };

// Starter prompts, shown until the member sends something.
export const OLGA_PROMPTS = [
  { icon: TrendingUp, label: 'Find investors for my startup' },
  { icon: CalendarDays, label: 'Meet the right people at events' },
  { icon: UsersRound, label: 'Explore strategic partners in SEA' },
];

// The preview offers local shortcuts into actions members can review and take.
export function OlgaAgentScreen({ navigation, route }: Props) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { bottom } = useSafeAreaInsets();
  const { name } = useAuth();
  const firstName = name?.trim().split(/\s+/)[0] ?? '';
  const [messages, setMessages] = useState<Message[]>([]);
  const nextId = useRef(1);
  const scroll = useRef<ScrollViewInstance>(null);

  function send(text: string) {
    const body = text.trim();
    if (!body) return;
    const eventQuestion = /\b(event|events|conference|conferences|venue|venues|check-in|check in)\b/i.test(body);
    const events: Suggestion = { label: 'Browse events', destination: 'events' };
    const goal: Suggestion = { label: 'Review goal draft', destination: 'goal' };
    const question: Message = { id: nextId.current++, from: 'me', text: body };
    const reply: Message = {
      id: nextId.current++,
      from: 'olga',
      text: eventQuestion
        ? 'Browse upcoming events, or review a draft of who you’d like to meet.'
        : 'You can use this as a draft for what you’re looking for. Review it before saving, then use Go Live to find matches.',
      suggestions: eventQuestion ? [events, goal] : [goal, events],
      goal: body,
    };
    setMessages((list) => [...list, question, reply]);
  }

  function openSuggestion(suggestion: Suggestion, goal?: string) {
    const tabs = navigation.getParent();
    if (suggestion.destination === 'events') tabs?.navigate('EventsTab', { screen: 'Events' });
    else tabs?.navigate('GoLiveTab', { screen: 'Filters', params: { draftGoal: goal }, initial: false });
  }

  // A prompt picked on Home arrives as the first message.
  const prompt = route.params?.prompt;
  useEffect(() => {
    if (prompt) send(prompt);
    // Only once, for the prompt this screen opened with.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <Screen scroll={false} style={styles.ground} contentStyle={[styles.screen, { paddingBottom: 10 + bottom }]}>
      <View style={styles.header}>
        <Pressable track="close" onPress={() => (navigation.canGoBack() ? navigation.goBack() : navigation.navigate('Home'))} hitSlop={14} accessibilityRole="button" accessibilityLabel="Close">
          <X size={24} color={colors.text} strokeWidth={1.8} />
        </Pressable>
        <View style={styles.titleWrap}>
          <View style={styles.agentMark}>
            <OlgaMark size={25} color={colors.onInk} />
          </View>
          <View>
            <Text style={styles.wordmark}>Ol-ga</Text>
            <Text style={styles.preview}>Preview</Text>
          </View>
        </View>
        <Avatar own initials={(firstName || '?').slice(0, 1).toUpperCase()} size="sm" dark />
      </View>

      {/* The chat area: the same white wallpaper as a conversation. */}
      <View style={styles.thread}>
        <ScrollView
          ref={scroll}
          style={styles.flex}
          contentContainerStyle={styles.threadContent}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          onContentSizeChange={() => scroll.current?.scrollToEnd({ animated: true })}
        >
          <ChatBubble
            from="them"
            text={`Hi ${firstName || 'there'}. Ask me about your Ol-ga network, events, or who you’d like to meet. You’re using an early preview.`}
          />

          {messages.length === 0 && (
            <View style={styles.prompts}>
              {OLGA_PROMPTS.map(({ icon: Icon, label }) => (
                <Pressable track="agent_prompt"
                  key={label}
                  onPress={() => send(label)}
                  accessibilityRole="button"
                  style={({ pressed }) => [styles.prompt, pressed && styles.pressed]}
                >
                  <Icon size={17} color={colors.text} strokeWidth={1.8} />
                  <Text style={styles.promptText}>{label}</Text>
                </Pressable>
              ))}
            </View>
          )}

          {messages.map((m) => (
            <View key={m.id}>
              <ChatBubble from={m.from === 'me' ? 'me' : 'them'} text={m.text} />
              {m.id === messages[messages.length - 1]?.id && m.suggestions && (
                <View style={styles.prompts}>
                  {m.suggestions.map((suggestion) => (
                    <Button track="agent_suggestion" key={suggestion.destination} label={suggestion.label} variant="secondary" small
                      onPress={() => openSuggestion(suggestion, m.goal)} />
                  ))}
                </View>
              )}
            </View>
          ))}
        </ScrollView>
      </View>

      <ChatComposer placeholder="Message Ol-ga…" inputLabel="Message Ol-ga" onSubmit={send} maxLength={500} />
    </Screen>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    flex: { flex: 1 },
    ground: { backgroundColor: colors.chatGround },
    screen: { flex: 1, gap: 8 },
    header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingBottom: 4 },
    titleWrap: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    agentMark: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.ink },
    wordmark: { fontFamily: fonts.bodyBold, fontSize: 17, fontWeight: semibold, color: colors.text },
    preview: { fontSize: typeSize.caption, color: colors.muted },
    thread: { flex: 1, marginHorizontal: -20 },
    threadContent: { gap: 12, paddingHorizontal: 20, paddingTop: 10, paddingBottom: 16 },
    // Prompts line up with Ol-ga's bubble (past her mark).
    prompts: { gap: 8, paddingLeft: 40 },
    prompt: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      alignSelf: 'flex-start',
      backgroundColor: colors.surface,
      borderRadius: 999,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.line,
      paddingVertical: 10,
      paddingHorizontal: 14,
      maxWidth: '100%',
    },
    promptText: { flexShrink: 1, fontSize: 14, color: colors.text },
    pressed: { opacity: 0.7 },
  });
