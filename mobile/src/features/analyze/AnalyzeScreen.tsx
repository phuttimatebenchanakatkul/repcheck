import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, View } from 'react-native';

import { ApiError, getApi } from '@/api';
import { TourSpot } from '@/features/tour/TourSpot';
import { tourActionSettled, tourActionStarted } from '@/store/tourPref';
import type { PickedVideo } from '@/api/analyze';
import { useAuth } from '@/auth/AuthProvider';
import { useTranslation } from '@/i18n';
import { STATUS_STEP_MS, statusKeyAt } from '@/logic/analyzeResult';
import type { Analysis } from '@/logic/analyzeResult';
import { AiConsent } from '@/ui/AiConsent';
import { Button, ErrorText, Screen, Text } from '@/ui/components';
import { success } from '@/ui/haptics';
import { Icon, icons } from '@/ui/Icon';
import { OfflineBanner } from '@/ui/OfflineBanner';
import { ExerciseIcon } from '@/ui/pictures';
import { TopBar } from '@/ui/TopBar';
import { useTheme } from '@/ui/theme';
import { chooseVideo, recordVideo, type VideoResult } from '@/ui/videos';
import { space } from '@/ui/tokens';
import { Row } from '@/ui/widgets';

import { AnalysisRow } from './AnalysisRow';
import { AnalysisView } from './AnalysisView';
import { ExerciseSheet } from './ExerciseSheet';
import { analyzeKeys, useAnalysisHistory, useUserId } from './queries';

type Stage = { kind: 'form' } | { kind: 'consent' } | { kind: 'working' } | { kind: 'error'; message: string } | { kind: 'result'; analysis: Analysis };

const RECENT_SHOWN = 5;

/** The wait for a result: the website's rotating lines, a spinner, and the thing the person should do (nothing, but stay). */
function Working() {
  const { t } = useTranslation();
  const [ticks, setTicks] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setTicks((n) => n + 1), STATUS_STEP_MS);
    return () => clearInterval(timer);
  }, []);
  return (
    <View accessibilityRole="progressbar" style={{ alignItems: 'center', gap: space.md, paddingVertical: space.xxl }}>
      <ActivityIndicator size="large" />
      <Text variant="rowTitle" testID="status-line" accessibilityLiveRegion="polite">
        {t(statusKeyAt(ticks * STATUS_STEP_MS))}
      </Text>
      <Text variant="body" secondary style={{ textAlign: 'center' }}>
        {t('app.analyze.working')}
      </Text>
    </View>
  );
}

/**
 * The Analyze tab: choose the exercise, film a set or pick a clip, send it to be graded, read the result. Past analyses sit below.
 * The consent question comes before anything leaves the phone, as it does everywhere an AI service is used.
 */
