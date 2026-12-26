import { isSameJson } from "@/core/utilities";
import { plainTextOf, type RichTextNode } from "./rich-text";

/** Node yang isinya berupa daftar blok, sehingga dapat digabung satu per satu. */
const CONTAINERS = new Set([
  "doc",
  "bulletList",
  "orderedList",
  "listItem",
  "blockquote",
  "taskList",
  "taskItem",
  "details",
  "detailsContent",
]);

/** Batas pembandingan blok; di atasnya hanya awal dan akhir yang sama yang dikenali. */
const MAX_COMPARISONS = 4_000_000;

/** Batas pencarian blok yang mirip, yang jauh lebih mahal per pasangnya. */
const MAX_SIMILAR_PAIRS = 10_000;
/** Bagian teks yang harus tetap sama agar sebuah blok dianggap hasil suntingan blok lain. */
const MIN_SIMILARITY = 0.5;

type Blocks = readonly RichTextNode[];
type Matcher = (base: Blocks, other: Blocks) => Map<number, number>;
type PartMerger = (base: Blocks, local: Blocks, remote: Blocks) => Blocks | undefined;

const isEmpty = (blocks: Blocks): boolean =>
  blocks.every(({ type, content = [] }) => type === "paragraph" && content.length === 0);

/**
 * Menggabungkan dua versi dokumen yang sama-sama berasal dari `base`, blok demi blok.
 * `undefined` bila keduanya mengubah blok yang sama, sehingga tidak ada hasil yang memuat
 * tulisan dari kedua versi.
 */
export function mergeDocuments(
  base: RichTextNode,
  local: RichTextNode,
  remote: RichTextNode,
): RichTextNode | undefined {
  if (isSameJson(local, remote) || isSameJson(base, remote)) return local;
  if (isSameJson(base, local)) return remote;
  if (
    !CONTAINERS.has(base.type) ||
    local.type !== base.type ||
    remote.type !== base.type
  ) {
    return undefined;
  }
  const attrs = mergeAttributes(base.attrs, local.attrs, remote.attrs);
  const content = mergeBlocks(
    base.content ?? [],
    local.content ?? [],
    remote.content ?? [],
    matchBlocks,
    // Baris yang bersebelahan tidak punya pemisah yang utuh, jadi dipasangkan menurut
    // kemiripannya.
    (...part) =>
      mergeChanged(...part) ?? mergeBlocks(...part, matchSimilar, mergeChanged),
  );
  return attrs && content && { ...local, ...(local.attrs && { attrs }), content };
}

type Attributes = Readonly<Record<string, unknown>>;

/** Misalnya centang yang hanya diubah di satu versi. `undefined` bila bertentangan. */
function mergeAttributes(
  base: Attributes = {},
  local: Attributes = {},
  remote: Attributes = {},
): Attributes | undefined {
  const merged: Record<string, unknown> = {};
  for (const key of new Set([...Object.keys(local), ...Object.keys(remote)])) {
    const [original, mine, theirs] = [base[key], local[key], remote[key]];
    if (isSameJson(mine, theirs) || isSameJson(original, theirs)) merged[key] = mine;
    else if (isSameJson(original, mine)) merged[key] = theirs;
    else return undefined;
  }
  return merged;
}

/** Berjalan dari satu blok yang masih ada di kedua versi ke blok berikutnya. */
function mergeBlocks(
  base: Blocks,
  local: Blocks,
  remote: Blocks,
  match: Matcher,
  mergePart: PartMerger,
): RichTextNode[] | undefined {
  const inLocal = match(base, local);
  const inRemote = match(base, remote);
  const merged: RichTextNode[] = [];
  let [b, l, r] = [0, 0, 0];
  for (;;) {
    let anchor = b;
    while (anchor < base.length && !(inLocal.has(anchor) && inRemote.has(anchor))) {
      anchor += 1;
    }
    const localEnd = inLocal.get(anchor) ?? local.length;
    const remoteEnd = inRemote.get(anchor) ?? remote.length;
    const part = mergePart(
      base.slice(b, anchor),
      local.slice(l, localEnd),
      remote.slice(r, remoteEnd),
    );
    if (!part) return undefined;
    merged.push(...part);
    const [original, mine, theirs] = [base[anchor], local[localEnd], remote[remoteEnd]];
    if (!original || !mine || !theirs) return merged;
    const block = mergeDocuments(original, mine, theirs);
    if (!block) return undefined;
    merged.push(block);
    [b, l, r] = [anchor + 1, localEnd + 1, remoteEnd + 1];
  }
}

