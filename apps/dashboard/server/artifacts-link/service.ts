// The account service's side of dusk Artifacts: it stays the source of truth for who someone is. It signs the bots'
// short-lived `dusk_ar_` tokens (Ed25519, verified offline by the artifacts service), runs the web sign-in handoff
// (a single-use code redeemed over the internal secret), answers account re-checks and address lookups for sharing,
// sends the sign-up invite to people sharing reaches who have no account, and tells the artifacts service when an
// account is deleted.
import { createHash, randomBytes, sign, timingSafeEqual } from "node:crypto";
import type { IncomingHttpHeaders } from "node:http";
import { join } from "node:path";
import { artifactsHomeSignature } from "../../../../server/artifacts/access.ts";
import { ARTIFACT_ID, ARTIFACT_ROUTES } from "../../../../shared/artifacts.ts";
import { cleanEmail } from "../../../../shared/email-address.ts";
import { parseEntitlementSigner, type EntitlementSigner } from "../../../../shared/entitlement.ts";
import { createJsonStore } from "../billing/json-store.ts";
import type { StoredCloud } from "../clouds/types.ts";

export const ARTIFACT_TOKEN_TTL_S = 3600;
export const HANDOFF_CODE_TTL_MS = 60_000;
/** sign-up invites one address may get a day, whoever sends them; the artifacts service also limits each sender */
export const INVITE_MAILS_PER_ADDRESS = 3;
const loopback = (hostname: string) => ["127.0.0.1", "localhost", "[::1]"].includes(hostname) || hostname.endsWith(".localhost");
const HOME_SKEW_MS = 300_000, MAX_CODES = 10_000, MAX_NONCES = 10_000;
const RETRY_EVERY_MS = 60_000, RETRY_MAX_MS = 6 * 3_600_000, NOTICE_KEPT_MS = 30 * 86_400_000;
const INVITE_WINDOW_MS = 86_400_000, MAX_INVITE_ADDRESSES = 10_000;

/** A deletion the artifacts service has not confirmed yet: kept until it does, so a restart never loses one. */
interface DeletionNotice { accountId: string; at: number; tries: number; nextAt: number }
const validOutbox = (value: unknown): value is { deletions: DeletionNotice[] } => {
  const list = (value as { deletions?: unknown } | null)?.deletions;
  return Array.isArray(list) && list.every(n => n && typeof n.accountId === "string" && [n.at, n.tries, n.nextAt].every(Number.isSafeInteger));
};

export interface ArtifactsAccount { id: string; name?: string | null; email: string; avatarUrl?: string | null; createdAt: number }
export interface ArtifactsInviteMail { to: string; from: string; title: string; artifactId: string }
export interface ArtifactsTokenAnswer { cloudContractVersion: 1; url: string; token: string; expiresAt: number }

const digest = (value: string) => createHash("sha256").update(value).digest("hex");
const header = (headers: IncomingHttpHeaders, key: string) => typeof headers[key] === "string" ? headers[key] as string : "";
const sameSecret = (given: string, secret: string) => {
  const a = Buffer.from(digest(given)), b = Buffer.from(digest(secret));
  return timingSafeEqual(a, b);
};

/** Security: the artifacts service's address is https, or loopback in development and tests; only its origin is kept. */
export function artifactsOrigin(value: string | undefined): string | null {
  if (!value?.trim()) return null;
  try {
    const url = new URL(value.trim());
    return url.protocol === "https:" || (url.protocol === "http:" && loopback(url.hostname)) ? url.origin : null;
  } catch {
    return null;
  }
}

