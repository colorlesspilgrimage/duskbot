const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** Per-action limits (section 4.6 of the artifacts plan): a sliding window per account or per IP hash. */
export const RATE_LIMITS = {
  creates: { max: 60, windowMs: HOUR },
  versions: { max: 600, windowMs: HOUR },
  botWrites: { max: 120, windowMs: HOUR },
  shareChanges: { max: 60, windowMs: HOUR },
  invites: { max: 50, windowMs: DAY },
  /** Security: each answer says whether an address has a dusk bot account, so asking is capped per account */
  lookups: { max: 60, windowMs: HOUR },
  lookupsDaily: { max: 200, windowMs: DAY },
  reportsIp: { max: 10, windowMs: HOUR },
  reportsAccount: { max: 30, windowMs: DAY },
  liveTokens: { max: 120, windowMs: HOUR },
  exports: { max: 60, windowMs: HOUR },
  signIns: { max: 30, windowMs: HOUR },
  views: { max: 600, windowMs: HOUR },
} as const;
export type RateAction = keyof typeof RATE_LIMITS;

export interface Limiter {
  /** counts one hit and says whether it fits */
  hit(action: RateAction, key: string): boolean;
  clear(): void;
}

export function createLimiter(now: () => number = Date.now): Limiter {
  const hits = new Map<string, number[]>();
  let swept = now();
  function sweep() {
    const time = now();
    if (time - swept < 60_000) return;
    swept = time;
    for (const [key, list] of hits) {
      const action = key.slice(0, key.indexOf("|")) as RateAction;
      const windowMs = RATE_LIMITS[action]?.windowMs ?? DAY;
      if (!list.length || list[list.length - 1]! <= time - windowMs) hits.delete(key);
    }
  }
  return {
    hit(action, key) {
      sweep();
      const { max, windowMs } = RATE_LIMITS[action];
      const id = `${action}|${key}`, time = now();
      const list = (hits.get(id) ?? []).filter(at => at > time - windowMs);
      if (list.length >= max) { hits.set(id, list); return false; }
      list.push(time);
      hits.set(id, list);
      return true;
    },
    clear() { hits.clear(); },
  };
}
