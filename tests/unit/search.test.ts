import { describe, expect, it } from "vitest";
import { SearchIndex } from "@/infrastructure/search/search-index";
import type { SearchReply, SearchRequest } from "@/infrastructure/search/search-protocol";
import {
  WorkerSearchEngine,
  type SearchWorker,
} from "@/infrastructure/search/worker-search-engine";
import {
  readSearchLocation,
  searchHref,
} from "@/modules/search/components/search-location";
import type { SearchDocument } from "@/modules/search/model/search-document";
import {
  excerptAround,
  highlight,
  indexTermsOf,
  wordsOf,
} from "@/modules/search/model/search-text";

const document = (id: string, fields: Partial<SearchDocument> = {}): SearchDocument => ({
  id,
  type: "note",
  title: "",
  body: "",
  tags: [],
  updatedAt: 0,
  ...fields,
});

describe("wordsOf", () => {
  it("mengabaikan huruf besar, tanda baca, dan aksen", () => {
    expect(wordsOf("Café-Latté, (No. 1250)!")).toEqual(["cafe", "latte", "no", "1250"]);
    expect(wordsOf("  …  ")).toEqual([]);
  });

  it("memotong kata yang sangat panjang", () => {
    expect(wordsOf("a".repeat(100_000))).toEqual(["a".repeat(32)]);
  });
});

describe("indexTermsOf", () => {
  it.each([
    ["dilaporkan", "laporkan"],
    ["pembelajaran", "ajaran"],
    ["pelajaran", "ajaran"],
    ["mengirim", "kirim"],
    ["penulisan", "tulisan"],
    ["menyimpan", "simpan"],
    ["pemakaian", "pakaian"],
    ["penganggaran", "anggaran"],
  ])("%s dapat ditemukan sebagai %s", (word, root) => {
    expect(indexTermsOf(word)).toContain(root);
    expect(indexTermsOf(word)).toContain(word);
  });

  it("tidak memotong kata yang terlalu pendek", () => {
    expect(indexTermsOf("dia tera beli")).toEqual(["dia", "tera", "beli"]);
  });
});

describe("highlight", () => {
  const marked = (text: string, query: string) =>
    highlight(text, wordsOf(query))
      .map((segment) => (segment.isMatch ? `[${segment.text}]` : segment.text))
      .join("");

  it("menandai awal kata yang cocok tanpa mengubah teksnya", () => {
    expect(marked("Rapat Anggaran, rapat!", "rapat ang")).toBe(
      "[Rapat] [Ang]garan, [rapat]!",
    );
    expect(marked("Tidak ada", "zebra")).toBe("Tidak ada");
    expect(marked("Tidak ada", "")).toBe("Tidak ada");
  });

  it("menandai kata dasar di dalam kata berimbuhan", () => {
    expect(marked("sudah dilaporkan", "lapor")).toBe("sudah di[lapor]kan");
  });

  it("menandai seluruh kata bila hurufnya berubah", () => {
    expect(marked("mengirim café", "kirim cafe")).toBe("[mengirim] [café]");
  });
});

describe("excerptAround", () => {
  const long = `${"awal ".repeat(60)}anggaran ${"akhir ".repeat(60)}`.trim();

  it("mengembalikan teks pendek apa adanya", () => {
    expect(excerptAround("Beli cat", ["cat"], 40)).toBe("Beli cat");
  });

  it("menampilkan bagian yang cocok, dipotong di batas kata", () => {
    const excerpt = excerptAround(long, ["anggar"], 100);
    expect(excerpt).toMatch(/^…(awal )+anggaran (akhir ?)+…$/);
    expect(excerpt.length).toBeLessThanOrEqual(102);
  });

  it("menampilkan awal teks bila yang cocok hanya judulnya", () => {
    expect(excerptAround(long, ["lain"], 20)).toBe("awal awal awal awal…");
  });

  it("tetap memuat kata yang cocok bila sebelumnya ada teks tanpa spasi", () => {
    const text = `${"x".repeat(500)} anggaran ${"y ".repeat(200)}`;
    expect(excerptAround(text, ["anggar"], 60)).toContain("anggaran");
  });
});

