import { randomBytes, timingSafeEqual } from "node:crypto";
import type { IncomingMessage } from "node:http";
import { readCookie } from "./session.ts";

const STATE = /^[A-Za-z0-9_-]{32}$/;
const STATE_MAX_AGE_S = 600;

/** A path on this site to land on after sign-in; anything else (another host, a scheme, `//x`, `/\x`) is the home page. */
export function safeNext(value: unknown): string {
  if (typeof value !== "string" || value.length > 512 || !value.startsWith("/") || value.startsWith("//") || value.startsWith("/\\")) return "/";
  // oxlint-disable-next-line no-control-regex -- control characters are what this refuses
  if (/[\x00-\x1f\x7f\\]/.test(value)) return "/";
  try { if (new URL(value, "https://x.invalid").origin !== "https://x.invalid") return "/"; } catch { return "/"; }
  return value;
}

/**
 * Step one of the sign-in handoff: a state bound to this browser by a cookie, and the account service URL to send it to.
 * The account service sends the browser back to exactly `{publicUrl}/auth/callback` with a one-time code and the state.
 */
export function startHandoff(input: { next: unknown; accountUrl: string; stateCookie: string; secure: boolean }): { location: string; cookie: string } {
  const state = randomBytes(24).toString("base64url");
  const next = safeNext(input.next);
  const location = new URL("/v1/artifacts/handoff", input.accountUrl);
  location.searchParams.set("state", state);
  location.searchParams.set("next", next);
  const cookie = `${input.stateCookie}=${state}.${Buffer.from(next).toString("base64url")}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${STATE_MAX_AGE_S}${input.secure ? "; Secure" : ""}`;
  return { location: location.href, cookie };
}

export type HandoffCheck = { ok: true; code: string; next: string } | { ok: false; reason: "no_state" | "state_mismatch" | "no_code" };

/** Step three: the callback's state must be the one this browser was given. */
export function checkCallback(req: IncomingMessage, query: URLSearchParams, stateCookie: string): HandoffCheck {
  const cookie = readCookie(req, stateCookie);
  const [saved, nextB64] = (cookie ?? "").split(".");
  if (!saved || !STATE.test(saved)) return { ok: false, reason: "no_state" };
  const sent = query.get("state") ?? "";
  if (sent.length !== saved.length || !timingSafeEqual(Buffer.from(sent), Buffer.from(saved))) return { ok: false, reason: "state_mismatch" };
  const code = query.get("code") ?? "";
  if (!/^[A-Za-z0-9_-]{16,128}$/.test(code)) return { ok: false, reason: "no_code" };
  let next = "/";
  try { next = safeNext(Buffer.from(nextB64 ?? "", "base64url").toString("utf8")); } catch { next = "/"; }
  return { ok: true, code, next };
}

export const clearStateCookie = (stateCookie: string, secure: boolean) => `${stateCookie}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure ? "; Secure" : ""}`;
