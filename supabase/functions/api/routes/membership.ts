/** RepCheck Pro: what the app is told about a membership, and the two ways the server's copy is refreshed. */
import type { Router } from "../../_shared/app.ts";
import { getProfile } from "../../_shared/accounts.ts";
import { boundedJsonBody, fail, json } from "../../_shared/http.ts";
import { readMembership, RevenueCatError, syncMembership } from "../../_shared/membership.ts";
import { take } from "../../_shared/throttle.ts";

const NO_PROFILE = "No profile yet. Create it first.";
const SYNCS_PER_HOUR = 30;
const MAX_WEBHOOK_BYTES = 256 * 1024;
const MAX_WEBHOOK_PEOPLE = 10;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Equal without leaking, through timing, how much of the guess was right. */
async function same(a: string, b: string): Promise<boolean> {
  const digest = async (s: string) => new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));
  const [x, y] = [await digest(a), await digest(b)];
  return x.reduce((diff, byte, i) => diff | (byte ^ y[i]), 0) === 0;
}

/** Every one of OUR account ids an event names (RevenueCat's own anonymous ids are not ours and are skipped). */
export function peopleIn(event: Record<string, unknown>): string[] {
  const named = [event.app_user_id, event.original_app_user_id, event.aliases, event.transferred_from, event.transferred_to].flat();
  const ids = named.filter((v): v is string => typeof v === "string" && UUID.test(v)).map((v) => v.toLowerCase());
  return [...new Set(ids)].slice(0, MAX_WEBHOOK_PEOPLE);
}

export function register(router: Router): void {
  router.get("/api/membership", async ({ services, identity }) =>
    json({ ok: true, membership: await services.db.transaction((tx) => readMembership(tx, identity.id)) }));

  /** The app calls this right after a purchase or a restore, so Pro does not wait for the webhook. */
  router.post("/api/membership/sync", async ({ services, identity }) => {
    const userId = identity.id;
    if (!await services.db.transaction((tx) => getProfile(tx, userId))) return fail(NO_PROFILE, 404);
    if (!services.revenuecat) return fail("Purchases can't be checked right now. Please try again later.", 503);
    const [allowed, wait] = await services.db.transaction((tx) => take(tx, `membership-sync:${userId}`, SYNCS_PER_HOUR, 3600, Math.floor(Date.now() / 1000)));
    if (!allowed) return json({ ok: false, error: "Too many requests. Please try again later." }, 429, { "Retry-After": String(wait) });
    try {
      await syncMembership(services.db, services.revenuecat, userId);
    } catch (e) {
      if (!(e instanceof RevenueCatError)) throw e;
      console.error("membership sync failed:", e.message);
      return fail("Purchases can't be checked right now. Please try again later.", 502);
    }
    return json({ ok: true, membership: await services.db.transaction((tx) => readMembership(tx, userId)) });
  });

  /** RevenueCat's notice that something changed. No signed-in person: it proves itself with the secret we gave it. The
   *  event only says WHOM to look up; what they have is read from RevenueCat. Anything but a 200 is retried by it. */
  router.post("/api/revenuecat/webhook", async ({ request, services }) => {
    const secret = services.settings.revenuecatWebhookAuth;
    if (!secret || !services.revenuecat) return fail("Not configured.", 503);
    if (!await same(request.headers.get("authorization") ?? "", secret)) return fail("Unauthorized.", 401);
    const body = await boundedJsonBody(request, MAX_WEBHOOK_BYTES);
    const event = body.event !== null && typeof body.event === "object" ? body.event as Record<string, unknown> : {};
    for (const userId of peopleIn(event)) {
      if (!await services.db.transaction((tx) => getProfile(tx, userId))) continue; // a deleted account, or not ours
      await syncMembership(services.db, services.revenuecat, userId); // a failure is a 500, so the event comes again
    }
    return json({ ok: true });
  }, { auth: false });
}
