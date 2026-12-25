import { z } from "@/core/validation";

interface RichTextMark {
  type: string;
  attrs?: Record<string, unknown>;
  [field: string]: unknown;
}

/**
 * Bentuk JSON dokumen editor. Kompatibel secara struktur dengan `JSONContent` Tiptap, tetapi
 * didefinisikan sendiri agar model tidak bergantung pada paket editor. Ditulis sebagai
 * interface karena TypeScript tidak dapat menurunkan tipe rekursif ini dari skemanya.
 */
export interface RichTextNode {
  type: string;
  attrs?: Record<string, unknown>;
  content?: RichTextNode[];
  marks?: RichTextMark[];
  text?: string;
  [field: string]: unknown;
}

const attrsSchema = z.record(z.string(), z.unknown()).exactOptional();

/**
 * Field yang tidak dikenal dipertahankan supaya tidak ada isi dokumen yang hilang saat
 * dibaca lalu disimpan.
 */
export const richTextNodeSchema: z.ZodType<RichTextNode> = z.looseObject({
  type: z.string(),
  attrs: attrsSchema,
  get content(): z.ZodExactOptional<z.ZodArray<z.ZodType<RichTextNode>>> {
    return z.array(richTextNodeSchema).exactOptional();
  },
  marks: z.array(z.looseObject({ type: z.string(), attrs: attrsSchema })).exactOptional(),
  text: z.string().exactOptional(),
});

export const EMPTY_DOCUMENT: RichTextNode = {
  type: "doc",
  content: [{ type: "paragraph" }],
};

/** Semua node dalam dokumen, urut dari atas. */
export function* walkNodes(node: RichTextNode): Generator<RichTextNode> {
  yield node;
  for (const child of node.content ?? []) yield* walkNodes(child);
}

/**
 * Teks dokumen dalam satu baris, dengan spasi di antara paragraf, sel, dan butir daftar.
 * Berhenti setelah kira-kira `maxLength` huruf.
 */
export function plainTextOf(document: RichTextNode, maxLength = Infinity): string {
  let text = "";
  for (const node of walkNodes(document)) {
    if (node.text) text += node.text;
    else if (node.type !== "text") text += " ";
    if (text.length > maxLength * 2) break;
  }
  return text.replace(/\s+/g, " ").trim();
}

/** Awal teks dokumen, untuk ringkasan di daftar. */
export function excerptOf(document: RichTextNode, maxLength: number): string {
  const text = plainTextOf(document, maxLength);
  return text.length > maxLength ? `${text.slice(0, maxLength).trimEnd()}…` : text;
}

/** ID semua lampiran yang ditampilkan di dalam dokumen. */
export function attachmentIdsOf(document: RichTextNode): Set<string> {
  const ids = new Set<string>();
  for (const { attrs } of walkNodes(document)) {
    if (typeof attrs?.attachmentId === "string") ids.add(attrs.attachmentId);
  }
  return ids;
}
