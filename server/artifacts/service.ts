import type { ChatArtifactCard } from "../../shared/artifacts.ts";
import { createArtifactRoutes } from "../routes/artifacts.ts";
import { applyIncludedArtifactsMessage, artifactsAccess, artifactsNotOffered } from "./access.ts";
import { createArtifactsClient } from "./client.ts";

/** Artifacts bots make at artifacts.dusk.bot: the bot tools' internal route and the desktop's sign-in message. */
export function createArtifacts(options: {
  /** This server's Cloud home configuration, or null on a desktop or any other server. */
  cloudHome: { adminOrigin: string; machineId: string; bootstrapSecret: string } | null;
  /** True for `duskbot serve`: no desktop app hands over a dusk sign-in and there is no Cloud home. */
  selfHosted?: boolean;
  botName(botId: string): string;
  post(botId: string, threadId: string, text: string, card: ChatArtifactCard): string | null;
  exportDir?(botId: string): string;
  fetch?: typeof fetch;
}) {
  const client = createArtifactsClient({ access: () => artifactsAccess(options.cloudHome), notOffered: () => artifactsNotOffered(options.cloudHome),
    selfHosted: options.selfHosted === true, ...(options.fetch ? { fetch: options.fetch } : {}) });
  const internal = createArtifactRoutes({ client, botName: options.botName, post: options.post, ...(options.exportDir ? { exportDir: options.exportDir } : {}) });
  return { client, internal, receive: applyIncludedArtifactsMessage };
}