/** Hanya berhasil bila satu versi yang berubah, atau keduanya hanya menambahkan blok. */
function mergeChanged(base: Blocks, local: Blocks, remote: Blocks): Blocks | undefined {
  if (isSameJson(local, remote) || isSameJson(base, remote)) return local;
  if (isSameJson(base, local)) return remote;
  if (!isEmpty(base)) return undefined;
  // Keduanya menambahkan sesuatu di tempat yang sama.
  if (includesAll(local, remote)) return local;
  if (includesAll(remote, local)) return remote;
  return [...remote, ...local];
}

/** Apakah semua `blocks` ada di `all` dengan urutan yang sama. */
const includesAll = (all: Blocks, blocks: Blocks): boolean =>
  matchBlocks(blocks, all).size === blocks.length;

/** Index blok `base` yang tetap ada di `other`, dengan urutan yang sama di keduanya. */
export function matchBlocks(base: Blocks, other: Blocks): Map<number, number> {
  const [a, b] = [base, other].map((blocks) =>
    blocks.map((block) => JSON.stringify(block)),
  ) as [string[], string[]];
  const matches = new Map<number, number>();
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) {
    matches.set(start, start);
    start += 1;
  }
  let [endA, endB] = [a.length, b.length];
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA -= 1;
    endB -= 1;
    matches.set(endA, endB);
  }

  if ((endA - start) * (endB - start) > MAX_COMPARISONS) return matches;

  // Bagian tengahnya: subsekuens bersama yang terpanjang.
  const width = endB - start + 1;
  const lengths = new Uint32Array((endA - start + 1) * width);
  const at = (i: number, j: number) => (i - start) * width + (j - start);
  for (let i = endA - 1; i >= start; i -= 1) {
    for (let j = endB - 1; j >= start; j -= 1) {
      lengths[at(i, j)] =
        a[i] === b[j]
          ? (lengths[at(i + 1, j + 1)] ?? 0) + 1
          : Math.max(lengths[at(i + 1, j)] ?? 0, lengths[at(i, j + 1)] ?? 0);
    }
  }
  for (let i = start, j = start; i < endA && j < endB;) {
    if (a[i] === b[j]) {
      matches.set(i, j);
      i += 1;
      j += 1;
    } else if ((lengths[at(i + 1, j)] ?? 0) >= (lengths[at(i, j + 1)] ?? 0)) i += 1;
    else j += 1;
  }
  return matches;
}

/** Pasangan blok `base` dan `other` yang paling mirip, dengan urutan yang sama di keduanya. */
function matchSimilar(base: Blocks, other: Blocks): Map<number, number> {
  if (base.length === 1 && other.length === 1) return new Map([[0, 0]]);
  if (base.length * other.length > MAX_SIMILAR_PAIRS) return new Map();
  const [a, b] = [base, other].map((blocks) => blocks.map((block) => plainTextOf(block)));
  const scores = base.map((block, i) =>
    other.map((candidate, j) =>
      isSameJson(block, candidate) ? 2 : similarity(a?.[i] ?? "", b?.[j] ?? ""),
    ),
  );

  // Jumlah kemiripan terbesar yang masih dapat dicapai dari setiap pasangan.
  const best = [...base, undefined].map(() => new Float64Array(other.length + 1));
  const bestAt = (i: number, j: number) => best[i]?.[j] ?? 0;
  const paired = (i: number, j: number) => {
    const score = scores[i]?.[j] ?? 0;
    return score < MIN_SIMILARITY ? 0 : score + bestAt(i + 1, j + 1);
  };
  for (let i = base.length - 1; i >= 0; i -= 1) {
    for (let j = other.length - 1; j >= 0; j -= 1) {
      const row = best[i];
      if (row) row[j] = Math.max(paired(i, j), bestAt(i + 1, j), bestAt(i, j + 1));
    }
  }
  const matches = new Map<number, number>();
  for (let i = 0, j = 0; i < base.length && j < other.length;) {
    if (paired(i, j) > 0 && paired(i, j) === bestAt(i, j)) {
      matches.set(i, j);
      i += 1;
      j += 1;
    } else if (bestAt(i + 1, j) >= bestAt(i, j + 1)) i += 1;
    else j += 1;
  }
  return matches;
}

/** Bagian teks terpendek yang masih ada di awal dan akhir teks lainnya, dari 0 sampai 1. */
function similarity(a: string, b: string): number {
  const shortest = Math.min(a.length, b.length);
  if (shortest === 0) return 0;
  let start = 0;
  while (start < shortest && a[start] === b[start]) start += 1;
  let end = 0;
  while (end < shortest - start && a.at(-1 - end) === b.at(-1 - end)) end += 1;
  return (start + end) / shortest;
}
