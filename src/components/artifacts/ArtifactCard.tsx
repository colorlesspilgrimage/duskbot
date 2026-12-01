import { cn } from "@/lib/cn";
import { useCopyFeedback } from "@/lib/copy-text";
import { t } from "@/lib/i18n";
import type { Message } from "@/state/store";
import { AppWindow, Check, Copy, Globe, Link, Lock, Users } from "../../icons";
import { FileKindIcon } from "../bot-panel/FileKindIcon";
import { VersionRun } from "./VersionRun";
import { artifactMetaParts, openArtifact, safeArtifactUrl, shareLabel, type ChatArtifactCard, type ShareLevel } from "./artifact-data";

const SHARE_ICON: Record<ShareLevel, typeof Lock> = { private: Lock, invited: Users, link: Link, public: Globe };

/** A doc's first lines, the way it opens; an app has no picture worth drawing here, so it shows none. */
function Peek({ card }: { card: ChatArtifactCard }) {
  if (card.kind !== "doc" || !card.lines?.length) return null;
  return (
    <span aria-hidden="true" data-artifact-peek="doc" className="pointer-events-none mx-1 mb-1 block max-h-[108px] overflow-hidden rounded-[12px] bg-ink/[0.035] px-3 py-2 text-[13px] leading-5 [mask-image:linear-gradient(to_bottom,black_55%,transparent)]">
      {card.lines.map((line, index) => (
        <span key={index} dir="auto" className={cn("block truncate", index === 0 ? "text-ink" : "text-ink-secondary")}>{line}</span>
      ))}
    </span>
  );
}

function ShareChip({ level }: { level: ShareLevel }) {
  const Icon = SHARE_ICON[level] ?? Lock;
  return (
    <span data-artifact-share={level} className="inline-flex h-[18px] shrink-0 items-center gap-1 rounded-full bg-ink/[0.05] px-1.5 text-[11px] font-medium leading-4 text-ink-secondary">
      <Icon size={11} aria-hidden="true" />{shareLabel(level)}
    </span>
  );
}

function CopyLinkButton({ card, url }: { card: ChatArtifactCard; url: string }) {
  const { state, copy } = useCopyFeedback(url);
  const label = state === "copied" ? t("chat.page.copied") : t("artifacts.copyNamed", { title: card.title });
  return (
    <button
      type="button"
      data-artifact-copy={card.id}
      aria-label={label}
      title={label}
      onClick={copy}
      className="absolute end-3.5 top-3.5 inline-flex size-8 items-center justify-center rounded-full text-ink/[0.66] transition-[background-color,color] duration-(--dusk-duration-normal) ease-(--dusk-ease-out) hover:bg-ink/[0.06] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
    >
      {state === "copied" ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
    </button>
  );
}

/** An app or doc the bot made, in the chat: its name, its run of versions, who can see it, a doc's first lines, Open and Copy link. Neither starts a turn. */
export function ArtifactCard({ message }: { message: Message }) {
  const card = message.artifact;
  if (!card) return null;
  const url = safeArtifactUrl(card.url);
  return (
    <div className="@container relative w-full max-w-md">
      <button
        type="button"
        data-artifact-card={card.id}
        onClick={() => void openArtifact(card)}
        aria-label={t("artifacts.openNamed", { title: card.title })}
        className="dusk-press-soft group block w-full max-w-md cursor-pointer rounded-[18px] bg-(--chat-card) p-1 text-start transition-[background-color] duration-(--dusk-duration-normal) ease-(--dusk-ease-out) hover:bg-[color-mix(in_srgb,var(--chat-card),var(--color-ink)_3%)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
      >
        <span className="flex min-w-0 items-center gap-2.5 px-2.5 py-2">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-[10px] bg-ink/[0.05] text-ink-secondary">
            {card.kind === "app" ? <AppWindow size={18} aria-hidden="true" /> : <FileKindIcon name="page.md" />}
          </span>
          <span className="flex min-w-0 flex-1 flex-col">
            <span dir="auto" className="truncate text-[14px] font-medium leading-5 text-ink">{card.title}</span>
            <span data-artifact-meta className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5">
              <VersionRun count={card.version} max={12} className="me-0.5 @max-[25rem]:hidden" />
              <span className="min-w-0 truncate text-[12px] leading-[18px] text-ink-tertiary">{artifactMetaParts(card).map((part, index) => (
                <span key={index} data-artifact-meta-spare={part.spare ? "" : undefined} className={part.spare ? "@max-[25rem]:hidden" : undefined}>{index > 0 && " · "}{part.text}</span>
              ))}</span>
              <ShareChip level={card.share} />
            </span>
          </span>
          <span className="inline-flex h-7 shrink-0 items-center rounded-full bg-ink/[0.07] px-3 text-[13px] font-medium leading-5 text-ink transition-[background-color] duration-(--dusk-duration-normal) ease-(--dusk-ease-out) group-hover:bg-ink/[0.11]">
            {t("documents.open")}
          </span>
          {url && <span aria-hidden="true" className="size-8 shrink-0" />}
        </span>
        <Peek card={card} />
      </button>
      {url && <CopyLinkButton card={card} url={url} />}
    </div>
  );
}
