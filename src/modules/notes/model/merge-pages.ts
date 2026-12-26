import { isSameJson, mergeObjects } from "@/core/utilities";
import { mergeDocuments } from "./merge-documents";
import type { Page } from "./page";

/** Hasil penggabungan membawa `rev` versi `remote`, yang sudah tersimpan. */
export interface MergedPage {
  page: Page;
  /** Kedua versi mengubah bagian yang sama; `page` memuat isi `remote`. */
  isConflict: boolean;
}

/**
 * Menggabungkan dua versi catatan yang sama-sama berasal dari `base`. Tanpa `base`, isi yang
 * berbeda tidak dapat digabung karena tidak diketahui mana yang diubah.
 */
export function mergePages(
  base: Page | undefined,
  local: Page,
  remote: Page,
): MergedPage {
  const content = base
    ? mergeDocuments(base.content, local.content, remote.content)
    : isSameJson(local.content, remote.content)
      ? local.content
      : undefined;
  const isRetitled = ![local.title, base?.title].includes(remote.title);
  const isConflict = content === undefined || (isRetitled && local.title !== base?.title);
  // Isi dan judul milik satu versi yang sama, bukan campuran keduanya.
  const written = isConflict
    ? { title: remote.title, content: remote.content }
    : { content };

  const prefer = local.updatedAt >= remote.updatedAt ? "local" : "remote";
  const page = {
    ...mergeObjects({ ...base }, { ...local }, { ...remote }, prefer),
    ...written,
    rev: remote.rev,
    updatedAt: Math.max(local.updatedAt, remote.updatedAt),
  } as Page;
  return { page, isConflict };
}
