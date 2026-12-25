import ShortUniqueId from "short-unique-id";
import { t } from "./libs/l10n";
import type {
  Block,
  BlockRef,
  ContentFragment,
  CursorData,
  DbId,
} from "./orca";
import type { BlockDomContext } from "./selection";

export const KNOTE_FORMAT = "knote";
const REF_TYPE_INLINE = 1;
const NOTE_ID_LENGTH = 3;
const noteIdGenerator = new ShortUniqueId({ length: NOTE_ID_LENGTH });
const TRAILING_TAGS_RE =
  / (?:#(?:[^,#]|(?<! )#)+(?:,(?!\s)[^,]*)*(?:,\s*)?)+$/;

export type NoteTextSeg = { t: "t"; v: string };
export type NoteRefSeg = { t: "r"; v: number; a?: string };
export type NoteSeg = NoteTextSeg | NoteRefSeg;

export type EditTextSeg = { t: "t"; v: string };
export type EditRefSeg = {
  t: "r";
  refId?: number;
  targetId?: number;
  a?: string;
};
export type EditSeg = EditTextSeg | EditRefSeg;

export type NoteData = {
  id: string;
  segs: NoteSeg[];
};

export type NoteTextMap = Record<string, string>;

export type NoteArgs = {
  note: NoteData;
  refs: number[];
  text: NoteTextMap;
};

export type NoteFragmentRange = {
  first: number;
  last: number;
  args: NoteArgs;
};

function removeTrailingTags(text: string): string {
  return text.replace(TRAILING_TAGS_RE, "");
}

export function newNoteId(blockId?: DbId): string {
  for (let i = 0; i < 20; i++) {
    const id = noteIdGenerator.rnd();
    if (blockId == null || findNoteFragments(blockId, id) == null) return id;
  }
  return noteIdGenerator.rnd(6);
}

export function refsOfSegs(segs: NoteSeg[]): number[] {
  const ids = new Set<number>();
  for (const seg of segs) {
    if (seg.t === "r") ids.add(seg.v);
  }
  return Array.from(ids);
}

function normalizeSegs(raw: any): NoteSeg[] {
  if (!Array.isArray(raw)) return [];
  const segs: NoteSeg[] = [];
  for (const item of raw) {
    if (item == null || typeof item !== "object") continue;
    if (item.t === "t" && typeof item.v === "string") {
      if (item.v) segs.push({ t: "t", v: item.v });
    } else if (
      item.t === "r" &&
      typeof item.v === "number" &&
      Number.isFinite(item.v) &&
      item.v > 0
    ) {
      const seg: NoteRefSeg = { t: "r", v: item.v };
      if (typeof item.a === "string" && item.a) seg.a = item.a;
      segs.push(seg);
    }
  }
  return segs;
}

export function noteTextKey(noteID: string): string {
  return `knote-${noteID}`;
}

export function normalizeNoteText(raw: any): NoteTextMap {
  const text: NoteTextMap = {};
  if (raw == null || typeof raw !== "object" || Array.isArray(raw)) return text;
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value === "string") text[key] = value;
  }
  return text;
}

export function normalizeNoteArgs(fa: any): NoteArgs | null {
  if (fa == null || typeof fa !== "object") return null;
  const note = fa.note;
  if (note == null || typeof note !== "object") return null;
  if (typeof note.id !== "string" || !note.id) return null;
  const segs = normalizeSegs(note.segs);
  if (segs.length === 0) return null;
  return {
    note: { id: note.id, segs },
    refs: refsOfSegs(segs),
    text: normalizeNoteText(fa.text),
  };
}

export function noteArgsOfFragment(
  fragment: ContentFragment | undefined,
): NoteArgs | null {
  const formats = typeof fragment?.f === "string" ? fragment.f.split("+") : [];
  if (!formats.includes(KNOTE_FORMAT)) return null;
  return normalizeNoteArgs(fragment?.fa);
}

