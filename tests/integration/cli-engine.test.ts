// @vitest-environment happy-dom
import { expect, it, vi } from "vitest";
import { createEventBus, type DomainEvent } from "@/core/events";
import { DAY_MS, today } from "@/core/utilities";
import { createEngine, type EngineReply } from "../../cli/src/engine/engine";
import { seedEverything } from "./backup-support";
import { openTestDatabase } from "./support";

async function setup({ seeded = false } = {}) {
  const db = await openTestDatabase();
  if (seeded) await seedEverything(db);
  const events = createEventBus<DomainEvent>((error) => {
    throw error;
  });
  const listener = vi.fn();
  const engine = await createEngine(db, events);
  events.subscribeAll(listener);

  const attempt = (
    command: string,
    input: Record<string, unknown> = {},
    confirmed = false,
  ): Promise<EngineReply> =>
    // Sama seperti yang dikirim ke browser.
    engine.execute(
      JSON.parse(
        JSON.stringify({ type: "run", command, input, confirmed }),
      ) as Parameters<typeof engine.execute>[0],
    );
  const succeed = async (...request: Parameters<typeof attempt>) => {
    const reply = await attempt(...request);
    if (!reply.ok) throw new Error(reply.failure.message);
    return reply;
  };
  return {
    db,
    listener,
    engine,
    attempt,
    succeed,
    run: async <T>(...request: Parameters<typeof attempt>) =>
      (await succeed(...request)).data as T,
    fail: async (...request: Parameters<typeof attempt>) => {
      const reply = await attempt(...request);
      if (reply.ok) throw new Error("Perintah ini seharusnya ditolak");
      return reply.failure;
    },
  };
}

type Item = Record<string, unknown> & { id: string };

it("mengelola tugas: membuat, mengubah sebagian, mengosongkan, dan menyelesaikan", async () => {
  const { run, succeed, fail } = await setup();
  await run("project add", { name: "Renovasi" });
  const { summary } = await succeed("task add", {
    title: "Beli cat",
    due: today() + DAY_MS,
    priority: "high",
    project: "renovasi",
    description: "Putih",
  });
  expect(summary).toEqual([
    {
      action: "created",
      type: "task",
      id: expect.any(String) as string,
      title: "Beli cat",
    },
  ]);
  await run("task add", { title: "Kuas", parent: "beli cat", status: "in_progress" });

  await run("task update", { task: "BELI CAT", due: null, title: "Beli cat tembok" });
  expect(await run("task get", { task: "beli cat tembok" })).toMatchObject({
    title: "Beli cat tembok",
    priority: "high",
    project: "Renovasi",
    description: "Putih",
    subtasks: [{ title: "Kuas", status: "in_progress", parent: "Beli cat tembok" }],
  });
  expect(await run("task get", { task: "beli cat tembok" })).not.toHaveProperty("due");

  await run("task done", { tasks: ["kuas", "Beli cat tembok"] });
  expect(await run("task list")).toEqual([]);
  expect(await run<Item[]>("task list", { all: true })).toHaveLength(2);
  await run("task reopen", { tasks: ["kuas"] });
  expect(await run("task list", { status: "todo" })).toMatchObject([{ title: "Kuas" }]);

  expect(
    await fail("task add", { title: "x", parent: "kuas", project: "renovasi" }),
  ).toMatchObject({ code: "invalid_input" });
  expect(await fail("task update", { task: "kuas", title: " " })).toMatchObject({
    code: "invalid_input",
  });
});

it("menghapus hanya setelah disetujui, dan menyebut yang akan hilang", async () => {
  const { run, attempt, fail, succeed } = await setup();
  await run("task add", { title: "Induk" });
  await run("task add", { title: "Anak", parent: "induk" });

  expect(await fail("task delete", { tasks: ["induk"] })).toEqual({
    code: "confirmation_required",
    message: "Hapus tugas “Induk” beserta 1 subtugasnya?",
  });
  expect(await run<Item[]>("task list")).toHaveLength(2);

  const { summary } = await succeed("task delete", { tasks: ["induk"] }, true);
  expect(summary.map(({ action, title }) => `${action} ${title ?? ""}`).sort()).toEqual([
    "deleted Anak",
    "deleted Induk",
  ]);
  expect(await attempt("task delete", { tasks: ["induk"] }, true)).toMatchObject({
    failure: { code: "not_found" },
  });
});

