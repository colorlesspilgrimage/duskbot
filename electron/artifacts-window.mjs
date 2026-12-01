// The desktop window an artifact opens in: its own persistent session partition, so artifacts.dusk.bot's cookies stay
// out of the app's renderer, and navigation pinned to the artifacts and account origins.
//
// Security: Chromium in Electron 43 ignores the CSP `webrtc` directive, so this window also turns off non-proxied UDP
// for WebRTC. The policy is per WebContents and covers every frame in it, nested about:blank frames included, which no
// in-page measure can promise.
import { appFrameNavigationAllowed } from "./app-frame-guard.mjs";

export const ARTIFACTS_PARTITION = "persist:artifacts";
export const ARTIFACTS_WEBRTC_POLICY = "disable_non_proxied_udp";
const GRANTED = new Set(["fullscreen", "clipboard-sanitized-write"]);
const OWN_DOCUMENTS = new Set(["about:srcdoc", "about:blank"]);

/** @param {unknown} value */
function originOf(value) {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? url.origin : null;
  } catch {
    return null;
  }
}

/**
 * @param {{ artifactsUrl: string, usercontentOrigin: string, accountUrl?: string }} input
 * @returns {{ top: Set<string>, usercontent: string }}
 */
export function artifactsOrigins(input) {
  const artifacts = originOf(input.artifactsUrl);
  const usercontent = originOf(input.usercontentOrigin);
  if (!artifacts || !usercontent || artifacts === usercontent) throw new Error("artifacts window: the artifacts and user-content origins must be two different web origins");
  const top = new Set([artifacts]);
  const account = originOf(input.accountUrl);
  if (account) top.add(account);
  return { top, usercontent };
}

/** The window itself may only show the artifacts app and the account service's sign-in. */
export function artifactsNavigationAllowed(url, origins) {
  const origin = originOf(url);
  return Boolean(origin && origins.top.has(origin));
}

/**
 * A frame inside the window: the shim may load only from the user-content origin, an artifact only its own document.
 * @param {{ isMainFrame?: boolean, url?: string, frame?: { origin?: string } | null } | null | undefined} details
 * @param {{ top: Set<string>, usercontent: string }} origins
 */
export function artifactsFrameNavigationAllowed(details, origins) {
  if (!details || details.isMainFrame) return true;
  if (!appFrameNavigationAllowed(details)) return false;
  const url = typeof details.url === "string" ? details.url.split("#")[0] : "";
  return OWN_DOCUMENTS.has(url) || originOf(url) === origins.usercontent;
}

/**
 * @param {{
 *   electron: { BrowserWindow: any, session: { fromPartition(name: string): any }, shell: { openExternal(url: string): unknown } },
 *   url: string, artifactsUrl: string, usercontentOrigin: string, accountUrl?: string, window?: Record<string, unknown>,
 * }} input
 */
export function createArtifactsWindow(input) {
  const origins = artifactsOrigins(input);
  if (!artifactsNavigationAllowed(input.url, origins)) throw new Error("artifacts window: that address is not on the artifacts host");
  const session = input.electron.session.fromPartition(ARTIFACTS_PARTITION);
  session.setPermissionRequestHandler((_contents, permission, callback) => callback(GRANTED.has(permission)));
  session.setPermissionCheckHandler((_contents, permission) => GRANTED.has(permission));

  const win = new input.electron.BrowserWindow({
    width: 1200,
    height: 820,
    ...input.window,
    webPreferences: {
      session,
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      nodeIntegrationInSubFrames: false,
      webSecurity: true,
      webviewTag: false,
      navigateOnDragDrop: false,
      spellcheck: false,
    },
  });
  const contents = win.webContents;
  contents.setWebRTCIPHandlingPolicy(ARTIFACTS_WEBRTC_POLICY);
  // the artifacts app asks before it opens a link, so a link it opens goes to the browser
  contents.setWindowOpenHandler(({ url }) => {
    if (originOf(url) && new URL(url).protocol === "https:") void Promise.resolve(input.electron.shell.openExternal(url)).catch(() => {});
    return { action: "deny" };
  });
  const guardTop = (event, url) => { if (!artifactsNavigationAllowed(url, origins)) event.preventDefault(); };
  contents.on("will-navigate", guardTop);
  contents.on("will-redirect", (event, url, _inPlace, isMainFrame) => { if (isMainFrame !== false) guardTop(event, url); });
  contents.on("will-frame-navigate", (details) => { if (!artifactsFrameNavigationAllowed(details, origins)) details.preventDefault(); });
  contents.on("will-attach-webview", (event) => event.preventDefault());
  void win.loadURL(input.url);
  return win;
}
