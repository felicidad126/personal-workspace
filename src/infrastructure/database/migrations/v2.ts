import type { Migration } from "./migration";

/** Halaman bertingkat. Record lama tidak berubah: tanpa `parentId` berarti tingkat teratas. */
export const v2: Migration = (_db, tx) => {
  tx.objectStore("pages").createIndex("byParent", "parentId");
};
