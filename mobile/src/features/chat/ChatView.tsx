import { useEffect, useRef, type ReactNode } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, TextInput, View, type ScrollViewInstance } from 'react-native';

import { UpgradeLink } from '@/features/membership/ProLock';
import { useTranslation } from '@/i18n';
import { MAX_MESSAGE_CHARS, chatBlocks, formatCountdown, type ChatTurn, type ReportFeature } from '@/logic/chat';
import { AiConsent } from '@/ui/AiConsent';
import { LinearGradient } from 'expo-linear-gradient';

import { Text } from '@/ui/components';
import { Icon, icons } from '@/ui/Icon';
import { useTheme } from '@/ui/theme';
import { gradients, radius, shadow, space } from '@/ui/tokens';

import { RichBlocks } from '../analyze/RichText';
import { ReplyFooter } from './SourcesFooter';
import type { ChatSession } from './useChatSession';

/** The website's bubbles: the coach's on the page colour, the person's in the blue gradient, each with one squared corner. */
function Bubble({ turn, feature }: { turn: ChatTurn; feature: ReportFeature }) {
  const { colors } = useTheme();
  const mine = turn.role === 'user';
  const shape = { borderRadius: 20, borderBottomLeftRadius: mine ? 20 : 6, borderBottomRightRadius: mine ? 6 : 20 } as const;
  const body = (
    <>
      <RichBlocks blocks={chatBlocks(turn.text)} size={15} lineHeight={24} color={mine ? '#ffffff' : undefined} />
      {/* Only a real AI answer carries the footer: a person's own turn, and anything the app said itself, has none. */}
      {!mine && turn.sources !== null ? <ReplyFooter sources={turn.sources} feature={feature} reply={turn.text} /> : null}
    </>
  );
  const common = { alignSelf: mine ? 'flex-end' : 'flex-start', maxWidth: '92%', paddingVertical: 12, paddingHorizontal: 16, gap: space.xs, ...shape } as const;
  return mine ? (
    <LinearGradient testID="bubble-user" {...gradients.cta} style={{ ...common, overflow: 'hidden' }}>
      {body}
    </LinearGradient>
  ) : (
    <View testID="bubble-assistant" style={{ ...common, backgroundColor: colors.bg }}>
      {body}
    </View>
  );
}

/**
 * A chat: the thread, the starter questions when it is empty, a text box and a send button. One component for all three chats; what
 * differs (where turns are kept, what is asked, when it closes) is outside it. The consent question replaces the thread while it is
 * waiting, so nothing is sent before it is answered.
 */
