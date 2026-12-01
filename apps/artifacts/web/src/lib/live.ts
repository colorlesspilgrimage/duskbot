import { HocuspocusProvider, HocuspocusProviderWebsocket } from "@hocuspocus/provider";
import { useEffect, useState, useSyncExternalStore } from "react";
import * as Y from "yjs";
import { ARTIFACT_ROUTES } from "../../../../../shared/artifacts.ts";
import { liveDocName } from "../../../../../shared/artifacts-doc-schema.ts";

export interface LivePeer {
  id: string;
  name: string;
  color: string;
  avatarUrl?: string;
}

/** A person in the document now, as `usePresence` returns them. */
export interface PresencePeer extends LivePeer {
  clientId: number;
  self: boolean;
}

export type LiveStatus = "connecting" | "saving" | "saved" | "offline" | "denied";

export interface LiveSnapshot {
  status: LiveStatus;
  synced: boolean;
  writable: boolean;
  full: boolean;
  me: LivePeer | null;
  lastVersion: { n: number; via: string } | null;
}

type LiveNote =
  | { t: "me"; user: LivePeer; writable: boolean }
  | { t: "full"; full: boolean }
  | { t: "version"; n: number; via: string };

interface LiveConfig {
  /** Fetches a fresh live token for an artifact; called on every connect and reconnect. */
  getToken(artifactId: string): Promise<string>;
  url(): string;
}

function csrfToken(): string {
  return document.querySelector<HTMLMetaElement>('meta[name="dusk-art-csrf"]')?.content ?? "";
}

let config: LiveConfig = {
  async getToken(artifactId) {
    const res = await fetch(ARTIFACT_ROUTES.liveToken.replace(":id", encodeURIComponent(artifactId)), {
      method: "POST",
      credentials: "same-origin",
      headers: { "content-type": "application/json", "x-dusk-art-csrf": csrfToken() },
      body: "{}",
    });
    if (!res.ok) throw new Error(`live token ${res.status}`);
    const body = (await res.json()) as { token?: unknown };
    if (typeof body.token !== "string") throw new Error("live token missing");
    return body.token;
  },
  url: () => `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}${ARTIFACT_ROUTES.live}`,
};

/** Lets the app shell supply its own token fetch (with its CSRF handling) and socket URL. */
export function configureLive(next: Partial<LiveConfig>): void {
  config = { ...config, ...next };
}

/** One live connection to one artifact's document, shared by every component that shows it. */
export class LiveSession {
  readonly artifactId: string;
  readonly doc = new Y.Doc();
  readonly provider: HocuspocusProvider;
  private readonly socket: HocuspocusProviderWebsocket;
  private snapshot: LiveSnapshot = { status: "connecting", synced: false, writable: false, full: false, me: null, lastVersion: null };
  private readonly listeners = new Set<() => void>();
  private online = typeof navigator === "undefined" ? true : navigator.onLine;
  refs = 0;

  constructor(artifactId: string) {
    this.artifactId = artifactId;
    this.socket = new HocuspocusProviderWebsocket({ url: config.url(), maxDelay: 8000 });
    this.provider = new HocuspocusProvider({
      websocketProvider: this.socket,
      name: liveDocName("doc", artifactId),
      document: this.doc,
      token: () => config.getToken(artifactId),
      onSynced: () => this.patch({ synced: true }),
      onStatus: () => this.refresh(),
      onUnsyncedChanges: () => this.refresh(),
      onAuthenticationFailed: () => this.patch({ status: "denied" }),
      onStateless: ({ payload }) => this.note(payload),
    });
    this.provider.attach();
    if (typeof window !== "undefined") {
      window.addEventListener("online", this.onNetwork);
      window.addEventListener("offline", this.onNetwork);
    }
  }

  private onNetwork = () => {
    this.online = navigator.onLine;
    this.refresh();
  };

  private note(payload: string): void {
    let note: LiveNote;
    try {
      note = JSON.parse(payload) as LiveNote;
    } catch {
      return;
    }
    if (note.t === "me") {
      this.patch({ me: note.user, writable: note.writable });
      this.provider.awareness?.setLocalStateField("user", note.user);
    } else if (note.t === "full") this.patch({ full: note.full });
    else if (note.t === "version") this.patch({ lastVersion: { n: note.n, via: note.via } });
  }

