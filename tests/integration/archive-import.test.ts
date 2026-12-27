// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { FileRejectedError, InputError } from "@/core/errors";
import { createEventBus, type DomainEvent } from "@/core/events";
import { createDataServices, type DataServices } from "@/app/data-services";
import { openArchive } from "@/infrastructure/backup/archive";
import type { AttachmentStore } from "@/modules/attachments/model/attachment-store";
import type { Page } from "@/modules/notes/model/page";
import { PageTree } from "@/modules/notes/model/page-tree";
import {
  plainTextOf,
  walkNodes,
  type RichTextNode,
} from "@/modules/notes/model/rich-text";
import { importArchive } from "@/modules/notes/services/archive-import";
import { docmostFiles, PNG_BYTES, zipOf } from "../docmost-export";
import { openTestDatabase } from "./support";

let services: DataServices;

beforeEach(async () => {
  const events = createEventBus<DomainEvent>(() => undefined);
  const onError = (error: unknown) => {
    throw error;
  };
  // Blob buatan happy-dom tidak dapat disalin ke IndexedDB tiruan.
  const blobs = new Map<string, Blob>();
  const attachmentStore: AttachmentStore = {
    put: (id, blob) => Promise.resolve(void blobs.set(id, blob)),
    get: (id) => Promise.resolve(blobs.get(id)),
    delete: (id) => Promise.resolve(void blobs.delete(id)),
  };
  const db = await openTestDatabase();
  services = await createDataServices(db, events, onError, { attachmentStore });
});

const importZip = async (files: Record<string, string | Uint8Array>, name = "Arsip") =>
  importArchive(await openArchive(new Blob([zipOf(files)])), name, services);

const pagesByTitle = async (): Promise<Map<string, Page>> =>
  new Map((await services.notes.list()).map((page) => [page.title, page]));

const typesOf = ({ content }: Page): string[] =>
  (content.content ?? []).map(({ type }) => type);
const nodesOf = (page: Page, type: string): RichTextNode[] =>
  [...walkNodes(page.content)].filter((node) => node.type === type);

