/** The control a tour step points at: each page marks its own with a `TourSpot`. */
export type TourTarget = 'workouts' | 'nutrition' | 'analyze';

export type TourStep = {
  /** Picks the `tour.<key>.*` copy. */
  key: 'welcome' | 'workouts' | 'nutrition' | 'analyze';
  /** The tab this step lives on; the tour sends the user there. `null` = wherever they are (the welcome). */
  route: '/workouts' | '/nutrition' | '/analyze' | null;
  /** What the user has to do before the tour moves on. `null` = nothing, the card has its own Next button. */
  target: TourTarget | null;
  icon: 'dumbbell' | 'wheat' | 'video' | null;
};

/** The website's first-run tour: a welcome, then the three things used most, each one a real action. */
export const TOUR_STEPS: readonly TourStep[] = [
  { key: 'welcome', route: null, target: null, icon: null },
  { key: 'workouts', route: '/workouts', target: 'workouts', icon: 'dumbbell' },
  { key: 'nutrition', route: '/nutrition', target: 'nutrition', icon: 'wheat' },
  { key: 'analyze', route: '/analyze', target: 'analyze', icon: 'video' },
];