  private refresh(): void {
    if (this.snapshot.status === "denied") return;
    const connected = this.socket.status === "connected" && this.provider.isAuthenticated;
    const status: LiveStatus = !this.online || (!connected && this.snapshot.synced)
      ? "offline"
      : !connected || !this.snapshot.synced
        ? "connecting"
        : this.provider.hasUnsyncedChanges
          ? "saving"
          : "saved";
    this.patch({ status });
  }

  private patch(next: Partial<LiveSnapshot>): void {
    const merged = { ...this.snapshot, ...next };
    if ((Object.keys(next) as (keyof LiveSnapshot)[]).every((k) => merged[k] === this.snapshot[k])) return;
    this.snapshot = merged;
    for (const fn of this.listeners) fn();
    if ("synced" in next) this.refresh();
  }

  get state(): LiveSnapshot {
    return this.snapshot;
  }

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  destroy(): void {
    if (typeof window !== "undefined") {
      window.removeEventListener("online", this.onNetwork);
      window.removeEventListener("offline", this.onNetwork);
    }
    this.provider.destroy();
    this.socket.destroy();
    this.doc.destroy();
  }
}

const sessions = new Map<string, LiveSession>();
const registry = new Set<() => void>();

export function acquireSession(artifactId: string): LiveSession {
  let s = sessions.get(artifactId);
  if (!s) {
    s = new LiveSession(artifactId);
    sessions.set(artifactId, s);
    for (const fn of registry) fn();
  }
  s.refs++;
  return s;
}

export function releaseSession(session: LiveSession): void {
  session.refs--;
  if (session.refs > 0) return;
  // a remount in the same tick (React strict mode, a route swap) keeps the socket
  setTimeout(() => {
    if (session.refs > 0 || sessions.get(session.artifactId) !== session) return;
    sessions.delete(session.artifactId);
    session.destroy();
    for (const fn of registry) fn();
  }, 0);
}

function useSessionFor(artifactId: string): LiveSession | null {
  return useSyncExternalStore(
    (fn) => {
      registry.add(fn);
      return () => registry.delete(fn);
    },
    () => sessions.get(artifactId) ?? null,
  );
}

/** Holds the live session for as long as the calling component is mounted. */
export function useLiveSession(artifactId: string): LiveSession {
  const [session] = useState(() => acquireSession(artifactId));
  useEffect(() => () => releaseSession(session), [session]);
  return session;
}

const NOT_LIVE: LiveSnapshot = { status: "connecting", synced: false, writable: false, full: false, me: null, lastVersion: null };

export function useLiveState(artifactId: string): LiveSnapshot {
  const session = useSessionFor(artifactId);
  return useSyncExternalStore(session?.subscribe ?? (() => () => {}), () => session?.state ?? NOT_LIVE);
}

function peersOf(session: LiveSession): PresencePeer[] {
  const awareness = session.provider.awareness;
  if (!awareness) return [];
  const seen = new Set<string>();
  const peers: PresencePeer[] = [];
  for (const [clientId, state] of awareness.getStates()) {
    const user = state.user as LivePeer | undefined;
    if (!user?.id || seen.has(user.id)) continue;
    seen.add(user.id);
    peers.push({ ...user, clientId, self: clientId === awareness.clientID });
  }
  return peers.sort((a, b) => Number(b.self) - Number(a.self));
}

/** The people in an artifact's document now, yourself first, one entry per person across their tabs. */
export function usePresence(artifactId: string): PresencePeer[] {
  const session = useSessionFor(artifactId);
  const [peers, setPeers] = useState<PresencePeer[]>(() => (session ? peersOf(session) : []));
  useEffect(() => {
    if (!session?.provider.awareness) {
      setPeers([]);
      return;
    }
    const awareness = session.provider.awareness;
    const update = () => setPeers(peersOf(session));
    update();
    awareness.on("change", update);
    return () => awareness.off("change", update);
  }, [session]);
  return peers;
}
