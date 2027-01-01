import { assert, assertEquals, assertRejects } from "@std/assert";

import { purgeDue } from "../_shared/accounts.ts";
import { ENTITLEMENT, membershipFrom, NEVER_ENDS, RevenueCat, RevenueCatError } from "../_shared/membership.ts";
import { PRO_LIMITS, RATE_LIMITS, reserveUse } from "../_shared/limits.ts";
import { AuthAdmin, Storage } from "../_shared/supabaseAdmin.ts";
import { app, bearer, FakeDb, fakeTransport, PROJECT, settings, USER } from "./support.ts";

const OTHER = "11111111-2222-4333-8444-555555555555";
const ENV = { REVENUECAT_SECRET_KEY: "sk_test", REVENUECAT_WEBHOOK_AUTH: "Bearer hook-secret" };
const profile = { id: USER, name: "Sam", friend_code: "RC-ABC123", onboarding_completed: false, ai_consent_at: null, deleted_at: null, created_at: new Date() };

/** RevenueCat's answer for a person who bought the monthly plan, with the parts a test changes. */
function subscriber(entitlement: Record<string, unknown> = {}, subscription: Record<string, unknown> = {}) {
  return {
    subscriber: {
      entitlements: { [ENTITLEMENT]: { expires_date: "2030-01-01T00:00:00Z", grace_period_expires_date: null, product_identifier: "pro.monthly", ...entitlement } },
      subscriptions: { "pro.monthly": { store: "app_store", is_sandbox: false, unsubscribe_detected_at: null, billing_issues_detected_at: null, ...subscription } },
      non_subscriptions: {},
    },
  };
}
const answering = (body: unknown, status = 200) => fakeTransport(() => new Response(JSON.stringify(body), { status }));

Deno.test("what RevenueCat says becomes Pro only for the paid entitlement, from a store that takes money", () => {
  const paid = membershipFrom(subscriber())!;
  assertEquals([paid.proUntil.toISOString(), paid.productId, paid.store, paid.sandbox, paid.willRenew], ["2030-01-01T00:00:00.000Z", "pro.monthly", "app_store", false, true]);
  assertEquals(membershipFrom(subscriber({}, { is_sandbox: true }))!.sandbox, true, "TestFlight and App Review buy in the sandbox, and it counts");
  assertEquals(membershipFrom(subscriber({}, { unsubscribe_detected_at: "2029-01-01T00:00:00Z" }))!.willRenew, false);
  assertEquals(membershipFrom(subscriber({}, { billing_issues_detected_at: "2029-01-01T00:00:00Z" }))!.willRenew, false);
  assertEquals(membershipFrom(subscriber({ grace_period_expires_date: "2030-01-10T00:00:00Z" }))!.proUntil.toISOString(), "2030-01-10T00:00:00.000Z", "Apple's grace period");
  assertEquals(membershipFrom(subscriber({ expires_date: null }, { store: "promotional" }))!.proUntil.toISOString(), NEVER_ENDS);
  for (const store of ["test_store", "play_store", "stripe", null]) assertEquals(membershipFrom(subscriber({}, { store })), null, String(store));
  assertEquals(membershipFrom({ subscriber: { entitlements: { other: { product_identifier: "pro.monthly" } }, subscriptions: {} } }), null);
  assertEquals(membershipFrom(subscriber({ expires_date: "soon" })), null);
  for (const odd of [null, [], "x", {}, { subscriber: null }]) assertEquals(membershipFrom(odd), null);
});

Deno.test("an answer that cannot be read is an error, never 'not Pro'", async () => {
  for (const t of [answering({}, 500), answering({}, 401), answering({ message: "hello" }), fakeTransport(() => new Response("<html>")), fakeTransport(() => new Error("offline"))]) {
    await assertRejects(() => new RevenueCat("sk_test", t.transport).membership(USER), RevenueCatError);
  }
});

