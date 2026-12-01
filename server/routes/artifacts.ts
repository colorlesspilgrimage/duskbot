// The internal call behind create_artifact, update_artifact and list_artifacts. It runs inside index.ts's /api/internal/
// block after the capability bearer is checked: the bot and its conversation come from the capability, never the body.
// No call here can change an artifact's sharing.
import { mkdirSync, writeFileSync } from "node:fs";
import type { ServerResponse } from "node:http";
import { join } from "node:path";
import { z } from "zod";

import { ARTIFACT_ID, ARTIFACT_LIMITS, type ArtifactMeta, type ChatArtifactCard } from "../../shared/artifacts.ts";
import { markdownLines } from "../../shared/documents.ts";
import { redactSecretsInText } from "../../shared/redact.ts";
import type { ArtifactsClient, ArtifactsFailure } from "../artifacts/client.ts";
import { exportFileName } from "../doc-render/index.ts";
import type { json as sendJson } from "../harness/http.ts";
import { PASS } from "./table.ts";

export const ARTIFACTS_INTERNAL = "/api/internal/artifacts";
const LISTED = 50, READ_CHARS = 120_000, CARD_LINES = 4;

export interface ArtifactsInternalContext {
  method: string;
  path: string;
  res: ServerResponse;
  json: typeof sendJson;
  botId: string;
  threadId: string;
  readBody: () => Promise<unknown>;
  /** Throws once the turn that owns the capability has ended. */
  requireActive: () => void;
  /** Aborts once the tool call's request is gone. */
  signal: AbortSignal;
}

export interface ArtifactRouteDeps {
  client: ArtifactsClient;
  botName(botId: string): string;
  /** Puts the card in the conversation the call came from; the message id, or null when there is none to post in. */
  post(botId: string, threadId: string, text: string, card: ChatArtifactCard): string | null;
  /** A folder of the bot's own that attach_file and mail can send from. */
  exportDir?(botId: string): string;
}

const title = z.string().trim().min(1).max(ARTIFACT_LIMITS.titleChars);
const content = z.string().min(1).max(ARTIFACT_LIMITS.appSourceBytes);
const id = z.string().regex(ARTIFACT_ID);
const bodies = z.discriminatedUnion("action", [
  z.object({ action: z.literal("create"), title, kind: z.enum(["doc", "app"]), format: z.enum(["markdown", "html", "jsx"]), content }).strict(),
  z.object({ action: z.literal("update"), id, title: title.optional(), content: content.optional(), note: z.string().max(200).optional() }).strict(),
  z.object({ action: z.literal("list"), id: id.optional(), export_as: z.enum(["md", "html", "docx"]).optional() }).strict(),
]);

const KIND_WORD = { doc: "document", app: "app" } as const;
const MASKED_NOTE = " Something in it read as a secret and was masked before it was stored. Never put secrets in an artifact.";
const SHARING_NOTE = "Only the person can share it, from the artifact's Share button; never say you shared it.";

function masked(value: string | undefined): { value: string | undefined; masked: boolean } {
  if (value === undefined) return { value, masked: false };
  const clean = redactSecretsInText(value);
  return { value: clean, masked: clean !== value };
}

export function artifactCard(artifact: ArtifactMeta, version: number, change: ChatArtifactCard["change"], markdown?: string): ChatArtifactCard {
  const lines = artifact.kind === "doc" && markdown !== undefined ? markdownLines(markdown, CARD_LINES) : [];
  return { id: artifact.id, title: artifact.title, kind: artifact.kind, format: artifact.format, version, url: artifact.url, change,
    ...(lines.length ? { lines } : {}), share: artifact.share.level, updatedAt: artifact.updatedAt };
}

/** Plain text for clients that don't show the card yet: the link rides along. */
export function artifactCardText(card: ChatArtifactCard): string {
  return `${card.change === "created" ? "Made" : "Updated"} the ${KIND_WORD[card.kind]} "${card.title}": ${card.url}`;
}

function listLine(a: ArtifactMeta): string {
  const by = a.createdBy.kind === "bot" ? `made by ${a.createdBy.botName ?? "a bot"}` : "made by the person";
  return `${a.id} | ${a.kind} (${a.format}) | ${a.title} | v${a.head} | ${a.share.level} | ${by} | updated ${new Date(a.updatedAt).toISOString()}`;
}

