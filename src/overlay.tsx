import type { DbId } from "./orca";
import { readAllNoteBlocks } from "./notes";
import type { BlockNote } from "./notes";
import { locateNoteInBlock } from "./selection";
import type { Rect } from "./selection";
import { t } from "./libs/l10n";

const { useEffect, useRef, useState } = window.React;
const { proxy, useSnapshot } = window.Valtio;

type Highlight = {
  key: string;
  noteId: string;
  blockId: DbId;
  left: number;
  top: number;
  width: number;
  height: number;
  anchor: Rect;
  text: string;
  note: string;
  start: number;
  end: number;
};

export type NoteTarget = {
  blockId: DbId;
  noteId: string;
  text: string;
  start: number;
  end: number;
  note: string;
  anchor: Rect;
};

export type EditorResult =
  | { action: "save"; content: string }
  | { action: "delete" }
  | { action: "cancel" };

type PopupState = {
  session: number;
  mode: "create" | "edit";
  quote: string;
  initialContent: string;
  anchor: Rect;
};

type UiState = {
  dark: boolean;
  highlights: Highlight[];
  tooltip: NoteTarget | null;
  popup: PopupState | null;
};

const uiState: UiState = proxy({
  dark: false,
  highlights: [] as Highlight[],
  tooltip: null as NoteTarget | null,
  popup: null as PopupState | null,
});

let rootEl: HTMLDivElement | null = null;
let reactRoot: { render: (node: any) => void; unmount: () => void } | null = null;
let observer: MutationObserver | null = null;
let unsubscribeState: (() => void) | null = null;
let rafId: number | null = null;
let stateDirty = true;
let cachedNoteBlocks: Map<DbId, BlockNote[]> = new Map();
let latestHighlights: Highlight[] = [];
let pendingPopup: ((result: EditorResult) => void) | null = null;
let popupSession = 0;
let editNoteHandler: ((target: NoteTarget) => void) | null = null;
let darkMode = false;

const POPUP_WIDTH = 360;
const POPUP_ESTIMATED_HEIGHT = 220;
const TOOLTIP_MAX_WIDTH = 320;

function popupStyle(anchor: Rect): Record<string, any> {
  const margin = 8;
  const left = Math.min(
    Math.max(margin, anchor.left),
    Math.max(margin, window.innerWidth - POPUP_WIDTH - margin),
  );
  const below = anchor.bottom + 10;
  const top =
    below + POPUP_ESTIMATED_HEIGHT <= window.innerHeight - margin
      ? below
      : Math.max(margin, anchor.top - POPUP_ESTIMATED_HEIGHT - 10);
  return { left, top, width: POPUP_WIDTH };
}

function tooltipStyle(anchor: Rect): Record<string, any> {
  const left = Math.min(
    Math.max(8, anchor.left),
    Math.max(8, window.innerWidth - TOOLTIP_MAX_WIDTH - 8),
  );
  if (anchor.top > 140) {
    return { left, bottom: window.innerHeight - anchor.top + 8 };
  }
  return { left, top: anchor.bottom + 8 };
}

function NoteTooltip({ target, onEdit }: { target: NoteTarget; onEdit: (target: NoteTarget) => void }) {
  return (
    <div
      className="block-notes-tooltip"
      style={tooltipStyle(target.anchor)}
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => onEdit(target)}
    >
      <div className="block-notes-tooltip-body">{target.note}</div>
      <div className="block-notes-tooltip-hint">{t("Click to edit")}</div>
    </div>
  );
}

function NoteEditor({
  popup,
  onSave,
  onDelete,
  onCancel,
}: {
  popup: PopupState;
  onSave: (content: string) => void;
  onDelete: () => void;
  onCancel: () => void;
}) {
  const [value, setValue] = useState(popup.initialContent);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.focus();
    const length = el.value.length;
    el.setSelectionRange(length, length);
  }, []);

  return (
    <div
      className="block-notes-popup"
      style={popupStyle(popup.anchor)}
      onMouseDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <div className="block-notes-popup-quote" title={popup.quote}>
        {popup.quote}
      </div>
      <textarea
        ref={textareaRef}
        className="block-notes-textarea"
        placeholder={t("Write a note...")}
        rows={4}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            onCancel();
            return;
          }
          if (e.key === "Enter" && !e.shiftKey) {
            if (e.nativeEvent.isComposing || e.keyCode === 229) return;
            e.preventDefault();
            onSave(value);
          }
        }}
      />
      <div className="block-notes-hint">
        {t("Enter to save · Shift+Enter for a new line · Esc to cancel")}
      </div>
      <div className="block-notes-popup-actions">
        {popup.mode === "edit" ? (
          <button
            className="block-notes-btn block-notes-btn-danger"
            onMouseDown={(e) => e.preventDefault()}
            onClick={onDelete}
          >
            {t("Delete")}
          </button>
        ) : null}
        <button
          className="block-notes-btn"
          onMouseDown={(e) => e.preventDefault()}
          onClick={onCancel}
        >
          {t("Cancel")}
        </button>
        <button
          className="block-notes-btn block-notes-btn-primary"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => onSave(value)}
        >
          {t("Save")}
        </button>
      </div>
    </div>
  );
}

