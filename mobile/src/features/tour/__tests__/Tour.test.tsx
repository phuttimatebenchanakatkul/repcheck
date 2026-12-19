import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { advanceTour, replayTour, resetTourPref, tourActionSettled, tourActionStarted } from '@/store/tourPref';

import { Tour } from '../Tour';
import { TourSpot } from '../TourSpot';

jest.mock('@react-native-async-storage/async-storage', () => require('@react-native-async-storage/async-storage/jest/async-storage-mock'));

const mockNavigate = jest.fn();
let mockPathname = '/';
jest.mock('expo-router', () => ({
  useRouter: () => ({ navigate: mockNavigate }),
  usePathname: () => mockPathname,
}));

const metrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };
const Phone = ({ children }: { children: React.ReactNode }) => <SafeAreaProvider initialMetrics={metrics}>{children}</SafeAreaProvider>;

beforeEach(async () => {
  await AsyncStorage.clear();
  resetTourPref();
  mockNavigate.mockClear();
  mockPathname = '/';
});

async function openAtWorkouts() {
  await render(<Phone><Tour /></Phone>);
  await fireEvent.press(await screen.findByRole('button', { name: 'Next' }));
}

describe('the first-run tour', () => {
  it('opens on a phone that has never seen it, with a welcome that asks nothing of the user', async () => {
    await render(<Phone><Tour /></Phone>);
    expect(await screen.findByText('Welcome to RepCheck 👋')).toBeTruthy();
    expect(screen.getByText('1 of 4')).toBeTruthy();
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('Next sends the user to the Workouts tab and then waits for them to open the log', async () => {
    await openAtWorkouts();
    expect(screen.getByText('Log your workouts')).toBeTruthy();
    expect(screen.getByText('2 of 4')).toBeTruthy();
    expect(mockNavigate).toHaveBeenLastCalledWith('/workouts');
    // Nothing moves it on by itself, and there is no Next to press past the task.
    expect(screen.queryByRole('button', { name: 'Next' })).toBeNull();
    await act(async () => undefined);
    expect(screen.getByText('Log your workouts')).toBeTruthy();
  });

  it('carries on to the next step, and its page, once the user is done with what it asked for', async () => {
    await openAtWorkouts();
    mockPathname = '/workouts';
    await act(async () => tourActionStarted('workouts'));
    // They are inside the log: the card steps aside and the page is left alone.
    expect(screen.queryByText('Log your workouts')).toBeNull();
    mockNavigate.mockClear();
    await act(async () => tourActionSettled('workouts'));
    expect(screen.getByText('Track your food')).toBeTruthy();
    expect(mockNavigate).toHaveBeenLastCalledWith('/nutrition');
  });

  it('ignores an action that is not the one the step asked for', async () => {
    await openAtWorkouts();
    await act(async () => tourActionStarted('nutrition'));
    await act(async () => tourActionSettled('nutrition'));
    expect(screen.getByText('Log your workouts')).toBeTruthy();
  });

  it('Skip moves straight to the next step and sends the user to its page', async () => {
    await openAtWorkouts();
    await fireEvent.press(screen.getByRole('button', { name: 'Skip' }));
    expect(screen.getByText('Track your food')).toBeTruthy();
    expect(mockNavigate).toHaveBeenLastCalledWith('/nutrition');
    await fireEvent.press(screen.getByRole('button', { name: 'Skip' }));
    expect(screen.getByText('Check your form')).toBeTruthy();
    expect(mockNavigate).toHaveBeenLastCalledWith('/analyze');
  });

  it('brings the user back to the step’s tab if they wander off while it is waiting', async () => {
    await openAtWorkouts();
    mockPathname = '/workouts';
    const view = await render(<Phone><Tour /></Phone>);
    mockNavigate.mockClear();
    mockPathname = '/coach';
    await view.rerender(<Phone><Tour /></Phone>);
    expect(mockNavigate).toHaveBeenCalledWith('/workouts');
  });

  it('finishes after the last step is done, and stays finished on the next start', async () => {
    await openAtWorkouts();
    for (const target of ['workouts', 'nutrition'] as const) {
      await act(async () => tourActionStarted(target));
      await act(async () => tourActionSettled(target));
    }
    expect(screen.getByText('Check your form')).toBeTruthy();
    await act(async () => tourActionStarted('analyze'));
    await act(async () => tourActionSettled('analyze'));
    expect(screen.queryByText('Check your form')).toBeNull();
    expect(await AsyncStorage.getItem('repcheck_tour')).toBe('done');
    resetTourPref();
    await render(<Phone><Tour /></Phone>);
    await act(async () => undefined);
    expect(screen.queryByText('Welcome to RepCheck 👋')).toBeNull();
  });

  it('Skip on the last step ends the tour', async () => {
    await openAtWorkouts();
    await act(async () => {
      advanceTour();
      advanceTour();
    });
    await fireEvent.press(screen.getByRole('button', { name: 'Skip' }));
    expect(screen.queryByText('Check your form')).toBeNull();
    expect(await AsyncStorage.getItem('repcheck_tour')).toBe('done');
  });

  it('End tour leaves from the welcome and from any step', async () => {
    await render(<Phone><Tour /></Phone>);
    await fireEvent.press(await screen.findByRole('button', { name: 'End tour' }));
    expect(screen.queryByText('Welcome to RepCheck 👋')).toBeNull();
    await act(async () => replayTour());
    await fireEvent.press(await screen.findByRole('button', { name: 'Next' }));
    await fireEvent.press(screen.getByRole('button', { name: 'End tour' }));
    expect(screen.queryByText('Log your workouts')).toBeNull();
    expect(await AsyncStorage.getItem('repcheck_tour')).toBe('done');
  });

  it('Replay the tour opens it again from the welcome', async () => {
    await AsyncStorage.setItem('repcheck_tour', 'done');
    await render(<Phone><Tour /></Phone>);
    await act(async () => undefined);
    expect(screen.queryByText('Welcome to RepCheck 👋')).toBeNull();
    await act(async () => replayTour());
    expect(await screen.findByText('Welcome to RepCheck 👋')).toBeTruthy();
  });
});

describe('the highlighted control', () => {
  it('shows its ring only while its own step is up, and not while the user is inside it', async () => {
    await render(
      <Phone>
        <Tour />
        <TourSpot id="workouts">
          <Text>Log exercise</Text>
        </TourSpot>
      </Phone>,
    );
    await act(async () => undefined);
    expect(screen.queryByTestId('tour-spot-workouts')).toBeNull(); // the welcome
    await fireEvent.press(await screen.findByRole('button', { name: 'Next' }));
    expect(screen.getByTestId('tour-spot-workouts')).toBeTruthy();
    await act(async () => tourActionStarted('workouts'));
    expect(screen.queryByTestId('tour-spot-workouts')).toBeNull();
  });
});
