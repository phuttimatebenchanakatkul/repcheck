import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

import { addDays, toIsoDate } from '@/logic/dates';
import { USER, dataHarness, nutritionRow } from '@/testing/dataHarness';

import HomeScreen from '../HomeScreen';

const mockNavigate = jest.fn();
const mockPush = jest.fn();

jest.mock('expo-router', () => ({ useRouter: () => ({ navigate: mockNavigate, push: mockPush }) }));
jest.mock('@/auth/AuthProvider', () => ({ useAuth: () => ({ state: { status: 'ready', profile: { name: 'Sam' }, session: { user: { id: 'user-1' } } } }) }));

const NOW = new Date();
const TODAY = toIsoDate(NOW);
const at = (day: string, hour: number) => {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y, m - 1, d, hour).getTime();
};

async function open(h = dataHarness()) {
  await render(
    <h.Provider>
      <HomeScreen />
    </h.Provider>,
  );
  return h;
}

const press = async (name: string | RegExp) => {
  await fireEvent.press(await screen.findByRole('button', { name }));
};

beforeEach(() => {
  mockNavigate.mockClear();
  mockPush.mockClear();
});

describe('the top of the page', () => {
  it('greets the person by name', async () => {
    await open();
    expect(await screen.findByText(/Hey Sam/)).toBeOnTheScreen();
    await press('Settings'); // the account circle opens Settings
    expect(mockPush).toHaveBeenCalledWith('/settings');
  });

  it('the hero asks to analyze a workout, and the button opens Analyze', async () => {
    await open();
    expect(await screen.findByText('Analyze a workout')).toBeOnTheScreen();
    await press('Upload a set');
    expect(mockNavigate).toHaveBeenCalledWith('/analyze');
  });

  it('a day with nothing logged: a zero streak and the whole goal left', async () => {
    await open();
    await waitFor(() => expect(screen.getByTestId('streak-count').props.children).toBe('0 day streak'));
    expect(screen.getByText('Remaining today')).toBeOnTheScreen();
    expect(screen.getByText('of 1,985 kcal today')).toBeOnTheScreen();
    expect(screen.getByText('150g left')).toBeOnTheScreen();
  });

  it('shows the seven days of the week, Monday first', async () => {
    await open();
    await screen.findByText('Analyze a workout');
    expect(screen.getAllByText('—')).toHaveLength(7);
  });
});

describe('the streak', () => {
  it('counts consecutive days with something logged, ending today', async () => {
    const h = dataHarness();
    h.db.seed('nutrition_entries', [nutritionRow('a', TODAY, at(TODAY, 8)), nutritionRow('b', addDays(TODAY, -1), at(addDays(TODAY, -1), 8)), nutritionRow('c', addDays(TODAY, -2), at(addDays(TODAY, -2), 8))]);
    await open(h);
    await waitFor(() => expect(screen.getByTestId('streak-count').props.children).toBe('3 day streak'));
  });

  it('a streak that ran to yesterday is still alive before today has anything', async () => {
    const h = dataHarness();
    h.db.seed('nutrition_entries', [nutritionRow('b', addDays(TODAY, -1), at(addDays(TODAY, -1), 8)), nutritionRow('c', addDays(TODAY, -2), at(addDays(TODAY, -2), 8))]);
    await open(h);
    await waitFor(() => expect(screen.getByTestId('streak-count').props.children).toBe('2 day streak'));
  });

  it('a gap ends it', async () => {
    const h = dataHarness();
    h.db.seed('nutrition_entries', [nutritionRow('a', TODAY, at(TODAY, 8)), nutritionRow('c', addDays(TODAY, -3), at(addDays(TODAY, -3), 8))]);
    await open(h);
    await waitFor(() => expect(screen.getByTestId('streak-count').props.children).toBe('1 day streak'));
  });

  it('a workout or a weigh-in counts, and so does something the server alone records', async () => {
    const h = dataHarness({ activityDates: async () => ({ [addDays(TODAY, -2)]: ['challenge'] }) });
    h.db.seed('workout_entries', [{ user_id: USER, id: 'w', log_date: TODAY, exercise: 'Squat', added_at: new Date(at(TODAY, 9)).toISOString(), unilateral: false, extra: {} }]);
    h.db.seed('weight_entries', [{ user_id: USER, log_date: addDays(TODAY, -1), kg: 80, logged_at: new Date(at(addDays(TODAY, -1), 9)).toISOString(), extra: {} }]);
    await open(h);
    await waitFor(() => expect(screen.getByTestId('streak-count').props.children).toBe('3 day streak'));
  });

  it('a log made with no signal counts straight away', async () => {
    const h = dataHarness();
    h.goOffline();
    await open(h);
    await waitFor(() => expect(screen.getByTestId('streak-count').props.children).toBe('0 day streak'));
    await act(async () => {
      await h.data.actions.saveFood(TODAY, { id: 'n', food: 'Egg', addedAt: Date.now(), grams: 50, unit: 'g', baseCalories: 143, baseCarbs: 0, baseFat: 9, baseProtein: 12 });
    });
    await waitFor(() => expect(screen.getByTestId('streak-count').props.children).toBe('1 day streak'));
  });
});

