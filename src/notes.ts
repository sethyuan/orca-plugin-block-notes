import type { Block, DbId } from "./orca";

export type BlockNote = {
  id: string;
  text: string;
  start: number;
  end: number;
  note: string;
  createdAt: number;
  updatedAt: number;
};

export const NOTES_PROPERTY = "notes";
const PROP_TYPE_JSON = 0;

function isBlockNote(value: any): value is BlockNote {
  return (
    value != null &&
    typeof value.id === "string" &&
    typeof value.text === "string" &&
    typeof value.start === "number" &&
    typeof value.end === "number" &&
    typeof value.note === "string" &&
    value.end > value.start
  );
}

export function readNotes(blockId: DbId): BlockNote[] {
  const block = orca.state.blocks[blockId];
  const prop = block?.properties?.find((p) => p.name === NOTES_PROPERTY);
  const value = prop?.value;
  if (!Array.isArray(value)) return [];
  return value.filter(isBlockNote).map((n) => ({ ...n }));
}

export function readAllNoteBlocks(): Map<DbId, BlockNote[]> {
  const result = new Map<DbId, BlockNote[]>();
  const blocks = orca.state.blocks ?? {};
  for (const key of Object.keys(blocks)) {
    const block = blocks[key as unknown as DbId] as Block | undefined;
    if (!block?.properties?.some((p) => p.name === NOTES_PROPERTY)) continue;
    const notes = readNotes(block.id);
    if (notes.length > 0) result.set(block.id, notes);
  }
  return result;
}

export function newNoteId(): string {
  return `note_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export async function saveNotes(blockId: DbId, notes: BlockNote[] | null): Promise<void> {
  if (!notes || notes.length === 0) {
    await orca.commands.invokeEditorCommand(
      "core.editor.deleteProperties",
      null,
      [blockId],
      [NOTES_PROPERTY],
    );
    return;
  }
  await orca.commands.invokeEditorCommand("core.editor.setProperties", null, [
    {
      blockId,
      properties: [{ name: NOTES_PROPERTY, type: PROP_TYPE_JSON, value: notes }],
    },
  ]);
}
