import { generateKeyPairSync } from "node:crypto";
import type { IncomingMessage } from "node:http";
import { describe, expect, it } from "vitest";
import { botKeys } from "../test-harness.ts";
import { checkCallback, safeNext, startHandoff } from "./handoff.ts";
import { createLiveTokens } from "./live-token.ts";
import { parseVerifyKeys, verifyBotToken } from "./tokens.ts";

describe("bot tokens", () => {
  const keys = botKeys("art-2026-11");
  const verify = parseVerifyKeys(keys.env);
  const now = Date.now();

  it("accepts a fresh token signed by a listed key", () => {
    const check = verifyBotToken(keys.token("acct_1", {}, now), verify, now);
    expect(check).toMatchObject({ ok: true, payload: { sub: "acct_1", aud: "artifacts" } });
  });
  it("refuses an expired token", () => {
    expect(verifyBotToken(keys.token("acct_1", {}, now - 2 * 3600_000), verify, now)).toEqual({ ok: false, reason: "expired" });
  });
  it("refuses another audience", () => {
    expect(verifyBotToken(keys.token("acct_1", { aud: "pages" }, now), verify, now)).toEqual({ ok: false, reason: "audience" });
  });
  it("refuses a token without bot:write", () => {
    expect(verifyBotToken(keys.token("acct_1", { scope: ["read"] }, now), verify, now)).toEqual({ ok: false, reason: "scope" });
  });
  it("refuses an unknown kid", () => {
    expect(verifyBotToken(keys.token("acct_1", { kid: "art-old" }, now), verify, now)).toEqual({ ok: false, reason: "unknown_kid" });
  });
  it("tries every key when the token names none", () => {
    const other = botKeys("art-other");
    const token = keys.token("acct_1", { kid: undefined }, now);
    expect(verifyBotToken(token, [...parseVerifyKeys(other.env), ...verify], now).ok).toBe(true);
    expect(verifyBotToken(token, parseVerifyKeys(other.env), now)).toEqual({ ok: false, reason: "signature" });
  });
  it("refuses a tampered payload", () => {
    const token = keys.token("acct_1", {}, now);
    const [body, sig] = token.slice(8).split(".");
    const payload = JSON.parse(Buffer.from(body!, "base64url").toString());
    payload.sub = "acct_2";
    expect(verifyBotToken(`dusk_ar_${Buffer.from(JSON.stringify(payload)).toString("base64url")}.${sig}`, verify, now)).toEqual({ ok: false, reason: "signature" });
  });
  it("refuses a signature of the wrong length or a token of the wrong shape", () => {
    const token = keys.token("acct_1", {}, now);
    expect(verifyBotToken(token.slice(0, -2), verify, now)).toEqual({ ok: false, reason: "format" });
    expect(verifyBotToken(`${token}AA`, verify, now)).toEqual({ ok: false, reason: "format" });
    expect(verifyBotToken("omc_abc", verify, now)).toEqual({ ok: false, reason: "format" });
  });
  it("refuses a token issued in the future or living past a day", () => {
    expect(verifyBotToken(keys.token("acct_1", {}, now + 3600_000), verify, now)).toEqual({ ok: false, reason: "not_yet" });
    const iat = Math.floor(now / 1000);
    expect(verifyBotToken(keys.token("acct_1", { iat, exp: iat + 3 * 86_400 }, now), verify, now)).toEqual({ ok: false, reason: "not_yet" });
  });
  it("reads keys as keygen.mjs prints them and as SPKI", () => {
    const { publicKey } = generateKeyPairSync("ed25519");
    const spki = publicKey.export({ format: "der", type: "spki" }).toString("base64");
    expect(parseVerifyKeys(`a:${keys.x}, b:${spki}`).map(item => item.kid)).toEqual(["a", "b"]);
    expect(() => parseVerifyKeys("BAD KID:abc")).toThrow();
    const { publicKey: rsa } = generateKeyPairSync("rsa", { modulusLength: 1024 });
    expect(() => parseVerifyKeys(`r:${rsa.export({ format: "der", type: "spki" }).toString("base64")}`)).toThrow("Ed25519");
  });
});

const fakeReq = (cookie?: string) => ({ headers: cookie ? { cookie } : {} }) as IncomingMessage;

