import { useIsFocused, useLocalSearchParams, useRouter } from 'expo-router';
import { ActivityIndicator, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ApiError } from '@/api';
import { useTranslation } from '@/i18n';
import { Button, Text } from '@/ui/components';
import { OfflineBanner } from '@/ui/OfflineBanner';
import { useTheme } from '@/ui/theme';
import { space } from '@/ui/tokens';

import { AnalysisView } from './AnalysisView';
import { localClip } from './localClips';
import { useAnalysis } from './queries';

/**
 * One analysis, full screen over the tabs (`/analysis?id=7`), as the website shows it: one just graded (`fresh=1`, which offers
 * "Analyze another video") or a past one opened from the recent list or the history. The saved copy shows at once.
 */
export default function AnalysisScreen() {
  const { t } = useTranslation();
  const router = useRouter();
  const { colors } = useTheme();
  const focused = useIsFocused();
  const { id, fresh } = useLocalSearchParams<{ id?: string; fresh?: string }>();
  const parsed = /^\d+$/.test(id ?? '') ? Number(id) : NaN;
  const query = useAnalysis(parsed);
  const gone = query.error instanceof ApiError && query.error.status === 404;
  const back = () => router.back();

  if (query.data) {
    return (
      <AnalysisView
        analysis={query.data}
        fresh={fresh === '1'}
        statusBar={focused}
        clipUri={localClip(query.data.id)}
        onBack={back}
        onAnother={fresh === '1' ? back : undefined}
        // A question typed here is sent as the chat opens; with none, the chat opens ready to type.
        onAsk={(question) => router.push({ pathname: '/analysis-chat', params: { id: String(query.data?.id), ...(question ? { ask: question } : { focus: '1' }) } })}
      />
    );
  }

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg, padding: space.lg, gap: space.md }}>
      <View style={{ alignSelf: 'flex-start' }}>
        <Button tone="plain" title={t('common.back')} onPress={back} />
      </View>
      <OfflineBanner />
      {query.isLoading ? <ActivityIndicator testID="loading" /> : null}
      {gone || Number.isNaN(parsed) ? (
        <Text variant="body" secondary style={{ textAlign: 'center', paddingVertical: space.xl }}>
          {t('app.analyze.notFound')}
        </Text>
      ) : null}
      {query.isError && !gone ? (
        <View style={{ gap: space.sm }}>
          <Text variant="body" secondary>
            {t('app.analyze.loadFailed')}
          </Text>
          <Button tone="plain" title={t('app.analyze.tryAgain')} onPress={() => void query.refetch()} />
        </View>
      ) : null}
    </SafeAreaView>
  );
}
