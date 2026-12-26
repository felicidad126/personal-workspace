import type { Editor } from "@tiptap/core";
import { Fragment, type Node, type NodeType, type ResolvedPos } from "@tiptap/pm/model";
import { NodeSelection, Selection, type Transaction } from "@tiptap/pm/state";
import { canJoin, type Mapping } from "@tiptap/pm/transform";
import type { MenuItem } from "@/shared/components/menu";
import { openDetails, reopenDetails } from "./details";

const LISTS = new Set(["bulletList", "orderedList", "taskList"]);
const FLOWS = new Set(["doc", "detailsContent"]);
/** Keterangan di transaksi untuk pembaca layar. */
export const ANNOUNCEMENT = "announcement";

/**
 * Bagian catatan yang dapat dipindahkan sendiri: blok di tingkat teratas dan di dalam blok
 * lipat, serta butir daftar di tingkat mana pun.
 */
export interface Block {
  pos: number;
  node: Node;
}

const isList = (type: NodeType): boolean => LISTS.has(type.name);
const isFlow = (type: NodeType): boolean => FLOWS.has(type.name);

/** Blok terdalam yang memuat `$pos`. */
export function blockAt($pos: ResolvedPos): Block | undefined {
  const next = $pos.nodeAfter;
  // Gambar dan lampiran tidak dapat dimasuki kursor.
  if (next?.isAtom && !next.isInline && isFlow($pos.parent.type)) {
    return { pos: $pos.pos, node: next };
  }
  for (let depth = $pos.depth; depth > 0; depth -= 1) {
    const { type } = $pos.node(depth - 1);
    const node = $pos.node(depth);
    if (isList(type) || (isFlow(type) && !isList(node.type))) {
      return { pos: $pos.before(depth), node };
    }
  }
  return undefined;
}

/** Blok yang sama setelah isi catatan berubah, atau `undefined` bila sudah tidak ada. */
export function followBlock(
  { pos, node }: Block,
  doc: Node,
  mapping: Mapping,
): Block | undefined {
  const { pos: next, deletedAfter } = mapping.mapResult(pos);
  const current = deletedAfter ? null : doc.nodeAt(next);
  return current?.type === node.type ? { pos: next, node: current } : undefined;
}

const selectedBlock = ({ state: { selection } }: Editor): Block | undefined =>
  selection instanceof NodeSelection && isFlow(selection.$from.parent.type)
    ? { pos: selection.from, node: selection.node }
    : blockAt(selection.$from);

/** Letak setelah blok ditukar dengan saudaranya, atau `undefined` di ujung. */
function shiftedPosition(doc: Node, { pos, node }: Block, by: -1 | 1) {
  const $pos = doc.resolve(pos);
  const sibling = $pos.parent.maybeChild($pos.index() + by);
  if (!sibling) return undefined;
  return by < 0 ? pos - sibling.nodeSize : pos + node.nodeSize + sibling.nodeSize;
}

function shift(editor: Editor, block: Block, by: -1 | 1): boolean {
  const target = shiftedPosition(editor.state.doc, block, by);
  return target !== undefined && moveBlock(editor, block, target);
}

/** `Alt+Shift` dengan panah atas dan bawah. */
export function handleBlockShortcut(editor: Editor, event: KeyboardEvent): boolean {
  if (!event.altKey || !event.shiftKey || event.ctrlKey || event.metaKey) return false;
  const by = { ArrowUp: -1, ArrowDown: 1 }[event.key] as -1 | 1 | undefined;
  const block = by && selectedBlock(editor);
  if (!block) return false;
  shift(editor, block, by);
  // Juga di ujung, agar pilihannya tidak tiba-tiba meluas.
  return true;
}

/**
 * Blok dalam bentuk yang diterima `parent`: butir daftar mengikuti jenis daftar tujuannya,
 * dan di luar daftar ia membawa daftarnya sendiri. `undefined` bila tidak ada yang cocok.
 */
function fit(doc: Node, { pos, node }: Block, parent: Node): Node | undefined {
  const source = doc.resolve(pos).parent.type;
  if (!isList(parent.type)) {
    return isList(source) ? source.create(null, node) : node;
  }
  const item = parent.type.contentMatch.defaultType;
  if (!item || item === node.type) return node;
  const content = isList(source) ? node.content : Fragment.from(node);
  return item.validContent(content) ? item.create(null, content) : undefined;
}

/** Tempat jatuhnya blok, atau `undefined` bila ia tidak dapat atau tidak perlu ke sana. */
export function dropPosition(
  doc: Node,
  block: Block,
  $target: ResolvedPos,
  isAfter: (pos: number) => boolean,
): number | undefined {
  let target = blockAt($target);
  while (target) {
    const { pos, node } = target;
    const $pos = doc.resolve(pos);
    if (fit(doc, block, $pos.parent)) {
      const position = isAfter(pos) ? pos + node.nodeSize : pos;
      const isSelf = position >= block.pos && position <= block.pos + block.node.nodeSize;
      return isSelf ? undefined : position;
    }
    // Tidak muat di daftar ini, jadi di sebelah daftarnya.
    const list = { pos: $pos.before(), node: $pos.parent };
    target = isFlow(doc.resolve(list.pos).parent.type)
      ? list
      : blockAt(doc.resolve(list.pos));
  }
  return undefined;
}

