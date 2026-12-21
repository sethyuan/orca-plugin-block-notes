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

export type LocatedRange = {
  rects: Rect[];
  start: number;
  end: number;
  text: string;
};

type TextSpan = { node: Text; start: number; end: number };

function fragmentText(fragment: ContentFragment | undefined): string {
  if (fragment == null) return "";
  const value = fragment.v;
  if (typeof value === "string") return value;
  if (typeof value === "number") return String(value);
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
  const block = orca.state.blocks[anchor.blockId];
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
  return { blockId: block.id, start, end, text };
}

function collectTextSpans(root: HTMLElement): { spans: TextSpan[]; text: string } {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const spans: TextSpan[] = [];
  let text = "";
  let node = walker.nextNode();
  while (node) {
    const value = node.nodeValue ?? "";
    if (value.length > 0) {
      spans.push({ node: node as Text, start: text.length, end: text.length + value.length });
      text += value;
    }
    node = walker.nextNode();
  }
  return { spans, text };
}

function ownContentEl(blockEl: HTMLElement): HTMLElement | null {
  const candidates = blockEl.querySelectorAll<HTMLElement>(".orca-repr-main-content");
  for (const el of candidates) {
    if (el.closest(".orca-block") === blockEl) return el;
  }
  return null;
}

function relocateRange(
  text: string,
  start: number,
  end: number,
  noteText: string,
): { start: number; end: number } | null {
  if (start >= 0 && end <= text.length && text.slice(start, end) === noteText) {
    return { start, end };
  }
  if (!noteText) return null;
  let best = -1;
  let bestDist = Infinity;
  let index = text.indexOf(noteText);
  while (index !== -1) {
    const dist = Math.abs(index - start);
    if (dist < bestDist) {
      best = index;
      bestDist = dist;
    }
    index = text.indexOf(noteText, index + 1);
  }
  if (best < 0) return null;
  return { start: best, end: best + noteText.length };
}

function buildRange(spans: TextSpan[], start: number, end: number): Range | null {
  let startNode: Text | null = null;
  let startOffset = 0;
  let endNode: Text | null = null;
  let endOffset = 0;
  for (const span of spans) {
    if (startNode == null && start >= span.start && start < span.end) {
      startNode = span.node;
      startOffset = start - span.start;
    }
    if (endNode == null && end > span.start && end <= span.end) {
      endNode = span.node;
      endOffset = end - span.start;
    }
    if (startNode && endNode) break;
  }
  if (!startNode || !endNode) return null;
  const range = document.createRange();
  try {
    range.setStart(startNode, startOffset);
    range.setEnd(endNode, endOffset);
  } catch {
    return null;
  }
  return range;
}

export function locateNoteInBlock(
  blockId: DbId,
  start: number,
  end: number,
  noteText: string,
): LocatedRange | null {
  const blockEls = Array.from(
    document.querySelectorAll<HTMLElement>(`.orca-block[data-id="${blockId}"]`),
  );
  if (blockEls.length === 0) return null;
  const rects: Rect[] = [];
  let resolved: { start: number; end: number; text: string } | null = null;
  for (const blockEl of blockEls) {
    const contentEl = ownContentEl(blockEl);
    if (!contentEl) continue;
    const { spans, text } = collectTextSpans(contentEl);
    if (spans.length === 0) continue;
    const located = relocateRange(text, start, end, noteText);
    if (!located) continue;
    const range = buildRange(spans, located.start, located.end);
    if (!range) continue;
    const clientRects = Array.from(range.getClientRects()).filter(
      (r) =>
        r.width > 0 &&
        r.height > 0 &&
        r.bottom >= -200 &&
        r.top <= window.innerHeight + 200,
    );
    for (const r of clientRects) {
      rects.push({
        left: r.left,
        top: r.top,
        right: r.right,
        bottom: r.bottom,
        width: r.width,
        height: r.height,
      });
    }
    if (!resolved) {
      resolved = {
        start: located.start,
        end: located.end,
        text: text.slice(located.start, located.end),
      };
    }
  }
  if (!resolved || rects.length === 0) return null;
  return { rects, ...resolved };
}

export function unionRect(rects: Rect[]): Rect | null {
  if (rects.length === 0) return null;
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const r of rects) {
    left = Math.min(left, r.left);
    top = Math.min(top, r.top);
    right = Math.max(right, r.right);
    bottom = Math.max(bottom, r.bottom);
  }
  return { left, top, right, bottom, width: right - left, height: bottom - top };
}

export function currentSelectionRect(): Rect | null {
  const selection = window.getSelection();
  if (!selection || selection.rangeCount === 0) return null;
  const r = selection.getRangeAt(0).getBoundingClientRect();
  if (r.width === 0 && r.height === 0) return null;
  return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
}
