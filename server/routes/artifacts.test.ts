import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import type { ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ChatArtifactCard } from "../../shared/artifacts.ts";
import { applyIncludedArtifactsMessage, artifactsHomeSignature } from "../artifacts/access.ts";
import { createArtifacts } from "../artifacts/service.ts";
import { fakeArtifactToken, fakeArtifactsService } from "../testing/fake-artifacts.ts";
import { ARTIFACTS_INTERNAL } from "./artifacts.ts";
import { PASS } from "./table.ts";

const HOME = { adminOrigin: "https://admin.test", machineId: "cloud-1", bootstrapSecret: "s".repeat(43) };
const inAnHour = () => Math.floor(Date.now() / 1000) + 3600;
let dir: string;

beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "dusk-artifacts-")); });
afterEach(() => {
  applyIncludedArtifactsMessage({ type: "duskbot:included-artifacts", access: null });
  rmSync(dir, { recursive: true, force: true });
});

const signIn = (base: string, exp = inAnHour()) =>
  applyIncludedArtifactsMessage({ type: "duskbot:included-artifacts", access: { url: base, token: fakeArtifactToken("acct-1", exp) } });

function setup(options: { home?: boolean; selfHosted?: boolean } = {}) {
  const service = fakeArtifactsService();
  const homeTokens: Array<Record<string, string>> = [];
  const fetch = async (input: string | URL | Request, init: RequestInit = {}) => {
    if (String(input) === `${HOME.adminOrigin}/api/cloud/artifacts/token`) {
      homeTokens.push(Object.fromEntries(new Headers(init.headers)));
      return Response.json({ cloudContractVersion: 1, url: service.base, token: fakeArtifactToken("acct-home", inAnHour()) });
    }
    return service.fetch(input, init);
  };
  const cards: Array<{ botId: string; threadId: string; text: string; card: ChatArtifactCard }> = [];
  const artifacts = createArtifacts({ cloudHome: options.home ? HOME : null, selfHosted: options.selfHosted, fetch, botName: () => "Nova",
    exportDir: (botId) => join(dir, botId, "files"),
    post: (botId, threadId, text, card) => { cards.push({ botId, threadId, text, card }); return `m${cards.length}`; } });
  let active = true;
  const call = async (body: unknown, botId = "bot-1") => {
    let out: { status: number; body: Record<string, unknown> } | null = null;
    const result = await artifacts.internal({ method: "POST", path: ARTIFACTS_INTERNAL, res: {} as ServerResponse, botId, threadId: "thread-1",
      json: ((_res: ServerResponse, status: number, value: Record<string, unknown>) => { out = { status, body: value }; }) as never,
      readBody: async () => body, requireActive: () => { if (!active) throw new Error("turn ended"); }, signal: new AbortController().signal });
    expect(result).not.toBe(PASS);
    return out!;
  };
  return { service, cards, call, homeTokens, stop: () => { active = false; } };
}

const doc = { action: "create", title: "Launch plan", kind: "doc", format: "markdown", content: "# Launch\n\n- ship it\n- tell people" };
const app = { action: "create", title: "Tip calculator", kind: "app", format: "html", content: "<!doctype html><h1>Tips</h1>" };

