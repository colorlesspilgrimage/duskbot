// Artifacts access on the desktop: while this computer is signed in, its sign-in's own short-lived artifacts token is
// fetched from the account service and handed to the local server over the private parent port
// (server/artifacts/access.ts), then fetched again before it ends. Kept in memory only; a sign-out clears it.

/** DUSK_ARTIFACTS=1 turns Artifacts on; the local server reads the same switch from the environment it inherits. */
export const artifactsEnabled = (env = process.env) => env.DUSK_ARTIFACTS === "1";

const signedInDevice = (state) => state?.status === "connected" && typeof state.deviceId === "string" ? state.deviceId : null;
const RENEW_BEFORE_MS = 10 * 60_000, RETRY_MS = 60_000, MIN_WAIT_MS = 30_000;

/**
 * @param {{ fetchAccess: () => Promise<{ url: string; token: string; expiresAt: number } | null>,
 *   send: (access: { url: string; token: string } | null, note?: { offered: false }) => void,
 *   now?: () => number, setTimer?: (fn: () => void, ms: number) => unknown, clearTimer?: (timer: unknown) => void }} options
 */
export function createIncludedArtifactsSync({ fetchAccess, send, now = Date.now, setTimer = (fn, ms) => setTimeout(fn, ms).unref?.(), clearTimer = (timer) => clearTimeout(/** @type {any} */ (timer)) }) {
  /** @type {{ deviceId: string; access: { url: string; token: string; expiresAt: number } } | null} */
  let held = null;
  let refusedFor = null, latest = null, timer = null, inflight = null;
  const stop = () => { if (timer) { clearTimer(timer); timer = null; } };
  const schedule = (ms) => { stop(); timer = setTimer(() => { timer = null; void refresh(); }, Math.max(MIN_WAIT_MS, ms)); };

  async function refresh() {
    const deviceId = signedInDevice(latest);
    if (!deviceId) return;
    if (inflight) return inflight;
    inflight = (async () => {
      try {
        const access = await fetchAccess();
        // the sign-in changed while asking: this answer is for one that is gone
        if (signedInDevice(latest) !== deviceId) return;
        if (!access) { held = null; refusedFor = deviceId; stop(); send(null, { offered: false }); return; }
        held = { deviceId, access }; refusedFor = null;
        send({ url: access.url, token: access.token });
        schedule(access.expiresAt - RENEW_BEFORE_MS - now());
      } catch {
        // offline or the account service is down: try again shortly, keeping a token that is still good
        if (held && held.deviceId !== deviceId) { held = null; send(null); }
        schedule(RETRY_MS);
      } finally {
        inflight = null;
      }
    })();
    return inflight;
  }

  return {
    async onState(state) {
      latest = state;
      const deviceId = signedInDevice(state);
      if (!deviceId) {
        stop();
        if (held || refusedFor) { held = null; refusedFor = null; send(null); }
        return;
      }
      if (held?.deviceId === deviceId || refusedFor === deviceId) return;
      await refresh();
    },
    /** The local server (re)started and holds nothing yet. */
    serverStarted() {
      if (held && held.access.expiresAt > now()) send({ url: held.access.url, token: held.access.token });
    },
    close: stop,
    /** The artifacts service the held token is for, or null. */
    url: () => held?.access.url ?? null,
  };
}

/**
 * @param {{ account: () => { artifactsAccess(): Promise<{ url: string; token: string; expiresAt: number } | null> } | null,
 *   server: () => { postMessage(message: unknown): void } | null, log: (line: string) => void, enabled?: boolean }} options
 */
export function createDesktopIncludedArtifacts({ account, server, log, enabled = artifactsEnabled() }) {
  if (!enabled) return { onState: async () => {}, serverStarted: () => {}, close: () => {}, url: () => null };
  return createIncludedArtifactsSync({
    fetchAccess: () => account()?.artifactsAccess() ?? Promise.resolve(null),
    send: (access, note) => {
      const proc = server();
      if (!proc) return;
      try { proc.postMessage({ type: "duskbot:included-artifacts", access, ...(note?.offered === false ? { offered: false } : {}) }); }
      catch (error) { log(`Artifacts access sync failed: ${error?.message ?? error}`); }
    },
  });
}
