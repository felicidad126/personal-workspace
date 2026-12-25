import { cpus } from "node:os";
import { expect, type Page } from "@playwright/test";
import { editorOf, headingOf, test } from "./support";

/**
 * Mengukur target non-fungsional di docs/personal-workspace-planning.md §12 dengan
 * `npm run benchmark`. Angkanya hanya berarti bila tidak ada pekerjaan berat lain di
 * perangkat yang sama.
 */
const DATASET = { notes: 2000, tasks: 5000, projects: 100, rows: 2000, attachments: 200 };
const TARGETS_MS = {
  "Muat pertama, kosong": 2000,
  "Muat dengan data": 2000,
  "Ketik sampai hasil cari tergambar": 200,
  "Simpan catatan": 500,
  "Simpan tugas": 500,
};
const RUNS = 5;

/** Mengisi database langsung, dengan teks acak yang selalu sama. */
function seed(size: typeof DATASET): Promise<{ note: string; database: string }> {
  const VOCABULARY =
    "rapat anggaran belanja laporan gudang barang pelanggan jadwal minggu rencana rumah sekolah pelajaran keuangan tagihan listrik perjalanan keluarga kesehatan resep penjualan mesin kendaraan asuransi pajak".split(
      " ",
    );
  let state = 7;
  const random = (max: number) =>
    (state = (state * 1_103_515_245 + 12_345) % 2_147_483_648) % max;
  const text = (words: number) =>
    Array.from({ length: words }, () =>
      random(4) ? VOCABULARY[random(VOCABULARY.length)] : random(1e6).toString(36),
    ).join(" ");
  const now = Date.now();
  const today = Math.floor(now / 864e5) * 864e5;

  return new Promise((resolve, reject) => {
    const open = indexedDB.open("personal-workspace-db");
    open.onsuccess = () => {
      const tx = open.result.transaction([...open.result.objectStoreNames], "readwrite");
      const workspaces = tx.objectStore("workspaces").getAll();
      const database = crypto.randomUUID();
      let note = "";
      workspaces.onsuccess = () => {
        const workspaceId = (workspaces.result as { id: string }[])[0]?.id;
        const put = (
          store: string,
          age: number,
          fields: object,
          id = crypto.randomUUID(),
        ) => {
          const at = now - age * 36e5;
          const base = { id, workspaceId, createdAt: at, updatedAt: at, rev: 1 };
          tx.objectStore(store).put({ ...base, ...fields });
          return id as string;
        };
        const projects = Array.from({ length: size.projects }, (_, index) =>
          put("projects", index, { name: text(2), status: "active", archived: false }),
        );
        const projectOf = (index: number) =>
          index % 3 ? { projectId: projects[index % projects.length] } : {};
        for (let index = 0; index < size.notes; index += 1) {
          const content: object[] = Array.from({ length: 5 }, () => ({
            type: "paragraph",
            content: [{ type: "text", text: text(60) }],
          }));
          const id = crypto.randomUUID();
          if (index < size.attachments) {
            const attachmentId = crypto.randomUUID();
            const bytes = new Uint8Array(250_000 + random(100_000));
            crypto.getRandomValues(bytes.subarray(0, 65_536));
            const file = { name: `berkas-${index}.pdf`, mimeType: "application/pdf" };
            put(
              "attachments",
              index,
              { ...file, pageId: id, size: bytes.length },
              attachmentId,
            );
            tx.objectStore("attachmentBlobs").put({
              id: attachmentId,
              blob: new Blob([bytes], { type: file.mimeType }),
            });
            content.push({ type: "attachmentFile", attrs: { attachmentId } });
          }
          put(
            "pages",
            index,
            {
              title: text(4),
              content: { type: "doc", content },
              tags: [VOCABULARY[index % 9]],
              pinned: false,
              archived: false,
              schemaVersion: 1,
              ...projectOf(index),
            },
            id,
          );
          if (index === 0) note = id;
        }
        for (let index = 0; index < size.tasks; index += 1) {
          put("tasks", 0, {
            title: text(5),
            priority: "medium",
            position: index,
            ...(index % 5 < 2
              ? { status: "done", completedAt: now }
              : { status: "todo" }),
            ...(index % 3 && { dueDate: today + (random(400) - 200) * 864e5 }),
            ...projectOf(index),
          });
        }
        const columns = (["text", "number", "checkbox", "date", "url"] as const).map(
          (type) => ({ id: crypto.randomUUID(), name: type, type }),
        );
        put("databases", 0, { name: "Inventaris", properties: columns }, database);
        put("databaseViews", 0, {
          databaseId: database,
          name: "Tabel",
          type: "table",
          filters: [],
          sorts: [],
          visibleProperties: columns.map(({ id }) => id),
        });
        for (let index = 0; index < size.rows; index += 1) {
          const values = [
            text(3),
            random(1e5),
            index % 2 === 0,
            today,
            "https://contoh.id/",
          ];
          put("databaseRecords", 0, {
            databaseId: database,
            position: index,
            values: Object.fromEntries(columns.map(({ id }, at) => [id, values[at]])),
          });
        }
      };
      tx.oncomplete = () => {
        open.result.close();
        resolve({ note, database });
      };
      tx.onabort = () => {
        reject(new Error("Dataset gagal ditulis"));
      };
    };
  });
}

