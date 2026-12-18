import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { replayTour, resetTourPref } from '@/store/tourPref';

import { Tour } from '../Tour';

jest.mock('@react-native-async-storage/async-storage', () => require('@react-native-async-storage/async-storage/jest/async-storage-mock'));

beforeEach(async () => {
  await AsyncStorage.clear();
  resetTourPref();
});

describe('the first-run tour', () => {
  it('opens on a phone that has never seen it, and walks the four steps to Done', async () => {
    await render(<Tour />);
    expect(await screen.findByText('Welcome to RepCheck 👋')).toBeTruthy();
    expect(screen.getByText('1 of 4')).toBeTruthy();
    for (const title of ['Log your workouts', 'Track your food', 'Check your form']) {
      await fireEvent.press(screen.getByRole('button', { name: 'Next' }));
      expect(screen.getByText(title)).toBeTruthy();
    }
    await fireEvent.press(screen.getByRole('button', { name: 'Done' }));
    expect(screen.queryByText('Check your form')).toBeNull();
    expect(await AsyncStorage.getItem('repcheck_tour')).toBe('done');
  });

  it('Skip closes it and it stays closed on the next start', async () => {
    await render(<Tour />);
    await fireEvent.press(await screen.findByRole('button', { name: 'Skip' }));
    expect(screen.queryByText('Welcome to RepCheck 👋')).toBeNull();
    resetTourPref();
    await render(<Tour />);
    await act(async () => undefined);
    expect(screen.queryByText('Welcome to RepCheck 👋')).toBeNull();
  });

  it('Replay the tour opens it again from the first step', async () => {
    await AsyncStorage.setItem('repcheck_tour', 'done');
    await render(<Tour />);
    await act(async () => undefined);
    expect(screen.queryByText('Welcome to RepCheck 👋')).toBeNull();
    await act(async () => replayTour());
    expect(await screen.findByText('Welcome to RepCheck 👋')).toBeTruthy();
  });
});