export default function AnalyzeScreen() {
  const { t } = useTranslation();
  const router = useRouter();
  const { colors } = useTheme();
  const queryClient = useQueryClient();
  const userId = useUserId();
  const { state, refreshProfile } = useAuth();
  const consented = state.status === 'ready' && state.profile.ai_consent;
  const history = useAnalysisHistory();
  const entries = history.data ?? [];
  const now = new Date().getTime();
  const recentLabels = [...new Set(entries.map((e) => e.exercise_label))];

  const [chosen, setChosen] = useState<string | null>(null);
  const [video, setVideo] = useState<PickedVideo | null>(null);
  const [stage, setStage] = useState<Stage>({ kind: 'form' });
  const [picking, setPicking] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  // Like the website, the last exercise analyzed is already chosen when nothing else has been.
  const exercise = chosen ?? recentLabels[0] ?? null;

  const run = async () => {
    if (!exercise || !video) return;
    setStage({ kind: 'working' });
    try {
      const analysis = await getApi().analyzeVideo(video, exercise);
      success();
      void queryClient.invalidateQueries({ queryKey: analyzeKeys.history(userId) });
      queryClient.setQueryData(analyzeKeys.detail(userId, analysis.id), analysis);
      setStage({ kind: 'result', analysis });
    } catch (error) {
      if (error instanceof ApiError && error.needsAiConsent) setStage({ kind: 'consent' });
      else setStage({ kind: 'error', message: error instanceof ApiError ? error.message : t('app.analyze.failed') });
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

  const another = () => {
    setVideo(null);
    setStage({ kind: 'form' });
  };

  const open = (id: number) => router.push({ pathname: '/analysis', params: { id: String(id) } });

  if (stage.kind === 'result') {
    return (
      <Screen>
        <AnalysisView analysis={stage.analysis} fresh onAnother={another} onAsk={() => router.push({ pathname: '/analysis-chat', params: { id: String(stage.analysis.id) } })} />
      </Screen>
    );
  }
  if (stage.kind === 'working') {
    return (
      <Screen>
        <Working />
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

  const ready = !!exercise && !!video;
  return (
    <Screen>
      <TopBar title={t('page.analyze.heading')} />
      <OfflineBanner />

      {/* The website's capture card: a dark viewfinder with the hint over it and the upload and record controls underneath. The phone's own camera opens when the shutter is pressed. */}
      <View style={{ minHeight: video ? 0 : 440, borderRadius: 20, overflow: 'hidden', backgroundColor: '#0b0b0c', borderWidth: 1, borderColor: colors.border, justifyContent: 'flex-end' }}>
        {video ? (
          <View style={{ padding: 14, gap: 8 }}>
            <Text testID="video-ready" style={{ fontSize: 15, fontWeight: '700', color: '#ffffff' }}>
              {t('app.analyze.videoReady')}
            </Text>
            <Text numberOfLines={1} style={{ fontSize: 11, color: 'rgba(255,255,255,0.6)' }}>
              {video.name ?? video.uri.split('/').pop()}
            </Text>
            <Button tone="plain" height={44} labelSize={13} title={t('app.analyze.removeVideo')} onPress={() => setVideo(null)} />
          </View>
        ) : (
          <>
            <View accessibilityElementsHidden importantForAccessibility="no" style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 150, alignItems: 'center', justifyContent: 'center' }}>
              <Icon inner={icons.video} color="rgba(255,255,255,0.14)" size={72} />
            </View>
            <View style={{ padding: 14, paddingBottom: 18, gap: 18 }}>
              <View style={{ backgroundColor: 'rgba(0,0,0,0.55)', borderRadius: 16, paddingVertical: 12, paddingHorizontal: 16 }}>
                <Text style={{ fontSize: 14, fontWeight: '700', color: '#ffffff', textAlign: 'center', lineHeight: 20 }}>
                  {t('analyze.recordHint')}
                </Text>
              </View>
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t('app.analyze.choose')}
                  onPress={() => void chooseVideo().then(picked)}
                  style={({ pressed }) => ({ width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.55)', opacity: pressed ? 0.7 : 1 })}>
                  <Icon inner={icons.upload} color="#ffffff" size={20} />
                </Pressable>
                <TourSpot id="analyze">
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={t('app.analyze.record')}
                    onPress={() => {
                      tourActionStarted('analyze'); // the first-run tour waits here until the camera closes
                      void recordVideo()
                        .then(picked)
                        .finally(() => tourActionSettled('analyze'));
                    }}
                    style={({ pressed }) => ({ width: 68, height: 68, borderRadius: 34, borderWidth: 3, borderColor: '#ffffff', alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.8 : 1 })}>
                    <View style={{ width: 52, height: 52, borderRadius: 26, backgroundColor: colors.red.fill }} />
                  </Pressable>
                </TourSpot>
                <View style={{ width: 44, height: 44 }} />
              </View>
            </View>
          </>
        )}
      </View>
      <ErrorText>{notice}</ErrorText>

      <Row onPress={() => setPicking(true)} label={exercise ? `${exercise}, ${t('analyze.changeExercise')}` : t('analyze.chooseExercise')}>
        {exercise ? <ExerciseIcon name={exercise} size={36} radius={10} /> : null}
        <Text variant="rowTitle" style={{ flex: 1 }} numberOfLines={1}>
          {exercise ?? t('analyze.chooseExercise')}
        </Text>
        {exercise ? (
          <Text variant="label" secondary>
            {t('analyze.changeExercise')}
          </Text>
        ) : null}
      </Row>

      {stage.kind === 'error' ? <ErrorText>{stage.message}</ErrorText> : null}
      <Button title={t('analyze.submit')} disabled={!ready} onPress={submit} />
      {!ready ? (
        <Text variant="caption" secondary style={{ textAlign: 'center' }}>
          {t('app.analyze.pickBoth')}
        </Text>
      ) : null}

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
