import { LinearGradient } from 'expo-linear-gradient';
import { useRouter } from 'expo-router';
import { useCallback, useContext, useEffect, useState } from 'react';
import { Keyboard, Pressable, View } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';

import { getApi } from '@/api';
import { useActions, useCoachThread } from '@/data/hooks';
import { useTranslation } from '@/i18n';
import { historyForServer, todaysCoachTurns, type ChatTurn } from '@/logic/chat';
import { toIsoDate } from '@/logic/dates';
import { Text } from '@/ui/components';
import { Icon, icons } from '@/ui/Icon';
import { OfflineBanner } from '@/ui/OfflineBanner';
import { useTheme } from '@/ui/theme';
import { gradients, space } from '@/ui/tokens';

import { ChatView } from './ChatView';
import { useChatSession } from './useChatSession';
import { TabBarSpace } from '@/ui/tabBarSpace';

/**
 * The Coach tab: ask about training. One conversation per day (the website's rule: yesterday's thread is gone when the day turns),
 * kept on the device and on the server, cleared with "New chat". Every answer carries its sources, the AI disclaimer and a Report
 * button, and the consent question comes before the first message leaves the phone.
 */
export default function CoachScreen() {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  // The floating tab bar covers the bottom of the page; while the keyboard is up it is behind the keyboard instead.
  const barSpace = useContext(TabBarSpace);
  const [typing, setTyping] = useState(false);
  useEffect(() => {
    const shown = Keyboard.addListener('keyboardWillShow', () => setTyping(true));
    const hidden = Keyboard.addListener('keyboardWillHide', () => setTyping(false));
    return () => {
      shown.remove();
      hidden.remove();
    };
  }, []);
  const router = useRouter();
  const today = toIsoDate(new Date());
  const thread = useCoachThread(today);
  const actions = useActions();
  const turns = todaysCoachTurns(thread.data, today);

  const ask = useCallback((message: string, history: readonly ChatTurn[]) => getApi().coachChat(message, historyForServer(history, 'coach')), []);
  const answered = useCallback(() => void actions.markActivity(toIsoDate(new Date()), 'coach_chat'), [actions]);
  const session = useChatSession({ turns, save: actions.saveCoachTurn, ask, onAnswered: answered, errorText: t('coach.errorReaching') });

  const round = { width: 44, height: 44, borderRadius: 22, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card, alignItems: 'center', justifyContent: 'center' } as const;

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg }} edges={['top', 'left', 'right']}>
        <View style={{ flex: 1, padding: space.sm, paddingBottom: space.sm + (typing ? 0 : barSpace), gap: space.sm }}>
          <OfflineBanner />
          <ChatView
            turns={turns}
            session={session}
            feature="coach"
            keyboardOffset={insets.top}
            placeholder={t('coach.inputPlaceholder')}
            suggestions={[t('coach.suggestion1'), t('coach.suggestion2')]}
            limitText={(time) => t('coach.limitReached', { time })}
            limitPlaceholder={t('coach.limitReachedPlaceholder')}
            corner={
              <>
                <Pressable accessibilityRole="link" accessibilityLabel={t('coach.sourcesButton')} onPress={() => router.push({ pathname: '/legal/[page]', params: { page: 'sources' } })} style={round}>
                  <Icon inner={icons.book} color={colors.textSecondary} size={17} />
                </Pressable>
                <Pressable accessibilityRole="button" accessibilityLabel={t('coach.newChat')} onPress={() => void actions.clearCoach()} style={round}>
                  <Icon inner={icons.pencil} color={colors.textSecondary} size={17} />
                </Pressable>
              </>
            }
            empty={
              <View style={{ alignItems: 'center', paddingVertical: 20, paddingHorizontal: 16 }}>
                <View style={{ width: 62, height: 62, borderRadius: 31, alignItems: 'center', justifyContent: 'center', marginBottom: 16, overflow: 'hidden', shadowColor: '#2f66e8', shadowOpacity: 0.35, shadowRadius: 30, shadowOffset: { width: 0, height: 14 } }}>
                  <LinearGradient {...gradients.cta} style={{ flex: 1, width: '100%', alignItems: 'center', justifyContent: 'center' }}>
                    <Text style={{ fontSize: 28 }} accessibilityElementsHidden importantForAccessibility="no">
                      💪
                    </Text>
                  </LinearGradient>
                </View>
                <Text accessibilityRole="header" style={{ fontSize: 18, fontWeight: '800', letterSpacing: -0.18, textAlign: 'center' }}>
                  {t('coach.welcomeTitle')}
                </Text>
                <Text secondary style={{ fontSize: 13.5, lineHeight: 21, textAlign: 'center', marginTop: 6, maxWidth: 400 }}>
                  {t('coach.welcomeBody')}
                </Text>
                <Text secondary style={{ fontSize: 12.5, lineHeight: 19, textAlign: 'center', marginTop: 12, maxWidth: 360 }}>
                  {t('coach.sourcesNote')}{' '}
                  <Text accessibilityRole="link" onPress={() => router.push({ pathname: '/legal/[page]', params: { page: 'sources' } })} style={{ fontSize: 12.5, fontWeight: '600', color: colors.link, textDecorationLine: 'underline' }}>
                    {t('coach.sourcesLink')}
                  </Text>
                </Text>
              </View>
            }
          />
        </View>
    </SafeAreaView>
  );
}
