import { useState } from "react";
import { ChevronUp, Copy, X } from "lucide-react";

import { copyText } from "../lib/copy";
import { toast } from "../lib/toast";
import { IconButton, cn } from "./ui";

export interface FrameError { message: string; line?: number; at: number }

export function errorsForBot(title: string, version: number, errors: FrameError[]): string {
  return [`"${title}" v${version} shows these errors in its preview:`, ...errors.map((e) => `- ${e.message}${e.line ? ` (line ${e.line})` : ""}`)].join("\n");
}

export function ConsoleDrawer({ errors, title, version, onClear }: { errors: FrameError[]; title: string; version: number; onClear: () => void }) {
  const [open, setOpen] = useState(false);
  if (!errors.length) return null;
  return (
    <div data-console className="no-print absolute inset-x-0 bottom-0 z-20 bg-panel shadow-[0_-1px_0_var(--color-edge)]">
      <div className="flex h-9 items-center gap-2 px-3">
        <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)} className="flex h-full flex-1 items-center gap-2 text-start text-[13px] text-ink-secondary hover:text-ink">
          <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-danger px-1.5 text-[11px] font-medium tabular-nums text-white">{errors.length}</span>
          {errors.length === 1 ? "1 error in the preview" : `${errors.length} errors in the preview`}
          <ChevronUp size={14} aria-hidden="true" className={cn("transition-transform duration-(--dur-fast)", open ? "rotate-0" : "rotate-180")} />
        </button>
        <button
          type="button"
          onClick={async () => toast((await copyText(errorsForBot(title, version, errors))) ? "Copied. Paste it to your bot" : "Couldn't copy")}
          className="inline-flex h-7 items-center gap-1.5 rounded-full px-2.5 text-[12.5px] font-medium text-ink hover:bg-ink/[0.06]"
        >
          <Copy size={13} aria-hidden="true" />Copy for your bot
        </button>
        <IconButton label="Clear errors" onClick={onClear}><X size={14} aria-hidden="true" /></IconButton>
      </div>
      {open && (
        <ol className="max-h-48 overflow-y-auto px-3 pb-3 font-mono text-[12px] leading-5">
          {errors.map((e, i) => (
            <li key={i} className="flex gap-3 py-1 text-danger shadow-[0_-1px_0_var(--color-edge)] first:shadow-none">
              <span className="min-w-0 flex-1 break-words">{e.message}</span>
              {e.line && <span className="shrink-0 text-ink-tertiary">line {e.line}</span>}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
