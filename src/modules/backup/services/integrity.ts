import type { ID } from "@/core/types";
import type { Attachment } from "@/modules/attachments";
import {
  createValueReader,
  type DatabaseRecord,
  type DatabaseView,
  type WorkspaceDatabase,
} from "@/modules/databases";
import { attachmentIdsOf, type Page } from "@/modules/notes";
import type { Project } from "@/modules/projects";
import type { Task } from "@/modules/tasks";
import type { BackupStore } from "../model/backup-format";
import type { Link, WorkspaceContents } from "../model/backup-storage";

export interface WorkspaceRows {
  workspaces: readonly { id: ID }[];
  pages: readonly Page[];
  tasks: readonly Task[];
  projects: readonly Project[];
  databases: readonly WorkspaceDatabase[];
  databaseRecords: readonly DatabaseRecord[];
  databaseViews: readonly DatabaseView[];
  attachments: readonly Attachment[];
  revisions: readonly { id: ID; workspaceId: ID; pageId: ID }[];
}

/**
 * - `broken-link`: menunjuk record yang tidak ada, dan dapat dilepas tanpa kehilangan isi.
 * - `nested-subtask`: subtugas milik subtugas lain; dapat dilepas menjadi tugas biasa.
 * - `orphan`: pemiliknya tidak ada, jadi tidak tampil di mana pun.
 * - `missing-file`: lampiran tanpa isi, atau catatan yang menampilkan lampiran yang hilang.
 * - `unowned-file`: isi lampiran tanpa metadata.
 * - `invalid-value`: sel database yang isinya tidak cocok dengan kolomnya.
 * - `invalid-record`: record yang tidak terbaca sama sekali.
 */
export type IssueKind =
  | "broken-link"
  | "nested-subtask"
  | "orphan"
  | "missing-file"
  | "unowned-file"
  | "invalid-value"
  | "invalid-record";

export interface IntegrityReport {
  /** Hanya jenis masalah yang ditemukan, beserta jumlahnya. */
  issues: ReadonlyMap<IssueKind, number>;
  /** Link rusak yang aman dilepas bila pengguna setuju. */
  repairable: readonly Link[];
}

/** Link yang boleh kosong, sehingga dapat dilepas. */
const OPTIONAL_LINKS = [
  ["pages", "projectId", "projects"],
  ["pages", "parentId", "pages"],
  ["tasks", "projectId", "projects"],
  ["tasks", "pageId", "pages"],
  ["tasks", "parentTaskId", "tasks"],
  ["attachments", "pageId", "pages"],
  ["attachments", "projectId", "projects"],
] as const satisfies readonly (readonly [BackupStore, string, BackupStore])[];

/** Pemilik yang harus ada. */
const REQUIRED_LINKS = [
  ["pages", "workspaceId", "workspaces"],
  ["tasks", "workspaceId", "workspaces"],
  ["projects", "workspaceId", "workspaces"],
  ["databases", "workspaceId", "workspaces"],
  ["attachments", "workspaceId", "workspaces"],
  ["databaseRecords", "databaseId", "databases"],
  ["databaseViews", "databaseId", "databases"],
  ["revisions", "pageId", "pages"],
] as const satisfies readonly (readonly [BackupStore, string, BackupStore])[];

/** Mencari link yang putus, lampiran yang hilang, dan nilai yang tidak dapat ditampilkan. */
export function checkIntegrity({
  rows,
  fileIds,
  invalidRecords,
}: WorkspaceContents<WorkspaceRows>): IntegrityReport {
  const issues = new Map<IssueKind, number>();
  const report = (kind: IssueKind, count = 1) => {
    if (count > 0) issues.set(kind, (issues.get(kind) ?? 0) + count);
  };
  const repairable: Link[] = [];
  const idsOf = new Map(
    Object.entries(rows).map(([store, items]) => [
      store,
      new Set((items as { id: ID }[]).map(({ id }) => id)),
    ]),
  );
  const isMissing = (store: BackupStore, id: ID) => !idsOf.get(store)?.has(id);
  const linksOf = (store: keyof WorkspaceRows, field: string): (ID | undefined)[] =>
    rows[store].map((row) => (row as unknown as Record<string, ID | undefined>)[field]);

  for (const [store, field, to] of OPTIONAL_LINKS) {
    for (const target of linksOf(store, field)) {
      if (target === undefined || !isMissing(to, target)) continue;
      report("broken-link");
      repairable.push({ store, field, target });
    }
  }
  for (const [store, field, to] of REQUIRED_LINKS) {
    const targets = linksOf(store, field);
    report(
      "orphan",
      targets.filter((id) => id === undefined || isMissing(to, id)).length,
    );
  }

  const subtaskIds = new Set(
    rows.tasks.filter(({ parentTaskId }) => parentTaskId).map(({ id }) => id),
  );
  for (const { parentTaskId: target } of rows.tasks) {
    if (target === undefined || !subtaskIds.has(target)) continue;
    report("nested-subtask");
    repairable.push({ store: "tasks", field: "parentTaskId", target });
  }

  report("missing-file", rows.attachments.filter(({ id }) => !fileIds.has(id)).length);
  for (const { content } of rows.pages) {
    const shown = [...attachmentIdsOf(content)];
    report("missing-file", shown.filter((id) => isMissing("attachments", id)).length);
  }
  report(
    "unowned-file",
    [...fileIds].filter((id) => isMissing("attachments", id)).length,
  );
  report("invalid-value", countInvalidValues(rows));
  report("invalid-record", invalidRecords);

  return { issues, repairable };
}

function countInvalidValues({ databases, databaseRecords }: WorkspaceRows): number {
  const readers = new Map(
    databases.map(({ id, properties }) => [id, createValueReader(properties)]),
  );
  const sizeOf = (values: object) => Object.keys(values).length;
  return databaseRecords.reduce((count, { databaseId, values }) => {
    const readable = readers.get(databaseId)?.(values);
    return readable ? count + sizeOf(values) - sizeOf(readable) : count;
  }, 0);
}