export function signArtifactToken(signer: EntitlementSigner, input: { accountId: string; src: string; now: number; jti: string }): { token: string; expiresAt: number } {
  const iat = Math.floor(input.now / 1000), exp = iat + ARTIFACT_TOKEN_TTL_S;
  const payload = { v: 1, kid: signer.kid, sub: input.accountId, aud: "artifacts", scope: ["bot:write"], src: input.src, iat, exp, jti: input.jti };
  // the signature covers the base64url payload alone (apps/artifacts/server/auth/tokens.ts verifies exactly that)
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return { token: `dusk_ar_${body}.${sign(null, Buffer.from(body), signer.privateKey).toString("base64url")}`, expiresAt: exp * 1000 };
}

export function createArtifactsLink(options: {
  url: string; internalSecret: string; signer: EntitlementSigner;
  /** Where the deletion outbox is kept (MongoDB's `stores` in production, a JSON file in tests and fixtures). */
  dataDir: string;
  clouds: { get(id: string): StoredCloud | null };
  unseal(value: string): string;
  account(id: string): ArtifactsAccount | null;
  accountByEmail?(email: string): ArtifactsAccount | null;
  /** sends the dusk bot sign-up invite for an artifact; delivery failures are the mailer's to log */
  inviteMail?(message: ArtifactsInviteMail): void;
  /** "paid" raises the account's artifacts limits. */
  plan?(accountId: string): "paid" | "free";
  now?: () => number; random?: (size: number) => Buffer; fetch?: typeof fetch;
  log?: (line: string) => void;
  /** false: no retry timer (tests call retryDue). */
  timer?: boolean;
}) {
  const now = options.now ?? Date.now, random = options.random ?? randomBytes, http = options.fetch ?? fetch, log = options.log ?? console.warn;
  let retrying = false;
  const outbox = createJsonStore(join(options.dataDir, "artifacts-link.json"), () => ({ deletions: [] as DeletionNotice[] }), validOutbox);
  const codes = new Map<string, { accountId: string; state: string; expiresAt: number }>(), nonces = new Map<string, number>(), mailed = new Map<string, number[]>();

  const cleanup = () => {
    const at = now();
    for (const [key, item] of codes) if (item.expiresAt <= at) codes.delete(key);
    for (const [key, expiry] of nonces) if (expiry <= at) nonces.delete(key);
    for (const [key, times] of mailed) if (times.every(time => time <= at - INVITE_WINDOW_MS)) mailed.delete(key);
  };
  const issue = (accountId: string, src: string): ArtifactsTokenAnswer => {
    const minted = signArtifactToken(options.signer, { accountId, src, now: now(), jti: random(16).toString("base64url") });
    return { cloudContractVersion: 1, url: options.url, ...minted };
  };
  const profile = (accountId: string) => {
    const found = options.account(accountId);
    if (!found) return null;
    let plan: "paid" | "free" = "free";
    try { plan = options.plan?.(found.id) ?? "free"; } catch { log("artifacts: reading an account's plan failed"); }
    return { id: found.id, email: found.email, ...(found.name ? { name: found.name } : {}), ...(found.avatarUrl ? { avatarUrl: found.avatarUrl } : {}), createdAt: found.createdAt, plan };
  };
  const byEmail = (email: string | null) => {
    const found = email ? options.accountByEmail?.(email) ?? null : null;
    return found ? profile(found.id) : null;
  };
  const text = (value: unknown, max: number) => typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "";

  const timer = options.timer === false ? null : setInterval(() => { void retryDue(); }, RETRY_EVERY_MS);
  timer?.unref?.();
  if (timer) queueMicrotask(() => { void retryDue(); });
  return {
    url: options.url,
    issue,
    /** A Cloud home's signed request for its account's token; null when the signature, the clock, the nonce or the
     * Cloud is not good. Security: same checks as the pages mint, with its own signing domain. */
    issueForHome(headers: IncomingHttpHeaders, rawBody: string): ArtifactsTokenAnswer | null {
      cleanup();
      const machine = header(headers, "x-dusk-cloud-machine"), timestamp = header(headers, "x-dusk-cloud-timestamp"), nonce = header(headers, "x-dusk-cloud-nonce"), signature = header(headers, "x-dusk-cloud-signature");
      const cloud = options.clouds.get(machine), nonceKey = `${machine}:${nonce}`;
      if (header(headers, "authorization") || !cloud || ["destroyed", "destroying", "suspended", "checkout"].includes(cloud.status) || cloud.ended || cloud.suspended !== null
        || (cloud.endsAt !== undefined && cloud.endsAt <= now()) || (cloud.destroyAt !== null && cloud.destroyAt <= now())
        || !/^\d{1,12}$/.test(timestamp) || Math.abs(Number(timestamp) * 1000 - now()) > HOME_SKEW_MS || !/^[A-Za-z0-9_-]{16,128}$/.test(nonce) || nonces.has(nonceKey) || nonces.size >= MAX_NONCES) return null;
      try {
        const expected = Buffer.from(`v1=${artifactsHomeSignature(options.unseal(cloud.bootstrapSecret), machine, timestamp, nonce, rawBody)}`), actual = Buffer.from(signature);
        if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null;
      } catch {
        return null;
      }
      nonces.set(nonceKey, now() + 2 * HOME_SKEW_MS);
      return issue(cloud.accountId, `cloud:${cloud.id}`);
    },
    /** The single-use code a signed-in browser carries back to the artifacts service, bound to its `state`. */
    mintCode(accountId: string, state: string): string | null {
      cleanup();
      if (codes.size >= MAX_CODES) return null;
      const code = random(32).toString("base64url");
      codes.set(digest(code), { accountId, state, expiresAt: now() + HANDOFF_CODE_TTL_MS });
      return code;
    },
    redeem(secret: string, code: unknown, state: unknown): ReturnType<typeof profile> | "forbidden" {
      if (!sameSecret(secret, options.internalSecret)) return "forbidden";
      cleanup();
      if (typeof code !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(code)) return null;
      const key = digest(code), grant = codes.get(key);
      codes.delete(key);
      if (!grant || (state !== undefined && state !== grant.state)) return null;
      return profile(grant.accountId);
    },
    lookup(secret: string, accountId: string): ReturnType<typeof profile> | "forbidden" {
      return sameSecret(secret, options.internalSecret) ? profile(accountId) : "forbidden";
    },
    /** Whether an address belongs to a dusk bot account. Security: this tells who has an account, so only the internal
     * secret's holder may ask, and the artifacts service asks only for an artifact's owner or editors, rate-limited.
     * null when the value is not an address. */
    lookupEmail(secret: string, value: unknown): { status: "user"; account: NonNullable<ReturnType<typeof profile>> } | { status: "not_a_user" } | "forbidden" | null {
      if (!sameSecret(secret, options.internalSecret)) return "forbidden";
      const email = cleanEmail(value);
      if (!email) return null;
      const account = byEmail(email);
      return account ? { status: "user", account } : { status: "not_a_user" };
    },
    /** The dusk bot sign-up invite to someone without an account: "user" when the address has one by now (nothing is
     * sent), "limited" once the address had its invites for the day. null when the request is not good. */
    sendInvite(secret: string, input: { email?: unknown; from?: unknown; title?: unknown; artifactId?: unknown }): { status: "sent" | "user" | "limited" } | "forbidden" | null {
      if (!sameSecret(secret, options.internalSecret)) return "forbidden";
      const to = cleanEmail(input.email), from = text(input.from, 120), title = text(input.title, 120);
      if (!to || !from || !title || typeof input.artifactId !== "string" || !ARTIFACT_ID.test(input.artifactId) || !options.inviteMail) return null;
      if (byEmail(to)) return { status: "user" };
      cleanup();
      const key = digest(to), at = now(), recent = (mailed.get(key) ?? []).filter(time => time > at - INVITE_WINDOW_MS);
      if (recent.length >= INVITE_MAILS_PER_ADDRESS || (!mailed.has(key) && mailed.size >= MAX_INVITE_ADDRESSES)) return { status: "limited" };
      // counted before the send, so a send that dies part way never earns the address an extra mail
      mailed.set(key, [...recent, at]);
      options.inviteMail({ to, from, title, artifactId: input.artifactId });
      return { status: "sent" };
    },
    /** Tells the artifacts service an account is gone, so it deletes that account's artifacts, sessions and memberships.
     * The call is idempotent there, so a retry is safe. */
    async accountDeleted(accountId: string): Promise<boolean> {
      if (!outbox.state.deletions.some(n => n.accountId === accountId)) {
        outbox.state.deletions.push({ accountId, at: now(), tries: 0, nextAt: now() });
        outbox.commit();
      }
      return send(accountId);
    },
    /** Sends every notice whose retry time has come; run at start and every minute. */
    retryDue,
    pendingDeletions: () => outbox.state.deletions.map(n => ({ ...n })),
    close() { if (timer) clearInterval(timer); outbox.close(); },
  };

  /** True once the artifacts service confirmed (or the notice could never succeed and was dropped). */
  async function send(accountId: string): Promise<boolean> {
    const target = `${options.url}${ARTIFACT_ROUTES.internalDeleted.replace(":id", encodeURIComponent(accountId))}`;
    let status = 0;
    try {
      const response = await http(target, { method: "POST", redirect: "error", signal: AbortSignal.timeout(15_000),
        headers: { authorization: `Bearer ${options.internalSecret}`, "content-type": "application/json" }, body: "{}" });
      status = response.status;
    } catch { status = 0; }
    const notice = outbox.state.deletions.find(n => n.accountId === accountId);
    if (!notice) return true;
    const done = (status >= 200 && status < 300) || status === 404;
    const hopeless = status >= 400 && status < 500 && status !== 404 && status !== 408 && status !== 429;
    if (done || hopeless || notice.at + NOTICE_KEPT_MS <= now()) {
      if (!done) log(`artifacts: a deletion notice for account ${digest(accountId).slice(0, 12)} was dropped after ${status ? `status ${status}` : "no answer"}`);
      outbox.state.deletions = outbox.state.deletions.filter(n => n !== notice);
      outbox.commit();
      return done;
    }
    notice.tries += 1;
    notice.nextAt = now() + Math.min(RETRY_MAX_MS, RETRY_EVERY_MS * 2 ** Math.min(notice.tries - 1, 12));
    outbox.commit();
    log(`artifacts: telling the artifacts service account ${digest(accountId).slice(0, 12)} was deleted failed (${status || "no answer"}); retrying later`);
    return false;
  }
  async function retryDue(): Promise<void> {
    if (retrying) return;
    retrying = true;
    try {
      for (const notice of outbox.state.deletions.filter(n => n.nextAt <= now())) await send(notice.accountId);
    } finally {
      retrying = false;
    }
  }
}
export type ArtifactsLink = ReturnType<typeof createArtifactsLink>;

/** Off (null) unless DUSK_ARTIFACTS_URL, DUSK_ARTIFACTS_INTERNAL_SECRET and DUSK_ARTIFACTS_SIGNING_KEY are all set. */
export function artifactsLinkFromEnv(env: NodeJS.ProcessEnv, deps: Omit<Parameters<typeof createArtifactsLink>[0], "url" | "internalSecret" | "signer">): ArtifactsLink | null {
  const url = artifactsOrigin(env.DUSK_ARTIFACTS_URL), secret = env.DUSK_ARTIFACTS_INTERNAL_SECRET?.trim(), key = env.DUSK_ARTIFACTS_SIGNING_KEY?.trim();
  if (!url || !secret || !key) return null;
  if (secret.length < 32) throw new Error("DUSK_ARTIFACTS_INTERNAL_SECRET must be at least 32 characters.");
  return createArtifactsLink({ ...deps, url, internalSecret: secret, signer: parseEntitlementSigner(key) });
}