Deno.test("reads and deletes go to the person's own record, with the secret key", async () => {
  const t = answering(subscriber());
  await new RevenueCat("sk_test", t.transport).membership(USER);
  await new RevenueCat("sk_test", t.transport).remove(USER);
  assertEquals(t.requests.map((r) => [r.method, r.url, r.headers.authorization]), [
    ["GET", `https://api.revenuecat.com/v1/subscribers/${USER}`, "Bearer sk_test"],
    ["DELETE", `https://api.revenuecat.com/v1/subscribers/${USER}`, "Bearer sk_test"],
  ]);
  await new RevenueCat("sk_test", answering({}, 404).transport).remove(USER); // already gone
  await assertRejects(() => new RevenueCat("sk_test", answering({}, 500).transport).remove(USER), RevenueCatError);
});

Deno.test("a Pro account gets Pro's ceiling for every limited feature, and a free one the website's", async () => {
  for (const feature of Object.keys(RATE_LIMITS) as (keyof typeof RATE_LIMITS)[]) {
    for (const pro of [true, false]) {
      const db = new FakeDb((sql) => {
        if (sql.includes("from public.memberships")) return pro ? [{ pro: 1 }] : [];
        if (sql.includes("insert into public.rate_limits")) return [{ window_start: 5 }];
        return [];
      });
      const r = await reserveUse(db, settings(), { id: USER, email: "lifter@example.com", claims: {} }, feature);
      const uses = pro ? PRO_LIMITS[feature] : RATE_LIMITS[feature][0];
      assertEquals([r.allowed, r.pro, r.uses], [true, pro, uses], feature);
      assertEquals(db.calls.find((c) => c.sql.includes("insert into public.rate_limits"))!.params.slice(3), [RATE_LIMITS[feature][1], uses], feature);
    }
    assert(PRO_LIMITS[feature] >= RATE_LIMITS[feature][0], `${feature}: Pro is never worse than Free`);
  }
});

// ---- the routes ------------------------------------------------------------------------------------------------------------------------

const until = new Date("2030-01-01T00:00:00Z");
function db(options: { profile?: boolean; row?: Record<string, unknown> | null; throttled?: boolean } = {}) {
  return new FakeDb((sql) => {
    if (sql.includes("select id, name, friend_code")) return options.profile === false ? [] : [profile];
    if (sql.startsWith("select pro_until")) return options.row ? [options.row] : [];
    if (sql.includes("insert into public.auth_throttle")) return options.throttled ? [] : [{ window_start: 1000 }];
    return 1;
  });
}
const writes = (d: FakeDb) => d.calls.filter((c) => /^(insert into|delete from) public\.memberships/.test(c.sql));

Deno.test("GET /api/membership: free with no row or a lapsed one, Pro with its dates while it lasts", async () => {
  const get = async (row: Record<string, unknown> | null) => (await (await app(db({ row }))("/api/membership", { headers: await bearer() })).json()).membership;
  const free = { pro: false, pro_until: null, product_id: null, store: null, will_renew: false };
  assertEquals(await get(null), free);
  assertEquals(await get({ pro_until: new Date("2020-01-01"), product_id: "pro.monthly", store: "app_store", will_renew: true, active: false }), free);
  assertEquals(await get({ pro_until: until, product_id: "pro.monthly", store: "app_store", will_renew: true, active: true }),
    { pro: true, pro_until: until.toISOString(), product_id: "pro.monthly", store: "app_store", will_renew: true });
  assertEquals((await get({ pro_until: new Date(NEVER_ENDS), product_id: "p", store: "promotional", will_renew: false, active: true })).pro_until, null);
  assertEquals((await app()("/api/membership")).status, 401);
});

Deno.test("POST /api/membership/sync copies what RevenueCat says, whatever the caller sends", async () => {
  const d = db();
  const t = answering(subscriber());
  const r = await app(d, ENV, undefined, t.transport)("/api/membership/sync", { method: "POST", headers: await bearer(), json: { pro: true, user_id: OTHER } });
  assertEquals(r.status, 200);
  assertEquals(t.requests[0].url, `https://api.revenuecat.com/v1/subscribers/${USER}`);
  assertEquals(writes(d)[0].params, [USER, "2030-01-01T00:00:00.000Z", "pro.monthly", "app_store", false, true]);

  const none = db();
  await app(none, ENV, undefined, answering({ subscriber: { entitlements: {}, subscriptions: {} } }).transport)("/api/membership/sync", { method: "POST", headers: await bearer() });
  assertEquals(writes(none).map((c) => c.sql.split(" ")[0]), ["delete"]);
});