function Layer() {
  const ui = useSnapshot(uiState) as UiState;

  useEffect(() => {
    if (!ui.popup) return;
    const onMouseDown = (e: MouseEvent) => {
      const el = document.querySelector(".block-notes-popup");
      if (el && e.target instanceof Node && el.contains(e.target)) return;
      finishPopup({ action: "cancel" });
    };
    document.addEventListener("mousedown", onMouseDown, true);
    return () => document.removeEventListener("mousedown", onMouseDown, true);
  }, [ui.popup?.session]);

  const handleEdit = (target: NoteTarget) => {
    uiState.tooltip = null;
    editNoteHandler?.(target);
  };

  return (
    <div className={`block-notes-layer${ui.dark ? " block-notes-dark" : ""}`}>
      {ui.highlights.map((h) => {
        const active =
          ui.tooltip != null && ui.tooltip.noteId === h.noteId && ui.tooltip.blockId === h.blockId;
        return (
          <div
            key={h.key}
            className={`block-notes-hl${active ? " block-notes-hl-active" : ""}`}
            style={{ left: h.left, top: h.top, width: h.width, height: h.height }}
          />
        );
      })}
      {ui.tooltip ? <NoteTooltip target={ui.tooltip as NoteTarget} onEdit={handleEdit} /> : null}
      {ui.popup ? (
        <NoteEditor
          key={ui.popup.session}
          popup={ui.popup as PopupState}
          onSave={(content) => finishPopup({ action: "save", content })}
          onDelete={() => finishPopup({ action: "delete" })}
          onCancel={() => finishPopup({ action: "cancel" })}
        />
      ) : null}
    </div>
  );
}

function finishPopup(result: EditorResult): void {
  const resolve = pendingPopup;
  pendingPopup = null;
  if (uiState.popup) uiState.popup = null;
  resolve?.(result);
}

export function openNoteEditor(opts: {
  mode: "create" | "edit";
  quote: string;
  initialContent: string;
  anchor: Rect;
}): Promise<EditorResult> {
  finishPopup({ action: "cancel" });
  uiState.tooltip = null;
  popupSession += 1;
  return new Promise<EditorResult>((resolve) => {
    pendingPopup = resolve;
    uiState.popup = {
      session: popupSession,
      mode: opts.mode,
      quote: opts.quote,
      initialContent: opts.initialContent,
      anchor: opts.anchor,
    };
  });
}

export function closeNoteEditor(): void {
  finishPopup({ action: "cancel" });
}

function highlightsEqual(a: Highlight[], b: Highlight[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const x = a[i];
    const y = b[i];
    if (
      x.key !== y.key ||
      x.left !== y.left ||
      x.top !== y.top ||
      x.width !== y.width ||
      x.height !== y.height ||
      x.note !== y.note ||
      x.text !== y.text ||
      x.start !== y.start ||
      x.end !== y.end
    ) {
      return false;
    }
  }
  return true;
}

function updateHighlights(): void {
  if (!rootEl) return;
  if (stateDirty) {
    stateDirty = false;
    cachedNoteBlocks = readAllNoteBlocks();
  }
  const next: Highlight[] = [];
  for (const [blockId, notes] of cachedNoteBlocks) {
    for (const note of notes) {
      const located = locateNoteInBlock(blockId, note.start, note.end, note.text);
      if (!located) continue;
      for (let i = 0; i < located.rects.length; i++) {
        const rect = located.rects[i];
        next.push({
          key: `${blockId}:${note.id}:${i}`,
          noteId: note.id,
          blockId,
          left: rect.left,
          top: rect.top,
          width: rect.width,
          height: rect.height,
          anchor: rect,
          text: located.text,
          note: note.note,
          start: located.start,
          end: located.end,
        });
      }
    }
  }
  if (highlightsEqual(latestHighlights, next)) return;
  latestHighlights = next;
  uiState.highlights = next;
  if (uiState.tooltip) uiState.tooltip = null;
}