/** Memindahkan blok ke `target`, letak di dokumen sebelum blok itu diambil. */
export function moveBlock(editor: Editor, block: Block, target: number): boolean {
  const { state, view } = editor;
  const moved = fit(state.doc, block, state.doc.resolve(target).parent);
  if (!moved) return false;
  const { tr, selection } = state;
  const isInside =
    selection.from >= block.pos && selection.to <= block.pos + block.node.nodeSize;
  const opened = openDetails(editor);
  tr.insert(target, moved);
  remove(tr, { pos: tr.mapping.map(block.pos), node: block.node });
  const start = tr.mapping.slice(1).map(target, -1);
  // Kursor ikut di tempat yang sama di dalam blok, kecuali bentuk bloknya berubah.
  const offset = isInside && moved === block.node ? selection.from - block.pos : 1;
  tr.setSelection(Selection.near(tr.doc.resolve(start + offset)));
  // Butir yang jatuh di sebelah daftar sejenis menjadi bagian daftar itu.
  if (isList(moved.type) && moved !== block.node) {
    for (const edge of [start + moved.nodeSize, start]) joinLists(tr, edge);
  }
  const place = moved === block.node ? start : blockAt(tr.selection.$from)?.pos;
  tr.setMeta(ANNOUNCEMENT, describePlace(tr.doc, place ?? start));
  view.dispatch(tr.scrollIntoView());

  const end = block.pos + block.node.nodeSize;
  const follow = (pos: number) =>
    pos >= block.pos && pos < end ? start + pos - block.pos : tr.mapping.map(pos);
  reopenDetails(editor, opened.map(follow));
  return true;
}

function describePlace(doc: Node, pos: number): string {
  let $pos = doc.resolve(pos);
  // Butir yang sendirian di daftarnya lebih mudah dikenali dari letak daftarnya.
  if (isList($pos.parent.type) && $pos.parent.childCount === 1) {
    $pos = doc.resolve($pos.before());
  }
  return `Blok dipindahkan ke urutan ${$pos.index() + 1} dari ${$pos.parent.childCount}.`;
}

/** Menyatukan dua daftar sejenis yang kini bersebelahan di `pos`. */
function joinLists(tr: Transaction, pos: number): void {
  const { nodeBefore, nodeAfter } = tr.doc.resolve(pos);
  if (!nodeBefore || !isList(nodeBefore.type) || nodeBefore.type !== nodeAfter?.type)
    return;
  if (canJoin(tr.doc, pos)) tr.join(pos);
}

/** Menghapus blok tanpa meninggalkan daftar, blok lipat, atau catatan yang kosong. */
function remove(tr: Transaction, { pos, node }: Block): void {
  const $pos = tr.doc.resolve(pos);
  const { parent } = $pos;
  if (parent.childCount > 1) {
    tr.delete(pos, pos + node.nodeSize);
    joinLists(tr, pos);
  } else if (isList(parent.type)) remove(tr, { pos: $pos.before(), node: parent });
  else {
    const paragraph = node.type.schema.nodes.paragraph?.create();
    tr.replaceWith(pos, pos + node.nodeSize, paragraph ?? Fragment.empty);
  }
}

/**
 * Tindakan untuk `find()`, atau untuk blok yang memuat kursor. Bloknya dicari lagi saat
 * tindakannya dipilih, karena isinya dapat berubah selama menunya terbuka.
 */
export function blockItems(
  editor: Editor,
  find: () => Block | undefined = () => selectedBlock(editor),
): MenuItem[] {
  const block = find();
  const { doc } = editor.state;
  const canMove = (by: -1 | 1) =>
    block !== undefined && shiftedPosition(doc, block, by) !== undefined;
  const act = (action: (block: Block) => void) => () => {
    const current = find();
    if (!current) return;
    action(current);
    editor.commands.focus();
  };
  return [
    {
      label: "Naikkan blok",
      disabled: !canMove(-1),
      onSelect: act((moved) => {
        shift(editor, moved, -1);
      }),
    },
    {
      label: "Turunkan blok",
      disabled: !canMove(1),
      onSelect: act((moved) => {
        shift(editor, moved, 1);
      }),
    },
    {
      label: "Gandakan blok",
      disabled: !block,
      onSelect: act(({ pos, node }) => {
        editor.view.dispatch(editor.state.tr.insert(pos + node.nodeSize, node));
      }),
    },
    {
      label: "Hapus blok",
      danger: true,
      disabled: !block,
      onSelect: act((removed) => {
        const { tr } = editor.state;
        remove(tr, removed);
        editor.view.dispatch(tr);
      }),
    },
  ];
}
