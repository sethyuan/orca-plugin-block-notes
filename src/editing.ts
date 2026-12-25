import type { EditSeg } from "./notes";

export const CHIP_CLASS = "block-notes-chip";

export type Rect = {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
};

export function createChipEl(opts: {
  refId?: number;
  targetId?: number;
  display?: string;
  defaultText: string;
}): HTMLElement {
  const el = document.createElement("span");
  el.className = CHIP_CLASS;
  el.setAttribute("contenteditable", "false");
  el.dataset.default = opts.defaultText;
  if (opts.refId != null) el.dataset.refId = String(opts.refId);
  if (opts.targetId != null) el.dataset.targetId = String(opts.targetId);
  if (opts.display) {
    el.dataset.display = opts.display;
    el.textContent = opts.display;
  } else {
    el.textContent = opts.defaultText;
  }
  return el;
}

export function chipDisplayText(el: HTMLElement): string {
  return el.dataset.display || el.dataset.default || el.textContent || "";
}

export function applyChipDisplay(el: HTMLElement, value: string): void {
  const trimmed = value.trim();
  const fallback = el.dataset.default || el.textContent || "";
  if (!trimmed || trimmed === fallback) {
    delete el.dataset.display;
    el.textContent = fallback;
    return;
  }
  el.dataset.display = trimmed;
  el.textContent = trimmed;
}

export function refreshChipDefaults(
  editorEl: HTMLElement,
  defaultTextOf: (el: HTMLElement) => string,
): void {
  for (const el of Array.from(editorEl.querySelectorAll<HTMLElement>(`.${CHIP_CLASS}`))) {
    const text = defaultTextOf(el);
    if (!text) continue;
    el.dataset.default = text;
    if (!el.dataset.display) el.textContent = text;
  }
}

export function renderSegsInto(
  editorEl: HTMLElement,
  segs: EditSeg[],
  defaultTextOf: (seg: { refId?: number; targetId?: number }) => string,
): void {
  editorEl.textContent = "";
  for (const seg of segs) {
    if (seg.t === "t") {
      editorEl.appendChild(document.createTextNode(seg.v));
      continue;
    }
    editorEl.appendChild(
      createChipEl({
        refId: seg.refId,
        targetId: seg.targetId,
        display: seg.a,
        defaultText: defaultTextOf(seg),
      }),
    );
  }
}

export function serializeEditor(editorEl: HTMLElement): EditSeg[] {
  const segs: EditSeg[] = [];
  const pushText = (text: string) => {
    if (!text) return;
    const last = segs[segs.length - 1];
    if (last?.t === "t") last.v += text;
    else segs.push({ t: "t", v: text });
  };
  const walk = (node: Node) => {
    for (const child of Array.from(node.childNodes)) {
      if (child.nodeType === Node.TEXT_NODE) {
        pushText((child as Text).nodeValue ?? "");
        continue;
      }
      if (child.nodeType !== Node.ELEMENT_NODE) continue;
      const el = child as HTMLElement;
      if (el.classList.contains(CHIP_CLASS)) {
        const seg: EditSeg & { t: "r" } = { t: "r" };
        const refId = Number(el.dataset.refId);
        if (Number.isFinite(refId) && refId > 0) seg.refId = refId;
        const targetId = Number(el.dataset.targetId);
        if (Number.isFinite(targetId) && targetId > 0) seg.targetId = targetId;
        if (el.dataset.display) seg.a = el.dataset.display;
        if (seg.refId != null || seg.targetId != null) segs.push(seg);
        continue;
      }
      if (el.tagName === "BR") {
        pushText("\n");
        continue;
      }
      const isBlock = el.tagName === "DIV" || el.tagName === "P";
      if (isBlock && segs.length > 0) pushText("\n");
      walk(el);
    }
  };
  walk(editorEl);
  return segs;
}

export function normalizeEditSegs(segs: EditSeg[]): EditSeg[] {
  const out: EditSeg[] = [];
  for (const seg of segs) {
    if (seg.t === "t") {
      if (!seg.v) continue;
      const last = out[out.length - 1];
      if (last?.t === "t") last.v += seg.v;
      else out.push({ t: "t", v: seg.v });
    } else {
      out.push({ ...seg });
    }
  }
  while (out.length > 0 && out[0].t === "t") {
    const trimmed = (out[0] as { v: string }).v.replace(/^\s+/, "");
    if (trimmed) {
      (out[0] as { v: string }).v = trimmed;
      break;
    }
    out.shift();
  }
  while (out.length > 0 && out[out.length - 1].t === "t") {
    const last = out[out.length - 1] as { v: string };
    const trimmed = last.v.replace(/\s+$/, "");
    if (trimmed) {
      last.v = trimmed;
      break;
    }
    out.pop();
  }
  return out.filter((seg) => seg.t !== "t" || (seg as { v: string }).v.length > 0);
}

export function placeCaretAtEnd(el: HTMLElement): void {
  const range = document.createRange();
  range.selectNodeContents(el);
  range.collapse(false);
  const selection = window.getSelection();
  if (!selection) return;
  selection.removeAllRanges();
  selection.addRange(range);
}

export function insertTextAtCaret(text: string): boolean {
  const selection = window.getSelection();
  if (!selection || selection.rangeCount === 0) return false;
  const range = selection.getRangeAt(0);
  if (!range.collapsed) range.deleteContents();
  const node = document.createTextNode(text);
  range.insertNode(node);
  const after = document.createRange();
  after.setStartAfter(node);
  after.collapse(true);
  selection.removeAllRanges();
  selection.addRange(after);
  return true;
}

export function caretRect(fallback: Rect | null): Rect {
  const selection = window.getSelection();
  if (selection && selection.rangeCount > 0) {
    const range = selection.getRangeAt(0).cloneRange();
    range.collapse(true);
    const rect = range.getBoundingClientRect();
    if (rect.width > 0 || rect.height > 0) {
      return {
        left: rect.left,
        top: rect.top,
        right: rect.right,
        bottom: rect.bottom,
        width: rect.width,
        height: rect.height,
      };
    }
  }
  return fallback ?? { left: 8, top: 8, right: 8, bottom: 30, width: 0, height: 22 };
}