export function findNoteFragments(
  blockId: DbId,
  noteID: string,
): NoteFragmentRange | null {
  const content = orca.state.blocks[blockId]?.content;
  if (!content?.length) return null;
  let first = -1;
  let last = -1;
  let args: NoteArgs | null = null;
  for (let i = 0; i < content.length; i++) {
    const parsed = noteArgsOfFragment(content[i]);
    if (parsed == null || parsed.note.id !== noteID) continue;
    if (first < 0) {
      first = i;
      args = parsed;
    }
    last = i;
  }
  if (first < 0 || args == null) return null;
  return { first, last, args };
}

export function reprOf(block: Block | null | undefined): any {
  return block?.properties?.find((p) => p.name === "_repr")?.value;
}

export function resolveHostBlockId(blockId: DbId): DbId {
  let id = blockId;
  const visited = new Set<DbId>();
  while (!visited.has(id)) {
    visited.add(id);
    const repr = reprOf(orca.state.blocks[id]);
    if (
      repr?.type !== "mirror" ||
      typeof repr.mirroredId !== "number" ||
      repr.mirroredId === id
    ) {
      return id;
    }
    id = repr.mirroredId;
  }
  return id;
}

function journalViewText(date: any): string {
  const value = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(value.getTime())) return "";
  try {
    return new Intl.DateTimeFormat(orca.state.locale, {
      dateStyle: "medium",
    }).format(value);
  } catch {
    return value.toISOString().slice(0, 10);
  }
}

export function blockViewText(block: Block | undefined): string {
  if (!block) return "";
  const repr = reprOf(block);
  if (!repr) return "";
  if (repr.type === "mirror" && typeof repr.mirroredId === "number") {
    return blockViewText(orca.state.blocks[repr.mirroredId]);
  }
  if (repr.type === "journal") return journalViewText(repr.date);
  if (Array.isArray(block.aliases) && block.aliases.length > 0) {
    const name = String(block.aliases[0]);
    return name.startsWith("/") ? name.split("/").at(-1)! : name;
  }
  if (typeof block.text === "string") {
    const text = removeTrailingTags(block.text.trim());
    if (text) return text;
  }
  return typeof repr.cap === "string" && repr.cap ? repr.cap : `(${repr.type})`;
}

export function ensureBlocks(ids: DbId[]): Promise<void> {
  const missing = Array.from(new Set(ids.filter((id) => orca.state.blocks[id] == null)));
  if (missing.length === 0) return Promise.resolve();
  return (async () => {
    try {
      const blocks = (await orca.invokeBackend("get-blocks", missing)) as Block[] | undefined;
      for (const block of blocks ?? []) {
        if (block?.id != null) orca.state.blocks[block.id] = block;
      }
    } catch {
      // Missing blocks render with placeholder text.
    }
  })();
}

export function blockViewTextOf(blockId: DbId): string {
  return blockViewText(orca.state.blocks[blockId]);
}

export function resolveRefTarget(
  hostId: DbId,
  refId: number,
): DbId | undefined {
  const block = orca.state.blocks[hostId];
  const ref = block?.refs?.find((r) => r.id === refId) as BlockRef | undefined;
  return typeof ref?.to === "number" ? ref.to : undefined;
}

export function defaultChipText(
  hostId: DbId,
  refId: number | undefined,
  targetId: number | undefined,
): string {
  const target = targetId ?? (refId != null ? resolveRefTarget(hostId, refId) : undefined);
  if (target == null) return t("(missing block)");
  return blockViewTextOf(target) || t("(empty block)");
}

export function buildRangeCursor(
  ctx: BlockDomContext,
  content: ContentFragment[],
  first: number,
  last: number,
): CursorData {
  const lastValue = content[last]?.v;
  const lastLength =
    typeof lastValue === "string" || typeof lastValue === "number"
      ? String(lastValue).length
      : 0;
  const node = (index: number, offset: number) => ({
    blockId: ctx.cursorBlockId,
    isInline: true,
    index,
    offset,
  });
  return {
    anchor: node(first, 0),
    focus: node(last, lastLength),
    isForward: true,
    panelId: ctx.panelId,
    rootBlockId: ctx.rootBlockId,
    ...(ctx.mirror ? { mirror: ctx.mirror } : {}),
  };
}