describe("sign-in handoff", () => {
  it("keeps only same-site paths as the place to land", () => {
    expect(safeNext("/a/abc")).toBe("/a/abc");
    for (const bad of ["https://evil.test/", "//evil.test", "/\\evil.test", "javascript:alert(1)", "a/b", "/x\ny", 5, null]) expect(safeNext(bad)).toBe("/");
  });
  it("sends the browser to the account service with a state bound to a cookie", () => {
    const { location, cookie } = startHandoff({ next: "/a/x", accountUrl: "https://dusk.bot", stateCookie: "__Host-dusk_art_state", secure: true });
    const url = new URL(location);
    expect(url.origin + url.pathname).toBe("https://dusk.bot/v1/artifacts/handoff");
    expect(url.searchParams.get("next")).toBe("/a/x");
    expect(cookie).toMatch(/^__Host-dusk_art_state=[A-Za-z0-9_-]{32}\.[A-Za-z0-9_-]+; Path=\/; HttpOnly; SameSite=Lax; Max-Age=600; Secure$/);
    const state = url.searchParams.get("state")!;
    const value = cookie.split(";")[0]!.split("=")[1]!;
    const ok = checkCallback(fakeReq(`__Host-dusk_art_state=${value}`), new URLSearchParams({ state, code: "c".repeat(43) }), "__Host-dusk_art_state");
    expect(ok).toEqual({ ok: true, code: "c".repeat(43), next: "/a/x" });
  });
  it("refuses a callback whose state does not match this browser, or that has no state cookie or code", () => {
    const { location, cookie } = startHandoff({ next: "/", accountUrl: "https://dusk.bot", stateCookie: "s", secure: false });
    const state = new URL(location).searchParams.get("state")!;
    const value = cookie.split(";")[0]!.slice(2);
    expect(checkCallback(fakeReq(`s=${value}`), new URLSearchParams({ state: "x".repeat(32), code: "c".repeat(43) }), "s")).toEqual({ ok: false, reason: "state_mismatch" });
    expect(checkCallback(fakeReq(), new URLSearchParams({ state, code: "c".repeat(43) }), "s")).toEqual({ ok: false, reason: "no_state" });
    expect(checkCallback(fakeReq(`s=${value}`), new URLSearchParams({ state }), "s")).toEqual({ ok: false, reason: "no_code" });
  });
});

describe("live tokens", () => {
  it("carry a signed-in account's verified name and https avatar, and nothing of the kind for an anonymous viewer", () => {
    const tokens = createLiveTokens("k".repeat(40), () => 1_000_000);
    const artifactId = "a".padEnd(22, "b");
    const signed = tokens.mint({ artifactId, accountId: "acct_1", role: "editor", name: "  Maya Rao  ", avatarUrl: "https://dusk.bot/m.png" });
    expect(tokens.verify(signed.token, artifactId)).toMatchObject({ name: "Maya Rao", avatarUrl: "https://dusk.bot/m.png" });
    const anon = tokens.mint({ artifactId, accountId: null, role: "viewer", name: "Mallory", avatarUrl: "https://evil.test/a.png" });
    const anonGrant = tokens.verify(anon.token, artifactId)!;
    expect(anonGrant.name).toBeUndefined();
    expect(anonGrant.avatarUrl).toBeUndefined();
    const odd = tokens.mint({ artifactId, accountId: "acct_2", role: "viewer", name: "x".repeat(200), avatarUrl: "javascript:alert(1)" });
    const oddGrant = tokens.verify(odd.token, artifactId)!;
    expect(oddGrant.name).toHaveLength(80);
    expect(oddGrant.avatarUrl).toBeUndefined();
  });

  it("carry the grant for one artifact for five minutes", () => {
    let now = 1_000_000;
    const tokens = createLiveTokens("k".repeat(40), () => now);
    const { token } = tokens.mint({ artifactId: "a".padEnd(22, "b"), accountId: "acct_1", role: "editor" });
    expect(tokens.verify(token, "a".padEnd(22, "b"))).toMatchObject({ accountId: "acct_1", role: "editor" });
    expect(tokens.verify(token, "a".padEnd(22, "c"))).toBeNull();
    expect(createLiveTokens("o".repeat(40), () => now).verify(token)).toBeNull();
    const [body, sig] = token.split(".");
    expect(tokens.verify(`${body}x.${sig}`)).toBeNull();
    now += 5 * 60_000 + 1;
    expect(tokens.verify(token)).toBeNull();
  });
});
