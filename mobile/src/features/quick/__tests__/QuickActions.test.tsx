import { SafeAreaProvider } from 'react-native-safe-area-context';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import { toIsoDate } from '@/logic/dates';
import { USER, dataHarness } from '@/testing/dataHarness';

import { QuickActions } from '../QuickActions';

const mockNavigate = jest.fn();
const mockPush = jest.fn();
const mockSignOut = jest.fn();

jest.mock('expo-router', () => ({ useRouter: () => ({ navigate: mockNavigate, push: mockPush }) }));
jest.mock('@/auth/actions', () => ({ signOut: (...args: unknown[]) => mockSignOut(...args) }));
jest.mock('@/supabase/client', () => ({ getSupabase: () => ({ marker: 'supabase' }) }));

const TODAY = toIsoDate(new Date());

let rendered: Awaited<ReturnType<typeof render>> | null = null;

async function open(h = dataHarness()) {
  if (rendered) await rendered.unmount();
  rendered = await render(
    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
      <h.Provider>
        <QuickActions />
      </h.Provider>
    </SafeAreaProvider>,
  );
  await fireEvent.press(await screen.findByRole('button', { name: 'Quick actions' }));
  return h;
}

const press = async (name: string | RegExp) => {
  await fireEvent.press(await screen.findByRole('button', { name }));
};

beforeEach(() => {
  rendered = null;
  mockNavigate.mockClear();
  mockPush.mockClear();
  mockSignOut.mockClear();
});

describe('the quick-actions sheet', () => {
  it('lists the five fast actions', async () => {
    await open();
    for (const title of ['Scan a meal', 'Analyze a lift', "Log today's weight", 'Scan barcode', 'Challenges']) expect(await screen.findByText(title)).toBeOnTheScreen();
  });

  it('opens the nutrition scanner, the analyze tab and the challenges', async () => {
    await open();
    await press('Scan a meal');
    expect(mockNavigate).toHaveBeenCalledWith({ pathname: '/nutrition', params: { quick: 'scan' } });
    await open();
    await press('Analyze a lift');
    expect(mockNavigate).toHaveBeenCalledWith('/analyze');
    await open();
    await press('Challenges');
    expect(mockPush).toHaveBeenCalledWith('/challenges');
  });

  it('More options leads to HYROX, friends, settings and log out; log out goes through the auth action', async () => {
    await open();
    await press('More options');
    await press('HYROX');
    expect(mockPush).toHaveBeenCalledWith('/hyrox');
    await open();
    await press('More options');
    await press('Friends');
    expect(mockPush).toHaveBeenCalledWith('/friends');
    await open();
    await press('More options');
    await press('Settings');
    expect(mockPush).toHaveBeenCalledWith('/settings');
    await open();
    await press('More options');
    await press('Log out');
    expect(mockSignOut).toHaveBeenCalledWith({ marker: 'supabase' });
  });
});

describe('weighing in from the sheet', () => {
  const openWeight = async (h = dataHarness()) => {
    await open(h);
    await press("Log today's weight");
    return h;
  };

  it('saves a weight for today and sends it when there is signal', async () => {
    const h = await openWeight();
    await fireEvent.changeText(await screen.findByLabelText('Weight (kg)'), '81.5');
    await press('Save');
    await waitFor(() => expect(h.outbox.pending(USER)).toHaveLength(1));
    await act(async () => {
      await h.flush();
    });
    expect(h.db.rows('weight_entries')).toMatchObject([{ user_id: USER, log_date: TODAY, kg: 81.5 }]);
  });

  it('the save button waits for a number', async () => {
    await openWeight();
    expect((await screen.findByRole('button', { name: 'Save' })).props.accessibilityState.disabled).toBe(true);
    await fireEvent.changeText(screen.getByLabelText('Weight (kg)'), '80');
    expect(screen.getByRole('button', { name: 'Save' }).props.accessibilityState.disabled).toBe(false);
  });

  it.each([['0'], ['abc'], ['401'], ['-5']])('refuses "%s" and queues nothing', async (typed) => {
    const h = await openWeight();
    await fireEvent.changeText(await screen.findByLabelText('Weight (kg)'), typed);
    await press('Save');
    expect(await screen.findByText('Enter a valid weight.')).toBeOnTheScreen();
    expect(h.outbox.pending(USER)).toEqual([]);
  });

  it('a person who uses pounds types pounds and kilograms are stored', async () => {
    const h = dataHarness();
    h.db.seed('user_settings', [{ user_id: USER, units_weight: 'lb' }]);
    await openWeight(h);
    await fireEvent.changeText(await screen.findByLabelText('Weight (lb)'), '180');
    await press('Save');
    await waitFor(() => expect(h.outbox.pending(USER)).toHaveLength(1));
    await act(async () => {
      await h.flush();
    });
    expect(h.db.rows('weight_entries')[0].kg).toBeCloseTo(81.6466, 3);
  });
});