export function ChatView({
  turns,
  session,
  feature,
  placeholder,
  empty,
  suggestions,
  limitText,
  limitPlaceholder,
  closedText,
  closedPlaceholder,
  header,
  corner,
  keyboardOffset = 0,
  autoFocus,
}: {
  turns: readonly ChatTurn[];
  session: ChatSession;
  feature: ReportFeature;
  placeholder: string;
  /** Shown above the starter questions while the thread is empty. */
  empty?: ReactNode;
  suggestions: readonly string[];
  /** "Limit reached — resets in {time}" */
  limitText: (time: string) => string;
  limitPlaceholder: string;
  /** A chat that no longer takes questions (an analysis more than a day old) shows this and a disabled box. */
  closedText?: string;
  closedPlaceholder?: string;
  header?: ReactNode;
  /** Round buttons floating in the card's top corner (new chat, sources). */
  corner?: ReactNode;
  /** How far down the screen the chat starts (the top inset, plus a header if there is one): the keyboard has to clear this much more. */
  keyboardOffset?: number;
  /** Open with the keyboard up. */
  autoFocus?: boolean;
}) {
  const { t } = useTranslation();
  const { colors, scheme } = useTheme();
  const scroll = useRef<ScrollViewInstance>(null);
  const locked = session.lockSeconds !== null;
  const closed = closedText !== undefined;
  const disabled = locked || closed || session.sending;
  const shown = session.pending ? [...turns, session.pending] : turns;
  const hasThread = shown.length > 0;

  // Keep the newest message in view as the thread grows.
  useEffect(() => {
    scroll.current?.scrollToEnd({ animated: true });
  }, [shown.length, session.notice, session.sending]);

  if (session.askingConsent) {
    return (
      <View style={{ flex: 1, padding: space.lg }}>
        <AiConsent onAllow={() => void session.allow()} onDecline={session.declineConsent} />
      </View>
    );
  }

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined} keyboardVerticalOffset={keyboardOffset}>
      {/* The website's chat: one calm card holding the conversation, two round buttons floating in its corner, the starter questions, and a pill input. */}
      <View style={[{ flex: 1, backgroundColor: colors.card, borderRadius: radius.lg, overflow: 'hidden' }, shadow[scheme]]}>
        {corner ? <View style={{ position: 'absolute', top: 14, right: 14, zIndex: 2, flexDirection: 'row', gap: 8 }}>{corner}</View> : null}
        {hasThread || !empty ? (
          <ScrollView ref={scroll} style={{ flex: 1 }} contentContainerStyle={{ paddingTop: corner ? 66 : 14, paddingHorizontal: 14, paddingBottom: 6, gap: 10 }} keyboardShouldPersistTaps="handled" keyboardDismissMode="interactive">
            {header}
            {shown.map((turn) => (
              <Bubble key={turn.id} turn={turn} feature={feature} />
            ))}
            {session.sending ? (
              <View accessibilityLabel={t('app.chat.thinking')} style={{ alignSelf: 'flex-start', padding: space.md }}>
                <ActivityIndicator />
              </View>
            ) : null}
            {session.notice ? (
              <View testID="notice" accessibilityRole="alert" style={{ alignSelf: 'flex-start', maxWidth: '92%', backgroundColor: colors.amber.tint, borderRadius: radius.lg, padding: space.md }}>
                <Text variant="body" style={{ color: colors.ink.amber }}>
                  {session.notice}
                </Text>
              </View>
            ) : null}
            {session.notice && session.upgrade ? <UpgradeLink /> : null}
          </ScrollView>
        ) : (
          // Nothing said yet: the greeting sits in the middle of all the open space, the starter questions below it.
          <ScrollView style={{ flex: 1 }} contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', paddingHorizontal: 16, paddingVertical: 20 }} keyboardShouldPersistTaps="handled">
            {header}
            {empty}
            {session.notice ? (
              <View testID="notice" accessibilityRole="alert" style={{ alignSelf: 'center', backgroundColor: colors.amber.tint, borderRadius: radius.lg, padding: space.md }}>
                <Text variant="body" style={{ color: colors.ink.amber }}>
                  {session.notice}
                </Text>
              </View>
            ) : null}
            {session.notice && session.upgrade ? <UpgradeLink /> : null}
          </ScrollView>
        )}

        {!hasThread && !closed && suggestions.length > 0 ? (
          <View style={{ gap: 8, paddingHorizontal: 14, paddingBottom: 10 }}>
            {suggestions.map((question) => (
              <Pressable
                key={question}
                accessibilityRole="button"
                disabled={disabled}
                onPress={() => void session.send(question)}
                style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 12, paddingHorizontal: 16, backgroundColor: colors.bg, borderRadius: 14, borderWidth: 1, borderColor: colors.border, opacity: disabled ? 0.5 : 1 }}>
                <Text style={{ flex: 1, fontSize: 13, fontWeight: '600' }}>{question}</Text>
                <Icon inner={icons.arrowRight} color={colors.textSecondary} size={16} />
              </Pressable>
            ))}
          </View>
        ) : null}

        {locked ? (
          <Text variant="label" testID="limit-text" style={{ textAlign: 'center', fontSize: 12, color: colors.ink.amber, paddingHorizontal: 20, paddingBottom: 8 }}>
            {limitText(formatCountdown(session.lockSeconds ?? 0))}
          </Text>
        ) : null}
        {closed ? (
          <Text variant="label" testID="closed-text" secondary style={{ textAlign: 'center', fontSize: 12, paddingHorizontal: 20, paddingBottom: 8 }}>
            {closedText}
          </Text>
        ) : null}
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 6, marginHorizontal: 10, marginBottom: 10, paddingVertical: 6, paddingLeft: 18, paddingRight: 6, backgroundColor: colors.bg, borderWidth: 1.5, borderColor: colors.border, borderRadius: 999 }}>
          <TextInput
            autoFocus={autoFocus}
            accessibilityLabel={placeholder}
            placeholder={locked ? limitPlaceholder : closed ? (closedPlaceholder ?? placeholder) : placeholder}
            placeholderTextColor={colors.textSecondary}
            value={session.draft}
            onChangeText={session.setDraft}
            editable={!disabled}
            maxLength={MAX_MESSAGE_CHARS}
            multiline
            numberOfLines={1}
            returnKeyType="send"
            blurOnSubmit
            onSubmitEditing={() => void session.send()}
            style={{ flex: 1, minWidth: 0, minHeight: 44, maxHeight: 120, paddingVertical: 13, color: colors.text, fontSize: 16, fontFamily: 'Inter_400Regular', ...(Platform.OS === 'web' ? ({ outlineStyle: 'none' } as object) : null) }}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('app.chat.send')}
            disabled={disabled || !session.draft.trim()}
            onPress={() => void session.send()}
            style={{ width: 44, height: 44, borderRadius: 22, opacity: disabled || !session.draft.trim() ? 0.4 : 1, shadowColor: '#2f66e8', shadowOpacity: 0.3, shadowRadius: 12, shadowOffset: { width: 0, height: 4 } }}>
            <LinearGradient {...gradients.cta} style={{ flex: 1, borderRadius: 22, alignItems: 'center', justifyContent: 'center' }}>
              <Icon inner={icons.send} color="#ffffff" size={18} stroke={2.2} />
            </LinearGradient>
          </Pressable>
        </View>
      </View>
    </KeyboardAvoidingView>
  );
}
