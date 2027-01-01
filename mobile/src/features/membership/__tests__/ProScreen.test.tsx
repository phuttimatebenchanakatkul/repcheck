import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import Constants from 'expo-constants';
import { Linking } from 'react-native';

import { ApiError } from '@/api/client';
import { setLanguage } from '@/i18n';
import { USER, dataHarness } from '@/testing/dataHarness';

import { MembershipSync } from '../MembershipSync';
import ProScreen from '../ProScreen';
import { forget, storeAvailable } from '../store';

const mockSdk = { configure: jest.fn(), logIn: jest.fn(), logOut: jest.fn(), getOfferings: jest.fn(), purchasePackage: jest.fn(), restorePurchases: jest.fn(), getCustomerInfo: jest.fn() };
const mockApi = { membership: jest.fn(), syncMembership: jest.fn() };
const mockPush = jest.fn();

jest.mock('react-native-purchases', () => ({ __esModule: true, default: mockSdk }));
jest.mock('@/api', () => ({ ...jest.requireActual('@/api/client'), getApi: () => mockApi }));
jest.mock('@/auth/AuthProvider', () => ({ useAuth: () => ({ state: { status: 'ready', profile: { id: 'user-1' } } }) }));
jest.mock('expo-router', () => ({ useRouter: () => ({ push: mockPush }) }));

const FREE = { pro: false, proUntil: null, productId: null, store: null, willRenew: false };
const PRO = { pro: true, proUntil: '2027-03-01T12:00:00.000Z', productId: 'com.benchanakatkul.repcheck.pro.monthly', store: 'app_store', willRenew: true };
const ANNUAL = { identifier: '$rc_annual', product: { priceString: '$120.00', pricePerMonthString: '$10.00' } };
const MONTHLY = { identifier: '$rc_monthly', product: { priceString: '$12.00', pricePerMonthString: '$12.00' } };

const kept = { key: process.env.EXPO_PUBLIC_REVENUECAT_IOS_KEY, environment: Constants.executionEnvironment };
const runIn = (environment: string) => Object.defineProperty(Constants, 'executionEnvironment', { configurable: true, get: () => environment });

beforeEach(async () => {
  await forget();
  jest.clearAllMocks();
  setLanguage('en');
  process.env.EXPO_PUBLIC_REVENUECAT_IOS_KEY = 'appl_test';
  runIn('bare');
  mockSdk.logIn.mockResolvedValue({});
  mockSdk.logOut.mockResolvedValue({});
  mockSdk.getOfferings.mockResolvedValue({ current: { annual: ANNUAL, monthly: MONTHLY } });
  mockSdk.purchasePackage.mockResolvedValue({});
  mockSdk.restorePurchases.mockResolvedValue({});
  mockSdk.getCustomerInfo.mockResolvedValue({ entitlements: { active: {} } });
  mockApi.membership.mockResolvedValue(FREE);
  mockApi.syncMembership.mockResolvedValue(PRO);
});
afterAll(() => {
  process.env.EXPO_PUBLIC_REVENUECAT_IOS_KEY = kept.key;
  runIn(kept.environment);
});

async function open() {
  const h = dataHarness();
  await render(
    <h.Provider>
      <ProScreen />
    </h.Provider>,
  );
  return h;
}
const press = async (name: string | RegExp) => {
  await fireEvent.press(await screen.findByRole('button', { name }));
};

