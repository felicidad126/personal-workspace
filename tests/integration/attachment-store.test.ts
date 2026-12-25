import { beforeEach, describe, expect, it, vi } from "vitest";
import { PersistenceError } from "@/core/errors";
import type { Database } from "@/infrastructure/database/db";
import { IdbAttachmentStore } from "@/infrastructure/storage/idb-attachment-store";
import { openTestDatabase } from "./support";

let db: Database;
let store: IdbAttachmentStore;
const id = crypto.randomUUID();

beforeEach(async () => {
  db = await openTestDatabase();
  store = new IdbAttachmentStore(db);
});

describe("IdbAttachmentStore", () => {
  it("menyimpan dan membaca kembali blob beserta tipenya", async () => {
    await store.put(id, new Blob(["isi file"], { type: "text/plain" }));

    const blob = await store.get(id);

    expect(blob?.type).toBe("text/plain");
    expect(await blob?.text()).toBe("isi file");
  });

  it("menerima file kosong", async () => {
    await store.put(id, new Blob([]));

    expect((await store.get(id))?.size).toBe(0);
  });

  it("tidak pernah menimpa blob yang sudah ada", async () => {
    await store.put(id, new Blob(["asli"]));

    await expect(store.put(id, new Blob(["pengganti"]))).rejects.toBeInstanceOf(
      PersistenceError,
    );
    expect(await (await store.get(id))?.text()).toBe("asli");
  });

  it("gagal dan membersihkan diri bila isi blob tidak terbaca setelah disimpan", async () => {
    const unreadable = new Blob(["rusak"]);
    vi.spyOn(unreadable, "arrayBuffer").mockRejectedValue(new Error("NotReadableError"));
    vi.spyOn(store, "get").mockResolvedValueOnce(unreadable);

    await expect(store.put(id, new Blob(["rusak"]))).rejects.toBeInstanceOf(
      PersistenceError,
    );
    expect(await db.count("attachmentBlobs")).toBe(0);
  });

  it("menghapus blob", async () => {
    await store.put(id, new Blob(["x"]));
    await store.delete(id);

    expect(await store.get(id)).toBeUndefined();
  });
});