describe("artifact tools", () => {
  it("asks the person to sign in when this app has no dusk account, and writes nothing", async () => {
    const f = setup();
    const out = await f.call(doc);
    expect(out).toEqual({ status: 401, body: { error: "Making an artifact needs a dusk bot account. Sign in to dusk bot in the app's Settings, then ask again." } });
    expect(f.service.requests).toEqual([]);
  });

  it("says artifacts aren't available on a self-hosted server instead of asking to sign in", async () => {
    const out = await setup({ selfHosted: true }).call(doc);
    expect(out.body.error).toBe("Artifacts aren't available on self-hosted servers yet.");
  });

  it("creates a doc with the desktop's token and posts a card with its first lines", async () => {
    const f = setup();
    signIn(f.service.base);
    const out = await f.call(doc);
    expect(out.status).toBe(200);
    const [request] = f.service.requests;
    expect(request).toMatchObject({ method: "POST", path: "/v1/bot/artifacts", sub: "acct-1", body: { title: "Launch plan", kind: "doc", format: "pm", botName: "Nova" } });
    expect(f.cards).toHaveLength(1);
    const { card, text } = f.cards[0]!;
    expect(card).toMatchObject({ title: "Launch plan", kind: "doc", format: "pm", version: 1, change: "created", share: "private" });
    expect(card.lines?.length).toBeGreaterThan(0);
    expect(card.url).toBe(`${f.service.base}/a/${card.id}`);
    expect(text).toBe(`Made the document "Launch plan": ${card.url}`);
    expect(String(out.body.text)).toContain("Only the person can share it");
  });

  it("never sends a field that changes sharing, and refuses one the bot tries to send", async () => {
    const f = setup();
    signIn(f.service.base);
    const out = await f.call({ ...app, share: "public" });
    expect(out.status).toBe(400);
    expect(f.service.requests).toEqual([]);
    await f.call(app);
    expect(Object.keys(f.service.requests[0]!.body!).sort()).toEqual(["botName", "content", "format", "kind", "title"]);
  });

  it("refuses a doc in html and an app in markdown before anything is sent", async () => {
    const f = setup();
    signIn(f.service.base);
    expect((await f.call({ ...doc, format: "html" })).status).toBe(400);
    expect((await f.call({ ...app, format: "markdown" })).status).toBe(400);
    expect(f.service.requests).toEqual([]);
  });

  it("passes a JSX error with its line back to the bot", async () => {
    const f = setup();
    signIn(f.service.base);
    const out = await f.call({ ...app, format: "jsx", content: "export default () => SYNTAX_ERROR" });
    expect(out).toEqual({ status: 400, body: { error: "JSX error on line 3: Unexpected token." } });
    expect(f.cards).toEqual([]);
  });

  it("updates with the version it last saw, and on a newer save tells the bot to read and merge", async () => {
    const f = setup();
    signIn(f.service.base);
    await f.call(app);
    const id = f.cards[0]!.card.id;
    const first = await f.call({ action: "update", id, content: "<h1>Tips v2</h1>" });
    expect(first.status).toBe(200);
    expect(f.service.requests.at(-1)!.body).toMatchObject({ baseVersion: 1, content: "<h1>Tips v2</h1>" });
    expect(f.cards[1]!.card).toMatchObject({ version: 2, change: "updated" });

    f.service.editElsewhere(id, "<h1>edited by the person</h1>");
    const stale = await f.call({ action: "update", id, content: "<h1>Tips v3</h1>" });
    expect(stale.status).toBe(409);
    expect(String(stale.body.error)).toContain("Call list_artifacts with this id");
    expect(f.cards).toHaveLength(2);

    const read = await f.call({ action: "list", id });
    expect(String(read.body.text)).toContain("edited by the person");
    expect((await f.call({ action: "update", id, content: "<h1>merged</h1>" })).status).toBe(200);
    expect(f.service.requests.at(-1)!.body).toMatchObject({ baseVersion: 3 });
  });

  it("won't write blind: a bot that never read the artifact is told to read it first, and then writes against what it read", async () => {
    const f = setup();
    signIn(f.service.base);
    await f.call(doc);
    const id = f.cards[0]!.card.id;
    f.service.editElsewhere(id, "# Launch\n\nthe person typed this");
    const blind = await f.call({ action: "update", id, content: "# new" }, "bot-2");
    expect(blind.status).toBe(409);
    expect(f.service.requests.filter((r) => r.method === "PUT")).toEqual([]);
    await f.call({ action: "list", id }, "bot-2");
    expect((await f.call({ action: "update", id, content: "# merged" }, "bot-2")).status).toBe(200);
    expect(f.service.requests.at(-1)!.body).toMatchObject({ baseVersion: 2 });
  });

  it("changes nothing once the turn has ended", async () => {
    const f = setup();
    signIn(f.service.base);
    f.stop();
    await expect(f.call(doc)).rejects.toThrow("turn ended");
    expect(f.service.requests).toEqual([]);
  });

  it("lists the account's artifacts and exports one to a file in the bot's folder", async () => {
    const f = setup();
    signIn(f.service.base);
    await f.call(doc);
    const list = await f.call({ action: "list" });
    expect(String(list.body.text)).toContain("Launch plan");
    const made = await f.call({ action: "list", id: f.cards[0]!.card.id, export_as: "docx" });
    expect(made.status).toBe(200);
    expect(String(made.body.path)).toContain(join(dir, "bot-1", "files"));
    expect(readFileSync(String(made.body.path), "utf8")).toContain("fake docx");
  });

  it("masks a secret in the content before it leaves this computer", async () => {
    const f = setup();
    signIn(f.service.base);
    const out = await f.call({ ...doc, content: "key: sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789ABCDEFGH" });
    expect(String(f.service.requests[0]!.body!.content)).not.toContain("sk-ant-api03-abcdefghijklmnopqrstuvwxyz");
    expect(String(out.body.text)).toContain("masked");
  });

  it("won't use a desktop token that has run out", async () => {
    const f = setup();
    signIn(f.service.base, Math.floor(Date.now() / 1000) + 30);
    const out = await f.call(doc);
    expect(out.status).toBe(503);
    expect(f.service.requests).toEqual([]);
  });

  it("on a Cloud home mints a token with a signed request and reuses it while it lasts", async () => {
    const f = setup({ home: true });
    await f.call(doc);
    await f.call(app);
    expect(f.homeTokens).toHaveLength(1);
    const h = f.homeTokens[0]!;
    const expected = artifactsHomeSignature(HOME.bootstrapSecret, HOME.machineId, h["x-dusk-cloud-timestamp"]!, h["x-dusk-cloud-nonce"]!, "{}");
    expect(h["x-dusk-cloud-signature"]).toBe(`v1=${expected}`);
    expect(f.service.requests.every((r) => r.sub === "acct-home")).toBe(true);
  });
});

describe("the desktop's artifacts message", () => {
  it("accepts only a well-formed token for an https or loopback service", () => {
    const token = fakeArtifactToken("acct-1", inAnHour());
    expect(() => applyIncludedArtifactsMessage({ type: "duskbot:included-artifacts", access: { url: "http://evil.example", token } })).toThrow();
    expect(() => applyIncludedArtifactsMessage({ type: "duskbot:included-artifacts", access: { url: "https://artifacts.dusk.bot", token: "dusk_ar_x" } })).toThrow();
    expect(applyIncludedArtifactsMessage({ type: "duskbot:included-artifacts", access: { url: "https://artifacts.dusk.bot", token } })).toBe(true);
    expect(applyIncludedArtifactsMessage({ type: "duskbot:included-pages", access: null })).toBe(false);
  });
});
