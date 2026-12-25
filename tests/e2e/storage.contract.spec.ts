import { expect } from "@playwright/test";
import type * as DbModule from "@/infrastructure/database/db";
import type * as AttachmentModule from "@/infrastructure/storage/idb-attachment-store";
import { test } from "./support";

/**
 * Perilaku yang tidak dapat dijamin `fake-indexeddb`: umur transaksi `versionchange`,
 * penyimpanan Blob, dan data yang bertahan setelah halaman dimuat ulang.
 */

const DB = "/src/infrastructure/database/db.ts";
const ATTACHMENTS = "/src/infrastructure/storage/idb-attachment-store.ts";

test.beforeEach(async ({ page }) => {
  await page.goto("/favicon.svg");
});

test("migrasi async berurutan berjalan dalam satu upgrade", async ({ page }) => {
  const result = await page.evaluate(async (dbModule) => {
    const { openDatabase } = (await import(dbModule)) as typeof DbModule;
    const db = await openDatabase({
      name: "contract-upgrade",
      migrations: [
        (upgrading) => {
          upgrading.createObjectStore("notes", { keyPath: "id" });
        },
        async (_upgrading, tx) => {
          await tx.objectStore("notes").put({ id: "a" });
        },
        async (_upgrading, tx) => {
          const row = (await tx.objectStore("notes").get("a")) as object;
          await tx.objectStore("notes").put({ ...row, migrated: true });
        },
      ],
    });
    return { version: db.version, rows: (await db.getAll("notes" as never)) as unknown };
  }, DB);

  expect(result).toEqual({ version: 3, rows: [{ id: "a", migrated: true }] });
});

test("migrasi yang gagal mengembalikan database ke keadaan semula", async ({ page }) => {
  const result = await page.evaluate(async (dbModule) => {
    const { openDatabase } = (await import(dbModule)) as typeof DbModule;
    const name = "contract-rollback";
    const first = (upgrading: { createObjectStore: (store: string) => unknown }) => {
      upgrading.createObjectStore("notes");
    };
    (await openDatabase({ name, migrations: [first] })).close();

    const message = await openDatabase({
      name,
      migrations: [
        first,
        async (upgrading, tx) => {
          upgrading.createObjectStore("baru");
          await tx.objectStore("notes").put("x", "x");
          throw new Error("migrasi gagal");
        },
      ],
    }).then(
      () => "berhasil",
      (error: unknown) => ((error as Error).cause as Error).message,
    );

    const db = await openDatabase({ name, migrations: [first] });
    return { message, version: db.version, stores: [...db.objectStoreNames] };
  }, DB);

  expect(result).toEqual({ message: "migrasi gagal", version: 1, stores: ["notes"] });
});

test("blob tetap terbaca setelah halaman dimuat ulang", async ({ page }) => {
  const id = "6f1c2f0e-6f0b-4c53-9c9b-0d9d5a5f3a11";
  const modules = { db: DB, attachments: ATTACHMENTS };

  await page.evaluate(
    async ({ modules, id }) => {
      const { openDatabase } = (await import(modules.db)) as typeof DbModule;
      const { IdbAttachmentStore } = (await import(
        modules.attachments
      )) as typeof AttachmentModule;
      const bytes = new Uint8Array(2 * 1024 * 1024).fill(7);
      await new IdbAttachmentStore(await openDatabase()).put(
        id,
        new Blob([bytes], { type: "image/png" }),
      );
    },
    { modules, id },
  );
  await page.reload();
  const blob = await page.evaluate(
    async ({ modules, id }) => {
      const { openDatabase } = (await import(modules.db)) as typeof DbModule;
      const { IdbAttachmentStore } = (await import(
        modules.attachments
      )) as typeof AttachmentModule;
      const stored = await new IdbAttachmentStore(await openDatabase()).get(id);
      const bytes = new Uint8Array((await stored?.arrayBuffer()) ?? new ArrayBuffer());
      return {
        type: stored?.type,
        size: bytes.length,
        intact: bytes.every((byte) => byte === 7),
      };
    },
    { modules, id },
  );

  expect(blob).toEqual({ type: "image/png", size: 2 * 1024 * 1024, intact: true });
});
