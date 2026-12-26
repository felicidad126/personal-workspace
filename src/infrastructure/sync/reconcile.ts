import { isSameJson, mergeJson, mergeObjects, newId } from "@/core/utilities";
import { mergePages } from "@/modules/notes/model/merge-pages";
import { titleOf, type Page } from "@/modules/notes/model/page";
import type { SyncStore } from "@/modules/sync/model/protocol";
import { ROW_SCHEMAS } from "../backup/backup-rows";
import type { Row } from "../database/observe-writes";
import { stampOf, type Base } from "./sync-store";

/** Yang harus terjadi pada record di perangkat ini setelah versi server diterima. */
export type Outcome =
  | {
      /** Dibiarkan. `isSettled` bila isinya sudah sama dengan server. */
      kind: "keep";
      isSettled: boolean;
    }
  | { kind: "delete" }
  | {
      kind: "put";
      row: Row;
      isSettled: boolean;
      /** Versi perangkat ini, bila tidak dapat disatukan dengan versi server. */
      copy?: Row;
    };

/** Field yang berbeda di setiap perangkat, atau berubah tanpa mengubah isinya. */
const BOOKKEEPING = ["workspaceId", "rev", "createdAt", "updatedAt"] as const;

/** Field yang hanya bermakna bersama-sama, jadi diambil dari satu sisi yang sama. */
const GROUPS: Partial<Record<SyncStore, readonly string[]>> = {
  tasks: ["status", "completedAt"],
};

const contentOf = (row: Row): Row => {
  const content = { ...row };
  for (const field of BOOKKEEPING) Reflect.deleteProperty(content, field);
  return content;
};

export const hasSameContent = (a: Row, b: Row): boolean =>
  isSameJson(contentOf(a), contentOf(b));

const timeOf = ({ updatedAt = 0 }: Row): number => Number(updatedAt);

/** Rujukan yang ikut dilepas saat tujuannya dihapus. Itu bukan suntingan pengguna. */
const REFERENCES = ["projectId", "pageId", "parentId", "parentTaskId"] as const;

/**
 * Isinya yang dibandingkan, bukan waktunya: hasil penggabungan memakai waktu terbaru dari
 * kedua versi, jadi bisa sama dengan versi yang sudah dikenal.
 */
function isEdited(from: Row, to: Row): boolean {
  const before = { ...from };
  for (const field of REFERENCES) {
    if (to[field] === undefined) Reflect.deleteProperty(before, field);
  }
  return !hasSameContent(before, to);
}

export function reconcile(
  store: SyncStore,
  base: Base | undefined,
  local: Row | undefined,
  remote: Row | null,
): Outcome {
  const last = base?.row;
  if (!local) {
    if (!remote) return { kind: "delete" };
    // Suntingan di perangkat lain lebih berharga daripada penghapusan di sini.
    return last && !isEdited(last, remote)
      ? { kind: "keep", isSettled: false }
      : { kind: "put", row: remote, isSettled: true };
  }
  // Yang belum pasti diterima server bukan asal kedua versi, jadi tidak untuk menggabungkan.
  const known = base && base.seq > 0 && last ? last : undefined;
  const isChanged = stampOf(local) !== base?.stamp;
  if (!remote) {
    const isWorthKeeping = isChanged && (!known || isEdited(known, local));
    return isWorthKeeping ? { kind: "keep", isSettled: false } : { kind: "delete" };
  }
  if (hasSameContent(local, remote)) return { kind: "keep", isSettled: true };
  if (!isChanged)
    return { kind: "put", row: withNextRev(remote, local), isSettled: true };
  return merge(store, known, local, remote);
}

function merge(
  store: SyncStore,
  known: Row | undefined,
  local: Row,
  remote: Row,
): Outcome {
  let merged: Row;
  let copy: Row | undefined;
  if (store === "pages") {
    const mine = local as unknown as Page;
    const result = mergePages(
      known as unknown as Page | undefined,
      mine,
      remote as unknown as Page,
    );
    merged = result.page;
    if (result.isConflict) copy = copyOf(mine);
  } else {
    merged = mergeRows(store, known ?? {}, local, remote);
  }
  if (hasSameContent(merged, local)) return { kind: "keep", isSettled: false };
  return {
    kind: "put",
    row: withNextRev(merged, local),
    isSettled: hasSameContent(merged, remote),
    ...(copy && { copy }),
  };
}

function mergeRows(store: SyncStore, known: Row, local: Row, remote: Row): Row {
  const prefer = timeOf(local) >= timeOf(remote) ? "local" : "remote";
  const newest = prefer === "local" ? local : remote;
  const updatedAt = Math.max(timeOf(local), timeOf(remote));
  const merged = { ...mergeObjects(known, local, remote, prefer), updatedAt };

  const group = GROUPS[store] ?? [];
  const valuesOf = (row: Row) => JSON.stringify(group.map((field) => row[field] ?? null));
  const source = mergeJson(valuesOf(known), valuesOf(local), valuesOf(remote), prefer);
  const owner = source === valuesOf(local) ? local : remote;
  for (const field of group) {
    if (owner[field] === undefined) Reflect.deleteProperty(merged, field);
    else Object.assign(merged, { [field]: owner[field] });
  }
  // Dua perubahan yang masing-masing sah belum tentu sah setelah disatukan.
  return ROW_SCHEMAS[store].safeParse(merged).success ? merged : { ...newest, updatedAt };
}

/** `rev` yang selalu baru, agar halaman yang sedang membuka versi lama mengetahuinya. */
const withNextRev = (row: Row, local: Row): Row => ({
  ...row,
  rev: Math.max(Number(row.rev), Number(local.rev) + 1),
});

const copyOf = (page: Page): Row => ({
  ...page,
  id: newId(),
  title: `${titleOf(page)} (versi lain)`,
  pinned: false,
  rev: 1,
});