describe('a free account', () => {
  it('sees both plans at the store’s own prices, yearly chosen, and the terms Apple asks for', async () => {
    await open();
    expect(await screen.findByRole('button', { name: 'Yearly, $120.00 / year' })).toBeSelected();
    expect(screen.getByRole('button', { name: 'Monthly, $12.00 / month' })).not.toBeSelected();
    expect(screen.getByText('$10.00 a month on average')).toBeOnTheScreen();
    expect(screen.getByText(/renews automatically/)).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('link', { name: 'Terms of Use' }));
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/legal/[page]', params: { page: 'terms' } });
    await fireEvent.press(screen.getByRole('link', { name: 'Privacy Policy' }));
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/legal/[page]', params: { page: 'privacy' } });
  });

  it('buys as the signed-in account, and the server is asked to confirm', async () => {
    await open();
    await press('Monthly, $12.00 / month');
    await press('Subscribe');
    expect(await screen.findByTestId('pro-active')).toBeOnTheScreen();
    expect([...mockSdk.configure.mock.calls.map((c) => c[0].appUserID), ...mockSdk.logIn.mock.calls.map((c) => c[0])]).toEqual([USER]);
    expect(mockSdk.purchasePackage).toHaveBeenCalledWith(MONTHLY);
    expect(mockApi.syncMembership).toHaveBeenCalledTimes(1);
  });

  it('a purchase the person cancels says nothing and asks the server nothing', async () => {
    mockSdk.purchasePackage.mockRejectedValue({ userCancelled: true, code: '1' });
    await open();
    await press('Subscribe');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Subscribe' })).toBeEnabled());
    expect(screen.queryByText('The purchase didn\'t go through. Please try again.')).toBeNull();
    expect(mockApi.syncMembership).not.toHaveBeenCalled();
  });

  it('a purchase waiting for approval says so', async () => {
    mockSdk.purchasePackage.mockRejectedValue({ userCancelled: false, code: '20' });
    await open();
    await press('Subscribe');
    expect(await screen.findByTestId('pro-notice')).toHaveTextContent(/waiting for approval/);
  });

  it('a purchase that fails says so', async () => {
    mockSdk.purchasePackage.mockRejectedValue({ userCancelled: false, code: '2' });
    await open();
    await press('Subscribe');
    expect(await screen.findByText("The purchase didn't go through. Please try again.")).toBeOnTheScreen();
  });

  it.each([
    ['the server cannot be reached', () => mockApi.syncMembership.mockRejectedValue(new ApiError('offline', 0, {}))],
    ['the server does not see it yet', () => mockApi.syncMembership.mockResolvedValue(FREE)],
  ])('after paying, when %s, never says the purchase failed', async (_name, arrange) => {
    arrange();
    await open();
    await press('Subscribe');
    expect(await screen.findByText(/Your purchase went through/)).toBeOnTheScreen();
    expect(screen.queryByText(/didn't go through/)).toBeNull();
  });

  it('restores a subscription bought before', async () => {
    await open();
    await press('Restore purchases');
    expect(await screen.findByTestId('pro-notice')).toHaveTextContent('Your membership is restored.');
    expect(mockSdk.restorePurchases).toHaveBeenCalled();
  });

  it('a restore that finds nothing says so', async () => {
    mockApi.syncMembership.mockResolvedValue(FREE);
    await open();
    await press('Restore purchases');
    expect(await screen.findByTestId('pro-notice')).toHaveTextContent('No active subscription was found for this Apple ID.');
  });

  it('prices that cannot be loaded can be asked for again', async () => {
    mockSdk.getOfferings.mockResolvedValueOnce({ current: null });
    await open();
    expect(await screen.findByText(/Couldn't load the prices/)).toBeOnTheScreen();
    await press('Try again');
    expect(await screen.findByRole('button', { name: 'Subscribe' })).toBeOnTheScreen();
  });
});

describe('a Pro account', () => {
  it('sees when it renews and can manage it, with nothing to buy', async () => {
    mockApi.membership.mockResolvedValue(PRO);
    const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    await open();
    expect(await screen.findByTestId('pro-until')).toHaveTextContent('Renews on March 1, 2027.');
    expect(screen.queryByRole('button', { name: 'Subscribe' })).toBeNull();
    await press('Manage subscription');
    expect(openURL).toHaveBeenCalledWith('https://apps.apple.com/account/subscriptions');
  });
});

describe('while signed in', () => {
  async function signedIn() {
    const h = dataHarness();
    const view = await render(
      <h.Provider>
        <MembershipSync />
      </h.Provider>,
    );
    return view;
  }

  it('tells the store who is buying, and signs it out on leaving', async () => {
    const view = await signedIn();
    await waitFor(() => expect(mockSdk.getCustomerInfo).toHaveBeenCalled());
    expect([...mockSdk.configure.mock.calls.map((c) => c[0].appUserID), ...mockSdk.logIn.mock.calls.map((c) => c[0])]).toEqual([USER]);
    await view.unmount();
    await waitFor(() => expect(mockSdk.logOut).toHaveBeenCalled());
    expect(mockApi.syncMembership).not.toHaveBeenCalled();
  });

  it('asks the server to look again when the store says paid and the server says free', async () => {
    mockSdk.getCustomerInfo.mockResolvedValue({ entitlements: { active: { repcheck_coach_pro: {} } } });
    await signedIn();
    await waitFor(() => expect(mockApi.syncMembership).toHaveBeenCalledTimes(1));
  });
});

describe('where there is no App Store to buy from', () => {
  it.each([
    ['Expo Go', () => runIn('storeClient')],
    ['a build with no key', () => (process.env.EXPO_PUBLIC_REVENUECAT_IOS_KEY = '')],
    ['a Test Store key, which would crash a release build', () => (process.env.EXPO_PUBLIC_REVENUECAT_IOS_KEY = 'test_abc')],
  ])('%s: explains, and never touches the store', async (_name, arrange) => {
    arrange();
    await open();
    expect(storeAvailable()).toBe(false);
    expect(await screen.findByTestId('pro-unavailable')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Restore purchases' })).toBeNull();
    expect(mockSdk.configure).not.toHaveBeenCalled();
    expect(mockSdk.getOfferings).not.toHaveBeenCalled();
  });
});
