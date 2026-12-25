import { beforeEach, describe, expect, it, vi } from "vitest";
import { PersistenceError, ValidationError } from "@/core/errors";
import type { Database } from "@/infrastructure/database/db";
import { IdbEntityRepository } from "@/infrastructure/database/repositories/entity-repository";
import { IdbAttachmentStore } from "@/infrastructure/storage/idb-attachment-store";
import { AttachmentService } from "@/modules/attachments";
import { cleanFileName, inspectFile } from "@/modules/attachments/model/file-type";
import { openTestDatabase, WORKSPACE_ID } from "./support";

const DAY = 24 * 60 * 60 * 1000;
const file = (name: string, content = "isi", type = "") =>
  new File([content], name, { type });

describe("inspectFile", () => {
  it("menentukan jenis dari ekstensi, bukan dari pengakuan file", () => {
    expect(inspectFile(file("Foto.PNG", "x", "text/html"))).toEqual({
      name: "Foto.PNG",
      mimeType: "image/png",
    });
  });

  it.each([
    ["halaman.html", "isi", "unsupported"],
    ["logo.svg", "isi", "unsupported"],
    ["tanpa-ekstensi", "isi", "unsupported"],
    ["foto.png.exe", "isi", "unsupported"],
    ["nama.constructor", "isi", "unsupported"],
    ["kosong.txt", "", "empty"],
  ])("menolak %s", (name, content, reason) => {
    expect(() => inspectFile(file(name, content))).toThrow(
      expect.objectContaining({ reason }) as Error,
    );
  });

  it("menolak file di atas batas ukuran", () => {
    const large = file("besar.zip");
    Object.defineProperty(large, "size", { value: 25_000_001 });

    expect(() => inspectFile(large)).toThrow(
      expect.objectContaining({ reason: "too-large" }) as Error,
    );
  });

  it.each([
    ["../../rahasia.txt", "rahasia.txt"],
    ["C:\\data\\a.txt", "a.txt"],
    ['la"por|an?.pdf', "laporan.pdf"],
    [`${"a".repeat(300)}.pdf`, `${"a".repeat(196)}.pdf`],
  ])("membersihkan nama %s", (input, expected) => {
    expect(cleanFileName(input)).toBe(expected);
  });
});

describe("AttachmentService", () => {
  let db: Database;
  let now: number;
  let references: Set<string>;
  let attachments: IdbEntityRepository<"attachments">;
  let store: IdbAttachmentStore;
  let service: AttachmentService;

  beforeEach(async () => {
    db = await openTestDatabase();
    now = 10 * DAY;
    references = new Set();
    const clock = () => now;
    attachments = new IdbEntityRepository(db, "attachments", {
      clock,
      onInvalidRecord: vi.fn(),
    });
    store = new IdbAttachmentStore(db);
    service = new AttachmentService({
      workspaceId: WORKSPACE_ID,
      attachments,
      store,
      references: { listAttachmentReferences: () => Promise.resolve(references) },
      clock,
    });
  });

  it("menyimpan metadata dan isi dengan jenis yang ditentukan aplikasi", async () => {
    const saved = await service.add(file("a.txt", "halo", "text/html"), {});

    expect(await service.get(saved.id)).toEqual(saved);
    expect(saved).toMatchObject({ name: "a.txt", mimeType: "text/plain", size: 4 });
    const blob = await service.getBlob(saved.id);
    expect(blob?.type).toBe("text/plain");
    expect(await blob?.text()).toBe("halo");
  });

  it("tidak meninggalkan isi bila metadata gagal disimpan", async () => {
    vi.spyOn(attachments, "create").mockRejectedValueOnce(new PersistenceError("gagal"));

    await expect(service.add(file("a.txt"), {})).rejects.toThrow(PersistenceError);

    expect(await db.count("attachmentBlobs")).toBe(0);
  });

  it("hanya membersihkan lampiran tanpa rujukan yang lebih tua dari 24 jam", async () => {
    const used = await service.add(file("dipakai.txt"), {});
    await service.add(file("lama.txt", "12345"), {});
    now += DAY + 1;
    const recent = await service.add(file("baru.txt"), {});
    references.add(used.id);

    expect(await service.collectGarbage()).toEqual({ count: 1, bytes: 5 });

    const left = (await attachments.list()).map(({ id }) => id).sort();
    expect(left).toEqual([used.id, recent.id].sort());
    expect((await db.getAllKeys("attachmentBlobs")).sort()).toEqual(left);
  });

  it("tidak menghapus apa pun bila rujukan tidak dapat dihitung", async () => {
    await service.add(file("a.txt"), {});
    now += DAY + 1;
    const failing = new AttachmentService({
      workspaceId: WORKSPACE_ID,
      attachments,
      store,
      references: {
        listAttachmentReferences: () => Promise.reject(new ValidationError("rusak")),
      },
      clock: () => now,
    });

    await expect(failing.collectGarbage()).rejects.toThrow(ValidationError);
    expect(await db.count("attachmentBlobs")).toBe(1);
  });
});