Deno.test("POST /api/membership/sync leaves the copy alone when RevenueCat cannot be read, unset up, or asked too often", async () => {
  const headers = await bearer();
  const down = db();
  const quiet = console.error;
  console.error = () => {};
  try {
    assertEquals((await app(down, ENV, undefined, answering({}, 500).transport)("/api/membership/sync", { method: "POST", headers })).status, 502);
  } finally {
    console.error = quiet;
  }
  assertEquals(writes(down), []);
  assertEquals((await app(db())("/api/membership/sync", { method: "POST", headers })).status, 503);
  const often = db({ throttled: true });
  const t = answering(subscriber());
  assertEquals((await app(often, ENV, undefined, t.transport)("/api/membership/sync", { method: "POST", headers })).status, 429);
  assertEquals(t.requests.length, 0);
  assertEquals((await app(db({ profile: false }), ENV)("/api/membership/sync", { method: "POST", headers })).status, 404);
});

Deno.test("the webhook needs our secret, and refuses without asking RevenueCat or touching the database", async () => {
  const body = { event: { type: "INITIAL_PURCHASE", app_user_id: USER } };
  for (const authorization of [undefined, "", "Bearer hook-secre", "hook-secret"]) {
    const d = db();
    const t = answering(subscriber());
    const headers: Record<string, string> = authorization === undefined ? {} : { Authorization: authorization };
    assertEquals((await app(d, ENV, undefined, t.transport)("/api/revenuecat/webhook", { method: "POST", headers, json: body })).status, 401);
    assertEquals([d.calls.length, t.requests.length], [0, 0]);
  }
  assertEquals((await app()("/api/revenuecat/webhook", { method: "POST", json: body })).status, 503, "not configured: nothing is accepted");
});

Deno.test("the webhook looks up everyone an event names and stores what RevenueCat says, not what the event says", async () => {
  const hook = (d: FakeDb, t: ReturnType<typeof answering>, event: Record<string, unknown>) =>
    app(d, ENV, undefined, t.transport)("/api/revenuecat/webhook", { method: "POST", headers: { Authorization: "Bearer hook-secret" }, json: { api_version: "1.0", event } });

  const d = db();
  const t = answering(subscriber());
  const r = await hook(d, t, { type: "EXPIRATION", app_user_id: USER, original_app_user_id: "$RCAnonymousID:abc", aliases: [USER.toUpperCase()] });
  assertEquals([r.status, t.requests.length], [200, 1]);
  assertEquals(writes(d)[0].params[1], "2030-01-01T00:00:00.000Z");

  const moved = answering(subscriber());
  await hook(db(), moved, { type: "TRANSFER", transferred_from: [OTHER], transferred_to: [USER] });
  assertEquals(moved.requests.map((q) => q.url.split("/").pop()), [OTHER, USER]);

  const stranger = answering(subscriber());
  assertEquals((await hook(db({ profile: false }), stranger, { type: "TEST", app_user_id: USER })).status, 200);
  assertEquals(stranger.requests.length, 0);

  const quiet = console.error;
  console.error = () => {};
  try {
    assertEquals((await hook(db(), answering({}, 500), { type: "RENEWAL", app_user_id: USER })).status, 500, "so RevenueCat sends it again");
  } finally {
    console.error = quiet;
  }
});

Deno.test("purging an account also erases it at RevenueCat, and a failure there does not bring the account back", async () => {
  const auth = fakeTransport(() => new Response("[]"));
  for (const fails of [false, true]) {
    const removed: string[] = [];
    const due = new FakeDb((sql) => sql.startsWith("select id from public.profiles") ? [{ id: USER }] : []);
    const quiet = console.error;
    console.error = () => {};
    try {
      const [purged, failed] = await purgeDue(due, new Storage(PROJECT, "k", auth.transport), new AuthAdmin(PROJECT, "k", auth.transport), {
        revenuecat: { remove: (id) => (removed.push(id), fails ? Promise.reject(new Error("down")) : Promise.resolve()) },
      });
      assertEquals([purged, failed, removed], [[USER], [], [USER]]);
    } finally {
      console.error = quiet;
    }
  }
});
