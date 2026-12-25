import { normalizeEditSegs } from "./editing";
import { setupL10N, t } from "./libs/l10n";
import type { EditSeg } from "./notes";
import {
  buildNoteArgs,
  deleteNoteFormat,
  editSegsEqualNoteSegs,
  findNoteFragments,
  KNOTE_FORMAT,
  materializeSegs,
  newNoteId,
  noteArgsOfFragment,
  resolveHostBlockId,
  writeNoteFormat,
} from "./notes";
import type { EditorArg } from "./orca";
import type { NoteTarget } from "./overlay";
import { mountOverlay, openNoteEditor, unmountOverlay } from "./overlay";
import type { Rect } from "./selection";
import {
  currentSelectionRect,
  resolveCursorRange,
  selectedFragmentRange,
} from "./selection";
import css from "./styles.css?raw";
import zhCN from "./translations/zhCN";

let pluginName = "";

function centerRect(): Rect {
  const width = 240;
  const height = 24;
  const left = Math.max(8, (window.innerWidth - width) / 2);
  const top = Math.max(8, (window.innerHeight - height) / 2);
  return { left, top, right: left + width, bottom: top + height, width, height };
}

function selectionOverlapsNote(cursor: EditorArg[2]): boolean {
  const range = selectedFragmentRange(cursor);
  const blockId = cursor?.anchor?.blockId;
  if (!range || blockId == null) return false;
  const content = orca.state.blocks[resolveHostBlockId(blockId)]?.content;
  if (!content) return false;
  for (let i = range[0]; i <= range[1]; i++) {
    if (noteArgsOfFragment(content[i])) return true;
  }
  return false;
}

function notifyError(err: unknown): void {
  orca.notify("error", t("Failed to save note: ${error}", { error: String(err) }));
}

function addNoteCommand([, , cursor]: EditorArg) {
  const range = resolveCursorRange(cursor);
  if (!range) {
    orca.notify("warn", t("Select some text inside a single block first"));
    return null;
  }
  if (selectionOverlapsNote(cursor)) {
    orca.notify("warn", t("Selected text already has a note"));
    return null;
  }
  const hostId = range.blockId;
  const anchor = currentSelectionRect() ?? centerRect();
  void openNoteEditor({
    mode: "create",
    anchor,
    hostId,
    initialSegs: [],
    canDelete: false,
  }).then(async (result) => {
    if (result.action !== "save") return;
    const segs = normalizeEditSegs(result.segs);
    if (segs.length === 0) return;
    try {
      await orca.commands.invokeGroup(async () => {
        const { segs: noteSegs, targets } = await materializeSegs(hostId, segs);
        const args = buildNoteArgs(hostId, newNoteId(hostId), noteSegs, targets);
        await orca.commands.invokeEditorCommand(
          "core.editor.formatSelectedText",
          cursor,
          KNOTE_FORMAT,
          args,
        );
      });
    } catch (err) {
      notifyError(err);
    }
  });
  return null;
}

async function editNote(target: NoteTarget): Promise<void> {
  const { ctx, noteID } = target;
  const found = findNoteFragments(ctx.hostId, noteID);
  if (!found) return;
  const initialSegs: EditSeg[] = found.args.note.segs.map((seg) =>
    seg.t === "t"
      ? { t: "t", v: seg.v }
      : { t: "r", refId: seg.v, ...(seg.a ? { a: seg.a } : {}) },
  );
  const result = await openNoteEditor({
    mode: "edit",
    anchor: target.anchor,
    hostId: ctx.hostId,
    initialSegs,
    canDelete: true,
  });
  if (result.action === "cancel") return;
  try {
    const fresh = findNoteFragments(ctx.hostId, noteID);
    if (!fresh) return;
    if (result.action === "delete") {
      await deleteNoteFormat(ctx.hostId, noteID);
      return;
    }
    const segs = normalizeEditSegs(result.segs);
    if (segs.length === 0) {
      await deleteNoteFormat(ctx.hostId, noteID);
      return;
    }
    if (editSegsEqualNoteSegs(segs, fresh.args.note.segs)) return;
    await orca.commands.invokeGroup(async () => {
      const { segs: noteSegs, targets } = await materializeSegs(ctx.hostId, segs);
      const args = buildNoteArgs(ctx.hostId, noteID, noteSegs, targets);
      await writeNoteFormat(ctx, fresh.first, fresh.last, args);
    });
  } catch (err) {
    notifyError(err);
  }
}

export async function load(_name: string) {
  pluginName = _name;

  setupL10N(orca.state.locale, { "zh-CN": zhCN });

  orca.themes.injectCSS(css, `${pluginName}-style`);
  orca.commands.registerEditorCommand(
    `${pluginName}.addNote`,
    addNoteCommand,
    () => {},
    { label: t("Add note") },
  );
  orca.toolbar.registerToolbarButton(`${pluginName}.noteButton`, {
    icon: "ti ti-note",
    tooltip: t("Add note"),
    command: `${pluginName}.addNote`,
  });
  mountOverlay({
    onEditNote: (target) => {
      void editNote(target);
    },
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