it("menolak rujukan yang cocok dengan beberapa data dan menyebut calonnya", async () => {
  const { run, fail } = await setup();
  const first = await run<Item>("task add", { title: "Rapat" });
  const second = await run<Item>("task add", { title: "rapat" });
  const failure = await fail("task done", { tasks: ["Rapat"] });
  expect(failure.code).toBe("ambiguous");
  const { candidates } = failure.details as { candidates: Item[] };
  expect(candidates.map(({ id }) => id).sort()).toEqual([first.id, second.id].sort());

  await run("task done", { tasks: [first.id, second.id.slice(0, 13)] });
  expect(await run("task list")).toEqual([]);
  expect(await fail("task get", { task: "rap" })).toMatchObject({
    code: "not_found",
    details: { candidates: [{ title: expect.stringMatching(/rapat/i) as string }, {}] },
  });
});

it("menulis catatan dari Markdown tanpa kehilangan heading", async () => {
  const { run, succeed, fail } = await setup();
  const content = async (note: string) =>
    (await run<{ content: string }>("note get", { note })).content;

  await run("note add", {
    content: "# Rapat\n\n- butir **tebal**",
    tag: ["#Kerja  Tim"],
  });
  expect(await content("rapat")).toBe("# Rapat\n\n- butir **tebal**\n");
  expect(await run("note list", { tag: "kerja tim" })).toMatchObject([
    { title: "Rapat", tags: ["kerja tim"] },
  ]);

  await run("note add", { title: "Agenda", content: "# Pembukaan\n\nIsi" });
  expect(await content("agenda")).toBe("# Agenda\n\n# Pembukaan\n\nIsi\n");
  await run("note update", { note: "agenda", append: "# Penutup" });
  expect(await content("agenda")).toBe("# Agenda\n\n# Pembukaan\n\nIsi\n\n# Penutup\n");
  // Butir baru melanjutkan daftar sejenis di atasnya, tetapi bukan daftar jenis lain.
  await run("note update", { note: "rapat", append: "- kedua\n\nPenutup" });
  await run("note update", { note: "rapat", append: "1. nomor" });
  await run("note update", { note: "rapat", append: "1. lanjut\n2. akhir" });
  await run("note update", { note: "rapat", append: "- lain" });
  expect(await content("rapat")).toBe(
    "# Rapat\n\n- butir **tebal**\n- kedua\n\nPenutup\n\n1. nomor\n2. lanjut\n3. akhir\n\n- lain\n",
  );

  // Hasil `note get` dapat disunting lalu dikembalikan apa adanya.
  const edited = (await content("agenda")).replace("# Agenda", "# Agenda baru");
  await run("note update", { note: "agenda", content: edited });
  expect(await content("agenda baru")).toBe(edited);

  await run("note update", {
    note: "rapat",
    "add-tag": ["penting"],
    "remove-tag": ["kerja tim"],
    archived: true,
  });
  expect(await run("note list", { archived: true })).toMatchObject([
    { title: "Rapat", tags: ["penting"], archived: true },
  ]);
  expect(
    (await succeed("note update", { note: "rapat", archived: true })).summary,
  ).toHaveLength(1);
  expect(await fail("note add", { content: "a", "content-file": "b" })).toMatchObject({
    code: "usage",
  });
  expect(await fail("note update", { note: "rapat", "add-tag": [" "] })).toMatchObject({
    code: "invalid_input",
  });
});

