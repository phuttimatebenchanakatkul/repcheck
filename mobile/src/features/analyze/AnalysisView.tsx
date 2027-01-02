import { LinearGradient } from 'expo-linear-gradient';
import { StatusBar } from 'expo-status-bar';
import { useState } from 'react';
import { Animated, KeyboardAvoidingView, Linking, Platform, Pressable, TextInput, View, useWindowDimensions, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useTranslation } from '@/i18n';
import { MAX_MESSAGE_CHARS, analysisChatClosed } from '@/logic/chat';
import { favoredNote, scoreTone, splitSections, tutorialLink, verdictKey, type Analysis, type FormSection, type SectionClass, type Tone } from '@/logic/analyzeResult';
import { Text } from '@/ui/components';
import { Icon, icons } from '@/ui/Icon';
import { useTheme } from '@/ui/theme';
import { gradients, radius } from '@/ui/tokens';

import { ClipPlayer } from './ClipPlayer';
import { RichText } from './RichText';

/** The website's warm "paper" surface for the result screen (static/style.css --paper, --paper-line, --paper-dim). */
const PAPER = {
  light: { base: '#f7f6f4', clear: 'rgba(247,246,244,0)', line: '#e6e3dd', dim: '#9a978f' },
  dark: { base: '#141312', clear: 'rgba(20,19,18,0)', line: '#2a2724', dim: '#8b8781' },
} as const;

/** The website's SECTION_ICONS (app.py), one per kind of feedback. */
const SECTION_ICON: Record<SectionClass, string> = {
  summary: '<rect width="8" height="4" x="8" y="2" rx="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><path d="M12 11h4"/><path d="M12 16h4"/><path d="M8 11h.01"/><path d="M8 16h.01"/>',
  positives: '<path d="M20 6L9 17l-5-5"/>',
  negatives: '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
  improvements: '<path d="M9 18h6"/><path d="M10 22h4"/><path d="M15.09 14c.18-.98.65-1.74 1.41-2.5A4.65 4.65 0 0 0 18 8 6 6 0 0 0 6 8c0 1 .23 2.23 1.5 3.5.46.46 1.15 1.26 1.41 2.5"/>',
  injury: '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/>',
  progress: '<path d="M22 7l-8.5 8.5-5-5L2 17"/><path d="M16 7h6v6"/>',
};
const PLAY = '<path d="M8 5v14l11-7z"/>';
const SPARK = '<path d="M11.4 3.5a.6.6 0 0 1 1.2 0l1.1 3.2a3 3 0 0 0 1.9 1.9l3.2 1.1a.6.6 0 0 1 0 1.1l-3.2 1.1a3 3 0 0 0-1.9 1.9l-1.1 3.2a.6.6 0 0 1-1.2 0l-1.1-3.2a3 3 0 0 0-1.9-1.9L5.2 11.9a.6.6 0 0 1 0-1.1l3.2-1.1a3 3 0 0 0 1.9-1.9z"/>';

/** The widest the website's result column gets. */
const COLUMN = { width: '100%', maxWidth: 520, alignSelf: 'center' } as const;

function SectionCard({ section }: { section: FormSection }) {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const tone = {
    summary: { tint: colors.sidebarActive, ink: colors.textSecondary },
    positives: { tint: colors.green.tint, ink: colors.ink.green },
    negatives: { tint: colors.red.tint, ink: colors.ink.red },
    improvements: { tint: colors.blue.tint, ink: colors.ink.blue },
    injury: { tint: colors.amber.tint, ink: colors.ink.amber },
    progress: { tint: colors.purple.tint, ink: colors.purple.fill },
  }[section.css_class];
  return (
    <View testID={`section-${section.css_class}`} style={{ marginTop: 12, paddingVertical: 15, paddingHorizontal: 16, borderRadius: 14, backgroundColor: tone.tint }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7, marginBottom: 8 }}>
        <Icon inner={SECTION_ICON[section.css_class]} color={tone.ink} size={15} stroke={section.css_class === 'positives' ? 2.5 : 2} />
        <Text accessibilityRole="header" style={{ fontSize: 13, fontWeight: '800', letterSpacing: -0.13, color: tone.ink }}>
          {t(section.title_key)}
        </Text>
      </View>
      <RichText html={section.summary_html} size={14} lineHeight={22} />
      {section.detail_html ? (
        <View style={{ marginTop: 10 }}>
          <RichText html={section.detail_html} size={14} lineHeight={22} />
        </View>
      ) : null}
    </View>
  );
}

