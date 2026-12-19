import { useEffect, useRef, type ElementRef, type ReactNode } from 'react';
import { View } from 'react-native';

import { setTourSpot, useTourArmed, useTourOpen, useTourStep } from '@/store/tourPref';
import { useTheme } from '@/ui/theme';

import { TOUR_STEPS, type TourTarget } from './steps';

/**
 * Marks the control a tour step asks the user to use. While that step is showing it gets a ring and reports where it sits, so the
 * card can take the other half of the screen. It never intercepts a touch: the control underneath works exactly as always.
 */
export function TourSpot({ id, children }: { id: TourTarget; children: ReactNode }) {
  const { colors } = useTheme();
  const open = useTourOpen();
  const step = useTourStep();
  const armed = useTourArmed();
  const active = open && !armed && TOUR_STEPS[step]?.target === id;
  const ref = useRef<ElementRef<typeof View>>(null);

  useEffect(() => {
    if (!active) return;
    const measure = () => ref.current?.measureInWindow?.((_x, y, _w, height) => setTourSpot({ y, height }));
    measure();
    // The page keeps settling after it opens (data arriving, a scroll), which moves the control.
    const timer = setInterval(measure, 400);
    return () => {
      clearInterval(timer);
      setTourSpot(null);
    };
  }, [active]);

  return (
    <View ref={ref} collapsable={false}>
      {children}
      {active ? (
        <View
          testID={`tour-spot-${id}`}
          pointerEvents="none"
          style={{ position: 'absolute', top: -5, left: -5, right: -5, bottom: -5, borderRadius: 21, borderWidth: 3, borderColor: colors.blue.fill }}
        />
      ) : null}
    </View>
  );
}