/** Menunggu `selector` memuat `text`, lalu waktu sejak halaman mulai dimuat. */
const timeUntil = async (page: Page, selector: string, text = ""): Promise<number> => {
  const handle = await page.waitForFunction(
    ([css, expected]) =>
      [...document.querySelectorAll(css)].some((element) =>
        element.textContent.includes(expected),
      ) && performance.now(),
    [selector, text] as const,
  );
  return Number(await handle.jsonValue());
};

/** Waktu dari `act` sampai `selector` memuat `text` dan frame-nya selesai digambar. */
const measure = (
  page: Page,
  act: { hash: string } | { input: string; value: string },
  selector: string,
  text = "",
): Promise<number> =>
  page.evaluate(
    ([action, css, expected]) =>
      new Promise<number>((resolve) => {
        const start = performance.now();
        const before = document.querySelector(css);
        if ("hash" in action) location.hash = action.hash;
        else {
          const input = document.querySelector<HTMLInputElement>(action.input);
          if (!input) throw new Error(`${action.input} tidak ada`);
          input.value = action.value;
          input.dispatchEvent(new Event("input", { bubbles: true }));
        }
        const check = () => {
          const found = [...document.querySelectorAll(css)];
          const isDone =
            (!("hash" in action) || found[0] !== before) &&
            found.some((element) => element.textContent.includes(expected));
          if (isDone || performance.now() - start > 10_000) {
            // Tugas setelah frame ini baru berjalan sesudah hasilnya digambar.
            setTimeout(() => {
              resolve(performance.now() - start);
            });
          } else requestAnimationFrame(check);
        };
        requestAnimationFrame(check);
      }),
    [act, selector, text] as const,
  );

