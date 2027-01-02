import { useQueryClient } from '@tanstack/react-query';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';

import { poseDetector } from '../../../modules/pose-detector';
import { ApiError, getApi } from '@/api';
import type { PickedVideo } from '@/api/analyze';
import { useAuth } from '@/auth/AuthProvider';
import { useTranslation } from '@/i18n';
import type { Analysis } from '@/logic/analyzeResult';
import { AiConsent } from '@/ui/AiConsent';
import { Button, ErrorText, Screen, Text } from '@/ui/components';
import { success } from '@/ui/haptics';
import { OfflineBanner } from '@/ui/OfflineBanner';
import { TopBar } from '@/ui/TopBar';
import { chooseVideo, type VideoResult } from '@/ui/videos';
import { space } from '@/ui/tokens';

import { AnalysisRow } from './AnalysisRow';
import { Analyzing } from './Analyzing';
import { ExerciseSheet } from './ExerciseSheet';
import { rememberClip } from './localClips';
import { poseModel } from './poseModel';
import { RecordStage } from './RecordStage';
import { Review } from './Review';
import { analyzeKeys, useAnalysisHistory, useUserId } from './queries';

type Stage = { kind: 'form' } | { kind: 'consent' } | { kind: 'working' } | { kind: 'error'; message: string; upgrade?: boolean } | { kind: 'result'; analysis: Analysis };

const RECENT_SHOWN = 5;

/**
 * The Analyze tab, as on the website: film a set or pick a clip (past analyses sit below), then choose the exercise beside the
 * playing clip and send it. The result opens full screen.
 * The consent question comes before anything leaves the phone, as it does everywhere an AI service is used.
 */
export default function AnalyzeScreen() {
  const { t } = useTranslation();
  const router = useRouter();
  const queryClient = useQueryClient();
  const userId = useUserId();
  const { state, refreshProfile } = useAuth();
  const consented = state.status === 'ready' && state.profile.ai_consent;
  const history = useAnalysisHistory();
  const entries = history.data ?? [];
  const now = new Date().getTime();
  const recentLabels = [...new Set(entries.map((e) => e.exercise_label))];

  // Undefined until something is picked or cleared.
  const [chosen, setChosen] = useState<string | null | undefined>(undefined);
  const [video, setVideo] = useState<PickedVideo | null>(null);
  const [stage, setStage] = useState<Stage>({ kind: 'form' });
  const [picking, setPicking] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  // Like the website, the last exercise analyzed is already chosen when nothing else has been.
  const exercise = chosen === undefined ? (recentLabels[0] ?? null) : chosen;
  const denied = useCallback(() => setNotice(t('app.analyze.cameraDenied')), [t]);
  // Fetched ahead of time, so the skeleton is ready by the time a set is sent.
  useEffect(() => {
    if (poseDetector) void poseModel();
  }, []);

  const run = async () => {
    if (!exercise || !video) return;
    setStage({ kind: 'working' });
    try {
      const analysis = await getApi().analyzeVideo(video, exercise);
      success();
      rememberClip(analysis.id, video.uri);
      void queryClient.invalidateQueries({ queryKey: analyzeKeys.history(userId) });
      queryClient.setQueryData(analyzeKeys.detail(userId, analysis.id), analysis);
      setStage({ kind: 'result', analysis });
    } catch (error) {
      if (error instanceof ApiError && error.needsAiConsent) setStage({ kind: 'consent' });
      else setStage({ kind: 'error', message: error instanceof ApiError ? error.message : t('app.analyze.failed'), upgrade: error instanceof ApiError && error.body.upgrade === true });
    }
  };

  /** The question comes before anything leaves the phone: with no consent on file the clip is not sent, not even to be refused. */
  const submit = () => {
    if (!consented) setStage({ kind: 'consent' });
    else void run();
  };

  const allow = async () => {
    setStage({ kind: 'working' });
    try {
      await getApi().setAiConsent(true);
      await refreshProfile();
    } catch (error) {
      return setStage({ kind: 'error', message: error instanceof ApiError ? error.message : t('app.analyze.failed') });
    }
    await run();
  };

  const picked = (result: VideoResult) => {
    if (result.kind === 'denied') return setNotice(t('app.analyze.cameraDenied'));
    if (result.kind === 'cancelled') return;
    setNotice(null);
    setVideo(result.video);
  };

  const open = (id: number) => router.push({ pathname: '/analysis', params: { id: String(id) } });

  // A result that has come back opens over the tabs, and the form is ready for the next set underneath. Waiting for focus means it
  // never jumps in front of another tab the person went to while it was being graded.
  useFocusEffect(
    useCallback(() => {
      if (stage.kind !== 'result') return;
      const id = String(stage.analysis.id);
      setVideo(null);
      setStage({ kind: 'form' });
      router.push({ pathname: '/analysis', params: { id, fresh: '1' } });
    }, [stage, router]),
  );

  if (stage.kind === 'working' || stage.kind === 'result') {
    return (
      <Screen>
        <TopBar title={t('page.analyze.heading')} />
        {video ? <Analyzing uri={video.uri} /> : null}
      </Screen>
    );
  }
  if (stage.kind === 'consent') {
    return (
      <Screen>
        <AiConsent onAllow={() => void allow()} onDecline={() => setStage({ kind: 'form' })} />
      </Screen>
    );
  }

  return (
    <Screen>
      <TopBar title={t('page.analyze.heading')} />
      <OfflineBanner />

      {video ? (
        <Review
          video={video}
          exercise={exercise}
          error={stage.kind === 'error' ? stage.message : notice}
          upgrade={stage.kind === 'error' && stage.upgrade}
          onRetake={() => {
            setVideo(null);
            setStage({ kind: 'form' });
          }}
          onPick={() => setPicking(true)}
          onClear={() => setChosen(null)}
          onSubmit={submit}
        />
      ) : (
        <>
          <RecordStage
            onVideo={(clip) => picked({ kind: 'video', video: clip })}
            onChoose={() => void chooseVideo().then(picked)}
            onDenied={denied}
            onFailed={() => setNotice(t('app.analyze.recordFailed'))}
          />
          <ErrorText>{notice}</ErrorText>

          <Text secondary accessibilityRole="header" style={{ fontSize: 11.5, fontWeight: '700', letterSpacing: 0.7, textTransform: 'uppercase', marginTop: space.md, marginLeft: 4 }}>
            {t('analyze.recentAnalyses')}
          </Text>
          {history.isError && entries.length === 0 ? (
            <Text variant="body" secondary>
              {t('app.analyze.historyFailed')}
            </Text>
          ) : entries.length === 0 && !history.isLoading ? (
            <Text variant="body" secondary>
              {t('app.analyze.noRecent')}
            </Text>
          ) : (
            entries.slice(0, RECENT_SHOWN).map((entry) => <AnalysisRow key={entry.id} entry={entry} now={now} onPress={() => open(entry.id)} />)
          )}
          {entries.length > 0 ? <Button tone="plain" title={t('analyze.viewFullLogs')} onPress={() => router.push('/analysis-history')} /> : null}
        </>
      )}

      <ExerciseSheet
        visible={picking}
        recent={recentLabels}
        onPick={(name) => {
          setChosen(name);
          setPicking(false);
        }}
        onClose={() => setPicking(false)}
      />
    </Screen>
  );
}
