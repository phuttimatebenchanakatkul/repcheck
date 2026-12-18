/**
 * Whether this phone has shown the first-run tour: a choice about THIS device, kept on the device. Unreadable storage counts as "seen",
 * so a broken disk never traps someone in a tour they cannot dismiss.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSyncExternalStore } from 'react';

const KEY = 'repcheck_tour';

/** 'unknown' until storage has been read; 'open' shows the tour; 'done' hides it. */
type State = 'unknown' | 'open' | 'done';

let state: State = 'unknown';
const listeners = new Set<() => void>();

function set(value: State): void {
  if (state === value) return;
  state = value;
  listeners.forEach((listener) => listener());
}

/** Reads the saved choice once (start-up): never seen means the tour opens. */
export async function restoreTourPref(): Promise<void> {
  try {
    set((await AsyncStorage.getItem(KEY)) === 'done' ? 'done' : 'open');
  } catch {
    set('done');
  }
}

export async function finishTour(): Promise<void> {
  set('done');
  try {
    await AsyncStorage.setItem(KEY, 'done');
  } catch {
    // it stays closed for this session even if it could not be saved
  }
}

/** Opens the tour again (Settings → Replay the tour). */
export function replayTour(): void {
  set('open');
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

export function useTourOpen(): boolean {
  return useSyncExternalStore(subscribe, () => state === 'open', () => false);
}

/** For tests: back to the start. */
export function resetTourPref(): void {
  state = 'unknown';
  listeners.forEach((listener) => listener());
}