async function createNoteRef(hostId: DbId, targetId: DbId): Promise<number> {
  const refId = await orca.commands.invokeEditorCommand(
    "core.editor.createRef",
    null,
    hostId,
    targetId,
    REF_TYPE_INLINE,
  );
  const id = Number(refId);
  if (!Number.isFinite(id) || id <= 0) {
    throw new Error("Failed to create reference");
  }
  return id;
}

export async function materializeSegs(
  hostId: DbId,
  segs: EditSeg[],
): Promise<{ segs: NoteSeg[]; targets: Map<number, DbId> }> {
  const out: NoteSeg[] = [];
  const targets = new Map<number, DbId>();
  for (const seg of segs) {
    if (seg.t === "t") {
      if (seg.v) out.push({ t: "t", v: seg.v });
      continue;
    }
    let refId = seg.refId;
    if (refId == null) {
      if (seg.targetId == null) continue;
      refId = await createNoteRef(hostId, seg.targetId);
    }
    if (seg.targetId != null) targets.set(refId, seg.targetId);
    const normalized: NoteRefSeg = { t: "r", v: refId };
    if (seg.a) normalized.a = seg.a;
    out.push(normalized);
  }
  return { segs: out, targets };
}

export function notePlainText(
  hostId: DbId,
  segs: NoteSeg[],
  targets?: Map<number, DbId>,
): string {
  let text = "";
  for (const seg of segs) {
    if (seg.t === "t") {
      text += seg.v;
      continue;
    }
    const target = targets?.get(seg.v) ?? resolveRefTarget(hostId, seg.v);
    text += seg.a || defaultChipText(hostId, seg.v, target);
  }
  return text;
}

export function buildNoteArgs(
  hostId: DbId,
  noteID: string,
  segs: NoteSeg[],
  targets?: Map<number, DbId>,
): NoteArgs {
  return {
    note: { id: noteID, segs },
    refs: refsOfSegs(segs),
    text: { [noteTextKey(noteID)]: notePlainText(hostId, segs, targets) },
  };
}

export function editSegsEqualNoteSegs(edit: EditSeg[], segs: NoteSeg[]): boolean {
  if (edit.length !== segs.length) return false;
  for (let i = 0; i < edit.length; i++) {
    const a = edit[i];
    const b = segs[i];
    if (a.t !== b.t) return false;
    if (a.t === "t") {
      if (a.v !== (b as NoteTextSeg).v) return false;
    } else {
      if (a.refId !== (b as NoteRefSeg).v) return false;
      if ((a.a ?? "") !== ((b as NoteRefSeg).a ?? "")) return false;
    }
  }
  return true;
}

export async function writeNoteFormat(
  ctx: BlockDomContext,
  first: number,
  last: number,
  args: NoteArgs,
): Promise<void> {
  const content = orca.state.blocks[ctx.hostId]?.content;
  if (!content?.length) return;
  const cursor = buildRangeCursor(ctx, content, first, last);
  await orca.commands.invokeEditorCommand(
    "core.editor.formatSelectedText",
    cursor,
    KNOTE_FORMAT,
    args,
  );
}

export async function deleteNoteFormat(
  hostId: DbId,
  noteID: string,
): Promise<void> {
  const content = orca.state.blocks[hostId]?.content;
  if (!content?.length) return;
  let changed = false;
  const next: ContentFragment[] = [];
  for (const fragment of content) {
    const args = noteArgsOfFragment(fragment);
    if (args?.note.id !== noteID) {
      next.push(fragment);
      continue;
    }
    changed = true;
    const cleaned: ContentFragment = { ...fragment };
    const formats = (fragment.f ?? "")
      .split("+")
      .filter((f) => f && f !== KNOTE_FORMAT);
    if (formats.length > 0) cleaned.f = formats.join("+");
    else delete cleaned.f;
    const fa: Record<string, any> = { ...(fragment.fa ?? {}) };
    delete fa.note;
    delete fa.refs;
    if (fa.text != null && typeof fa.text === "object" && !Array.isArray(fa.text)) {
      const text: Record<string, any> = { ...fa.text };
      delete text[noteTextKey(noteID)];
      if (Object.keys(text).length > 0) fa.text = text;
      else delete fa.text;
    } else {
      delete fa.text;
    }
    if (Object.keys(fa).length > 0) cleaned.fa = fa;
    else delete cleaned.fa;
    next.push(cleaned);
  }
  if (!changed) return;
  await orca.commands.invokeEditorCommand(
    "core.editor.setBlocksContent",
    null,
    [{ id: hostId, content: next }],
    false,
  );
}

