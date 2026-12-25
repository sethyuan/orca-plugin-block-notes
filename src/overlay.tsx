import { NoteEditor } from "./editor";
import { t } from "./libs/l10n";
import type { EditSeg, NoteArgs, NoteRefSeg } from "./notes";
import {
  defaultChipText,
  ensureBlocks,
  findNoteFragments,
  reprOf,
  resolveRefTarget,
} from "./notes";
import type { DbId } from "./orca";
import type { BlockDomContext, Rect } from "./selection";
import {
  domContextFromElement,
  isKnoteElement,
  noteIdFromElement,
  rectOfElement,
} from "./selection";

const { useEffect, useLayoutEffect, useRef, useState } = window.React;
const { proxy, useSnapshot } = window.Valtio;

export type NoteTarget = {
  ctx: BlockDomContext;
  noteID: string;
  anchor: Rect;
};

export type EditorResult =
  | { action: "save"; segs: EditSeg[] }
  | { action: "delete" }
  | { action: "cancel" };

type Point = { x: number; y: number };

type TooltipData = {
  ctx: BlockDomContext;
  noteID: string;
  args: NoteArgs;
  point: Point;
  anchor: Rect;
};

type PopupState = {
  session: number;
  mode: "create" | "edit";
  anchor: Rect;
  hostId: DbId;
  initialSegs: EditSeg[];
  canDelete: boolean;
};

type UiState = {
  tooltip: TooltipData | null;
  popup: PopupState | null;
};

const uiState: UiState = proxy({
  tooltip: null as TooltipData | null,
  popup: null as PopupState | null,
});

let rootEl: HTMLDivElement | null = null;
let reactRoot: { render: (node: any) => void; unmount: () => void } | null = null;
let unsubscribeState: (() => void) | null = null;
let pendingPopup: ((result: EditorResult) => void) | null = null;
let popupSession = 0;
let editNoteHandler: ((target: NoteTarget) => void) | null = null;
let hoveredSpan: HTMLElement | null = null;
let hideTimer: number | null = null;
let pointer: Point = { x: 0, y: 0 };
let dismissListenersBound = false;

const HIDE_DELAY = 320;
const POINTER_OFFSET = 12;

async function jumpToBlock(blockId: DbId, aside: boolean): Promise<void> {
  if (orca.state.blocks[blockId] == null) await ensureBlocks([blockId]);
  const repr = reprOf(orca.state.blocks[blockId]);
  if (repr?.type === "journal") {
    const args = { date: repr.date };
    if (aside) orca.nav.openInLastPanel("journal", args);
    else orca.nav.goTo("journal", args);
    return;
  }
  const args = { blockId };
  if (aside) orca.nav.openInLastPanel("block", args);
  else orca.nav.goTo("block", args);
}

function cancelHide(): void {
  if (hideTimer != null) {
    window.clearTimeout(hideTimer);
    hideTimer = null;
  }
}

function bindDismissListeners(): void {
  if (dismissListenersBound) return;
  dismissListenersBound = true;
  document.addEventListener("mouseleave", hideTooltip);
  document.addEventListener("scroll", hideTooltip, { capture: true, passive: true });
  window.addEventListener("resize", hideTooltip);
}

function unbindDismissListeners(): void {
  if (!dismissListenersBound) return;
  dismissListenersBound = false;
  document.removeEventListener("mouseleave", hideTooltip);
  document.removeEventListener("scroll", hideTooltip, true);
  window.removeEventListener("resize", hideTooltip);
}

function hideTooltip(): void {
  cancelHide();
  hoveredSpan = null;
  if (uiState.tooltip != null) uiState.tooltip = null;
  unbindDismissListeners();
}

function pointerInTooltip(): boolean {
  const tipEl = rootEl?.querySelector<HTMLElement>(".block-notes-tooltip");
  if (!tipEl) return false;
  const r = tipEl.getBoundingClientRect();
  return (
    pointer.x >= r.left - 8 &&
    pointer.x <= r.right + 8 &&
    pointer.y >= r.top - 8 &&
    pointer.y <= r.bottom + 8
  );
}