describe("impor ekspor Docmost", () => {
  it("membawa susunan, urutan, dan tanggal halaman", async () => {
    const onProgress = vi.fn();
    const archive = await openArchive(new Blob([zipOf(docmostFiles())]));
    const result = await importArchive(archive, "Rumah", { ...services, onProgress });

    const tree = new PageTree(await services.notes.list());
    expect(tree.roots.map(({ id, title }) => [id, title])).toEqual([
      [result.rootId, "Rumah"],
    ]);
    expect(
      tree
        .descendantsOf(result.rootId)
        .map(({ id, title }) => [tree.parentOf(id)?.title, title]),
    ).toEqual([
      ["Rumah", "Resep"],
      ["Rumah", "Panduan Server"],
      ["Panduan Server", "Pasang & atur"],
      ["Panduan Server", "Cadangan"],
    ]);
    const pages = await pagesByTitle();
    expect(pages.get("Cadangan")).toMatchObject({
      createdAt: Date.UTC(2026, 2, 1),
      updatedAt: Date.UTC(2026, 2, 2),
    });
    expect(result.pages).toBe(5);
    expect(onProgress).toHaveBeenLastCalledWith(1);
  });

  it("menghubungkan tautan, gambar, dan lampiran", async () => {
    const result = await importZip(docmostFiles());
    const pages = await pagesByTitle();
    const guide = pages.get("Panduan Server");
    const install = pages.get("Pasang & atur");
    const backup = pages.get("Cadangan");
    if (!guide || !install || !backup) throw new Error("halaman tidak lengkap");

    expect(nodesOf(guide, "pageLink").map(({ attrs }) => attrs?.pageId)).toEqual([
      install.id,
      backup.id,
    ]);
    expect(plainTextOf(guide.content)).toContain("lalu baca langkah cadangan ( ).");
    expect(nodesOf(install, "pageLink")[0]?.attrs?.pageId).toBe(guide.id);
    expect(typesOf(guide)).toEqual([
      "paragraph",
      "attachmentImage",
      "attachmentFile",
      "blockquote",
      "taskList",
      "details",
      "paragraph",
      "paragraph",
    ]);

    const [image] = nodesOf(guide, "attachmentImage");
    const attachment = await services.attachments.get(String(image?.attrs?.attachmentId));
    expect(attachment).toMatchObject({
      name: "denah rak.png",
      mimeType: "image/png",
      pageId: guide.id,
    });
    const blob = await services.attachments.getBlob(attachment?.id ?? "");
    expect(new Uint8Array((await blob?.arrayBuffer()) ?? [])).toEqual(PNG_BYTES);
    expect(image?.attrs?.alt).toBe("Denah");

    expect(result.attachments).toBe(2);
    expect(result.skipped).toEqual([
      { name: "diagram.drawio.svg", reason: "unsupported" },
      { name: "hilang.png", reason: "missing" },
      { name: "diagram.drawio.svg", reason: "unused" },
    ]);
    expect(plainTextOf(install.content)).toContain("diagram.drawio.svg hilang.png");
  });

  it("menjaga isi yang khas Docmost", async () => {
    await importZip(docmostFiles());
    const pages = await pagesByTitle();
    const guide = plainTextOf(pages.get("Panduan Server")?.content ?? { type: "doc" });
    expect(guide).toContain("Jangan matikan server saat memperbarui. satu");
    expect(guide).not.toContain(":::");
    expect(guide).toContain("catatan kaki[^1]. [^1]: Sumber");
    expect(plainTextOf(pages.get("Cadangan")?.content ?? { type: "doc" })).toBe(
      ":::info [^1]: tetap",
    );
  });

  it("membawa satu halaman beserta subhalamannya dengan nama apa adanya", async () => {
    const page = (position: string, parentPath: string | null) => ({
      position,
      parentPath,
    });
    const result = await importZip({
      "Kumpulan Resep.md": [
        "# Kumpulan Resep",
        "| Resep | Porsi |\n| --- | --- |\n| [Kue 1/2](Kumpulan%20Resep/Kue%2012%20%28manis%2C%20asin%29.md) | 1–2 |",
        "1. Siapkan\n  - tepung\n    1. ayak\n2. Panggang\n  1. panaskan\n3. Sajikan",
      ].join("\n\n"),
      "docmost-metadata.json": JSON.stringify({
        source: "docmost",
        version: "0.98.1",
        pages: {
          "Kumpulan%20Resep.md": page("aF9TS", null),
          "Kumpulan%20Resep/Untuk%201%E2%80%932%20orang.md": page(
            "aD82N",
            "Kumpulan%20Resep.md",
          ),
          "Kumpulan%20Resep/Kue%2012%20(manis%2C%20asin).md": page(
            "a14yP",
            "Kumpulan%20Resep.md",
          ),
        },
      }),
      "Kumpulan Resep/": "",
      "Kumpulan Resep/Untuk 1–2 orang.md": "# Untuk 1–2 orang\n\nSedikit",
      "Kumpulan Resep/Kue 12 (manis, asin).md": "# Kue 1/2 (manis, asin)\n\nBanyak",
    });

    const tree = new PageTree(await services.notes.list());
    expect(tree.roots.map(({ title }) => title)).toEqual(["Kumpulan Resep"]);
    expect(tree.descendantsOf(result.rootId).map(({ title }) => title)).toEqual([
      "Kue 1/2 (manis, asin)",
      "Untuk 1–2 orang",
    ]);

    const pages = await pagesByTitle();
    const root = pages.get("Kumpulan Resep");
    const cake = pages.get("Kue 1/2 (manis, asin)");
    if (!root || !cake) throw new Error("halaman tidak lengkap");
    expect(nodesOf(root, "pageLink").map(({ attrs }) => attrs?.pageId)).toEqual([
      cake.id,
    ]);
    expect(typesOf(root)).toEqual(["table", "orderedList"]);
    expect(
      nodesOf(root, "orderedList").map(({ content }) =>
        content?.map((item) => plainTextOf(item)),
      ),
    ).toEqual([
      ["Siapkan tepung ayak", "Panggang panaskan", "Sajikan"],
      ["ayak"],
      ["panaskan"],
    ]);
  });
});