export type ReferenceCandidate = {
  blockId: DbId;
  label: string;
  defaultText: string;
  icon?: string;
  alias?: string;
};

function stripHtml(value: string): string {
  return value.replace(/<[^>]*>/g, "");
}

export async function searchReferenceCandidates(
  keyword: string,
  excludeBlockId?: DbId,
): Promise<ReferenceCandidate[]> {
  const query = keyword.trim();
  if (!query) return [];
  let result: any;
  try {
    result = await orca.invokeBackend("search-blocks-by-text", query);
  } catch {
    return [];
  }
  const [aliases, blocks] = Array.isArray(result) ? result : [[], []];
  const items: ReferenceCandidate[] = [];
  const seen = new Set<DbId>();
  for (const alias of aliases ?? []) {
    const id = Number(alias?.id);
    if (!Number.isFinite(id) || id <= 0) continue;
    if (excludeBlockId != null && id === excludeBlockId) continue;
    if (seen.has(id)) continue;
    seen.add(id);
    const name = (typeof alias?.name === "string" ? alias.name : stripHtml(String(alias?.label ?? ""))).trim();
    items.push({
      blockId: id,
      label: stripHtml(String(alias?.label ?? name)).trim() || `#${id}`,
      defaultText: name || `#${id}`,
      alias: name || undefined,
      icon: typeof alias?.icon === "string" ? alias.icon : undefined,
    });
  }
  for (const entry of blocks ?? []) {
    const block = entry?.block as Block | undefined;
    const id = Number(block?.id ?? entry?.id);
    if (!Number.isFinite(id) || id <= 0) continue;
    if (excludeBlockId != null && id === excludeBlockId) continue;
    if (seen.has(id)) continue;
    seen.add(id);
    const label = removeTrailingTags(stripHtml(String(entry?.label ?? "")).trim()).trim();
    const text = blockViewText(block);
    items.push({
      blockId: id,
      label: label || text || `#${id}`,
      defaultText: text || label || `#${id}`,
    });
  }
  return items.slice(0, 12);
}

export type PastedTarget = { targetId: DbId; defaultText: string; alias?: string };

export async function resolvePastedTargets(data: any): Promise<PastedTarget[]> {
  if (data == null || typeof data !== "object") return [];
  const targets: PastedTarget[] = [];
  const seen = new Set<DbId>();
  const push = (id: number, defaultText: string, alias?: string) => {
    if (!Number.isFinite(id) || id <= 0 || seen.has(id)) return;
    seen.add(id);
    targets.push({ targetId: id, defaultText, alias });
  };
  if (Array.isArray(data.fragments)) {
    for (const fragment of data.fragments) {
      if (fragment?.t !== "r") continue;
      const to = Number(fragment.to);
      if (!Number.isFinite(to)) continue;
      const alias =
        typeof fragment.a === "string" && fragment.a
          ? fragment.a
          : typeof fragment.alias === "string" && fragment.alias
            ? fragment.alias
            : undefined;
      push(to, alias ?? "", alias);
    }
  }
  if (targets.length === 0 && Array.isArray(data.blocks)) {
    const ids = data.blocks.map(Number).filter((id: number) => Number.isFinite(id) && id > 0);
    if (ids.length > 0) await ensureBlocks(ids);
    for (const id of ids) {
      if (orca.state.blocks[id] == null) continue;
      push(id, blockViewTextOf(id));
    }
  }
  for (const target of targets) {
    if (!target.defaultText) target.defaultText = blockViewTextOf(target.targetId) || `#${target.targetId}`;
  }
  return targets;
}