function scheduleHide(): void {
  if (uiState.tooltip == null || hideTimer != null) return;
  hideTimer = window.setTimeout(() => {
    hideTimer = null;
    if (uiState.popup) return;
    if (pointerInTooltip()) return;
    hideTooltip();
  }, HIDE_DELAY);
}

function ViewChip({ hostId, seg }: { hostId: DbId; seg: NoteRefSeg }) {
  const [text, setText] = useState(
    () => seg.a || defaultChipText(hostId, seg.v, undefined),
  );
  const targetId = resolveRefTarget(hostId, seg.v);

  useEffect(() => {
    if (seg.a) return undefined;
    if (targetId == null) return undefined;
    if (orca.state.blocks[targetId] != null) return undefined;
    let alive = true;
    void ensureBlocks([targetId]).then(() => {
      if (alive) setText(defaultChipText(hostId, seg.v, targetId));
    });
    return () => {
      alive = false;
    };
  }, [hostId, seg.v, seg.a, targetId]);

  const onClick = (e: any) => {
    e.preventDefault();
    e.stopPropagation();
    hideTooltip();
    if (targetId == null) {
      orca.notify("warn", t("Referenced block not found"));
      return;
    }
    void jumpToBlock(targetId, !!e.shiftKey);
  };

  return (
    <span
      className="block-notes-chip"
      onMouseDown={(e: any) => e.preventDefault()}
      onClick={onClick}
    >
      {text}
    </span>
  );
}

function NoteTooltip({
  tooltip,
  onEdit,
}: {
  tooltip: TooltipData;
  onEdit: (target: TooltipData) => void;
}) {
  const tipRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const el = tipRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const width = rect.width || 160;
    const height = rect.height || 40;
    const margin = 8;
    let left = tooltip.point.x - 30;
    if (left + width > window.innerWidth - margin) {
      left = window.innerWidth - margin - width;
    }
    if (left < margin) left = margin;
    let top = tooltip.point.y + POINTER_OFFSET + 4;
    if (top + height > window.innerHeight - margin) {
      top = tooltip.point.y - height - POINTER_OFFSET;
    }
    if (top < margin) top = margin;
    el.style.left = `${Math.round(left)}px`;
    el.style.top = `${Math.round(top)}px`;
    el.style.visibility = "visible";
  });

  const handleClick = (e: any) => {
    e.preventDefault();
    e.stopPropagation();
    onEdit(tooltip);
  };
  return (
    <div
      ref={tipRef}
      className="block-notes-tooltip"
      style={{ position: "fixed", left: 0, top: 0, visibility: "hidden" }}
      onMouseDown={(e: any) => e.preventDefault()}
      onClick={handleClick}
    >
      <div className="block-notes-tooltip-body">
        {tooltip.args.note.segs.map((seg, i) =>
          seg.t === "t" ? (
            <span key={i}>{seg.v}</span>
          ) : (
            <ViewChip key={i} hostId={tooltip.ctx.hostId} seg={seg} />
          ),
        )}
      </div>
      <div className="block-notes-tooltip-hint">{t("Click to edit")}</div>
    </div>
  );
}

