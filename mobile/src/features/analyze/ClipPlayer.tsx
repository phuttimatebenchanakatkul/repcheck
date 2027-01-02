import { useVideoPlayer, VideoView } from 'expo-video';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, View, type StyleProp, type ViewStyle } from 'react-native';

import { ApiError, getApi } from '@/api';
import { useTranslation } from '@/i18n';
import { Button, Text } from '@/ui/components';
import { radius, space } from '@/ui/tokens';

import { useKeepPlaying } from './useKeepPlaying';

const CLIP_HEIGHT = 360;

/** A clip at a link or on the phone, muted and looping. */
export function Player({ url, label, onError, controls = true, fit = 'contain', style }: { url: string; label: string; onError: () => void; controls?: boolean; fit?: 'contain' | 'cover'; style?: StyleProp<ViewStyle> }) {
  // Muted and looped like the website: a few seconds of a set read better on a second pass, and a clip must not shout in a gym.
  const player = useVideoPlayer(url, (p) => {
    p.loop = true;
    p.muted = true;
    p.play();
  });
  // A clip with no controls has no play button, so it must never be left paused.
  useKeepPlaying(player, !controls);
  useEffect(() => {
    const subscription = player.addListener('statusChange', ({ status }) => {
      if (status === 'error') onError();
    });
    return () => subscription.remove();
  }, [player, onError]);
  return <VideoView player={player} nativeControls={controls} contentFit={fit} accessibilityLabel={label} style={[{ width: '100%', height: CLIP_HEIGHT, borderRadius: radius.md, backgroundColor: '#000' }, style]} />;
}

type State = { kind: 'loading' } | { kind: 'ready'; url: string } | { kind: 'unavailable' } | { kind: 'offline' };

/**
 * The clip an analysis ran on. A link is good for five minutes, so a result that has only just come back plays the link it came with
 * (`freshUrl`) and any other analysis asks the server for a new one each time it opens, never trusting the one kept in the saved copy.
 */
export function ClipPlayer({ analysisId, freshUrl, localUri, fill }: { analysisId: number; freshUrl?: string | null; /** The same clip still on this phone: played first, with no download. */ localUri?: string | null; /** Fill the box it is in, cropped to cover, with no controls (the result screen's stage). */ fill?: boolean }) {
  const { t } = useTranslation();
  const [attempt, setAttempt] = useState(0);
  // The link the result came with, kept: a refresh of the analysis brings a new one, which would restart the clip.
  const [first] = useState(freshUrl);
  // What is on screen is derived from which request this is (the clip and the attempt), so asking again shows "loading" at once
  // without any effect having to set state on its way in.
  const key = `${analysisId}:${attempt}`;
  const [localBroken, setLocalBroken] = useState(false);
  const usesLocal = !!localUri && !localBroken;
  const usesFresh = !!first && attempt === 0;
  const [fetched, setFetched] = useState<{ key: string; state: State } | null>(null);
  const [brokenKey, setBrokenKey] = useState<string | null>(null);

  useEffect(() => {
    if (usesFresh || usesLocal) return;
    // A late answer to an earlier request carries that request's key, so it can never be mistaken for the current one.
    getApi()
      .analysisVideoUrl(analysisId)
      .then((url) => setFetched({ key, state: url ? { kind: 'ready', url } : { kind: 'unavailable' } }))
      .catch((error) => setFetched({ key, state: error instanceof ApiError && error.status === 0 ? { kind: 'offline' } : { kind: 'unavailable' } }));
  }, [analysisId, key, usesFresh, usesLocal]);

  // A link that stopped working (it expired while the screen sat open): say so and offer a new one instead of leaving a black box.
  const failed = useCallback(() => setBrokenKey(key), [key]);
  // The phone's copy is gone or unreadable: fall back to the server's.
  const lostLocal = useCallback(() => setLocalBroken(true), []);

  const state: State = brokenKey === key ? { kind: 'unavailable' } : usesFresh ? { kind: 'ready', url: first as string } : fetched?.key === key ? fetched.state : { kind: 'loading' };

  const onStage = fill ? { controls: false, fit: 'cover' as const, style: { height: '100%', borderRadius: 0 } as const } : null;
  if (usesLocal) return <Player key="local" url={localUri as string} label={t('app.analyze.clip')} onError={lostLocal} {...onStage} />;
  if (state.kind === 'ready') return <Player url={state.url} label={t('app.analyze.clip')} onError={failed} {...onStage} />;
  // On the stage the words sit on a dark field whatever the theme.
  const box = fill ? ({ flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: space.xl } as const) : null;
  if (state.kind === 'loading') {
    return (
      <View accessible accessibilityLabel={t('app.analyze.clipLoading')} style={[{ height: CLIP_HEIGHT, alignItems: 'center', justifyContent: 'center' }, box]}>
        <ActivityIndicator />
      </View>
    );
  }
  return (
    <View style={[{ gap: space.sm, alignItems: 'center', paddingVertical: space.lg }, box]}>
      <Text variant="body" secondary style={[{ textAlign: 'center' }, fill ? { color: '#ffffff' } : null]}>
        {state.kind === 'offline' ? t('app.analyze.offlineClip') : t('app.analyze.clipUnavailable')}
      </Text>
      <Button tone="plain" title={t('app.analyze.tryAgain')} onPress={() => setAttempt((n) => n + 1)} />
    </View>
  );
}
