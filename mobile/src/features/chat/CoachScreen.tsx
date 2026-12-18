import { useCallback } from 'react';
import { Pressable, View } from 'react-native';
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
import { space } from '@/ui/tokens';

import { ChatView } from './ChatView';
import { useChatSession } from './useChatSession';

/**
 * The Coach tab: ask about training. One conversation per day (the website's rule: yesterday's thread is gone when the day turns),
 * kept on the device and on the server, cleared with "New chat". Every answer carries its sources, the AI disclaimer and a Report
 * button, and the consent question comes before the first message leaves the phone.
 */
export default function CoachScreen() {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const today = toIsoDate(new Date());
  const thread = useCoachThread(today);
  const actions = useActions();
  const turns = todaysCoachTurns(thread.data, today);

  const ask = useCallback((message: string, history: readonly ChatTurn[]) => getApi().coachChat(message, historyForServer(history, 'coach')), []);
  const answered = useCallback(() => void actions.markActivity(toIsoDate(new Date()), 'coach_chat'), [actions]);
  const session = useChatSession({ turns, save: actions.saveCoachTurn, ask, onAnswered: answered, errorText: t('coach.errorReaching') });

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg }} edges={['top', 'left', 'right']}>
      <View style={{ paddingHorizontal: space.lg, paddingTop: space.sm, gap: space.sm }}>
        <OfflineBanner />
        {turns.length > 0 ? (
          <Pressable accessibilityRole="button" accessibilityLabel={t('coach.newChat')} onPress={() => void actions.clearCoach()} style={{ alignSelf: 'flex-end', width: 44, height: 44, borderRadius: 22, borderWidth: 1, borderColor: colors.border, alignItems: 'center', justifyContent: 'center' }}>
            <Icon inner={icons.pencil} color={colors.textSecondary} size={18} />
          </Pressable>
        ) : null}
      </View>
      <ChatView
        turns={turns}
        session={session}
        feature="coach"
        keyboardOffset={insets.top}
        placeholder={t('coach.inputPlaceholder')}
        suggestions={[t('coach.suggestion1'), t('coach.suggestion2')]}
        limitText={(time) => t('coach.limitReached', { time })}
        limitPlaceholder={t('coach.limitReachedPlaceholder')}
        empty={
          <View style={{ alignItems: 'center', gap: space.sm, paddingVertical: space.lg }}>
            <View style={{ width: 62, height: 62, borderRadius: 31, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.blue.fill, marginBottom: 14, shadowColor: colors.blue.fill, shadowOpacity: 0.4, shadowRadius: 16, shadowOffset: { width: 0, height: 4 } }}>
              <Text style={{ fontSize: 30 }} accessibilityElementsHidden importantForAccessibility="no">
                💪
              </Text>
            </View>
            <Text accessibilityRole="header" style={{ fontSize: 22, fontWeight: '800', letterSpacing: -0.44, textAlign: 'center' }}>
              {t('coach.welcomeTitle')}
            </Text>
            <Text secondary style={{ fontSize: 15, lineHeight: 21, textAlign: 'center' }}>
              {t('coach.welcomeBody')}
            </Text>
            <Text secondary style={{ fontSize: 12.5, lineHeight: 18, textAlign: 'center' }}>
              {t('coach.sourcesNote')}
            </Text>
          </View>
        }
      />
    </SafeAreaView>
  );
}
