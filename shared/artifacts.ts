// dusk Artifacts: the wire contract between the artifacts service, its web app, the harness and the chat card.
// An artifact is an `app` (one HTML file or one JSX component) or a `doc` (a rich document edited live by several people).

export const ARTIFACT_ID = /^a[a-z0-9]{21}$/;
export type ArtifactKind = "app" | "doc";
export type ArtifactFormat = "html" | "jsx" | "pm";
export type ShareLevel = "private" | "invited" | "link" | "public";
export type Role = "none" | "viewer" | "commenter" | "editor" | "owner";
export type ArtifactState = "active" | "trashed" | "under_review" | "taken_down";

/** Every limit the service enforces. */
export const ARTIFACT_LIMITS = {
  appSourceBytes: 2 * 1024 * 1024,
  docStateBytes: 10 * 1024 * 1024,
  titleChars: 120,
  versionsKept: 100,
  perAccountFree: 100,
  perAccountPaid: 2000,
  invitesPerDay: 50,
  membersPerArtifact: 200,
  roomPeers: 50,
  trashDays: 30,
} as const;

export interface ArtifactMeta {
  id: string;
  title: string;
  kind: ArtifactKind;
  format: ArtifactFormat;
  state: ArtifactState;
  head: number;
  share: { level: ShareLevel; linkRole: "view" | "comment"; pinnedVersion: number | null };
  /** The viewer's role on this artifact. */
  role: Role;
  /** null when the viewer may not see who made it (anonymous and public viewers). */
  owner: { name: string; avatarUrl?: string } | null;
  createdBy: { kind: "person" | "bot"; botName?: string };
  createdAt: number;
  updatedAt: number;
  viewCount: number;
  url: string;
}

export interface ArtifactVersionMeta {
  n: number;
  via: "bot" | "editor" | "restore" | "snapshot";
  author: { name: string; bot?: string };
  note?: string;
  name?: string;
  bytes: number;
  createdAt: number;
}

/** What a chat message carries when a bot made or changed an artifact. */
export interface ChatArtifactCard {
  id: string;
  title: string;
  kind: ArtifactKind;
  format: ArtifactFormat;
  version: number;
  url: string;
  change: "created" | "updated";
  lines?: string[];
  share: ShareLevel;
  updatedAt: number;
}

export const ARTIFACT_ROUTES = {
  me: "/v1/me",
  list: "/v1/artifacts",
  one: "/v1/artifacts/:id",
  versions: "/v1/artifacts/:id/versions",
  version: "/v1/artifacts/:id/versions/:n",
  restore: "/v1/artifacts/:id/versions/:n/restore",
  snapshot: "/v1/artifacts/:id/snapshots",
  share: "/v1/artifacts/:id/share",
  members: "/v1/artifacts/:id/members",
  member: "/v1/artifacts/:id/members/:memberId",
  memberLookup: "/v1/artifacts/:id/members/lookup",
  signupInvite: "/v1/artifacts/:id/members/invite",
  liveToken: "/v1/artifacts/:id/live-token",
  live: "/v1/live",
  exportFile: "/v1/artifacts/:id/export",
  report: "/v1/artifacts/:id/report",
  view: "/v1/artifacts/:id/view",
  botCreate: "/v1/bot/artifacts",
  botOne: "/v1/bot/artifacts/:id",
  internalDeleted: "/v1/internal/accounts/:id/deleted",
  takedown: "/v1/admin/artifacts/:id/takedown",
} as const;

/** The account service's internal routes the artifacts service calls with `Authorization: Bearer $DUSK_ARTIFACTS_INTERNAL_SECRET`. */
export const ARTIFACT_ACCOUNT_ROUTES = {
  redeem: "/v1/internal/artifacts/redeem",
  /** POST `{ email }`: `{ status: "user", account }` or `{ status: "not_a_user" }` */
  lookup: "/v1/internal/artifacts/lookup",
  /** POST `{ email, from, title, artifactId }`: `{ status: "sent" | "user" | "limited" }` */
  invites: "/v1/internal/artifacts/invites",
} as const;

/** Someone with access, keyed by email (the member routes take it as `:memberId`). `accepted` is false while a sign-up invite waits. */
export interface ArtifactMember { id: string; email: string; name?: string; avatarUrl?: string; role: Exclude<Role, "none" | "owner">; accepted: boolean; invitedAt?: number }

/**
 * Sharing reaches dusk bot accounts only.
 * POST members `{ email, role }` (owner): "added" when the address is a dusk bot account, which now has the role and sees
 * the artifact in its app; "not_a_user" when it is not, and nothing changed (offer the sign-up invite).
 */
export type ArtifactInviteResult =
  | { status: "added"; member: ArtifactMember; members: ArtifactMember[] }
  | { status: "not_a_user"; email: string };

/** POST members/lookup `{ email }` (owner or editor, rate-limited): whether the address can be added as is. */
export type ArtifactLookupResult = { status: "user"; name: string; avatarUrl?: string } | { status: "not_a_user" };

/**
 * POST members/invite `{ email, role }` (owner): the dusk bot sign-up invite to someone without an account. "invited"
 * keeps a waiting place with the role, given when they sign up with that address; `mailed` is false when no email went
 * out this time (one already went for this artifact in the last week, the address had its invites for the day, or mail
 * is off here). "added" when the address has an account by now. Too many invites from the owner answer 429 rate_limited.
 */
export type ArtifactSignupInviteResult =
  | { status: "invited"; mailed: boolean; member: ArtifactMember; members: ArtifactMember[] }
  | { status: "added"; member: ArtifactMember; members: ArtifactMember[] };

export const ARTIFACT_TOKEN = /^dusk_ar_[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{86}$/;

/**
 * The role a viewer has on an artifact. The owner keeps owner when the artifact is trashed or taken down (the UI shows
 * a notice); everyone else gets none then. Under review, only members keep their role. Otherwise a member gets their
 * role, and a link or public share gives viewer only: anyone reached by a link reads, never writes or comments, and
 * `linkRole` stays "view" (the service refuses "comment").
 */
export function accessRole(
  a: { ownerId: string; state: ArtifactState; share: ArtifactMeta["share"] },
  viewer: { accountId: string | null; memberRole?: Exclude<Role, "none" | "owner"> },
): Role {
  if (viewer.accountId !== null && viewer.accountId === a.ownerId) return "owner";
  if (a.state === "taken_down" || a.state === "trashed") return "none";
  if (viewer.accountId !== null && viewer.memberRole) return viewer.memberRole;
  if (a.state === "under_review") return "none";
  return a.share.level === "link" || a.share.level === "public" ? "viewer" : "none";
}
