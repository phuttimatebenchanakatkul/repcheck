/** The membership routes (supabase/functions/api/routes/membership.ts). The server decides who is Pro; the app only asks. */
import { ApiError, type Api } from './client';

export interface Membership {
  pro: boolean;
  /** ISO time the paid period ends; null for a free account or a grant with no end. */
  proUntil: string | null;
  productId: string | null;
  store: string | null;
  willRenew: boolean;
}

const text = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);

export function parseMembership(body: Record<string, unknown>): Membership | null {
  const m = body.membership as Record<string, unknown> | null | undefined;
  if (!m || typeof m !== 'object' || typeof m.pro !== 'boolean') return null;
  return { pro: m.pro, proUntil: text(m.pro_until), productId: text(m.product_id), store: text(m.store), willRenew: m.will_renew === true };
}

export function membershipEndpoints(api: Api) {
  const read = (body: Record<string, unknown>): Membership => {
    const membership = parseMembership(body);
    if (!membership) throw new ApiError("Couldn't read that result. Please try again.", 502, body);
    return membership;
  };
  return {
    membership: async () => read(await api.get('/api/membership')),
    /** Have the server check with the store again: after a purchase or a restore. */
    syncMembership: async () => read(await api.post('/api/membership/sync')),
  };
}
