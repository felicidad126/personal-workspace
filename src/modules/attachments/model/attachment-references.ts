import type { ID } from "@/core/types";

/** Diisi modul yang isinya dapat merujuk lampiran. */
export interface AttachmentReferences {
  /** Harus gagal bila ada isi yang tidak terbaca, bukan melewatinya. */
  listAttachmentReferences(): Promise<ReadonlySet<ID>>;
}
