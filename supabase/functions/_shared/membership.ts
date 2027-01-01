/** RepCheck Pro: the server's copy of who has paid.
 *
 * RevenueCat holds the purchase; `public.memberships` is our copy, and it is what every limit and Pro-only route reads.
 * The copy is only ever written from RevenueCat's own record, fetched with our secret key: never from what the app says,
 * and never from the body of a webhook (which only tells us whom to look up). So events arriving late, twice or out of
 * order cannot leave the copy wrong.
 */
import type { Db, Tx } from "./db.ts";
import { fail } from "./http.ts";
import { realTransport, type Transport } from "./supabaseAdmin.ts";

/** The entitlement's identifier in the RevenueCat dashboard. */
export const ENTITLEMENT = "repcheck_coach_pro";

/** Where a purchase that unlocks Pro may come from. RevenueCat's Test Store is left out on purpose: its purchases are
 *  free, and its key is not a secret to anyone who has seen it. `promotional` is a grant made in the dashboard. */
export const PAID_STORES: ReadonlySet<string> = new Set(["app_store", "mac_app_store", "promotional"]);

/** "Never ends", as a date every client can read. */
export const NEVER_ENDS = "9999-12-31T00:00:00.000Z";

export interface Membership {
  proUntil: Date;
  productId: string | null;
  store: string | null;
  sandbox: boolean;
  willRenew: boolean;
}

export class RevenueCatError extends Error {}

const object = (v: unknown): Record<string, unknown> => (v !== null && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : {});

const date = (v: unknown): Date | null => {
  if (typeof v !== "string") return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
};

/** What a `GET /v1/subscribers/{id}` answer says about Pro: null when there is no paid entitlement at all. An expired one
 *  is returned with its past date. */
export function membershipFrom(body: unknown): Membership | null {
  const subscriber = object(object(body).subscriber);
  const entitlement = object(object(subscriber.entitlements)[ENTITLEMENT]);
  const productId = typeof entitlement.product_identifier === "string" ? entitlement.product_identifier : null;
  if (!productId) return null;

  const subscription = object(object(subscriber.subscriptions)[productId]);
  const once = object(subscriber.non_subscriptions)[productId];
  const purchase = subscription.store ? subscription : object(Array.isArray(once) ? once[once.length - 1] : null);
  const store = typeof purchase.store === "string" ? purchase.store.toLowerCase() : null;
  if (!store || !PAID_STORES.has(store)) return null;

  let proUntil: Date | null;
  if (entitlement.expires_date === null) proUntil = new Date(NEVER_ENDS);
  else {
    proUntil = date(entitlement.expires_date);
    const grace = date(entitlement.grace_period_expires_date); // Apple is still retrying the card: keep them in
    if (proUntil && grace && grace > proUntil) proUntil = grace;
  }
  if (!proUntil) return null;

  return {
    proUntil,
    productId,
    store,
    sandbox: purchase.is_sandbox === true,
    willRenew: !!subscription.store && !subscription.unsubscribe_detected_at && !subscription.billing_issues_detected_at,
  };
}

/** The two calls we make to RevenueCat's REST API, both with the SECRET key (never in the app). */
export class RevenueCat {
  constructor(private readonly secretKey: string, private readonly transport: Transport = realTransport) {}

  private async call(method: "GET" | "DELETE", userId: string): Promise<Response> {
    try {
      return await this.transport.fetch(`https://api.revenuecat.com/v1/subscribers/${encodeURIComponent(userId)}`, {
        method,
        headers: { Authorization: `Bearer ${this.secretKey}`, Accept: "application/json" },
        signal: AbortSignal.timeout(15_000),
      });
    } catch {
      throw new RevenueCatError("could not reach RevenueCat");
    }
  }

  /** The person's membership as RevenueCat has it now. */
  async membership(userId: string): Promise<Membership | null> {
    const response = await this.call("GET", userId);
    if (!response.ok) throw new RevenueCatError(`reading a subscriber answered ${response.status}`);
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      throw new RevenueCatError("RevenueCat's answer was not JSON");
    }
    if (!object(body).subscriber) throw new RevenueCatError("RevenueCat's answer had no subscriber"); // never read that as "not Pro"
    return membershipFrom(body);
  }

  /** Erase the person from RevenueCat (account deletion). Already gone counts as done. */
  async remove(userId: string): Promise<void> {
    const response = await this.call("DELETE", userId);
    if (!response.ok && response.status !== 404) throw new RevenueCatError(`deleting a subscriber answered ${response.status}`);
  }
}

export async function isPro(tx: Tx, userId: string): Promise<boolean> {
  return !!await tx.one("select 1 as pro from public.memberships where user_id = $1 and pro_until > now()", [userId]);
}

interface Row {
  pro_until: Date | string;
  product_id: string | null;
  store: string | null;
  will_renew: boolean;
  active: boolean;
}

/** What the app is told. Everything but `pro` is for the words on the membership screen. */
export async function readMembership(tx: Tx, userId: string) {
  const row = await tx.one<Row & Record<string, unknown>>(
    "select pro_until, product_id, store, will_renew, pro_until > now() as active from public.memberships where user_id = $1",
    [userId],
  );
  const pro = !!row?.active;
  const until = pro ? new Date(row!.pro_until) : null;
  return {
    pro,
    /** null for a free account, and for a grant that never ends. */
    pro_until: until && until.getTime() < new Date(NEVER_ENDS).getTime() ? until.toISOString() : null,
    product_id: pro ? row!.product_id : null,
    store: pro ? row!.store : null,
    will_renew: pro ? row!.will_renew : false,
  };
}

/** Fetch the person's membership from RevenueCat and make our copy match it. Nothing is written for an id with no profile. */
export async function syncMembership(db: Db, revenuecat: RevenueCat, userId: string): Promise<void> {
  const found = await revenuecat.membership(userId);
  await db.transaction(async (tx) => {
    if (!found) {
      await tx.exec("delete from public.memberships where user_id = $1", [userId]);
      return;
    }
    await tx.exec(
      `insert into public.memberships (user_id, pro_until, product_id, store, sandbox, will_renew, updated_at)
       select $1, $2, $3, $4, $5, $6, now() where exists (select 1 from public.profiles where id = $1)
       on conflict (user_id) do update set pro_until = excluded.pro_until, product_id = excluded.product_id,
           store = excluded.store, sandbox = excluded.sandbox, will_renew = excluded.will_renew, updated_at = now()`,
      [userId, found.proUntil.toISOString(), found.productId, found.store, found.sandbox, found.willRenew],
    );
  });
}

/** For a Pro-only route: the 402 to answer a free account with, or null to carry on. */
export async function needPro(db: Db, userId: string, what: string): Promise<Response | null> {
  if (await db.transaction((tx) => isPro(tx, userId))) return null;
  return fail(`${what} is part of RepCheck Pro.`, 402, { pro_required: true });
}
