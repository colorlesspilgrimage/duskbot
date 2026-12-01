// The agents catalog's artifact tools and the internal route behind them (server/routes/artifacts.ts). No tool here
// changes sharing: that stays the person's.
import { ARTIFACT_LIMITS } from "../../shared/artifacts.ts";
import type { ToolCallContext, ToolCallResult } from "./agents-call.ts";
import type { Json } from "./agents-client.ts";

const ACTIONS: Readonly<Record<string, "create" | "update" | "list">> = { create_artifact: "create", update_artifact: "update", list_artifacts: "list" };
export const ARTIFACT_TOOL_NAMES: ReadonlySet<string> = new Set(Object.keys(ACTIONS));

export async function callArtifactTool(name: string, args: Json, context: ToolCallContext): Promise<ToolCallResult> {
  const { ok, body } = await context.client.apiResponse("/api/internal/artifacts", { method: "POST", body: JSON.stringify({ ...args, action: ACTIONS[name] }) });
  return ok ? { text: String(body.text ?? "Done.") } : { text: String(body.error ?? "The artifact could not be saved. Try again shortly."), isError: true };
}

const ARTIFACT_ID = { type: "string", pattern: "^a[a-z0-9]{21}$" };
const TITLE = { type: "string", maxLength: ARTIFACT_LIMITS.titleChars };
const CONTENT = { type: "string", description: "Doc: Markdown. App: one HTML file or JSX (default export)." };

export const ARTIFACT_TOOL_DEFINITIONS = [
  {
    name: "create_artifact",
    description: "Only for a big standalone piece: a doc to keep, share or co-edit, a long report, an app or site; never what fits in a reply. Only the person shares it.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: { title: TITLE, kind: { type: "string", enum: ["doc", "app"] }, format: { type: "string", enum: ["markdown", "html", "jsx"] }, content: CONTENT },
      required: ["title", "kind", "format", "content"],
    },
  },
  {
    name: "update_artifact",
    description: "Change an artifact's content or title, never remaking it. On conflict: list_artifacts, merge, retry.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: { id: ARTIFACT_ID, title: { type: "string" }, content: { type: "string" }, note: { type: "string" } },
      required: ["id"],
    },
  },
  {
    name: "list_artifacts",
    description: "Read-only: your artifacts; id: its text; export_as: a file.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: { id: ARTIFACT_ID, export_as: { type: "string", enum: ["md", "html", "docx"] } },
    },
  },
];
