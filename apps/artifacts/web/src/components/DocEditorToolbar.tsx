import type { Editor } from "@tiptap/core";
import { useEditorState } from "@tiptap/react";
import { BubbleMenu } from "@tiptap/react/menus";
import {
  AlignCenter, AlignLeft, AlignRight, BetweenHorizontalEnd, BetweenVerticalEnd, Bold, Check, ChevronDown, Code, Columns3, Highlighter,
  Italic, Link, Redo2, Rows3, Strikethrough, Trash2, Underline, Undo2, Unlink, type LucideIcon,
} from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { isSafeLink } from "../../../../../shared/artifacts-doc-schema.ts";
import { DOC_BLOCKS } from "./DocEditorSlash.tsx";

const mod = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl+";

function Btn({ icon: Icon, label, keys, on, disabled, onClick, children }: { icon?: LucideIcon; label: string; keys?: string; on?: boolean; disabled?: boolean; onClick: () => void; children?: ReactNode }) {
  return (
    <button
      type="button"
      className="de-btn"
      aria-label={label}
      title={keys ? `${label} (${keys})` : label}
      aria-pressed={on === undefined ? undefined : on}
      disabled={disabled}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
    >
      {Icon ? <Icon aria-hidden /> : null}
      {children}
    </button>
  );
}

const TEXT_BLOCKS = DOC_BLOCKS.filter((b) => ["text", "h1", "h2", "h3"].includes(b.id));

function useMarks(editor: Editor) {
  return useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      bold: e.isActive("bold"),
      italic: e.isActive("italic"),
      underline: e.isActive("underline"),
      strike: e.isActive("strike"),
      code: e.isActive("code"),
      highlight: e.isActive("highlight"),
      link: e.isActive("link"),
      href: (e.getAttributes("link").href as string | undefined) ?? "",
      block: TEXT_BLOCKS.find((b) => b.active?.(e))?.label ?? (e.isActive("codeBlock") ? "Code" : "Text"),
      blocks: Object.fromEntries(DOC_BLOCKS.map((b) => [b.id, b.active?.(e) ?? false])) as Record<string, boolean>,
      align: (["center", "right"] as const).find((a) => e.isActive({ textAlign: a })) ?? "left",
      inTable: e.isActive("table"),
      canUndo: e.can().undo(),
      canRedo: e.can().redo(),
    }),
  });
}

