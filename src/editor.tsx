import type { Rect } from "./editing";
import {
  applyChipDisplay,
  caretRect,
  CHIP_CLASS,
  chipDisplayText,
  createChipEl,
  insertTextAtCaret,
  placeCaretAtEnd,
  refreshChipDefaults,
  renderSegsInto,
  serializeEditor,
} from "./editing";
import { t } from "./libs/l10n";
import type { EditSeg, PastedTarget, ReferenceCandidate } from "./notes";
import {
  defaultChipText,
  ensureBlocks,
  resolvePastedTargets,
  resolveRefTarget,
  searchReferenceCandidates,
} from "./notes";
import type { DbId } from "./orca";

const { useEffect, useRef, useState } = window.React;

export type NoteEditorProps = {
  mode: "create" | "edit";
  hostId: DbId;
  initialSegs: EditSeg[];
  canDelete: boolean;
  anchor: Rect;
  onSave: (segs: EditSeg[]) => void;
  onDelete: () => void;
  onCancel: () => void;
};

type MentionState = {
  query: string;
  items: ReferenceCandidate[];
  index: number;
  rect: Rect;
};

type ChipEditState = {
  chip: HTMLElement;
  rect: Rect;
};

const POPUP_WIDTH = 380;
const MENTION_WIDTH = 260;
const CHIP_EDIT_WIDTH = 230;
const HIDE_DELAY = 150;

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), Math.max(min, max));
}

function popupStyle(anchor: Rect, mode: "create" | "edit"): Record<string, any> {
  const margin = 8;
  const estimatedHeight = 230;
  const left = clamp(anchor.left, margin, window.innerWidth - POPUP_WIDTH - margin);
  if (mode === "edit") {
    const top = clamp(anchor.top, margin, window.innerHeight - estimatedHeight - margin);
    return { left, top, width: POPUP_WIDTH };
  }
  const below = anchor.bottom + 10;
  const top =
    below + estimatedHeight <= window.innerHeight - margin
      ? below
      : Math.max(margin, anchor.top - estimatedHeight - 10);
  return { left, top, width: POPUP_WIDTH };
}

function floatingStyle(rect: Rect, width: number): Record<string, any> {
  const margin = 8;
  const left = clamp(rect.left, margin, window.innerWidth - width - margin);
  const below = rect.bottom + 6;
  const top =
    below + 48 <= window.innerHeight - margin
      ? below
      : Math.max(margin, rect.top - 44);
  return { left, top };
}

async function readClipboardOrcaData(native: ClipboardEvent | undefined): Promise<any | null> {
  const data = native?.clipboardData;
  if (data) {
    for (const type of Array.from(data.types ?? [])) {
      if (!type.startsWith("web orca/") || type.endsWith("-format") || type.endsWith("-tag")) {
        continue;
      }
      try {
        const text = data.getData(type);
        if (text) return JSON.parse(text);
      } catch {
        // Ignore malformed clipboard payloads.
      }
    }
  }
  try {
    const items = await navigator.clipboard.read();
    for (const item of items) {
      const type = item.types.find(
        (x) => x.startsWith("web orca/") && !x.endsWith("-format") && !x.endsWith("-tag"),
      );
      if (!type) continue;
      const blob = await item.getType(type);
      const text = await blob.text();
      if (!text) continue;
      try {
        return JSON.parse(text);
      } catch {
        // Ignore malformed clipboard payloads.
      }
    }
  } catch {
    // Clipboard read unavailable or denied.
  }
  return null;
}

function defaultTextResolver(hostId: DbId) {
  return (seg: { refId?: number; targetId?: number }) =>
    defaultChipText(hostId, seg.refId, seg.targetId);
}

function ChipEditBox({
  chip,
  rect,
  onMouseEnter,
  onMouseLeave,
  onClose,
}: {
  chip: HTMLElement;
  rect: Rect;
  onMouseEnter: () => void;
  onMouseLeave: () => void;
  onClose: (apply: boolean, value?: string) => void;
}) {
  const initialRef = useRef<string>(chipDisplayText(chip));
  const [value, setValue] = useState(initialRef.current);
  const valueRef = useRef(value);
  valueRef.current = value;
  const finishedRef = useRef(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const finish = (apply: boolean, next?: string) => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    onClose(apply, next);
  };

  return (
    <div
      className="block-notes-chip-edit"
      style={floatingStyle(rect, CHIP_EDIT_WIDTH)}
      onMouseDown={(e) => e.stopPropagation()}
      onMouseEnter={onMouseEnter}
      onMouseMove={onMouseEnter}
      onMouseLeave={onMouseLeave}
    >
      <i className="ti ti-forms block-notes-chip-edit-icon" />
      <input
        ref={inputRef}
        className="block-notes-chip-edit-input"
        value={value}
        placeholder={t("Reference text")}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.nativeEvent.isComposing || e.keyCode === 229) return;
          if (e.key === "Enter") {
            e.preventDefault();
            finish(true, valueRef.current);
          } else if (e.key === "Escape") {
            e.preventDefault();
            finish(false);
          }
        }}
        onBlur={() => {
          finish(valueRef.current !== initialRef.current, valueRef.current);
        }}
      />
    </div>
  );
}