it("tidak menghilangkan lampiran catatan tanpa persetujuan", async () => {
  const { db, run, fail } = await setup({ seeded: true });
  const [page] = await db.getAll("pages");
  const note = page?.id ?? "";
  expect(await fail("note update", { note, content: "baru" })).toMatchObject({
    code: "confirmation_required",
    message: expect.stringContaining("2 lampiran") as string,
  });

  await run("note update", { note, append: "Tambahan" });
  await run("note replace", { note, text: "Halo", replacement: "Hai" });
  const types = (await db.get("pages", note))?.content.content?.map(({ type }) => type);
  expect(types).toEqual(["paragraph", "attachmentImage", "attachmentFile", "paragraph"]);
  expect(await run<Item>("note get", { note, format: "text" })).toMatchObject({
    content: expect.stringMatching(/^Hai.*Tambahan$/) as string,
  });
  expect(
    await fail("note replace", { note, text: "tidak ada", replacement: "" }),
  ).toMatchObject({
    code: "not_found",
  });
});

it("mengelola database: kolom, isi sel, dan perubahan yang mengosongkan isi", async () => {
  const { run, fail } = await setup();
  const database = "belanja";
  await run("database add", { name: "Belanja" });
  await run("column add", { database, name: "Harga", type: "number" });
  await run("column add", { database, name: "Tanggal", type: "date" });
  await run("column add", { database, name: "Lunas", type: "checkbox" });
  await run("column add", {
    database,
    name: "Toko",
    type: "select",
    option: ["Pasar", "Warung"],
  });
  await run("column add", {
    database,
    name: "Tag",
    type: "multi_select",
    option: ["a", "b, c"],
  });

  await run("record add", {
    database,
    set: {
      Nama: "Beras",
      harga: "12.500,75",
      tanggal: "2026-12-31",
      lunas: "ya",
      toko: "pasar",
      tag: ["a", "b, c"],
    },
  });
  await run("record add", { database, set: { Nama: "Gula", Harga: 1250.5 } });
  expect(await run("record list", { database })).toMatchObject([
    {
      values: {
        Nama: "Beras",
        Harga: 12500.75,
        Tanggal: "2026-12-31",
        Lunas: true,
        Toko: "Pasar",
        Tag: ["a", "b, c"],
      },
    },
    { values: { Nama: "Gula", Harga: 1250.5 } },
  ]);
  expect(
    await run("record list", { database, where: { toko: "PASAR", tag: "a" } }),
  ).toHaveLength(1);
  expect(await run("record list", { database, where: { toko: "" } })).toMatchObject([
    { values: { Nama: "Gula" } },
  ]);

  await run("record update", {
    database,
    record: "gula",
    set: { Harga: "", Toko: "Warung" },
  });
  expect(await run("record list", { database, where: { Nama: "gula" } })).toMatchObject([
    { values: { Nama: "Gula", Toko: "Warung" } },
  ]);
  for (const [column, value] of [
    ["Harga", "mahal"],
    ["Harga", { a: 1 }],
    ["Toko", "Mal"],
    ["Tanggal", "31 Desember"],
    ["Lunas", "mungkin"],
    ["Tidak ada", "x"],
  ] as const) {
    const failure = await fail("record update", {
      database,
      record: "gula",
      set: { [column]: value },
    });
    expect(["invalid_input", "not_found"], column).toContain(failure.code);
  }

  expect(
    await fail("column update", { database, column: "Toko", option: ["Pasar"] }),
  ).toMatchObject({
    code: "confirmation_required",
    message: expect.stringContaining("1 baris") as string,
  });
  await run("column update", {
    database,
    column: "Toko",
    "add-option": ["Mal"],
    name: "Tempat",
  });
  expect(
    await run("record list", { database, where: { tempat: "warung" } }),
  ).toHaveLength(1);

  expect(await fail("record delete", { database, records: ["gula"] })).toMatchObject({
    message: "Hapus baris “Gula” dari “Belanja”?",
  });
  await run("record delete", { database, records: ["gula"] }, true);
  await run("column delete", { database, column: "Tempat" }, true);
  await run("database rename", { database, name: "Pengeluaran" });
  expect(await run("database list")).toMatchObject([
    {
      name: "Pengeluaran",
      columns: ["Nama", "Harga", "Tanggal", "Lunas", "Tag"],
      records: 1,
    },
  ]);
  await run("database delete", { database: "pengeluaran" }, true);
  expect(await run("info")).toMatchObject({ databases: 0, records: 0 });
});

