import { strFromU8, strToU8, unzipSync, zipSync, type Zippable } from "fflate";
import type { ID } from "@/core/types";
import { STORE_NAMES } from "@/core/types";
import type { Database } from "@/infrastructure/database/db";
import type { WorkspaceDB } from "@/infrastructure/database/schema";

const at = Date.UTC(2026, 11, 24, 3);
export const WORKSPACE = "00000000-0000-4000-8000-000000000001";
export const id = (n: number): ID =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const base = (n: number) => ({
  id: id(n),
  workspaceId: WORKSPACE,
  createdAt: at + n,
  updatedAt: at + 2 * n,
  rev: n,
});

/** ZIP di dalam lampiran memuat penanda yang sama dengan ZIP backup-nya. */
export const NESTED_ZIP = zipSync({ "data/pages.json": strToU8("[]") }, { level: 0 });
export const PHOTO = new Uint8Array(300_000).map((_, index) => (index * 7919) % 251);

/** Satu contoh untuk setiap store, dengan semua relasi dan field opsional terisi. */
export async function seedEverything(db: Database): Promise<void> {
  const [project, page, parent, database, column, photo, archive] = [
    2, 3, 4, 5, 6, 7, 8,
  ].map(id) as [ID, ID, ID, ID, ID, ID, ID];
  const put = async (store: keyof WorkspaceDB & string, ...rows: unknown[]) => {
    for (const row of rows) await db.put(store as never, row as never);
  };
  await put("workspaces", { id: WORKSPACE, name: "Rumah", createdAt: at, updatedAt: at });
  await put("projects", {
    ...base(2),
    name: "Renovasi",
    description: "Dapur & “teras” 🏡",
    status: "active",
    archived: false,
    color: "green",
    startDate: Date.UTC(2026, 11, 1),
  });
  await put(
    "pages",
    {
      ...base(3),
      title: "Rencana <b>cat</b>",
      tags: ["rumah", "cat putih"],
      projectId: project,
      pinned: true,
      archived: false,
      schemaVersion: 1,
      content: {
        type: "doc",
        content: [
          { type: "paragraph", content: [{ type: "text", text: "Halo\u2028é漢字\n" }] },
          { type: "attachmentImage", attrs: { attachmentId: photo } },
          { type: "attachmentFile", attrs: { attachmentId: archive } },
        ],
      },
    },
    {
      ...base(20),
      title: "",
      tags: [],
      pinned: false,
      archived: true,
      schemaVersion: 1,
      content: { type: "doc", content: [{ type: "paragraph" }] },
    },
  );
  await put(
    "tasks",
    {
      ...base(4),
      title: "Beli cat",
      status: "in_progress",
      priority: "high",
      projectId: project,
      pageId: page,
      dueDate: Date.UTC(2026, 11, 31),
      position: 1.5,
    },
    {
      ...base(9),
      title: "Pilih warna",
      status: "done",
      priority: "low",
      parentTaskId: parent,
      completedAt: at,
      position: 2,
    },
  );
  await put("databases", {
    ...base(5),
    name: "Belanja",
    properties: [{ id: column, name: "Harga", type: "number" }],
  });
  await put(
    "databaseRecords",
    { ...base(10), databaseId: database, values: { [column]: 12_500.75 }, position: 1 },
    { ...base(11), databaseId: database, values: {}, position: 2 },
  );
  await put("databaseViews", {
    ...base(12),
    databaseId: database,
    name: "Tabel",
    type: "table",
    filters: [{ propertyId: column, operator: "greater_than", value: 10 }],
    sorts: [{ propertyId: column, direction: "desc" }],
    visibleProperties: [column],
  });
  await put(
    "attachments",
    { ...base(7), pageId: page, name: "foto.png", mimeType: "image/png", size: 300_000 },
    {
      ...base(8),
      projectId: project,
      name: "arsip.zip",
      mimeType: "application/zip",
      size: NESTED_ZIP.length,
    },
  );
  await put(
    "attachmentBlobs",
    { id: photo, blob: new Blob([PHOTO], { type: "image/png" }) },
    { id: archive, blob: new Blob([NESTED_ZIP], { type: "application/zip" }) },
  );
  await put("revisions", {
    id: id(13),
    workspaceId: WORKSPACE,
    pageId: page,
    content: { type: "doc" },
    createdAt: at,
  });
  await put("settings", { key: "theme", value: "dark", updatedAt: at });
  await put("metadata", { key: "defaultWorkspaceId", value: WORKSPACE, updatedAt: at });
}

/** Seluruh isi database selain metadata, dengan isi lampiran sebagai byte. */
export async function dump(db: Database): Promise<Record<string, unknown>> {
  const result: Record<string, unknown> = {};
  for (const store of STORE_NAMES) {
    if (store === "metadata") continue;
    if (store !== "attachmentBlobs") {
      result[store] = await db.getAll(store);
      continue;
    }
    result[store] = await Promise.all(
      (await db.getAll(store)).map(async ({ id: key, blob }) => ({
        id: key,
        type: blob.type,
        bytes: Buffer.from(await blob.arrayBuffer()).toString("base64"),
      })),
    );
  }
  return result;
}

export const bytesOf = async (blob: Blob): Promise<Uint8Array<ArrayBuffer>> =>
  new Uint8Array(await blob.arrayBuffer());

type JsonEdit = (value: never) => unknown;

/**
 * Membongkar backup, mengubah file di dalamnya, lalu menyusunnya kembali menjadi ZIP yang
 * sah. `undefined` menghapus file, dan fungsi mengubah isi JSON-nya.
 */
export async function tamper(
  file: Blob,
  edits: Record<string, Uint8Array | JsonEdit | undefined>,
): Promise<Blob> {
  const files: Zippable = unzipSync(await bytesOf(file));
  for (const [name, edit] of Object.entries(edits)) {
    if (edit === undefined) Reflect.deleteProperty(files, name);
    else if (typeof edit !== "function") files[name] = edit;
    else {
      const current = JSON.parse(strFromU8(files[name] as Uint8Array)) as never;
      files[name] = strToU8(JSON.stringify(edit(current)));
    }
  }
  return new Blob([zipSync(files)]);
}