describe("importArchive", () => {
  it("menempatkan lampiran tanpa memotong kalimatnya", async () => {
    await importZip({
      "A.md":
        "Baca [laporan akhir](x.pdf) dulu.\n\n[Kontrak](x.pdf)\n\nteks ![](y.png) lanjut\n\n- [x.pdf](x.pdf)",
      "x.pdf": "isi",
      "y.png": PNG_BYTES,
    });
    const page = (await pagesByTitle()).get("A");
    const outline = (page?.content.content ?? []).map((node) =>
      node.type === "attachmentFile" || node.type === "attachmentImage"
        ? node.type
        : plainTextOf(node),
    );
    expect(outline).toEqual([
      "Baca laporan akhir dulu.",
      "attachmentFile",
      "Kontrak",
      "attachmentFile",
      "teks",
      "attachmentImage",
      "lanjut",
      "",
    ]);
    const [item] = nodesOf(page as Page, "listItem");
    expect(item?.content?.map(({ type }) => type)).toEqual([
      "paragraph",
      "attachmentFile",
    ]);
    expect(await services.attachments.list()).toHaveLength(2);
  });

  it("menjaga judul blok lipat yang memuat tautan dan gambar", async () => {
    const summary =
      '<img src="files/a/foto.png"> Lihat <a href="Resep.md">resepnya</a> atau <a href="files/b/manual.pdf">manual.pdf</a>';
    const result = await importZip({
      "Induk.md": `# Induk\n\n<details>\n<summary>${summary}</summary>\n\nIsinya\n\n</details>`,
      "Resep.md": "# Resep",
      "files/a/foto.png": PNG_BYTES,
      "files/b/manual.pdf": "%PDF-1.7 isi",
    });
    expect(result).toMatchObject({ attachments: 2, skipped: [] });

    const pages = await pagesByTitle();
    const [details] = pages.get("Induk")?.content.content ?? [];
    const [title, content] = details?.content ?? [];
    expect(title && plainTextOf(title).trim()).toBe("Lihat resepnya atau manual.pdf");
    expect(new Set(content?.content?.map(({ type }) => type))).toEqual(
      new Set(["attachmentImage", "attachmentFile", "paragraph"]),
    );
    expect([...walkNodes(content ?? { type: "doc" })]).toContainEqual(
      expect.objectContaining({
        type: "pageLink",
        attrs: { pageId: pages.get("Resep")?.id },
      }),
    );
  });

  it("tidak mempercayai ID yang tertulis di dalam file", async () => {
    await importZip({
      "A.html":
        '<p>a</p><img data-attachment-image="x" alt="b"><a data-page-link="x">c</a><div data-attachment-file="x">d</div>',
    });
    const page = (await pagesByTitle()).get("A");
    expect(plainTextOf(page?.content ?? { type: "doc" })).toBe("a bc d");
    expect(
      [...walkNodes(page?.content ?? { type: "doc" })].map(({ type }) => type),
    ).not.toContain("attachmentImage");
  });

  it("tidak menyimpan halaman apa pun bila satu filenya rusak", async () => {
    const bytes = zipOf({ "A.md": "aman", "B.md": new Uint8Array([0xff, 0xfe, 0x00]) });
    const archive = await openArchive(new Blob([bytes]));
    await expect(importArchive(archive, "x", services)).rejects.toThrow(InputError);
    expect(await services.notes.list()).toEqual([]);
  });

  it("menolak file yang bukan ZIP, ZIP terpotong, dan ZIP tanpa catatan", async () => {
    await expect(openArchive(new Blob(["bukan zip"]))).rejects.toThrow("bukan ZIP");
    const bytes = zipOf(docmostFiles());
    await expect(openArchive(new Blob([bytes.slice(0, 900)]))).rejects.toThrow(
      "tidak lengkap",
    );
    await expect(importZip({ "foto.png": PNG_BYTES })).rejects.toThrow("tidak berisi");
    await expect(importZip({ "A.md": "a".repeat(5_000_001) })).rejects.toThrow(
      FileRejectedError,
    );
  });
});