export function NoteEditor(props: NoteEditorProps) {
  const { mode, hostId, initialSegs, canDelete, anchor, onSave, onDelete, onCancel } = props;
  const editorRef = useRef<HTMLDivElement>(null);
  const [mention, setMentionState] = useState<MentionState | null>(null);
  const mentionRef = useRef<MentionState | null>(null);
  const [chipEdit, setChipEditState] = useState<ChipEditState | null>(null);
  const chipEditRef = useRef<ChipEditState | null>(null);
  const seqRef = useRef(0);
  const searchTimerRef = useRef<number | null>(null);
  const chipOpenTimerRef = useRef<number | null>(null);
  const chipCloseTimerRef = useRef<number | null>(null);

  const setMention = (next: MentionState | null) => {
    mentionRef.current = next;
    setMentionState(next);
  };

  const closeMention = () => {
    seqRef.current += 1;
    if (searchTimerRef.current != null) {
      window.clearTimeout(searchTimerRef.current);
      searchTimerRef.current = null;
    }
    if (mentionRef.current != null) setMention(null);
  };

  const setChipEdit = (next: ChipEditState | null) => {
    chipEditRef.current = next;
    setChipEditState(next);
  };

  const clearChipTimers = () => {
    if (chipOpenTimerRef.current != null) {
      window.clearTimeout(chipOpenTimerRef.current);
      chipOpenTimerRef.current = null;
    }
    if (chipCloseTimerRef.current != null) {
      window.clearTimeout(chipCloseTimerRef.current);
      chipCloseTimerRef.current = null;
    }
  };

  const closeChipEdit = (delay: number) => {
    if (chipCloseTimerRef.current != null) {
      window.clearTimeout(chipCloseTimerRef.current);
      chipCloseTimerRef.current = null;
    }
    chipCloseTimerRef.current = window.setTimeout(() => {
      chipCloseTimerRef.current = null;
      const box = document.querySelector<HTMLElement>(".block-notes-chip-edit");
      if (box && box.contains(document.activeElement)) return;
      setChipEdit(null);
    }, delay);
  };

  const cancelChipEditClose = () => {
    if (chipCloseTimerRef.current != null) {
      window.clearTimeout(chipCloseTimerRef.current);
      chipCloseTimerRef.current = null;
    }
  };

  useEffect(() => {
    const el = editorRef.current;
    if (!el) return undefined;
    const resolveDefault = defaultTextResolver(hostId);
    renderSegsInto(el, initialSegs, resolveDefault);
    const missing: DbId[] = [];
    for (const seg of initialSegs) {
      if (seg.t !== "r") continue;
      const target =
        seg.targetId ?? (seg.refId != null ? resolveRefTarget(hostId, seg.refId) : undefined);
      if (target != null && orca.state.blocks[target] == null) missing.push(target);
    }
    let alive = true;
    if (missing.length > 0) {
      void ensureBlocks(missing).then(() => {
        if (!alive) return;
        refreshChipDefaults(el, (chip) => {
          const refId = Number(chip.dataset.refId);
          const targetId = Number(chip.dataset.targetId);
          return defaultChipText(
            hostId,
            Number.isFinite(refId) && refId > 0 ? refId : undefined,
            Number.isFinite(targetId) && targetId > 0 ? targetId : undefined,
          );
        });
      });
    }
    el.focus({ preventScroll: true });
    placeCaretAtEnd(el);
    return () => {
      alive = false;
      clearChipTimers();
      if (searchTimerRef.current != null) {
        window.clearTimeout(searchTimerRef.current);
        searchTimerRef.current = null;
      }
    };
  }, []);

  const syncMention = () => {
    const el = editorRef.current;
    const selection = window.getSelection();
    if (!el || !selection || selection.rangeCount === 0) {
      closeMention();
      return;
    }
    const range = selection.getRangeAt(0);
    if (!range.collapsed || !el.contains(range.startContainer)) {
      closeMention();
      return;
    }
    const node = range.startContainer;
    if (node.nodeType !== Node.TEXT_NODE) {
      closeMention();
      return;
    }
    const value = (node as Text).nodeValue ?? "";
    const offset = range.startOffset;
    const before = value.slice(0, offset);
    const at = before.lastIndexOf("@");
    if (at < 0) {
      closeMention();
      return;
    }
    const prev = at > 0 ? before[at - 1] : "";
    if (prev && !/\s/.test(prev)) {
      closeMention();
      return;
    }
    const query = before.slice(at + 1);
    if (query.includes("\n") || query.length > 80) {
      closeMention();
      return;
    }
    const rect = caretRect(el.getBoundingClientRect());
    const current = mentionRef.current;
    if (current && current.query === query) {
      if (Math.abs(current.rect.left - rect.left) > 1 || Math.abs(current.rect.top - rect.top) > 1) {
        setMention({ ...current, rect });
      }
      return;
    }
    seqRef.current += 1;
    const seq = seqRef.current;
    if (searchTimerRef.current != null) window.clearTimeout(searchTimerRef.current);
    searchTimerRef.current = null;
    setMention({ query, items: [], index: 0, rect });
    if (!query.trim()) return;
    searchTimerRef.current = window.setTimeout(async () => {
      searchTimerRef.current = null;
      const items = await searchReferenceCandidates(query, hostId);
      if (seq !== seqRef.current) return;
      const latest = mentionRef.current;
      setMention({
        query,
        items,
        index: 0,
        rect: latest?.rect ?? rect,
      });
    }, 120);
  };

  const insertMention = (item: ReferenceCandidate) => {
    const el = editorRef.current;
    const selection = window.getSelection();
    if (!el || !selection || selection.rangeCount === 0) {
      closeMention();
      return;
    }
    const range = selection.getRangeAt(0);
    if (!range.collapsed || !el.contains(range.startContainer)) {
      closeMention();
      return;
    }
    const node = range.startContainer;
    if (node.nodeType !== Node.TEXT_NODE) {
      closeMention();
      return;
    }
    const textNode = node as Text;
    const value = textNode.nodeValue ?? "";
    const offset = range.startOffset;
    const before = value.slice(0, offset);
    const at = before.lastIndexOf("@");
    if (at < 0) {
      closeMention();
      return;
    }
    const tokenRange = document.createRange();
    tokenRange.setStart(textNode, at);
    tokenRange.setEnd(textNode, offset);
    tokenRange.deleteContents();
    const chip = createChipEl({
      targetId: item.blockId,
      defaultText: item.defaultText,
    });
    tokenRange.insertNode(chip);
    const after = document.createRange();
    after.setStartAfter(chip);
    after.collapse(true);
    selection.removeAllRanges();
    selection.addRange(after);
    closeMention();
    el.focus({ preventScroll: true });
  };

  const insertPastedTargets = (targets: PastedTarget[]) => {
    const el = editorRef.current;
    const selection = window.getSelection();
    if (!el || !selection || selection.rangeCount === 0 || !el.contains(selection.anchorNode)) {
      return;
    }
    const range = selection.getRangeAt(0);
    range.deleteContents();
    const fragment = document.createDocumentFragment();
    for (let i = 0; i < targets.length; i++) {
      if (i > 0) fragment.appendChild(document.createTextNode(" "));
      const target = targets[i];
      fragment.appendChild(
        createChipEl({
          targetId: target.targetId,
          defaultText: target.defaultText,
          display: target.alias,
        }),
      );
    }
    const last = fragment.lastChild;
    range.insertNode(fragment);
    if (last) {
      const after = document.createRange();
      after.setStartAfter(last);
      after.collapse(true);
      selection.removeAllRanges();
      selection.addRange(after);
    }
    el.focus({ preventScroll: true });
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    const native = e.nativeEvent as ClipboardEvent;
    void (async () => {
      const data = await readClipboardOrcaData(native);
      if (data != null) {
        if (
          typeof data.repoId === "string" &&
          typeof orca.state.repo === "string" &&
          data.repoId !== orca.state.repo
        ) {
          orca.notify("warn", t("Cannot reference blocks from another repository"));
          return;
        }
        const targets = await resolvePastedTargets(data);
        if (targets.length > 0) {
          insertPastedTargets(targets);
          closeMention();
          return;
        }
      }
      let text = "";
      try {
        text = native.clipboardData?.getData("text/plain") ?? "";
      } catch {
        text = "";
      }
      if (!text) {
        try {
          text = await navigator.clipboard.readText();
        } catch {
          text = "";
        }
      }
      if (text) {
        const el = editorRef.current;
        if (el && document.activeElement && el.contains(document.activeElement)) {
          if (!document.execCommand("insertText", false, text)) {
            insertTextAtCaret(text);
          }
        } else {
          insertTextAtCaret(text);
        }
        syncMention();
      }
    })();
  };

  const handleEditorKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    const m = mentionRef.current;
    if (m) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        if (m.items.length === 0) return;
        const delta = e.key === "ArrowDown" ? 1 : -1;
        const index = (m.index + delta + m.items.length) % m.items.length;
        setMention({ ...m, index });
        return;
      }
      if (e.key === "Enter" || e.key === "Tab") {
        e.preventDefault();
        if (m.items.length > 0) {
          insertMention(m.items[Math.min(m.index, m.items.length - 1)]);
        } else {
          closeMention();
        }
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        closeMention();
        return;
      }
    }
    if (e.key === "Escape") {
      e.preventDefault();
      onCancel();
      return;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      if (e.shiftKey) {
        if (!document.execCommand("insertLineBreak")) {
          insertTextAtCaret("\n");
        }
        closeMention();
        return;
      }
      const el = editorRef.current;
      if (el) onSave(serializeEditor(el));
      return;
    }
  };

  const handleEditorMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target as Element | null;
    const chip = target?.closest?.(`.${CHIP_CLASS}`) as HTMLElement | null;
    const el = editorRef.current;
    if (!chip || !el || !el.contains(chip)) {
      if (chipEditRef.current) closeChipEdit(HIDE_DELAY);
      return;
    }
    if (chipEditRef.current?.chip === chip) {
      cancelChipEditClose();
      return;
    }
    cancelChipEditClose();
    if (chipOpenTimerRef.current != null) return;
    chipOpenTimerRef.current = window.setTimeout(() => {
      chipOpenTimerRef.current = null;
      if (!chip.isConnected) return;
      setChipEdit({ chip, rect: chip.getBoundingClientRect() });
    }, 220);
  };

  const finishChipEdit = (apply: boolean, value?: string) => {
    const current = chipEditRef.current;
    if (current) {
      if (apply && value != null && value.trim() !== chipDisplayText(current.chip)) {
        applyChipDisplay(current.chip, value);
      }
      setChipEdit(null);
      const el = editorRef.current;
      el?.focus({ preventScroll: true });
    }
  };

  return (
    <div
      className="block-notes-popup"
      style={popupStyle(anchor, mode)}
      onMouseDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        const el = editorRef.current;
        if (el && e.target instanceof Node && el.contains(e.target)) {
          handleEditorKeyDown(e);
        } else if (e.key === "Escape") {
          e.preventDefault();
          onCancel();
        }
      }}
    >
      <div
        ref={editorRef}
        className="block-notes-editor"
        contentEditable
        suppressContentEditableWarning
        spellCheck={false}
        data-placeholder={t("Write a note...")}
        onInput={syncMention}
        onPaste={handlePaste}
        onMouseMove={handleEditorMouseMove}
        onMouseDown={(e) => e.stopPropagation()}
      />
      {mention ? (
        <div
          className="block-notes-mention"
          style={floatingStyle(mention.rect, MENTION_WIDTH)}
        >
          {mention.items.length === 0 ? (
            <div className="block-notes-mention-empty">
              {mention.query.trim()
                ? t("No matching blocks")
                : t("Type to search blocks")}
            </div>
          ) : (
            mention.items.map((item: ReferenceCandidate, i: number) => (
              <div
                key={`${item.blockId}-${i}`}
                className={`block-notes-mention-item${
                  i === mention.index ? " block-notes-mention-item-active" : ""
                }`}
                onMouseDown={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  insertMention(item);
                }}
                onMouseEnter={() => {
                  const latest = mentionRef.current;
                  if (latest && latest.index !== i) {
                    setMention({ ...latest, index: i });
                  }
                }}
              >
                <i className={`ti ${item.icon || "ti-file"}`} />
                <span className="block-notes-mention-label">{item.label}</span>
              </div>
            ))
          )}
        </div>
      ) : null}
      {chipEdit ? (
        <ChipEditBox
          key={`${chipEdit.chip.dataset.refId ?? ""}:${chipEdit.chip.dataset.targetId ?? ""}:${chipEdit.rect.left}`}
          chip={chipEdit.chip}
          rect={chipEdit.rect}
          onMouseEnter={cancelChipEditClose}
          onMouseLeave={() => closeChipEdit(HIDE_DELAY)}
          onClose={finishChipEdit}
        />
      ) : null}
      <div className="block-notes-hint">
        {t(
          "Enter to save · Shift+Enter for a new line · Esc to cancel · @ or paste a block to reference",
        )}
      </div>
      <div className="block-notes-popup-actions">
        {canDelete ? (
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
          onClick={() => {
            const el = editorRef.current;
            if (el) onSave(serializeEditor(el));
          }}
        >
          {t("Save")}
        </button>
      </div>
    </div>
  );
}