const median = (values: number[]): number =>
  [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? NaN;

for (const slowdown of [1, 4]) {
  test(`target non-fungsional, CPU ÷${slowdown}`, async ({
    page,
    context,
    browserName,
    openProfile,
  }) => {
    test.skip(slowdown > 1 && browserName !== "chromium", "Hanya Chromium yang bisa");
    test.setTimeout(180_000);
    const results: Record<string, number[]> = {};
    const record = (name: string, value: number) => (results[name] ??= []).push(value);
    const slowDown = async (target: Page) => {
      if (slowdown === 1) return;
      const session = await target.context().newCDPSession(target);
      await session.send("Emulation.setCPUThrottlingRate", { rate: slowdown });
    };

    for (let run = 0; run < RUNS; run += 1) {
      const fresh = await openProfile();
      const first = await fresh.newPage();
      await slowDown(first);
      await first.goto("/");
      record(
        "Muat pertama, kosong",
        await timeUntil(first, "main", "Belum ada yang dirangkum"),
      );
      await fresh.close();
    }

    await page.goto("/");
    await expect(headingOf(page)).toHaveText("Dashboard");
    const { note, database } = await page.evaluate(seed, DATASET);
    await page.close();

    for (let run = 0; run < RUNS; run += 1) {
      const loaded = await context.newPage();
      await slowDown(loaded);
      await loaded.addInitScript(() => {
        const gaps: number[] = [];
        let last = performance.now();
        const tick = () => {
          gaps.push(performance.now() - last);
          last = performance.now();
          requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
        Object.assign(window, { gaps });
      });
      await loaded.goto("/");
      record("Muat dengan data", await timeUntil(loaded, "main", "Catatan terbaru"));
      // Index dibangun di latar belakang; jeda frame sesudah halaman tampil berasal darinya.
      await loaded.evaluate(() => {
        (window as unknown as { gaps: number[] }).gaps.length = 0;
        location.hash = "#/search?q=anggaran";
      });
      await timeUntil(loaded, "main mark");
      const ready = await loaded.waitForFunction(
        () =>
          !document.querySelector("main")?.textContent.includes("masih disiapkan") &&
          performance.now(),
      );
      record("Index siap sejak dimuat", Number(await ready.jsonValue()));
      record(
        "Jeda frame terpanjang selama pengindeksan",
        await loaded.evaluate(() =>
          Math.max(...(window as unknown as { gaps: number[] }).gaps),
        ),
      );
      await loaded.close();
    }

    const tab = await context.newPage();
    await slowDown(tab);
    await tab.goto("/#/search");
    await timeUntil(tab, "#search-input");
    await tab.goto("/#/search?q=anggaran");
    await timeUntil(tab, "main mark");
    for (const query of ["rapat", "lapor", "jadwal ming", "pajak", "gudang bar"]) {
      const [word = ""] = query.split(" ");
      record(
        "Ketik sampai hasil cari tergambar",
        await measure(tab, { input: "#search-input", value: query }, "main mark", word),
      );
      await tab.waitForTimeout(400);
    }

    for (let run = 0; run < RUNS; run += 1) {
      for (const [name, hash, selector, text] of [
        ["Buka Notes", "#/notes", ".note-item", ""],
        ["Buka satu catatan", `#/notes/${note}`, ".ProseMirror p", ""],
        ["Buka Tasks", "#/tasks", "main .task-title", ""],
        ["Buka tabel 2.000 baris", `#/databases/${database}`, "[data-row]", ""],
        ["Buka Dashboard", "#/", ".dashboard-columns", ""],
      ] as const) {
        record(name, await measure(tab, { hash }, selector, text));
      }
    }

    await tab.goto(`/#/notes/${note}`);
    await editorOf(tab).click();
    for (let run = 0; run < RUNS; run += 1) {
      // Dari penulisan sampai transaksinya selesai, tanpa jeda ketik yang disengaja.
      const saved = tab.evaluate(
        () =>
          new Promise<number>((resolve) => {
            // eslint-disable-next-line @typescript-eslint/unbound-method -- dipanggil dengan `apply`
            const { put } = IDBObjectStore.prototype;
            IDBObjectStore.prototype.put = function (...args) {
              if (this.name !== "pages") return put.apply(this, args);
              IDBObjectStore.prototype.put = put;
              const start = performance.now();
              this.transaction.addEventListener("complete", () => {
                resolve(performance.now() - start);
              });
              return put.apply(this, args);
            };
          }),
      );
      await tab.keyboard.type("x");
      record("Simpan catatan", await saved);
    }
    await tab.goto("/#/");
    const capture = tab.getByRole("textbox", { name: "Tangkap cepat" });
    for (let run = 0; run < RUNS; run += 1) {
      await capture.fill(`Tugas ke-${run}`);
      const saved = tab.evaluate(
        (title) =>
          new Promise<number>((resolve) => {
            let start = NaN;
            document.addEventListener("keydown", () => (start = performance.now()), {
              capture: true,
              once: true,
            });
            const check = () => {
              const text = document.querySelector(".capture-result")?.textContent ?? "";
              if (text.includes(title)) resolve(performance.now() - start);
              else requestAnimationFrame(check);
            };
            check();
          }),
        `Tugas ke-${run}`,
      );
      await capture.press("Enter");
      record("Simpan tugas", await saved);
    }

    const [cpu] = cpus();
    console.log(
      `\n${browserName}, CPU ÷${slowdown}, ${cpus().length} × ${cpu?.model ?? "?"}\n` +
        `${Object.entries(DATASET)
          .map(([name, count]) => `${count} ${name}`)
          .join(", ")}\n` +
        Object.entries(results)
          .map(
            ([name, values]) =>
              `${name.padEnd(44)}median ${Math.round(median(values))} ms, terlama ${Math.round(Math.max(...values))} ms`,
          )
          .join("\n"),
    );
    if (slowdown > 1) return;
    for (const [name, limit] of Object.entries(TARGETS_MS)) {
      expect.soft(median(results[name] ?? []), name).toBeLessThan(limit);
    }
  });
}
