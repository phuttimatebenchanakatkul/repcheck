import type { VideoPlayer } from 'expo-video';
import { useEffect } from 'react';
import { AppState } from 'react-native';

/**
 * Keeps a looping clip running. It is started again once its view is on screen (a play() asked for before that can be dropped), and
 * when the app comes back from the background, where iOS pauses it and leaves it paused.
 */
export function useKeepPlaying(player: VideoPlayer, on = true): void {
  useEffect(() => {
    if (!on) return;
    player.play();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') player.play();
    });
    return () => subscription.remove();
  }, [player, on]);
}