function Layer() {
  const ui = useSnapshot(uiState) as UiState;

  useEffect(() => {
    if (!ui.popup) return undefined;
    const onMouseDown = (e: MouseEvent) => {
      const el = document.querySelector(".block-notes-popup");
      if (el && e.target instanceof Node && el.contains(e.target)) return;
      finishPopup({ action: "cancel" });
    };
    document.addEventListener("mousedown", onMouseDown, true);
    return () => document.removeEventListener("mousedown", onMouseDown, true);
  }, [ui.popup?.session]);

  const handleEdit = (target: TooltipData) => {
    const tipEl = rootEl?.querySelector<HTMLElement>(".block-notes-tooltip");
    const rect = tipEl?.getBoundingClientRect();
    const anchor: Rect = rect
      ? {
          left: rect.left,
          top: rect.top,
          right: rect.right,
          bottom: rect.bottom,
          width: rect.width,
          height: rect.height,
        }
      : target.anchor;
    hideTooltip();
    editNoteHandler?.({
      ctx: target.ctx,
      noteID: target.noteID,
      anchor,
    });
  };

  return (
    <>
      {ui.tooltip ? (
        <NoteTooltip
          key={`${ui.tooltip.ctx.hostId}:${ui.tooltip.noteID}`}
          tooltip={ui.tooltip as TooltipData}
          onEdit={handleEdit}
        />
      ) : null}
      {ui.popup ? (
        <NoteEditor
          key={ui.popup.session}
          mode={ui.popup.mode}
          hostId={ui.popup.hostId}
          initialSegs={ui.popup.initialSegs}
          canDelete={ui.popup.canDelete}
          anchor={ui.popup.anchor}
          onSave={(segs) => finishPopup({ action: "save", segs })}
          onDelete={() => finishPopup({ action: "delete" })}
          onCancel={() => finishPopup({ action: "cancel" })}
        />
      ) : null}
    </>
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
  anchor: Rect;
  hostId: DbId;
  initialSegs: EditSeg[];
  canDelete: boolean;
}): Promise<EditorResult> {
  finishPopup({ action: "cancel" });
  hideTooltip();
  popupSession += 1;
  return new Promise<EditorResult>((resolve) => {
    pendingPopup = resolve;
    uiState.popup = {
      session: popupSession,
      mode: opts.mode,
      anchor: opts.anchor,
      hostId: opts.hostId,
      initialSegs: opts.initialSegs,
      canDelete: opts.canDelete,
    };
  });
}

export function closeNoteEditor(): void {
  finishPopup({ action: "cancel" });
}

function showTooltipForSpan(span: HTMLElement, point: Point): void {
  if (hoveredSpan === span && uiState.tooltip != null) return;
  const noteID = noteIdFromElement(span);
  if (!noteID) {
    hideTooltip();
    return;
  }
  const ctx = domContextFromElement(span);
  if (!ctx) {
    hideTooltip();
    return;
  }
  const found = findNoteFragments(ctx.hostId, noteID);
  if (!found) {
    hideTooltip();
    return;
  }
  hoveredSpan = span;
  uiState.tooltip = {
    ctx,
    noteID,
    args: found.args,
    point,
    anchor: rectOfElement(span),
  };
  bindDismissListeners();
}

function handleMouseMove(e: MouseEvent): void {
  pointer = { x: e.clientX, y: e.clientY };
  if (uiState.popup) return;
  const target = e.target instanceof Element ? e.target : null;
  const span = target?.closest<HTMLElement>(".orca-inline.knote") ?? null;
  if (span && isKnoteElement(span)) {
    cancelHide();
    showTooltipForSpan(span, pointer);
    return;
  }
  if (uiState.tooltip != null) {
    if (pointerInTooltip()) {
      cancelHide();
      return;
    }
    scheduleHide();
  }
}

export function mountOverlay(handlers: {
  onEditNote: (target: NoteTarget) => void;
}): void {
  editNoteHandler = handlers.onEditNote;
  rootEl = document.createElement("div");
  rootEl.id = "block-notes-root";
  document.body.appendChild(rootEl);
  reactRoot = (window.ReactDOM as any).createRoot(rootEl);
  reactRoot!.render(<Layer />);

  document.addEventListener("mousemove", handleMouseMove, { passive: true });

  unsubscribeState = window.Valtio.subscribe(orca.state, () => {
    hideTooltip();
  });
}

export function unmountOverlay(): void {
  unsubscribeState?.();
  unsubscribeState = null;
  document.removeEventListener("mousemove", handleMouseMove);
  unbindDismissListeners();
  finishPopup({ action: "cancel" });
  if (reactRoot) {
    reactRoot.unmount();
    reactRoot = null;
  }
  rootEl?.remove();
  rootEl = null;
  hoveredSpan = null;
  cancelHide();
  editNoteHandler = null;
}