export function createArtifactRoutes(deps: ArtifactRouteDeps) {
  /** The version each bot last read or wrote of an app, sent as `baseVersion` so a newer save by someone else is never
   * overwritten blind. Lost on restart: the next write then goes without one. */
  const seen = new Map<string, number>();
  const seenKey = (botId: string, artifactId: string) => `${botId}\n${artifactId}`;
  const remember = (botId: string, artifact: ArtifactMeta, version: number) => {
    if (seen.size >= 10_000 && !seen.has(seenKey(botId, artifact.id))) seen.delete(seen.keys().next().value!);
    seen.set(seenKey(botId, artifact.id), version);
  };

  const failed = (ctx: ArtifactsInternalContext, failure: ArtifactsFailure, artifactId?: string) => {
    if (failure.reason === "conflict" && artifactId) {
      return void ctx.json(ctx.res, 409, { error: `Someone saved version ${failure.head ?? "a newer version"} of ${artifactId} after you last read it, so nothing was saved. Call list_artifacts with this id to read the current content, merge your change into it, then call update_artifact again.` });
    }
    const status = failure.reason === "gone" ? 404 : failure.reason === "sign_in" ? 401 : failure.reason === "unavailable" ? 503 : 400;
    return void ctx.json(ctx.res, status, { error: failure.message });
  };

  return async (ctx: ArtifactsInternalContext): Promise<typeof PASS | void> => {
    if (ctx.method !== "POST" || ctx.path !== ARTIFACTS_INTERNAL) return PASS;
    const parsed = bodies.safeParse(await ctx.readBody().catch(() => null));
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      return void ctx.json(ctx.res, 400, { error: `That call doesn't fit the tool: ${issue ? `${issue.path.join(".") || "input"} ${issue.message}` : "send a JSON object"}.` });
    }
    const body = parsed.data;
    ctx.requireActive();
    const call = { assertActive: ctx.requireActive, signal: ctx.signal };

    if (body.action === "list") {
      if (!body.id) {
        const listed = await deps.client.list(null, call);
        if (!listed.ok) return failed(ctx, listed);
        if (!listed.artifacts.length) return void ctx.json(ctx.res, 200, { text: "This account has no artifacts yet." });
        const more = listed.cursor || listed.artifacts.length > LISTED ? "\nand older ones" : "";
        return void ctx.json(ctx.res, 200, { text: `Newest first (id | kind | title | version | sharing | made by | updated):\n${listed.artifacts.slice(0, LISTED).map(listLine).join("\n")}${more}` });
      }
      if (body.export_as) {
        if (!deps.exportDir) return void ctx.json(ctx.res, 409, { error: "Files can't be made here." });
        const made = await deps.client.exportFile(body.id, body.export_as, call);
        if (!made.ok) return failed(ctx, made);
        const dir = deps.exportDir(ctx.botId), name = exportFileName(made.artifact?.title ?? body.id, made.extension);
        mkdirSync(dir, { recursive: true, mode: 0o700 });
        const path = join(dir, name);
        writeFileSync(path, made.bytes, { mode: 0o600 });
        return void ctx.json(ctx.res, 200, { path, text: `Made ${path} (${made.bytes.length} bytes). To show it here, attach_file with that path; to send it, pass the path as an attachment of the email.` });
      }
      const read = await deps.client.read(body.id, call);
      if (!read.ok) return failed(ctx, read);
      remember(ctx.botId, read.artifact, read.version);
      const cut = read.content.length > READ_CHARS ? `\n--- cut at ${READ_CHARS} of ${read.content.length} characters ---` : "";
      const shape = read.artifact.kind === "doc" ? "Markdown" : read.artifact.format === "jsx" ? "a JSX component" : "an HTML file";
      return void ctx.json(ctx.res, 200, { text: `${listLine(read.artifact)}\n--- content (${shape}) ---\n${read.content.slice(0, READ_CHARS)}${cut}` });
    }

    const name = deps.botName(ctx.botId).slice(0, 80) || "Bot";
    const newTitle = masked(body.title), newContent = masked(body.content);
    let result;
    if (body.action === "create") {
      if ((body.kind === "doc") !== (body.format === "markdown")) {
        return void ctx.json(ctx.res, 400, { error: "A doc's format is markdown; an app's is html or jsx." });
      }
      result = await deps.client.create({ title: newTitle.value!, kind: body.kind, format: body.kind === "doc" ? "pm" : body.format as "html" | "jsx", content: newContent.value!, botName: name }, call);
    } else {
      if (body.title === undefined && body.content === undefined) return void ctx.json(ctx.res, 400, { error: "Send content (the whole new text), title, or both." });
      const base = seen.get(seenKey(ctx.botId, body.id));
      // a write merges against the version the bot read; without one it would replace what people typed meanwhile
      if (base === undefined) return void ctx.json(ctx.res, 409, { error: `Read ${body.id} with list_artifacts first (it may have changed), then call update_artifact with your change merged into it.` });
      result = await deps.client.update(body.id, {
        ...(newTitle.value === undefined ? {} : { title: newTitle.value }),
        ...(newContent.value === undefined ? {} : { content: newContent.value }),
        baseVersion: base,
        ...(body.note ? { note: body.note } : {}),
        botName: name,
      }, call);
    }
    if (!result.ok) return failed(ctx, result, body.action === "update" ? body.id : undefined);
    const { artifact, version } = result;
    remember(ctx.botId, artifact, version);
    const card = artifactCard(artifact, version, body.action === "create" ? "created" : "updated", artifact.kind === "doc" ? newContent.value : undefined);
    const messageId = ctx.threadId ? deps.post(ctx.botId, ctx.threadId, artifactCardText(card), card) : null;
    const shown = messageId ? " It shows in the chat as a card the person can open." : "";
    const note = newTitle.masked || newContent.masked ? MASKED_NOTE : "";
    return void ctx.json(ctx.res, 200, {
      text: `${body.action === "create" ? "Made" : "Updated"} "${artifact.title}" (id ${artifact.id}, version ${version}, ${artifact.share.level}) at ${artifact.url}.${shown} ${SHARING_NOTE} Keep your reply to a line or two; never paste its contents into the chat.${note}`,
      id: artifact.id,
      ...(messageId ? { messageId } : {}),
    });
  };
}
