// Opening an artifact from its chat card on the desktop: signed in through the account's web handoff, inside the
// artifacts window (its own partition, WebRTC held to proxied UDP). Without a signed-in artifacts service to name the
// hosts, or when the window can't open, the handoff goes to the system browser as before.
import { createArtifactsWindow } from "./artifacts-window.mjs";
import { artifactsEnabled } from "./included-artifacts.mjs";

const ARTIFACT_ID = /^a[a-z0-9]{21}$/;
const SHELL_TIMEOUT_MS = 8_000;

/** The user-content origin the artifacts shell names in `<meta name="dusk-usercontent" content="<mode> <origin>">`. */
export function usercontentFromShell(html) {
  const tag = /<meta\s+name="dusk-usercontent"\s+content="([^"]*)"/i.exec(String(html ?? ""))?.[1]?.trim().split(/\s+/) ?? [];
  const value = tag.length === 2 && (tag[0] === "opaque" || tag[0] === "site") ? tag[1] : null;
  try {
    const url = value ? new URL(value) : null;
    return url && (url.protocol === "https:" || url.protocol === "http:") ? url.origin : null;
  } catch {
    return null;
  }
}

/**
 * @param {{ electron: { BrowserWindow: any, session: any, shell: { openExternal(url: string): unknown } },
 *   account: () => { webHandoff(input: object): Promise<any>, accountOrigin(): string },
 *   artifactsUrl: () => string | null, fetch?: typeof fetch, log?: (line: string) => void, createWindow?: typeof createArtifactsWindow,
 *   enabled?: boolean }} options
 */
export function createArtifactsOpener({ electron, account, artifactsUrl, fetch: http = fetch, log = () => {}, createWindow = createArtifactsWindow, enabled = artifactsEnabled() }) {
  /** @type {Map<string, string>} */
  const usercontent = new Map();
  const hostsOf = async (base) => {
    if (usercontent.has(base)) return usercontent.get(base);
    const response = await http(`${base}/`, { redirect: "error", signal: AbortSignal.timeout(SHELL_TIMEOUT_MS), headers: { accept: "text/html" } });
    const origin = response.ok ? usercontentFromShell(await response.text()) : null;
    if (origin) usercontent.set(base, origin);
    return origin;
  };
  return async function openArtifact(artifactId) {
    if (!enabled) throw new Error("Unknown account page.");
    if (!ARTIFACT_ID.test(artifactId)) throw new Error("Invalid artifact.");
    const client = account();
    const base = artifactsUrl();
    let hosts = null;
    if (base) {
      try { hosts = await hostsOf(base); } catch (error) { log(`Artifacts window: reading the artifacts hosts failed: ${error?.message ?? error}`); }
    }
    if (!base || !hosts) return client.webHandoff({ page: "artifacts", artifactId });
    let link = null;
    const result = await client.webHandoff({ page: "artifacts", artifactId, open: (url) => { link = url; } });
    const url = link ?? `${base}/a/${artifactId}`;
    try {
      createWindow({ electron, url, artifactsUrl: base, usercontentOrigin: hosts, accountUrl: client.accountOrigin() });
    } catch (error) {
      log(`Artifacts window: ${error?.message ?? error}`);
      await electron.shell.openExternal(url);
    }
    return result?.signedOut ? { opened: true } : { ...result, opened: true };
  };
}
