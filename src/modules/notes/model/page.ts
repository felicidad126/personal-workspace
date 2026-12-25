import { z } from "@/core/validation";
import { baseEntitySchema, idSchema } from "@/core/types";
import { richTextNodeSchema } from "./rich-text";

const tagSchema = z
  .string()
  .min(1)
  .refine(
    (tag) => tag === tag.trim().toLowerCase(),
    "Tag harus lowercase tanpa spasi tepi",
  );

export const pageSchema = baseEntitySchema.extend({
  /** Boleh kosong; tampilkan lewat `titleOf`. */
  title: z.string(),
  content: richTextNodeSchema,
  tags: z
    .array(tagSchema)
    .refine((tags) => new Set(tags).size === tags.length, "Tag tidak boleh ganda"),
  projectId: idSchema.exactOptional(),
  pinned: z.boolean(),
  archived: z.boolean(),
  /** Versi skema dokumen editor, bukan versi database. */
  schemaVersion: z.number().int().positive(),
});
export type Page = z.infer<typeof pageSchema>;

/** Dinaikkan bila bentuk isi berubah sehingga catatan lama perlu dimigrasikan. */
export const DOCUMENT_SCHEMA_VERSION = 1;

export const titleOf = ({ title }: Pick<Page, "title">): string =>
  title.trim() || "Tanpa judul";

/** Bentuk tag yang disimpan. Mengembalikan string kosong bila tidak ada isinya. */
export const normalizeTag = (input: string): string =>
  input.trim().replace(/^#+/, "").replace(/\s+/g, " ").trim().toLowerCase();
