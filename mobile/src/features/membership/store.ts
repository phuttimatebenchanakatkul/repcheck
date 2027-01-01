/**
 * The one place that talks to RevenueCat (and through it, to Apple). It buys and restores; it never decides who is Pro.
 * That is the server's answer (useMembership), so a phone cannot talk itself into a membership.
 *
 * The purchaser is always the signed-in account (RevenueCat's app user id IS the account id), never an anonymous one.
 */
import Constants, { ExecutionEnvironment } from 'expo-constants';
import { Platform } from 'react-native';
import type { PurchasesPackage } from 'react-native-purchases';

/** The entitlement's identifier in the RevenueCat dashboard (the server's copy: supabase/functions/_shared/membership.ts). */
const ENTITLEMENT = 'repcheck_coach_pro';

/** The public SDK key for the App Store app. Only an `appl_` key is used: a Test Store key crashes a release build. */
const apiKey = () => process.env.EXPO_PUBLIC_REVENUECAT_IOS_KEY?.trim() ?? '';

/** Purchases need the real app on an iPhone or iPad: not Expo Go (no native store in it), not the web, not Android yet. */
export function storeAvailable(): boolean {
  return Platform.OS === 'ios' && apiKey().startsWith('appl_') && Constants.executionEnvironment !== ExecutionEnvironment.StoreClient;
}

// Loaded only where it can run, so nothing else ever touches the native module.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const sdk = () => (require('react-native-purchases') as typeof import('react-native-purchases')).default;

let configured = false;
let signedInAs: string | null = null;
let queue: Promise<unknown> = Promise.resolve();

/** Changes of who is purchasing happen one at a time, in the order they were asked for. */
function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const next = queue.then(work, work);
  queue = next.catch(() => undefined);
  return next;
}

export function identify(userId: string): Promise<void> {
  return inTurn(async () => {
    if (!storeAvailable() || signedInAs === userId) return;
    if (!configured) {
      sdk().configure({ apiKey: apiKey(), appUserID: userId });
      configured = true;
    } else {
      await sdk().logIn(userId);
    }
    signedInAs = userId;
  });
}

/** Signed out: the next person on this phone must not buy or restore as the last one. */
export function forget(): Promise<void> {
  return inTurn(async () => {
    if (!configured || signedInAs === null) return;
    signedInAs = null;
    await sdk().logOut().catch(() => undefined);
  });
}

export interface Plan {
  period: 'year' | 'month';
  /** The price as the App Store writes it, in the person's own currency. */
  price: string;
  /** For a yearly plan, what it works out to a month; null when the store does not say. */
  monthlyPrice: string | null;
  pkg: PurchasesPackage;
}

/** The plans on sale, yearly first. Empty when the store has none to offer. */
export async function loadPlans(userId: string): Promise<Plan[]> {
  await identify(userId);
  const offering = (await sdk().getOfferings()).current;
  const plan = (period: Plan['period'], pkg: PurchasesPackage | null | undefined): Plan[] =>
    pkg ? [{ period, pkg, price: pkg.product.priceString, monthlyPrice: period === 'year' ? (pkg.product.pricePerMonthString ?? null) : null }] : [];
  return [...plan('year', offering?.annual), ...plan('month', offering?.monthly)];
}

export type PurchaseResult = 'bought' | 'cancelled' | 'pending';

export async function buy(userId: string, plan: Plan): Promise<PurchaseResult> {
  await identify(userId);
  try {
    await sdk().purchasePackage(plan.pkg);
    return 'bought';
  } catch (error) {
    const e = error as { userCancelled?: boolean | null; code?: string };
    if (e.userCancelled) return 'cancelled';
    if (e.code === '20') return 'pending'; // PURCHASES_ERROR_CODE.PAYMENT_PENDING_ERROR: Ask to Buy, or the bank is still deciding
    throw error;
  }
}

/** Ask Apple for this Apple ID's past purchases; whether that makes the account Pro is the server's answer, asked next. */
export async function restore(userId: string): Promise<void> {
  await identify(userId);
  await sdk().restorePurchases();
}

/**
 * Whether the store itself says this account holds a Pro subscription. Never unlocks anything here: it is the reason to ask
 * the server to look again, when the server says free (a renewal whose notice never reached it).
 */
export async function storeSaysPro(userId: string): Promise<boolean> {
  if (!storeAvailable()) return false;
  await identify(userId);
  return !!(await sdk().getCustomerInfo()).entitlements.active[ENTITLEMENT];
}

export const MANAGE_SUBSCRIPTIONS_URL = 'https://apps.apple.com/account/subscriptions';