function BlockPicker({ editor, current }: { editor: Editor; current: string }) {
  const [open, setOpen] = useState(false);
  const [closing, setClosing] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const close = () => {
    setClosing(true);
    setTimeout(() => (setOpen(false), setClosing(false)), 150);
  };
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => !wrap.current?.contains(e.target as Node) && close();
    const esc = (e: KeyboardEvent) => e.key === "Escape" && close();
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);
  return (
    <div ref={wrap} style={{ position: "relative" }}>
      <button type="button" className="de-btn de-btn-wide" aria-haspopup="menu" aria-expanded={open} onMouseDown={(e) => e.preventDefault()} onClick={() => (open ? close() : setOpen(true))}>
        {current}
        <ChevronDown aria-hidden />
      </button>
      {open ? (
        <div className="de-menu" role="menu" data-closing={closing || undefined} style={{ position: "fixed", marginTop: 6, minWidth: 200 }}>
          {DOC_BLOCKS.filter((b) => b.id !== "image" && b.id !== "table" && b.id !== "divider").map((b) => (
            <button
              key={b.id}
              type="button"
              role="menuitemradio"
              aria-checked={b.label === current}
              className="de-item"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                b.run(editor, () => {});
                close();
              }}
            >
              <b.icon aria-hidden />
              {b.label}
              {b.active?.(editor) ? <Check aria-hidden style={{ marginLeft: "auto" }} /> : null}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/** The editing dock that stays at the top of the page. */
export function DocEditorToolbar({ editor, pickImage }: { editor: Editor; pickImage: () => void }) {
  const s = useMarks(editor);
  const c = () => editor.chain().focus();
  const insert = DOC_BLOCKS.filter((b) => ["table", "image", "divider"].includes(b.id));
  return (
    <div className="de-dock" role="toolbar" aria-label="Formatting">
      <Btn icon={Undo2} label="Undo" keys={`${mod}Z`} disabled={!s.canUndo} onClick={() => c().undo().run()} />
      <Btn icon={Redo2} label="Redo" keys={`${mod}⇧Z`} disabled={!s.canRedo} onClick={() => c().redo().run()} />
      <span className="de-gap" />
      <BlockPicker editor={editor} current={s.block} />
      <span className="de-gap" />
      <Btn icon={Bold} label="Bold" keys={`${mod}B`} on={s.bold} onClick={() => c().toggleBold().run()} />
      <Btn icon={Italic} label="Italic" keys={`${mod}I`} on={s.italic} onClick={() => c().toggleItalic().run()} />
      <Btn icon={Underline} label="Underline" keys={`${mod}U`} on={s.underline} onClick={() => c().toggleUnderline().run()} />
      <Btn icon={Strikethrough} label="Strikethrough" on={s.strike} onClick={() => c().toggleStrike().run()} />
      <Btn icon={Code} label="Inline code" keys={`${mod}E`} on={s.code} onClick={() => c().toggleCode().run()} />
      <Btn icon={Highlighter} label="Highlight" on={s.highlight} onClick={() => c().toggleHighlight().run()} />
      <span className="de-gap" />
      {DOC_BLOCKS.filter((b) => ["bullet", "number", "task", "quote", "callout", "code"].includes(b.id)).map((b) => (
        <Btn key={b.id} icon={b.icon} label={b.label} on={s.blocks[b.id]} onClick={() => b.run(editor, pickImage)} />
      ))}
      <span className="de-gap" />
      {insert.map((b) => (
        <Btn key={b.id} icon={b.icon} label={`Insert ${b.label.toLowerCase()}`} onClick={() => b.run(editor, pickImage)} />
      ))}
      <span className="de-gap" />
      <Btn icon={AlignLeft} label="Align left" on={s.align === "left"} onClick={() => c().setTextAlign("left").run()} />
      <Btn icon={AlignCenter} label="Align center" on={s.align === "center"} onClick={() => c().setTextAlign("center").run()} />
      <Btn icon={AlignRight} label="Align right" on={s.align === "right"} onClick={() => c().setTextAlign("right").run()} />
      {s.inTable ? (
        <>
          <span className="de-gap" />
          <Btn icon={BetweenHorizontalEnd} label="Add row below" onClick={() => c().addRowAfter().run()} />
          <Btn icon={BetweenVerticalEnd} label="Add column right" onClick={() => c().addColumnAfter().run()} />
          <Btn icon={Rows3} label="Delete row" onClick={() => c().deleteRow().run()} />
          <Btn icon={Columns3} label="Delete column" onClick={() => c().deleteColumn().run()} />
          <Btn icon={Trash2} label="Delete table" onClick={() => c().deleteTable().run()} />
        </>
      ) : null}
    </div>
  );
}

function normalizeLink(raw: string): string | null {
  const v = raw.trim();
  if (!v) return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(v) ? v : v.includes("@") && !v.includes("/") ? `mailto:${v}` : `https://${v}`;
  return isSafeLink(withScheme) ? withScheme : null;
}

/** Formatting for the selected text, beside the selection. */
export function DocEditorBubble({ editor }: { editor: Editor }) {
  const s = useMarks(editor);
  const [linking, setLinking] = useState(false);
  const [draft, setDraft] = useState("");
  const [bad, setBad] = useState(false);
  const c = () => editor.chain().focus();

  const startLink = () => {
    setDraft(s.href);
    setBad(false);
    setLinking(true);
  };
  const saveLink = () => {
    if (!draft.trim()) {
      c().extendMarkRange("link").unsetLink().run();
      setLinking(false);
      return;
    }
    const href = normalizeLink(draft);
    if (!href) return setBad(true);
    c().extendMarkRange("link").setLink({ href }).run();
    setLinking(false);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k" && editor.isFocused && !editor.state.selection.empty) {
        e.preventDefault();
        startLink();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  });

  return (
    <BubbleMenu
      editor={editor}
      options={{ placement: "top", offset: 8, onHide: () => setLinking(false) }}
      shouldShow={({ editor: e, state }) => e.isEditable && !state.selection.empty && !e.isActive("codeBlock") && !e.isActive("image") && state.doc.textBetween(state.selection.from, state.selection.to).trim().length > 0}
    >
      <div className="de-bubble" role="toolbar" aria-label="Text formatting">
        {linking ? (
          <>
            <input
              autoFocus
              className="de-link-input"
              placeholder="Paste or type a link"
              aria-label="Link address"
              aria-invalid={bad}
              value={draft}
              onChange={(e) => (setDraft(e.target.value), setBad(false))}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  saveLink();
                } else if (e.key === "Escape") {
                  e.preventDefault();
                  setLinking(false);
                  editor.commands.focus();
                }
              }}
              style={bad ? { boxShadow: "0 0 0 1px #e5484d" } : undefined}
            />
            <Btn icon={Check} label="Save link" onClick={saveLink} />
            {s.link ? <Btn icon={Unlink} label="Remove link" onClick={() => (c().extendMarkRange("link").unsetLink().run(), setLinking(false))} /> : null}
          </>
        ) : (
          <>
            <Btn icon={Bold} label="Bold" keys={`${mod}B`} on={s.bold} onClick={() => c().toggleBold().run()} />
            <Btn icon={Italic} label="Italic" keys={`${mod}I`} on={s.italic} onClick={() => c().toggleItalic().run()} />
            <Btn icon={Strikethrough} label="Strikethrough" on={s.strike} onClick={() => c().toggleStrike().run()} />
            <Btn icon={Code} label="Inline code" on={s.code} onClick={() => c().toggleCode().run()} />
            <Btn icon={Highlighter} label="Highlight" on={s.highlight} onClick={() => c().toggleHighlight().run()} />
            <Btn icon={Link} label="Link" keys={`${mod}K`} on={s.link} onClick={startLink} />
            <span className="de-gap" style={{ width: 4 }} />
            {DOC_BLOCKS.filter((b) => ["h1", "h2", "h3"].includes(b.id)).map((b) => (
              <Btn key={b.id} icon={b.icon} label={b.label} on={s.blocks[b.id]} onClick={() => (s.blocks[b.id] ? c().setParagraph().run() : b.run(editor, () => {}))} />
            ))}
          </>
        )}
      </div>
    </BubbleMenu>
  );
}