describe("SearchIndex", () => {
  const indexOf = (...documents: SearchDocument[]) => {
    const index = new SearchIndex();
    for (const item of documents) index.upsert(item);
    return index;
  };
  const idsFor = (index: SearchIndex, text: string) =>
    index.query({ text, limit: 10 }).hits.map(({ id }) => id);

  it("menemukan kata di judul, isi, dan tag", () => {
    const index = indexOf(
      document("judul", { title: "Anggaran" }),
      document("isi", { body: "Rincian anggaran rumah" }),
      document("tag", { tags: ["anggaran"] }),
      document("lain", { title: "Resep" }),
    );
    expect(idsFor(index, "ANGGAR").sort()).toEqual(["isi", "judul", "tag"]);
  });

  it("mencocokkan semua kata, walaupun tersebar di judul dan isi", () => {
    const index = indexOf(
      document("a", { title: "Rapat dapur", body: "Anggaran keramik" }),
      document("b", { title: "Rapat warga" }),
    );
    expect(idsFor(index, "keramik rapat")).toEqual(["a"]);
    expect(idsFor(index, "rapat zebra")).toEqual([]);
  });

  it("mencari angka secara utuh, bukan per tiga digit", () => {
    const index = indexOf(
      document("a", { body: "Nota 1250" }),
      document("b", { body: "Nota 125 dan 0" }),
    );
    expect(idsFor(index, "1250")).toEqual(["a"]);
  });

  it("mengurutkan judul, lalu yang masih aktif, lalu yang terbaru", () => {
    const index = indexOf(
      document("isi", { body: "rapat", updatedAt: 9 }),
      document("arsip", { title: "Rapat", updatedAt: 8, inactiveLabel: "Diarsipkan" }),
      document("tengah", { title: "Undangan rapat", updatedAt: 7 }),
      document("lama", { title: "Rapat warga", updatedAt: 1 }),
      document("baru", { title: "Rapat dapur", updatedAt: 2 }),
    );
    expect(idsFor(index, "rapat")).toEqual(["baru", "lama", "tengah", "arsip", "isi"]);
  });

  it("menghitung semua jenis walaupun hasilnya disaring dan dibatasi", () => {
    const index = indexOf(
      document("n1", { title: "rapat" }),
      document("n2", { title: "rapat" }),
      document("t1", { title: "rapat", type: "task" }),
    );
    const { hits, counts } = index.query({ text: "rapat", type: "note", limit: 1 });
    expect(hits).toHaveLength(1);
    expect(counts).toEqual({ note: 2, task: 1, project: 0 });
    expect(index.query({ text: " ", limit: 5 }).hits).toEqual([]);
  });

  it("mengikuti perubahan, penghapusan, dan pembangunan ulang", () => {
    const index = indexOf(
      document("a", { title: "Lama" }),
      document("b", { title: "B" }),
    );

    index.upsert(document("a", { title: "Baru" }));
    expect(idsFor(index, "lama")).toEqual([]);
    expect(idsFor(index, "baru")).toEqual(["a"]);

    index.upsert(document("a", { title: "Baru", inactiveLabel: "Selesai" }));
    expect(index.query({ text: "baru", limit: 1 }).hits[0]).toMatchObject({
      inactiveLabel: "Selesai",
    });

    index.remove("a");
    index.remove("tidak-ada");
    expect(idsFor(index, "baru")).toEqual([]);

    index.rebuild();
    expect(idsFor(index, "b")).toEqual([]);
    index.upsert(document("b", { title: "B" }));
    expect(idsFor(index, "b")).toEqual(["b"]);
  });
});

describe("WorkerSearchEngine", () => {
  function fakeWorker() {
    const target = new EventTarget();
    const requests: SearchRequest[] = [];
    const worker = {
      postMessage: (request: SearchRequest) => requests.push(request),
      addEventListener: target.addEventListener.bind(target),
    } as unknown as SearchWorker;
    return {
      requests,
      engine: new WorkerSearchEngine(worker),
      reply: (data: SearchReply) =>
        target.dispatchEvent(Object.assign(new Event("message"), { data })),
      crash: () =>
        target.dispatchEvent(Object.assign(new Event("error"), { message: "mati" })),
    };
  }
  const empty = { hits: [], counts: { note: 0, task: 0, project: 0 } };

  it("mencocokkan jawaban dengan permintaannya", async () => {
    const { engine, requests, reply } = fakeWorker();
    const removal = engine.remove("a");
    const search = engine.query({ text: "x", limit: 1 });
    const [first, second] = requests.map(({ requestId }) => requestId);

    reply({ requestId: second ?? 0, result: empty });
    await expect(search).resolves.toBe(empty);
    reply({ requestId: first ?? 0, error: "rusak" });
    await expect(removal).rejects.toThrow("rusak");
  });

  it("menggagalkan semua permintaan setelah worker berhenti", async () => {
    const { engine, requests, crash } = fakeWorker();
    const waiting = engine.rebuild();
    crash();
    await expect(waiting).rejects.toThrow("mati");
    await expect(engine.rebuild()).rejects.toThrow("mati");
    expect(requests).toHaveLength(1);
  });
});

describe("alamat hasil pencarian", () => {
  it("dapat dibaca kembali", () => {
    for (const location of [
      { text: "a & b?c#d", type: "task" as const },
      { text: "50% dari 100+", type: undefined },
      { text: "", type: undefined },
    ]) {
      expect(readSearchLocation(searchHref(location))).toEqual(location);
    }
  });

  it("mengabaikan jenis yang tidak dikenal", () => {
    expect(readSearchLocation("#/search?q=x&type=lain")).toEqual({
      text: "x",
      type: undefined,
    });
  });
});
