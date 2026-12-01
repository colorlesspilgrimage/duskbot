import { createHmac, timingSafeEqual } from "node:crypto";
import { ARTIFACT_ID, type Role } from "../../../../shared/artifacts.ts";

export const LIVE_TOKEN_PREFIX = "dusk_lt_";
export const LIVE_TOKEN_TTL_MS = 5 * 60_000;

/**
 * What a live connection may do: held by the trusted parent page only, never by a frame. `name` and `avatarUrl` are the
 * signed-in account's as this service verified them, so collaborators see who is editing; an anonymous grant has neither.
 */
export interface LiveGrant { artifactId: string; accountId: string | null; role: Exclude<Role, "none">; name?: string; avatarUrl?: string; exp: number }

const NAME_MAX = 80;
const AVATAR_MAX = 512;
const cleanName = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim().slice(0, NAME_MAX) : undefined);
const cleanAvatar = (v: unknown) => (typeof v === "string" && v.length <= AVATAR_MAX && v.startsWith("https://") ? v : undefined);

const ROLES = new Set(["viewer", "commenter", "editor", "owner"]);

export function createLiveTokens(secret: string, now: () => number = Date.now) {
  const mac = (body: string) => createHmac("sha256", secret).update(`live:${body}`).digest("base64url");
  return {
    mint(grant: Omit<LiveGrant, "exp">): { token: string; expiresAt: number } {
      const exp = now() + LIVE_TOKEN_TTL_MS;
      const name = grant.accountId ? cleanName(grant.name) : undefined;
      const avatar = grant.accountId ? cleanAvatar(grant.avatarUrl) : undefined;
      const body = Buffer.from(JSON.stringify({ a: grant.artifactId, u: grant.accountId, r: grant.role, ...(name ? { n: name } : {}), ...(avatar ? { av: avatar } : {}), exp })).toString("base64url");
      return { token: `${LIVE_TOKEN_PREFIX}${body}.${mac(body)}`, expiresAt: exp };
    },
    /** the grant a token carries, or null when it is forged, expired or for another artifact */
    verify(token: unknown, artifactId?: string): LiveGrant | null {
      if (typeof token !== "string" || token.length > 2048 || !token.startsWith(LIVE_TOKEN_PREFIX)) return null;
      const [body, sig] = token.slice(LIVE_TOKEN_PREFIX.length).split(".");
      if (!body || !sig) return null;
      const expected = mac(body);
      if (sig.length !== expected.length || !timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
      let data: { a?: unknown; u?: unknown; r?: unknown; n?: unknown; av?: unknown; exp?: unknown };
      try { data = JSON.parse(Buffer.from(body, "base64url").toString("utf8")); } catch { return null; }
      if (typeof data.a !== "string" || !ARTIFACT_ID.test(data.a) || (data.u !== null && typeof data.u !== "string") || typeof data.r !== "string" || !ROLES.has(data.r)
        || typeof data.exp !== "number" || data.exp <= now()) return null;
      if (artifactId !== undefined && data.a !== artifactId) return null;
      const accountId = data.u as string | null;
      const name = accountId ? cleanName(data.n) : undefined;
      const avatarUrl = accountId ? cleanAvatar(data.av) : undefined;
      return { artifactId: data.a, accountId, role: data.r as LiveGrant["role"], ...(name ? { name } : {}), ...(avatarUrl ? { avatarUrl } : {}), exp: data.exp };
    },
  };
}
export type LiveTokens = ReturnType<typeof createLiveTokens>;
