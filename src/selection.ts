import { noteArgsOfFragment, resolveHostBlockId } from "./notes";
import type { Block, ContentFragment, CursorData, DbId } from "./orca";

export type NoteRange = {
  blockId: DbId;
  start: number;
  end: number;
  text: string;
};

export type Rect = {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
};

export type BlockDomContext = {
  hostId: DbId;
  cursorBlockId: DbId;
  mirror?: { blockId: string; mirrorId: string };
  rootBlockId: DbId;
  panelId: string;
};

const KNOTE_CLASS = "knote";

function fragmentText(fragment: ContentFragment | undefined): string {
  const value = fragment?.v;
  if (typeof value === "string" || typeof value === "number") {
    return String(value);
  }
  return "";
}

export function blockPlainText(block: Block): string {
  const content = block.content ?? [];
  if (content.length > 0) return content.map(fragmentText).join("");
  const text = block.text ?? "";
  return text.endsWith("\n") ? text.slice(0, -1) : text;
}

function flatOffset(block: Block, index: number, offset: number): number | null {
  const content = block.content ?? [];
  if (content.length === 0) return null;
  if (index < 0 || index > content.length) return null;
  let flat = 0;
  for (let i = 0; i < index; i++) flat += fragmentText(content[i]).length;
  const current = content[index];
  const length = current ? fragmentText(current).length : 0;
  return flat + Math.max(0, Math.min(offset, length));
}

export function resolveCursorRange(cursor: CursorData | null): NoteRange | null {
  const anchor = cursor?.anchor;
  const focus = cursor?.focus;
  if (!anchor || !focus || anchor.blockId !== focus.blockId) return null;
  const hostId = resolveHostBlockId(anchor.blockId);
  const block = orca.state.blocks[hostId];
  if (!block) return null;
  const forward =
    anchor.index < focus.index ||
    (anchor.index === focus.index && anchor.offset <= focus.offset);
  const from = forward ? anchor : focus;
  const to = forward ? focus : anchor;
  const start = flatOffset(block, from.index, from.offset);
  const end = flatOffset(block, to.index, to.offset);
  if (start == null || end == null || end <= start) return null;
  const plain = blockPlainText(block);
  if (end > plain.length) return null;
  const text = plain.slice(start, end);
  if (text.length === 0) return null;
  return { blockId: hostId, start, end, text };
}

export function selectedFragmentRange(
  cursor: CursorData | null,
): [number, number] | null {
  const anchor = cursor?.anchor;
  const focus = cursor?.focus;
  if (!anchor || !focus || anchor.blockId !== focus.blockId) return null;
  const content = orca.state.blocks[resolveHostBlockId(anchor.blockId)]?.content;
  if (!content?.length) return null;
  const forward =
    anchor.index < focus.index ||
    (anchor.index === focus.index && anchor.offset <= focus.offset);
  const start = forward ? anchor : focus;
  const end = forward ? focus : anchor;
  const startIndex =
    start.isInline && start.offset < fragmentText(content[start.index]).length
      ? start.index
      : start.isInline
        ? start.index + 1
        : start.index;
  const endIndex = end.isInline && end.offset > 0 ? end.index : end.index - 1;
  if (startIndex > endIndex) return null;
  return [Math.max(0, startIndex), Math.min(content.length - 1, endIndex)];
}

export function rectOfElement(el: Element): Rect {
  const r = el.getBoundingClientRect();
  return {
    left: r.left,
    top: r.top,
    right: r.right,
    bottom: r.bottom,
    width: r.width,
    height: r.height,
  };
}

export function currentSelectionRect(): Rect | null {
  const selection = window.getSelection();
  if (!selection || selection.rangeCount === 0) return null;
  const r = selection.getRangeAt(0).getBoundingClientRect();
  if (r.width === 0 && r.height === 0) return null;
  return {
    left: r.left,
    top: r.top,
    right: r.right,
    bottom: r.bottom,
    width: r.width,
    height: r.height,
  };
}

export function domContextFromElement(el: Element): BlockDomContext | null {
  const blockEl = el.closest<HTMLElement>(".orca-block");
  if (!blockEl) return null;
  const ownId = Number(blockEl.dataset.id);
  const mirroredId = Number(blockEl.dataset.mirrorId);
  const hasOwn = Number.isFinite(ownId) && ownId > 0;
  const hasMirror = Number.isFinite(mirroredId) && mirroredId > 0;
  const hostId = hasMirror ? mirroredId : ownId;
  if (!Number.isFinite(hostId) || hostId <= 0) return null;
  const rootEl = blockEl.closest<HTMLElement>(
    ":not(.orca-repr-children, .orca-nonroot)>.orca-block[data-id]",
  );
  const rootBlockId = Number(rootEl?.dataset.id);
  const panelId =
    blockEl.closest<HTMLElement>(".orca-panel")?.dataset.panelId ??
    orca.state.activePanel;
  return {
    hostId,
    cursorBlockId: hasOwn ? ownId : hostId,
    ...(hasMirror
      ? { mirror: { blockId: String(ownId), mirrorId: String(mirroredId) } }
      : {}),
    rootBlockId: Number.isFinite(rootBlockId) && rootBlockId > 0 ? rootBlockId : hostId,
    panelId,
  };
}

export function isKnoteElement(el: Element): boolean {
  return el.classList.contains("orca-inline") && el.classList.contains(KNOTE_CLASS);
}

export function fragmentIndexForInline(el: Element): number {
  const contentEl = el.closest<HTMLElement>(".orca-repr-main-content");
  if (!contentEl || el.parentElement !== contentEl) return -1;
  const children = Array.from(contentEl.children);
  if (children[0]?.classList.contains("orca-none-selectable")) children.shift();
  return children.indexOf(el);
}

export function noteIdFromElement(el: Element): string | null {
  const blockEl = el.closest<HTMLElement>(".orca-block");
  if (!blockEl) return null;
  const mirrorId = Number(blockEl.dataset.mirrorId);
  const ownId = Number(blockEl.dataset.id);
  const hostId = Number.isFinite(mirrorId) && mirrorId > 0 ? mirrorId : ownId;
  if (!Number.isFinite(hostId) || hostId <= 0) return null;
  const index = fragmentIndexForInline(el);
  if (index < 0) return null;
  const fragment = orca.state.blocks[hostId]?.content?.[index];
  const args = noteArgsOfFragment(fragment);
  return args?.note.id ?? null;
}