it("mencari, meringkas agenda, dan mengubah pengaturan", async () => {
  const { run } = await setup();
  const due = today();
  await run("task add", { title: "Terlambat", due: due - DAY_MS });
  await run("task add", { title: "Menulis laporan", due });
  await run("task add", { title: "Nanti", due: due + 30 * DAY_MS });
  await run("note add", { title: "Laporan", content: "Isi" });
  expect(await run("agenda")).toMatchObject({
    overdue: [{ title: "Terlambat" }],
    today: [{ title: "Menulis laporan" }],
    upcoming: [],
  });
  expect(await run("task list", { "due-until": due })).toHaveLength(2);
  expect(await run("search", { text: "lapor" })).toMatchObject([
    { type: "note", title: "Laporan" },
    { type: "task", title: "Menulis laporan" },
  ]);
  await run("settings set", { theme: "dark", "backup-reminder": "30" });
  expect(await run("settings get")).toEqual({ theme: "dark", "backup-reminder": "30" });
  expect(await run("check")).toEqual({ issues: {}, repairable: 0 });
});

it("mengembalikan dan menerapkan lagi semua akibat sebuah perintah", async () => {
  const { db, engine, listener, run, succeed } = await setup();
  const project = await run<Item>("project add", { name: "Renovasi" });
  await run("task add", { title: "Beli cat", project: "Renovasi" });
  await run("note add", { title: "Rencana", project: "Renovasi" });
  const before = await contents(db);

  const { changes } = await succeed("project delete", { projects: ["Renovasi"] }, true);
  const after = await contents(db);
  expect(after).not.toEqual(before);

  listener.mockClear();
  const undone = await engine.execute({ type: "revert", changes });
  if (!undone.ok) throw new Error(undone.failure.message);
  expect(await contents(db)).toEqual(before);
  expect(undone.summary).toContainEqual({
    action: "created",
    type: "project",
    id: project.id,
    title: "Renovasi",
  });
  // Aplikasi yang sedang terbuka harus mengambil lagi semua yang berubah.
  expect(
    listener.mock.calls.map(([event]) => (event as DomainEvent).type).sort(),
  ).toEqual(["page.saved", "project.saved", "task.saved"]);

  await engine.execute({ type: "revert", changes: undone.changes });
  expect(await contents(db)).toEqual(after);
});

it("menolak undo bila datanya sudah diubah lagi, tanpa mengubah apa pun", async () => {
  const { db, engine, run, succeed } = await setup();
  await run("task add", { title: "A" });
  await run("task add", { title: "B" });
  const { changes } = await succeed("task done", { tasks: ["A", "B"] });
  await run("task update", { task: "B", title: "B baru" });
  const before = await contents(db);
  expect(await engine.execute({ type: "revert", changes })).toMatchObject({
    ok: false,
    failure: { code: "conflict" },
  });
  expect(await contents(db)).toEqual(before);
});

it("membatalkan seluruh perintah yang gagal di tengah", async () => {
  const { db, run, fail, listener } = await setup();
  await run("database add", { name: "Belanja" });
  await run("record add", { database: "Belanja", set: { Nama: "Beras" } });
  await run("note add", { title: "Rencana", content: "Isi" });
  const before = await contents(db);
  listener.mockClear();

  // Judul sudah tersimpan saat rujukan project-nya diperiksa.
  expect(
    await fail("note update", { note: "Rencana", title: "Baru", project: "tidak ada" }),
  ).toMatchObject({ code: "not_found" });
  expect(await contents(db)).toEqual(before);
});

