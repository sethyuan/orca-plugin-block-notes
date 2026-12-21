import { setupL10N, t } from "./libs/l10n";
import zhCN from "./translations/zhCN";
import css from "./styles.css?raw";
import type { DbId, EditorArg } from "./orca";
import { newNoteId, readNotes, saveNotes } from "./notes";
import type { BlockNote } from "./notes";
import { currentSelectionRect, locateNoteInBlock, resolveCursorRange, unionRect } from "./selection";
import type { NoteRange, Rect } from "./selection";
import { mountOverlay, openNoteEditor, refreshOverlay, unmountOverlay } from "./overlay";
import type { NoteTarget } from "./overlay";

let pluginName = "";

function findAnchorRect(range: NoteRange): Rect | null {
  const located = locateNoteInBlock(range.blockId, range.start, range.end, range.text);
  return located ? unionRect(located.rects) : null;
}

function centerRect(): Rect {
  const width = 240;
  const height = 24;
  const left = Math.max(8, (window.innerWidth - width) / 2);
  const top = Math.max(8, (window.innerHeight - height) / 2);
  return { left, top, right: left + width, bottom: top + height, width, height };
}

async function persistNotes(blockId: DbId, notes: BlockNote[]): Promise<void> {
  try {
    await saveNotes(blockId, notes);
    refreshOverlay();
  } catch (err) {
    orca.notify("error", t("Failed to save note: ${error}", { error: String(err) }));
  }
}

function addNoteCommand([, , cursor]: EditorArg) {
  const range = resolveCursorRange(cursor);
  if (!range) {
    orca.notify("warn", t("Select some text inside a single block first"));
    return null;
  }
  const anchor = findAnchorRect(range) ?? currentSelectionRect() ?? centerRect();
  void openNoteEditor({
    mode: "create",
    quote: range.text,
    initialContent: "",
    anchor,
  }).then((result) => {
    if (result.action !== "save") return;
    const content = result.content.trim();
    if (!content) return;
    const now = Date.now();
    const note: BlockNote = {
      id: newNoteId(),
      text: range.text,
      start: range.start,
      end: range.end,
      note: content,
      createdAt: now,
      updatedAt: now,
    };
    return persistNotes(range.blockId, [...readNotes(range.blockId), note]);
  });
  return null;
}

async function editExistingNote(target: NoteTarget): Promise<void> {
  const result = await openNoteEditor({
    mode: "edit",
    quote: target.text,
    initialContent: target.note,
    anchor: target.anchor,
  });
  if (result.action === "cancel") return;
  const notes = readNotes(target.blockId);
  const index = notes.findIndex((n) => n.id === target.noteId);
  if (index < 0) return;
  const content = result.action === "save" ? result.content.trim() : "";
  if (content === "" || content === notes[index].note) {
    if (result.action === "save" && content === notes[index].note) return;
    const next = notes.filter((_, i) => i !== index);
    await persistNotes(target.blockId, next);
    return;
  }
  const next = notes.map((n, i) =>
    i === index
      ? {
          ...n,
          note: content,
          updatedAt: Date.now(),
          start: target.start,
          end: target.end,
          text: target.text,
        }
      : n,
  );
  await persistNotes(target.blockId, next);
}

export async function load(_name: string) {
  pluginName = _name;

  setupL10N(orca.state.locale, { "zh-CN": zhCN });

  orca.themes.injectCSS(css, `${pluginName}-style`);
  orca.commands.registerEditorCommand(
    `${pluginName}.addNote`,
    addNoteCommand,
    () => {},
    { label: t("Add note"), hasArgs: true },
  );
  orca.toolbar.registerToolbarButton(`${pluginName}.noteButton`, {
    icon: "ti ti-note",
    tooltip: t("Add note"),
    command: `${pluginName}.addNote`,
  });
  mountOverlay((target) => {
    void editExistingNote(target);
  });

  console.log(`${pluginName} loaded.`);
}

export async function unload() {
  unmountOverlay();
  orca.toolbar.unregisterToolbarButton(`${pluginName}.noteButton`);
  orca.commands.unregisterEditorCommand(`${pluginName}.addNote`);
  orca.themes.removeCSS(`${pluginName}-style`);
  console.log(`${pluginName} unloaded.`);
}