/**
 * One analysis, as the website's result screen draws it (sectionsHtml in templates/index.html and the `.an-*` rules in
 * static/style.css): the clip filling the top of the screen, a sheet that scrolls up over it with the score, what went well and the
 * next step, the rest behind "Full report", and the question bar pinned to the bottom. `fresh` is for a result that has only just come
 * back (its clip link is still good); a stored one asks for a new link. `onAnother` adds the "Analyze another video" button.
 */
export function AnalysisView({ analysis, fresh = false, statusBar = true, clipUri, onAnother, onAsk, onBack }: { analysis: Analysis; fresh?: boolean; /** The graded clip, if this phone still has it. */ clipUri?: string | null; /** False while another screen is on top, which must get its own status bar back. */ statusBar?: boolean; onAnother?: () => void; /** Called with what was typed in the question bar, or '' when it was sent empty. */ onAsk?: (question: string) => void; onBack?: () => void }) {
  const { t } = useTranslation();
  const { colors, scheme } = useTheme();
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const paper = PAPER[scheme];
  const [showAll, setShowAll] = useState(false);
  const [stuck, setStuck] = useState(false);
  const [draft, setDraft] = useState('');
  const [typing, setTyping] = useState(false);
  const [openedAt] = useState(() => new Date().getTime());
  const [scrollY] = useState(() => new Animated.Value(0));
  const tone: Tone | null = scoreTone(analysis.overall_score);
  const verdict = verdictKey(analysis.overall_score);
  const note = favoredNote(analysis.favored);
  const { primary, secondary } = splitSections(analysis.sections);
  const tutorial = tutorialLink(analysis.exercise_label);
  const scoreColor = tone === 'good' ? colors.ink.green : tone === 'ok' ? colors.ink.amber : tone === 'bad' ? colors.ink.red : colors.textSecondary;

  const hasClip = !!(clipUri || analysis.video_url);
  // A day later the chat takes no more questions, so the bar does not take one either.
  const closed = analysisChatClosed(analysis.created_at_ms, openedAt);
  const send = () => {
    onAsk?.(draft.trim());
    setDraft('');
  };
  const stageHeight = hasClip ? Math.round(Math.max(height * 0.56, 260)) : Math.round(Math.max(height * 0.24, 128));
  const onScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => setStuck(event.nativeEvent.contentOffset.y > stageHeight - (insets.top + 52));
  // The clip stays put while the sheet slides up over it (the website's position: sticky). It moves with the scroll rather than sitting
  // behind the list, so its "Try again" button can still be pressed.
  const held = scrollY.interpolate({ inputRange: [0, 1], outputRange: [0, 1], extrapolateLeft: 'clamp' });

  // "This set favors the Stretch": the favoured word is bold, so it is marked out before the sentence is put together.
  const noteParts = note ? (note.key === 'analyze.balancedNote' ? [t(note.key)] : t(note.key, { favored: `\u0001${t(note.favored)}\u0001`, other: t(note.other) }).split('\u0001')) : [];

  const barInk = stuck ? colors.text : '#ffffff';

  return (
    <View testID="analysis-view" style={{ flex: 1, backgroundColor: paper.base }}>
      {statusBar ? <StatusBar style={stuck && scheme === 'light' ? 'dark' : 'light'} /> : null}
      <Animated.ScrollView
        onScroll={Animated.event([{ nativeEvent: { contentOffset: { y: scrollY } } }], { useNativeDriver: true, listener: onScroll })}
        scrollEventThrottle={16}
        bounces={false}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        showsVerticalScrollIndicator={false}>
        <View style={COLUMN}>
          <Animated.View style={{ height: stageHeight, overflow: 'hidden', backgroundColor: '#14171e', transform: [{ translateY: held }] }}>
            {hasClip ? (
              <ClipPlayer analysisId={analysis.id} freshUrl={fresh ? analysis.video_url : null} localUri={clipUri} fill />
            ) : (
              <LinearGradient colors={['#3d4657', '#232833', '#14171e']} locations={[0, 0.55, 1]} style={{ flex: 1 }} />
            )}
            <LinearGradient
              pointerEvents="none"
              colors={['rgba(10,12,16,0.55)', 'rgba(10,12,16,0)', 'rgba(10,12,16,0)', paper.base]}
              locations={[0, 0.3, 0.58, 1]}
              style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }}
            />
          </Animated.View>

          <View style={{ marginTop: -Math.round(height * 0.08), minHeight: Math.round(height * 0.52), backgroundColor: paper.base, borderTopLeftRadius: 26, borderTopRightRadius: 26, paddingTop: 18, paddingHorizontal: 22, paddingBottom: 116 + insets.bottom }}>
            <View style={{ width: 36, height: 4, borderRadius: 2, backgroundColor: paper.line, alignSelf: 'center', marginBottom: 18 }} />
            <Text
              testID="overall-score"
              accessibilityLabel={analysis.overall_score === null ? t('app.analyze.noScore') : t('app.analyze.scoreLabel', { n: analysis.overall_score })}
              style={{ fontSize: 56, lineHeight: 56, fontWeight: '800', letterSpacing: -2.2, color: scoreColor }}>
              {analysis.overall_score ?? '—'}
            </Text>
            <Text style={{ fontSize: 10, fontWeight: '700', letterSpacing: 0.6, textTransform: 'uppercase', color: paper.dim, marginTop: 2 }}>{t('analyze.overallFormTechnique')}</Text>
            {analysis.reps ? (
              <View style={{ alignSelf: 'flex-start', marginTop: 13, paddingVertical: 7, paddingHorizontal: 13, borderRadius: radius.pill, backgroundColor: colors.purple.tint }}>
                <Text testID="reps" style={{ lineHeight: 19 }}>
                  <Text style={{ fontSize: 19, lineHeight: 19, fontWeight: '800', color: colors.purple.fill }}>{analysis.reps}</Text>
                  <Text style={{ fontSize: 10, lineHeight: 19, fontWeight: '700', letterSpacing: 0.6, textTransform: 'uppercase', color: colors.purple.fill }}> {t('analyze.repsCounted')}</Text>
                </Text>
              </View>
            ) : null}
            {verdict ? (
              <Text testID="verdict" style={{ fontSize: 14.5, fontWeight: '600', lineHeight: 20, marginTop: 15 }}>
                {t(verdict)}
              </Text>
            ) : null}
            {note ? (
              <View style={{ marginTop: 14, paddingVertical: 11, paddingHorizontal: 14, borderRadius: radius.md, backgroundColor: colors.blue.tint }}>
                <Text testID="favored-note" style={{ fontSize: 13.5, lineHeight: 18, color: colors.ink.blue }}>
                  {noteParts.map((part, i) => (
                    <Text key={i} style={{ fontSize: 13.5, lineHeight: 18, color: colors.ink.blue, fontWeight: i % 2 ? '700' : '500' }}>
                      {part}
                    </Text>
                  ))}
                </Text>
              </View>
            ) : null}

            <Pressable
              accessibilityRole="button"
              accessibilityLabel={tutorial.known ? t('analyze.howToTitle') : t('analyze.watchOnYoutube')}
              onPress={() => void Linking.openURL(tutorial.url)}
              style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, marginTop: 26, marginBottom: 8, paddingVertical: 14, paddingHorizontal: 18, borderRadius: radius.pill, borderWidth: 1, borderColor: paper.line, backgroundColor: colors.card, opacity: pressed ? 0.7 : 1 })}>
              <Icon inner={PLAY} color="#ff0000" size={16} solid />
              <Text style={{ fontSize: 14, fontWeight: '700' }}>{tutorial.known ? t('analyze.howToTitle') : t('analyze.watchOnYoutube')}</Text>
            </Pressable>

            {primary.map((section, i) => (
              <SectionCard key={`${section.css_class}-${i}`} section={section} />
            ))}

            {secondary.length > 0 ? (
              <>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t('analyze.fullReport')}
                  accessibilityState={{ expanded: showAll }}
                  onPress={() => setShowAll(!showAll)}
                  style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 12, paddingVertical: 19, borderTopWidth: 1, borderTopColor: paper.line, opacity: pressed ? 0.6 : 1 })}>
                  <Text style={{ fontSize: 14, fontWeight: '700' }}>{t('analyze.fullReport')}</Text>
                  <View style={{ transform: [{ rotate: showAll ? '90deg' : '0deg' }] }}>
                    <Icon inner={icons.chevronRight} color={paper.dim} size={16} />
                  </View>
                </Pressable>
                {showAll ? secondary.map((section, i) => <SectionCard key={`${section.css_class}-${i}`} section={section} />) : null}
              </>
            ) : null}

            <Text testID="estimate-note" secondary style={{ fontSize: 12, lineHeight: 18, marginVertical: 14, marginHorizontal: 2 }}>
              {t('analyze.estimateNote')}
            </Text>

            {onAnother ? (
              <Pressable accessibilityRole="button" accessibilityLabel={t('analyze.analyzeAnother')} onPress={onAnother} style={({ pressed }) => ({ marginTop: 8, opacity: pressed ? 0.85 : 1 })}>
                <LinearGradient {...gradients.cta} style={{ paddingVertical: 14, borderRadius: radius.pill, alignItems: 'center' }}>
                  <Text style={{ fontSize: 14, fontWeight: '700', color: '#ffffff' }}>{t('analyze.analyzeAnother')}</Text>
                </LinearGradient>
              </Pressable>
            ) : null}
          </View>
        </View>
      </Animated.ScrollView>

      {/* Fixed over the clip; past it, an ordinary header. */}
      <View
        pointerEvents="box-none"
        style={{ position: 'absolute', top: 0, left: 0, right: 0, paddingTop: insets.top, paddingBottom: 12, paddingHorizontal: 14, backgroundColor: stuck ? paper.base : 'transparent', borderBottomWidth: 1, borderBottomColor: stuck ? paper.line : 'transparent' }}>
        <View pointerEvents="box-none" style={[COLUMN, { flexDirection: 'row', alignItems: 'center', gap: 10 }]}>
          {onBack ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('common.back')}
              hitSlop={8}
              onPress={onBack}
              style={({ pressed }) => ({ width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: stuck ? 'transparent' : 'rgba(255,255,255,0.2)', backgroundColor: stuck ? colors.sidebarActive : 'rgba(255,255,255,0.18)', opacity: pressed ? 0.7 : 1 })}>
              <Icon inner={icons.chevronLeft} color={barInk} size={17} stroke={2.4} />
            </Pressable>
          ) : (
            <View style={{ width: 34 }} />
          )}
          <Text accessibilityRole="header" numberOfLines={1} style={{ flex: 1, textAlign: 'center', fontSize: 15, fontWeight: '700', color: barInk, textShadowColor: stuck ? 'transparent' : 'rgba(0,0,0,0.5)', textShadowRadius: 10, textShadowOffset: { width: 0, height: 1 } }}>
            {analysis.exercise_label}
          </Text>
          <View style={{ width: 34 }} />
        </View>
      </View>

      {onAsk ? (
        <KeyboardAvoidingView pointerEvents="box-none" behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ position: 'absolute', left: 0, right: 0, bottom: 0 }}>
          <LinearGradient pointerEvents="box-none" colors={[paper.clear, paper.base]} locations={[0, 0.46]} style={{ paddingTop: 10, paddingHorizontal: 14, paddingBottom: 12 + (typing ? 0 : insets.bottom) }}>
            <View style={[COLUMN, { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 10, paddingLeft: 14, paddingRight: 6, borderRadius: radius.pill, backgroundColor: colors.card, borderWidth: 1, borderColor: paper.line, shadowColor: '#000000', shadowOpacity: 0.12, shadowRadius: 12, shadowOffset: { width: 0, height: 8 } }]}>
              <Icon inner={SPARK} color={colors.purple.fill} size={18} solid />
              <TextInput
                accessibilityLabel={t('analyzeChat.inputPlaceholder')}
                placeholder={closed ? t('analyzeChat.closedPlaceholder') : t('analyzeChat.inputPlaceholder')}
                placeholderTextColor={colors.textSecondary}
                value={draft}
                onChangeText={setDraft}
                onFocus={() => setTyping(true)}
                onBlur={() => setTyping(false)}
                editable={!closed}
                maxLength={MAX_MESSAGE_CHARS}
                returnKeyType="send"
                onSubmitEditing={send}
                style={{ flex: 1, minWidth: 0, minHeight: 46, color: colors.text, fontSize: 16, fontFamily: 'Inter_400Regular' }}
              />
              <Pressable accessibilityRole="button" accessibilityLabel={draft.trim() ? t('app.chat.send') : t('analyzeChat.headerTitle')} hitSlop={6} onPress={send}>
                <LinearGradient colors={['#9b7bef', '#7c4fe0']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={{ width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center' }}>
                  <Icon inner={icons.send} color="#ffffff" size={16} stroke={2.5} />
                </LinearGradient>
              </Pressable>
            </View>
          </LinearGradient>
        </KeyboardAvoidingView>
      ) : null}
    </View>
  );
}
