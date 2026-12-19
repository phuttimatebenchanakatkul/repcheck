/**
 * Whether this phone has shown the first-run tour: a choice about THIS device, kept on the device. Unreadable storage counts as "seen",
 * so a broken disk never traps someone in a tour they cannot dismiss.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useSyncExternalStore } from 'react';

import { TOUR_STEPS, type TourTarget } from '@/features/tour/steps';

const KEY = 'repcheck_tour';

/** 'unknown' until storage has been read; 'open' shows the tour; 'done' hides it. */
type State = 'unknown' | 'open' | 'done';

let state: State = 'unknown';
/** Which step the open tour is on. */
let step = 0;
/** True while the user is inside what the step asked for (a sheet or the camera is open); the tour waits quietly. */
let armed = false;
/** Where the highlighted control is on screen, so the card can sit on the opposite half. */
export type SpotRect = { y: number; height: number };
let spot: SpotRect | null = null;
const listeners = new Set<() => void>();

function notify(): void {
  listeners.forEach((listener) => listener());
}

function set(value: State): void {
  if (state === value) return;
  state = value;
  if (value === 'open') {
    step = 0;
    armed = false;
  }
  spot = null;
  notify();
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

/** Moves to the next step (the page follows: the tour sends the user to where it points); past the last one it ends. */
export function advanceTour(): void {
  if (state !== 'open') return;
  armed = false;
  spot = null;
  if (step >= TOUR_STEPS.length - 1) {
    void finishTour();
    return;
  }
  step += 1;
  notify();
}

/** The user started the thing the current step asked for (opened the sheet, the camera). The tour waits for them to finish. */
export function tourActionStarted(target: TourTarget): void {
  if (state !== 'open' || TOUR_STEPS[step]?.target !== target || armed) return;
  armed = true;
  notify();
}

/** The user is done with it (closed the sheet, came back from the camera): on to the next step. */
export function tourActionSettled(target: TourTarget): void {
  if (state !== 'open' || !armed || TOUR_STEPS[step]?.target !== target) return;
  advanceTour();
}

/** Wires a page's sheet to the tour: opening it counts as doing the step, closing it finishes the step. */
export function useTourFollowThrough(target: TourTarget, isOpen: boolean): void {
  useEffect(() => {
    if (isOpen) tourActionStarted(target);
    else tourActionSettled(target);
  }, [target, isOpen]);
}

export function setTourSpot(next: SpotRect | null): void {
  if (spot === next || (spot && next && spot.y === next.y && spot.height === next.height)) return;
  spot = next;
  notify();
}

export function useTourStep(): number {
  return useSyncExternalStore(subscribe, () => step, () => 0);
}

export function useTourArmed(): boolean {
  return useSyncExternalStore(subscribe, () => armed, () => false);
}

export function useTourSpot(): SpotRect | null {
  return useSyncExternalStore(subscribe, () => spot, () => null);
}

/** For tests: back to the start. */
export function resetTourPref(): void {
  state = 'unknown';
  step = 0;
  armed = false;
  spot = null;
  notify();
}
