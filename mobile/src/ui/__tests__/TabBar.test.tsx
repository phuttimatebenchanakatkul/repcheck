import { fireEvent, render, screen } from '@testing-library/react-native';
import type { BottomTabBarProps } from 'expo-router/js-tabs';

import { TabBar } from '../TabBar';

const NAMES = ['index', 'workouts', 'analyze', 'nutrition', 'hyrox', 'coach'];

async function draw() {
  const navigateToTab = jest.fn();
  const props = {
    state: { index: 0, routes: NAMES.map((name) => ({ key: `${name}-1`, name })) },
    descriptors: Object.fromEntries(NAMES.map((name) => [`${name}-1`, { options: { title: name } }])),
    emitter: { emit: jest.fn(() => ({ defaultPrevented: false })) },
    navigateToTab,
    insets: { top: 0, right: 0, bottom: 34, left: 0 },
  } as unknown as BottomTabBarProps;
  await render(<TabBar {...props} />);
  return navigateToTab;
}

describe('the bottom bar', () => {
  it('shows all six tabs, HYROX among them, with the current one selected', async () => {
    await draw();
    expect(screen.getAllByRole('tab')).toHaveLength(6);
    expect(screen.getByRole('tab', { name: 'index', selected: true })).toBeOnTheScreen();
    expect(screen.getByRole('tab', { name: 'hyrox', selected: false })).toBeOnTheScreen();
  });

  it('goes to another tab when pressed, and stays put on the current one', async () => {
    const navigateToTab = await draw();
    await fireEvent.press(screen.getByRole('tab', { name: 'index' }));
    expect(navigateToTab).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByRole('tab', { name: 'hyrox' }));
    expect(navigateToTab).toHaveBeenCalledWith('hyrox-1');
  });
});
