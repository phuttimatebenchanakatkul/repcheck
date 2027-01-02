import { useSyncExternalStore } from 'react';

/** Whether a HYROX race is on the clock: the floating "+" stays out of the way of the race's buttons while it is. */
let racing = false;
const listeners = new Set<() => void>();

export function setRacing(next: boolean) {
  racing = next;
  listeners.forEach((listener) => listener());
}

export function useRacing(): boolean {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => racing,
  );
}
