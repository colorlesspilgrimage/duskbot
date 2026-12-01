import { useEffect, useRef, useState } from "react";
import { Code2, Eye, Flag, Link2, Maximize2 } from "lucide-react";

import { CodeView } from "../components/CodeView";
import { ReportDialog } from "../components/ReportDialog";
import { UserContentBanner } from "../components/UserContentBanner";
import { DuskMark, IconButton, Segmented, buttonClass, cn } from "../components/ui";
import { api } from "../lib/client";
import type { ArtifactMeta, ArtifactVersionMeta } from "../lib/contract";
import { absoluteUrl, copyText } from "../lib/copy";
import { countLabel } from "../lib/format";
import { navigate, signInUrl } from "../lib/router";
import { useSession } from "../lib/session";
import { useTheme } from "../lib/theme";
import { toast } from "../lib/toast";
import { useFrameDialogs } from "../components/FrameDialogs";
import { DocEditor, PreviewFrame, type PreviewFrameHandle } from "../seams";
import { GatePage, StatePage, useArtifact } from "./Editor";

type Ready = { state: "ready"; artifact: ArtifactMeta; version: ArtifactVersionMeta; content: string };

/** /p/:id, and /a/:id for anyone who can't edit: the artifact with as little around it as possible. */
export function PublicView({ id, preloaded, bare }: { id: string; preloaded?: Ready; bare?: boolean }) {
  const session = useSession();
  const fetched = useArtifact(preloaded ? null : id);
  const load = preloaded ?? fetched.load;
  const signedIn = session.state === "ready" && !!session.account;
  if (load.state !== "ready") return <StatePage load={load} onRetry={fetched.reload} signedIn={signedIn} />;
  const gate = GatePage({ artifact: load.artifact });
  if (gate) return gate;
  return <Viewer load={load} signedIn={signedIn} bare={!!bare} />;
}

function Viewer({ load, signedIn, bare }: { load: Ready; signedIn: boolean; bare: boolean }) {
  const { theme } = useTheme();
  const { artifact, content } = load;
  const owner = artifact.role === "owner";
  const isApp = artifact.kind === "app";
  const [mode, setMode] = useState<"preview" | "code">("preview");
  const [reportOpen, setReportOpen] = useState(false);
  const frame = useRef<PreviewFrameHandle>(null);
  const asks = useFrameDialogs();
  const counted = useRef(false);

  useEffect(() => {
    if (owner || counted.current) return;
    counted.current = true;
    api.view(artifact.id).catch(() => {});
  }, [artifact.id, owner]);

  const copyLink = async () => toast((await copyText(absoluteUrl(artifact.url))) ? "Link copied" : "Couldn't copy. Select the address bar instead.");

  return (
    <div className="flex h-[100dvh] flex-col">
      <header className="no-print flex h-14 shrink-0 items-center gap-2 px-3">
        <a href={signedIn ? "/" : "https://dusk.bot"} onClick={(e) => { if (signedIn) { e.preventDefault(); navigate("/"); } }} aria-label={signedIn ? "Your artifacts" : "dusk bot"} className="rounded-[6px]">
          <DuskMark size={20} />
        </a>
        <h1 dir="auto" className="min-w-0 flex-1 truncate ps-1 text-[14px] font-medium leading-[18px]">{artifact.title}</h1>
        <div className="flex shrink-0 items-center gap-1">
          {owner && artifact.viewCount > 0 && (
            <span className="inline-flex items-center gap-1 pe-2 text-[12.5px] tabular-nums text-ink-tertiary" title="Views by different people, counted once a day">
              <Eye size={13} aria-hidden="true" />{countLabel(artifact.viewCount, "view")}
            </span>
          )}
          {isApp && <span className="hidden sm:inline-flex"><Segmented label="View" value={mode} onChange={setMode} options={[{ value: "preview", label: "Preview" }, { value: "code", label: "Code" }]} /></span>}
          {isApp && (
            <IconButton label={mode === "code" ? "Show preview" : "Show code"} onClick={() => setMode(mode === "code" ? "preview" : "code")} className="sm:hidden">
              {mode === "code" ? <Eye size={16} aria-hidden="true" /> : <Code2 size={16} aria-hidden="true" />}
            </IconButton>
          )}
          {isApp && <IconButton label="Full screen" onClick={() => void frame.current?.enterFullscreen().catch(() => toast("Full screen isn't available here"))}><Maximize2 size={15} aria-hidden="true" /></IconButton>}
          <IconButton label="Copy link" onClick={() => void copyLink()}><Link2 size={16} aria-hidden="true" /></IconButton>
          {!owner && <IconButton label="Report" onClick={() => setReportOpen(true)}><Flag size={15} aria-hidden="true" /></IconButton>}
          {!signedIn && <a href={signInUrl()} className={buttonClass("primary", "sm", "ms-1")}>Sign in</a>}
          {owner && !bare && <a href={`/a/${artifact.id}`} className={buttonClass("quiet", "sm", "ms-1")}>Edit</a>}
        </div>
      </header>
      {!owner && <UserContentBanner author={artifact.owner?.name ?? null} onReport={() => setReportOpen(true)} />}
      <div className={cn("relative min-h-0 flex-1", isApp && "px-3 pb-3 max-sm:px-2 max-sm:pb-2")}>
        {isApp ? (<div className="size-full overflow-hidden rounded-[14px] bg-panel">{
          mode === "code"
            ? <CodeView label={`${artifact.title} source`} value={content} language={artifact.format === "jsx" ? "tsx" : "html"} readOnly />
            : <PreviewFrame ref={frame} source={content} format={artifact.format === "jsx" ? "jsx" : "html"} title={artifact.title} theme={theme} user={null}
                confirmDownload={asks.confirmDownload} confirmLink={asks.confirmLink} notice={asks.notice} />
        }</div>) : (
          <div className="h-full overflow-y-auto bg-app"><DocEditor id={artifact.id} role={artifact.role} title={artifact.title} /></div>
        )}
      </div>
      {asks.element}
      <ReportDialog open={reportOpen} onClose={() => setReportOpen(false)} id={artifact.id} version={load.version.n} />
    </div>
  );
}