describe('calories and macros today', () => {
  it('shows what is left, and switches to what was eaten', async () => {
    const h = dataHarness();
    h.db.seed('nutrition_entries', [nutritionRow('a', TODAY, at(TODAY, 8), { grams: 200, base_calories: 150, base_protein: 10, base_fat: 5, base_carbs: 20 })]);
    await open(h);
    await waitFor(() => expect(screen.getByText('130g left')).toBeOnTheScreen());
    expect(screen.getByTestId('home-remaining')).toBeOnTheScreen();
    await press('Consumed');
    expect(screen.getByText("Today's intake")).toBeOnTheScreen();
    expect(screen.getByText('20g')).toBeOnTheScreen();
    expect(screen.getByTestId('home-consumed')).toBeOnTheScreen();
  });

  it('the bars glide to their new length when the switch flips', async () => {
    const h = dataHarness();
    h.db.seed('nutrition_entries', [nutritionRow('a', TODAY, at(TODAY, 8), { grams: 200, base_calories: 150, base_protein: 10, base_fat: 5, base_carbs: 20 })]);
    await open(h);
    await waitFor(() => expect(screen.getByText('130g left')).toBeOnTheScreen());
    const protein = () => parseFloat(String(StyleSheet.flatten(screen.getByTestId('home-bar-protein').props.style).width));
    jest.useFakeTimers();
    try {
      await act(async () => jest.advanceTimersByTime(1000));
      const left = protein(); // 130 of 150 g
      await press('Consumed');
      await act(async () => jest.advanceTimersByTime(200));
      expect(protein()).toBeLessThan(left);
      expect(protein()).toBeGreaterThan(100 - left);
      await act(async () => jest.advanceTimersByTime(1000));
      expect(protein()).toBeCloseTo(100 - left);
    } finally {
      jest.useRealTimers();
    }
  });

  it('never shows less than nothing left when over', async () => {
    const h = dataHarness();
    h.db.seed('nutrition_entries', [nutritionRow('a', TODAY, at(TODAY, 8), { grams: 1000, base_calories: 250 })]);
    await open(h);
    await waitFor(() => expect(screen.getByTestId('streak-count').props.children).toBe('1 day streak'));
    expect(screen.getByTestId('home-remaining')).toHaveTextContent(/^0/);
  });

  it('does not count yesterday', async () => {
    const h = dataHarness();
    h.db.seed('nutrition_entries', [nutritionRow('y', addDays(TODAY, -1), at(addDays(TODAY, -1), 8), { grams: 1000, base_calories: 250 })]);
    await open(h);
    await waitFor(() => expect(screen.getByTestId('streak-count').props.children).toBe('1 day streak'));
    expect(screen.getByText('150g left')).toBeOnTheScreen();
  });

  it('Full stats opens the weekly page', async () => {
    await open();
    await fireEvent.press(await screen.findByRole('link', { name: /Full stats/ }));
    expect(mockPush).toHaveBeenCalledWith('/full-stats');
  });
});

describe('the coaching targets', () => {
  const profile = {
  user_id: USER, aspiration: 'lose', gender: 'female', weight_kg: 70, body_fat_range_id: 'f3', activity_level: 'lift_only', protein_preference: 'high', diet_preference: 'low_carb',
  goal_weight_kg: 62, height_cm: 165, distribution_mode: 'weekly', loss_rate_pct: 0.5, gain_rate_pct: null, created_on: '2026-01-05', last_adjustment_on: '2026-10-20',
  last_adjustment_reason: null, last_adjustment_delta: null, last_adjustment_at: null, weekly_distribution: null, goal_achieved_weight_kg: null, goal_achieved_aspiration: null,
  goal_handled_weight_kg: null, goal_handled_aspiration: null, inactivity_notified_on: null, extra: {},
};

  it('are offered to someone without a profile, and the button opens the questions', async () => {
    await open();
    expect(await screen.findByText('Get a calorie and macro target built for you.')).toBeOnTheScreen();
    await press('Set up personalized coaching');
    expect(mockPush).toHaveBeenCalledWith('/coaching-wizard');
  });

  it('are not offered once there is a profile', async () => {
    const h = dataHarness();
    h.db.seed('coaching_profiles', [profile]);
    await open(h);
    await waitFor(() => expect(h.db.calls).toContain('read:coaching_profiles'));
    await act(async () => undefined);
    expect(screen.queryByText('Get a calorie and macro target built for you.')).toBeNull();
  });
});

describe('the weekly check-in', () => {
  const profile = (lastAdjustmentOn: string) => ({
    user_id: USER, aspiration: 'lose', gender: 'female', weight_kg: 70, body_fat_range_id: 'f3', activity_level: 'lift_only', protein_preference: 'high', diet_preference: 'low_carb',
    goal_weight_kg: 62, height_cm: 165, distribution_mode: 'stable', loss_rate_pct: 0.5, gain_rate_pct: null, created_on: addDays(TODAY, -30), last_adjustment_on: lastAdjustmentOn,
    last_adjustment_reason: null, last_adjustment_delta: null, last_adjustment_at: null, weekly_distribution: null, goal_achieved_weight_kg: null, goal_achieved_aspiration: null,
    goal_handled_weight_kg: null, goal_handled_aspiration: null, inactivity_notified_on: null, extra: {},
  });

  it('is offered when it is due, and opens', async () => {
    const h = dataHarness();
    h.db.seed('coaching_profiles', [profile(addDays(TODAY, -7))]);
    await open(h);
    await press('Your weekly check-in is ready');
    expect(mockPush).toHaveBeenCalledWith('/checkin');
  });

  it('is not before it is due', async () => {
    const h = dataHarness();
    h.db.seed('coaching_profiles', [profile(addDays(TODAY, -6))]);
    await open(h);
    await waitFor(() => expect(h.db.calls).toContain('read:coaching_profiles'));
    await act(async () => undefined);
    expect(screen.queryByText('Your weekly check-in is ready')).toBeNull();
  });

  it('is not offered with no coaching profile', async () => {
    const h = await open();
    await waitFor(() => expect(h.db.calls).toContain('read:coaching_profiles'));
    await act(async () => undefined);
    expect(screen.queryByText('Your weekly check-in is ready')).toBeNull();
  });
});