function scheduleUpdate(): void {
  if (rafId != null) return;
  rafId = requestAnimationFrame(() => {
    rafId = null;
    updateHighlights();
  });
}

export function refreshOverlay(): void {
  stateDirty = true;
  scheduleUpdate();
}

function hitTest(x: number, y: number): Highlight | null {
  for (let i = latestHighlights.length - 1; i >= 0; i--) {
    const h = latestHighlights[i];
    if (
      x >= h.left - 2 &&
      x <= h.left + h.width + 2 &&
      y >= h.top - 2 &&
      y <= h.top + h.height + 2
    ) {
      return h;
    }
  }
  return null;
}

function handleMouseMove(e: MouseEvent): void {
  if (uiState.popup) return;
  const hit = hitTest(e.clientX, e.clientY);
  if (hit) {
    const current = uiState.tooltip;
    if (
      current &&
      current.noteId === hit.noteId &&
      current.blockId === hit.blockId &&
      current.anchor.left === hit.anchor.left &&
      current.anchor.top === hit.anchor.top
    ) {
      return;
    }
    uiState.tooltip = {
      blockId: hit.blockId,
      noteId: hit.noteId,
      text: hit.text,
      start: hit.start,
      end: hit.end,
      note: hit.note,
      anchor: hit.anchor,
    };
    return;
  }
  if (uiState.tooltip) {
    const tipEl = rootEl?.querySelector<HTMLElement>(".block-notes-tooltip");
    if (tipEl) {
      const r = tipEl.getBoundingClientRect();
      if (
        e.clientX >= r.left - 6 &&
        e.clientX <= r.right + 6 &&
        e.clientY >= r.top - 6 &&
        e.clientY <= r.bottom + 6
      ) {
        return;
      }
    }
    uiState.tooltip = null;
  }
}

function handleMouseLeave(): void {
  if (uiState.popup) return;
  uiState.tooltip = null;
}

export function mountOverlay(onEditNote: (target: NoteTarget) => void): void {
  editNoteHandler = onEditNote;
  rootEl = document.createElement("div");
  rootEl.id = "block-notes-root";
  document.body.appendChild(rootEl);
  reactRoot = (window.ReactDOM as any).createRoot(rootEl);
  reactRoot!.render(<Layer />);

  darkMode = orca.state.themeMode === "dark";
  uiState.dark = darkMode;
  stateDirty = true;

  document.addEventListener("mousemove", handleMouseMove, { passive: true });
  document.addEventListener("mouseleave", handleMouseLeave);
  document.addEventListener("scroll", scheduleUpdate, { capture: true, passive: true });
  window.addEventListener("resize", scheduleUpdate);

  const mainEl = document.getElementById("main") ?? document.body;
  observer = new MutationObserver(scheduleUpdate);
  observer.observe(mainEl, { childList: true, subtree: true, characterData: true });

  unsubscribeState = window.Valtio.subscribe(orca.state, () => {
    const dark = orca.state.themeMode === "dark";
    if (dark !== darkMode) {
      darkMode = dark;
      uiState.dark = dark;
    }
    stateDirty = true;
    scheduleUpdate();
  });

  scheduleUpdate();
}

export function unmountOverlay(): void {
  if (rafId != null) {
    cancelAnimationFrame(rafId);
    rafId = null;
  }
  observer?.disconnect();
  observer = null;
  unsubscribeState?.();
  unsubscribeState = null;
  document.removeEventListener("mousemove", handleMouseMove);
  document.removeEventListener("mouseleave", handleMouseLeave);
  document.removeEventListener("scroll", scheduleUpdate, true);
  window.removeEventListener("resize", scheduleUpdate);
  finishPopup({ action: "cancel" });
  if (reactRoot) {
    reactRoot.unmount();
    reactRoot = null;
  }
  rootEl?.remove();
  rootEl = null;
  latestHighlights = [];
  cachedNoteBlocks = new Map();
  stateDirty = true;
  editNoteHandler = null;
}