it("tidak menyentuh perubahan yang dibuat aplikasi selama perintah berjalan", async () => {
  const { db, engine, listener, run, attempt, succeed } = await setup();
  await run("task add", { title: "Dari CLI" });
  const ketik = async (title: string) => {
    const [first] = (await db.getAll("tasks")).filter(
      (task) => task.title !== "Dari CLI",
    );
    const base = first ?? { ...(await db.getAll("tasks"))[0], id: crypto.randomUUID() };
    await db.put("tasks", { ...base, title, rev: (first?.rev ?? 0) + 1 } as never);
  };

  // Perintah yang ditolak dan yang berhasil sama-sama bersamaan dengan ketikan pengguna.
  await Promise.all([
    attempt("task delete", { tasks: ["Dari CLI"] }),
    ketik("Ketikan satu"),
  ]);
  expect((await db.getAll("tasks")).map(({ title }) => title)).toContain("Ketikan satu");
  const [{ changes, summary }] = await Promise.all([
    succeed("task done", { tasks: ["Dari CLI"] }),
    ketik("Ketikan dua"),
  ]);
  expect(summary).toMatchObject([{ title: "Dari CLI" }]);

  listener.mockClear();
  expect(await engine.execute({ type: "revert", changes })).toMatchObject({ ok: true });
  expect(
    (await db.getAll("tasks")).map(({ title, status }) => `${title}: ${status}`).sort(),
  ).toEqual(["Dari CLI: todo", "Ketikan dua: todo"]);
  expect(listener).toHaveBeenCalledOnce();
});

it("melaporkan data yang tidak terbaca tanpa berhenti", async () => {
  const { db, succeed } = await setup({ seeded: true });
  const [task] = await db.getAll("tasks");
  await db.put("tasks", { ...task, title: 5 } as never);
  expect(await succeed("task list", { all: true })).toMatchObject({
    unreadable: expect.any(Number) as number,
  });
});

/** Semua record tanpa `rev`, yang selalu naik. */
async function contents(db: Awaited<ReturnType<typeof openTestDatabase>>) {
  const stores = [
    "pages",
    "tasks",
    "projects",
    "databases",
    "databaseRecords",
    "databaseViews",
  ] as const;
  const rows = await Promise.all(stores.map((store) => db.getAll(store)));
  return rows.flat().map((row) => ({ ...row, rev: 0 }));
}

it("mengelola halaman di dalam halaman", async () => {
  const { run, fail } = await setup();
  await run("note add", { title: "Rumah" });
  await run("note add", { title: "Dapur", parent: "rumah" });
  await run("note add", { title: "Cat", parent: "dapur" });
  await run("note add", { title: "Kerja" });

  expect(await run("note list", { parent: "rumah" })).toMatchObject([
    { title: "Dapur", parent: "Rumah" },
  ]);
  expect(await run("note get", { note: "Rumah" })).toMatchObject({
    pages: [{ title: "Dapur" }],
  });

  expect(await fail("note update", { note: "Rumah", parent: "Cat" })).toMatchObject({
    code: "invalid_input",
    message: expect.stringContaining("dirinya sendiri") as string,
  });
  await run("note update", { note: "Dapur", parent: "Kerja" });
  expect(await run("note get", { note: "Dapur" })).toMatchObject({ parent: "Kerja" });
  expect(await fail("note delete", { notes: ["Kerja", "Dapur"] })).toMatchObject({
    code: "confirmation_required",
    message: "Hapus catatan “Kerja”, “Dapur” beserta 1 halaman di dalamnya?",
  });

  await run("note update", { note: "Cat", parent: null });
  expect(await run("note get", { note: "Cat" })).not.toHaveProperty("parent");
  await run("note delete", { notes: ["Dapur", "Kerja"] }, true);
  expect(await run<Item[]>("note list")).toHaveLength(2);
});
