import { beforeEach, describe, expect, it, vi } from "vitest";
import { createEventBus, type DomainEvent } from "@/core/events";
import { InputError, NotFoundError } from "@/core/errors";
import type { ID } from "@/core/types";
import type { Database } from "@/infrastructure/database/db";
import {
  IdbRecordRepository,
  IdbViewRepository,
} from "@/infrastructure/database/repositories/database-repositories";
import { IdbEntityRepository } from "@/infrastructure/database/repositories/entity-repository";
import { IdbTransactionRunner } from "@/infrastructure/database/transaction";
import type { DatabaseRecord } from "@/modules/databases/model/database-record";
import type { PropertyDraft } from "@/modules/databases/model/property-change";
import type { PropertyValue } from "@/modules/databases/model/property-value";
import type {
  PropertyType,
  WorkspaceDatabase,
} from "@/modules/databases/model/workspace-database";
import { DatabaseService } from "@/modules/databases/services/database-service";
import { RecordService } from "@/modules/databases/services/record-service";
import { SchemaService } from "@/modules/databases/services/schema-service";
import { ViewService } from "@/modules/databases/services/view-service";
import { openTestDatabase, WORKSPACE_ID } from "./support";

let db: Database;
let events: DomainEvent[];
let databases: DatabaseService;
let schema: SchemaService;
let records: RecordService;
let views: ViewService;
let recordRows: IdbRecordRepository;
let viewRows: IdbViewRepository;

beforeEach(async () => {
  db = await openTestDatabase();
  let now = 1000;
  events = [];
  const clock = () => ++now;
  const options = { clock, onInvalidRecord: vi.fn() };
  const bus = createEventBus<DomainEvent>((error) => {
    throw error;
  });
  bus.subscribeAll((event) => events.push(event));
  recordRows = new IdbRecordRepository(db, "databaseRecords", options);
  viewRows = new IdbViewRepository(db, "databaseViews", options);
  const deps = {
    workspaceId: WORKSPACE_ID,
    transactions: new IdbTransactionRunner(db),
    databases: new IdbEntityRepository(db, "databases", options),
    records: recordRows,
    views: viewRows,
    events: bus,
    clock,
  };
  databases = new DatabaseService(deps);
  schema = new SchemaService(deps);
  records = new RecordService(deps);
  views = new ViewService(deps);
});

const reload = async (id: ID): Promise<WorkspaceDatabase> => {
  const database = await databases.get(id);
  if (!database) throw new Error("Database tidak ada");
  return database;
};

const draft = (
  name: string,
  type: PropertyType = "text",
  options: string[] = [],
): PropertyDraft => ({
  name,
  type,
  options: options.map((option) => ({ name: option, previous: option })),
});

/** Menambah kolom dan mengembalikan ID-nya. */
async function addColumn(databaseId: ID, column: PropertyDraft): Promise<ID> {
  await schema.add(databaseId, column);
  const { properties } = await reload(databaseId);
  return properties.at(-1)?.id ?? "";
}

/** Database dengan kolom "Nama" dan satu kolom `column` yang sudah berisi `values`. */
async function seed(column: PropertyDraft, values: (PropertyValue | undefined)[]) {
  const { id, properties } = await databases.create("Inventaris");
  const nameId = properties[0]?.id ?? "";
  const columnId = await addColumn(id, column);
  for (const [index, value] of values.entries()) {
    await records.create(id, {
      [nameId]: `Baris ${index}`,
      ...(value !== undefined && { [columnId]: value }),
    });
  }
  return { id, nameId, columnId };
}

const valuesOf = async (databaseId: ID, propertyId: ID) =>
  (await records.list(await reload(databaseId))).map(({ values }) => values[propertyId]);

/** Seluruh isi ketiga store, untuk memeriksa bahwa tidak ada yang berubah. */
const snapshot = async () => ({
  databases: await db.getAll("databases"),
  records: await db.getAll("databaseRecords"),
  views: await db.getAll("databaseViews"),
});

/** Menulis langsung, melewati validasi, seperti data yang rusak. */
const putRecord = (record: Partial<DatabaseRecord>) =>
  db.put("databaseRecords", {
    workspaceId: WORKSPACE_ID,
    createdAt: 1,
    updatedAt: 1,
    rev: 1,
    values: {},
    position: 1,
    ...record,
  } as DatabaseRecord);

describe("DatabaseService", () => {
  it("membuat database dengan satu kolom dan satu view tabel", async () => {
    const database = await databases.create("  Inventaris ");

    expect(database).toMatchObject({
      name: "Inventaris",
      workspaceId: WORKSPACE_ID,
      properties: [{ name: "Nama", type: "text" }],
    });
    expect(await db.getAll("databaseViews")).toMatchObject([
      {
        databaseId: database.id,
        type: "table",
        filters: [],
        sorts: [],
        visibleProperties: [database.properties[0]?.id],
      },
    ]);
    expect(events).toEqual([{ type: "database.saved", id: database.id }]);
  });

  it("tidak meninggalkan database bila view-nya gagal dibuat", async () => {
    vi.spyOn(viewRows, "create").mockRejectedValue(new Error("gagal"));

    await expect(databases.create("Inventaris")).rejects.toThrow("gagal");

    expect(await databases.list()).toEqual([]);
    expect(events).toEqual([]);
  });

  it("mengurutkan daftar menurut nama beserta jumlah barisnya", async () => {
    const books = await databases.create("buku");
    await databases.create("Zebra");
    await databases.create("Aset");
    await records.create(books.id);
    await records.create(books.id);

    const summaries = await databases.list();

    expect(
      summaries.map(({ database, recordCount }) => [database.name, recordCount]),
    ).toEqual([
      ["Aset", 0],
      ["buku", 2],
      ["Zebra", 0],
    ]);
  });

  it("mengganti nama tanpa mengubah kolom dan isinya", async () => {
    const { id, nameId } = await seed(draft("Harga", "number"), [5]);
    const { properties } = await reload(id);

    await databases.rename(id, " Aset ");

    expect(await reload(id)).toMatchObject({ name: "Aset", properties });
    expect(await valuesOf(id, nameId)).toEqual(["Baris 0"]);
    expect(events.at(-1)).toEqual({ type: "database.saved", id });
  });

  it.each([
    ["  ", "Isi nama database."],
    ["a".repeat(201), "Nama database paling panjang 200 karakter."],
  ])("menolak nama yang tidak dapat dipakai", async (name, message) => {
    const { id } = await databases.create("Inventaris");

    for (const attempt of [databases.create(name), databases.rename(id, name)]) {
      await expect(attempt).rejects.toThrow(new InputError(message));
    }
    expect((await databases.list()).map(({ database }) => database.name)).toEqual([
      "Inventaris",
    ]);
  });

  it("menghapus semua baris dan view, termasuk baris rusak, tanpa menyentuh yang lain", async () => {
    const { id } = await seed(draft("Harga", "number"), [1, 2]);
    const other = await seed(draft("Harga", "number"), [3]);
    await putRecord({ id: "bukan-uuid", databaseId: id, position: Number.NaN });
    events.length = 0;

    await databases.delete(id);

    const left = await snapshot();
    expect(left.databases.map((database) => database.id)).toEqual([other.id]);
    expect(left.records.map(({ databaseId }) => databaseId)).toEqual([other.id]);
    expect(left.views.map(({ databaseId }) => databaseId)).toEqual([other.id]);
    expect(events).toEqual([{ type: "database.deleted", id }]);
    await expect(records.create(id)).rejects.toThrow(NotFoundError);
  });
});

describe("SchemaService", () => {
  it("menambah kolom di akhir database dan semua view tanpa mengubah baris", async () => {
    const { id, nameId, columnId } = await seed(draft("Harga", "number"), [1]);
    const { records: before } = await snapshot();
    events.length = 0;

    const added = await addColumn(id, {
      name: " Status ",
      type: "select",
      options: [{ name: " Baru " }, { name: "Bekas" }],
    });

    expect((await reload(id)).properties.at(-1)).toEqual({
      id: added,
      name: "Status",
      type: "select",
      options: ["Baru", "Bekas"],
    });
    expect((await views.getTable(id)).visibleProperties).toEqual([
      nameId,
      columnId,
      added,
    ]);
    expect((await snapshot()).records).toEqual(before);
    expect(events).toEqual([{ type: "database.saved", id }]);
  });

  it("menolak nama kolom kembar dan pilihan kosong tanpa mengubah apa pun", async () => {
    const { id, columnId } = await seed(draft("Harga", "number"), [1]);
    const before = await snapshot();
    events.length = 0;

    await expect(schema.add(id, draft("harga"))).rejects.toThrow(
      new InputError("Nama ini sudah dipakai kolom lain."),
    );
    await expect(schema.change(id, columnId, draft("nama"))).rejects.toThrow(
      new InputError("Nama ini sudah dipakai kolom lain."),
    );
    await expect(schema.change(id, columnId, draft("Harga", "select"))).rejects.toThrow(
      new InputError("Isi minimal satu pilihan."),
    );

    expect(await snapshot()).toEqual(before);
    expect(events).toEqual([]);
  });

  it("mengganti nama kolom tanpa menulis ulang satu baris pun", async () => {
    const { id, columnId } = await seed(draft("Harga", "number"), [1, undefined, 2]);
    const { records: before } = await snapshot();
    const renamed = draft("Harga beli", "number");

    expect(await schema.preview(id, columnId, renamed)).toEqual({
      converted: 0,
      lost: 0,
    });
    await schema.change(id, columnId, renamed);

    expect((await reload(id)).properties.at(-1)?.name).toBe("Harga beli");
    expect((await snapshot()).records).toEqual(before);
  });

  it.each<
    [
      string,
      PropertyDraft,
      PropertyValue[],
      PropertyDraft,
      (PropertyValue | undefined)[],
      { converted: number; lost: number },
    ]
  >([
    [
      "teks menjadi angka",
      draft("Kolom"),
      ["1.250", "12,5", "dua belas", "0812"],
      draft("Kolom", "number"),
      [1250, 12.5, undefined, undefined],
      { converted: 2, lost: 2 },
    ],
    [
      "angka menjadi teks",
      draft("Kolom", "number"),
      [1250.5, 3],
      draft("Kolom"),
      ["1250,5", "3"],
      { converted: 2, lost: 0 },
    ],
    [
      "satu pilihan menjadi beberapa pilihan",
      draft("Kolom", "select", ["A", "B"]),
      ["A", "B"],
      draft("Kolom", "multi_select", ["A", "B"]),
      [["A"], ["B"]],
      { converted: 2, lost: 0 },
    ],
    [
      "tanggal menjadi kotak centang",
      draft("Kolom", "date"),
      [Date.UTC(2026, 11, 24)],
      draft("Kolom", "checkbox"),
      [undefined],
      { converted: 0, lost: 1 },
    ],
    [
      "satu pilihan dihapus dan satu diganti namanya",
      draft("Kolom", "multi_select", ["A", "B", "C"]),
      [["A", "B"], ["B"], ["C"], ["A"]],
      {
        name: "Kolom",
        type: "multi_select",
        options: [
          { name: "A", previous: "A" },
          { name: "Z", previous: "C" },
        ],
      },
      [["A"], undefined, ["Z"], ["A"]],
      { converted: 1, lost: 2 },
    ],
  ])(
    "mengonversi isi semua baris: %s",
    async (_label, from, values, to, expected, impact) => {
      const { id, nameId, columnId } = await seed(from, [...values, undefined]);
      const names = await valuesOf(id, nameId);
      const before = await snapshot();

      expect(await schema.preview(id, columnId, to)).toEqual(impact);
      expect(await snapshot()).toEqual(before);

      await schema.change(id, columnId, to);

      expect(await valuesOf(id, columnId)).toEqual([...expected, undefined]);
      expect(await valuesOf(id, nameId)).toEqual(names);
    },
  );

  it("menghapus kolom beserta nilainya, tetapi tidak menyentuh database lain", async () => {
    const { id, nameId, columnId } = await seed(draft("Harga", "number"), [1, undefined]);
    const other = await seed(draft("Harga", "number"), [7]);
    // Database lain kebetulan memiliki nilai dengan ID kolom yang sama.
    const [row] = await recordRows.listByDatabase(other.id);
    if (row) await putRecord({ ...row, values: { ...row.values, [columnId]: 9 } });

    expect(await schema.preview(id, columnId)).toEqual({ converted: 0, lost: 1 });
    await schema.remove(id, columnId);

    expect((await reload(id)).properties.map((property) => property.id)).toEqual([
      nameId,
    ]);
    expect((await recordRows.listByDatabase(id)).map(({ values }) => values)).toEqual([
      { [nameId]: "Baris 0" },
      { [nameId]: "Baris 1" },
    ]);
    expect((await recordRows.listByDatabase(other.id))[0]?.values).toHaveProperty(
      columnId,
      9,
    );
  });

  it("menolak menghapus kolom terakhir dan mengubah kolom yang tidak ada", async () => {
    const { id, properties } = await databases.create("Inventaris");

    await expect(schema.remove(id, properties[0]?.id ?? "")).rejects.toThrow(
      new InputError("Database harus memiliki setidaknya satu kolom."),
    );
    for (const attempt of [
      schema.change(id, crypto.randomUUID(), draft("A")),
      schema.preview(id, crypto.randomUUID()),
      schema.add(crypto.randomUUID(), draft("A")),
    ]) {
      await expect(attempt).rejects.toThrow(NotFoundError);
    }
  });

  it("menyesuaikan filter, urutan, dan kolom tampil di setiap view", async () => {
    const { id, nameId, columnId } = await seed(
      draft("Status", "select", ["A", "B"]),
      [],
    );
    const { id: viewId } = await views.getTable(id);
    const nameFilter = { propertyId: nameId, operator: "contains", value: "a" } as const;
    await views.update(viewId, {
      filters: [
        nameFilter,
        { propertyId: columnId, operator: "equals", value: "A" },
        { propertyId: columnId, operator: "not_equals", value: "B" },
      ],
      sorts: [
        { propertyId: columnId, direction: "desc" },
        { propertyId: nameId, direction: "asc" },
      ],
      visibleProperties: [columnId],
    });

    await schema.change(id, columnId, {
      name: "Status",
      type: "select",
      options: [{ name: "Awal", previous: "A" }],
    });
    expect((await views.getTable(id)).filters).toEqual([
      nameFilter,
      { propertyId: columnId, operator: "equals", value: "Awal" },
    ]);

    await schema.change(id, columnId, draft("Status"));
    expect(await views.getTable(id)).toMatchObject({
      filters: [nameFilter],
      sorts: [{ propertyId: columnId }, { propertyId: nameId }],
    });

    await schema.remove(id, columnId);
    expect(await views.getTable(id)).toMatchObject({
      filters: [nameFilter],
      sorts: [{ propertyId: nameId, direction: "asc" }],
      visibleProperties: [nameId],
    });
  });

  it("membatalkan seluruh perubahan bila satu baris gagal ditulis", async () => {
    const { id, columnId } = await seed(draft("Harga", "number"), [1, 2, 3]);
    const before = await snapshot();
    events.length = 0;
    const original = recordRows.update.bind(recordRows);
    const update = vi.spyOn(recordRows, "update");
    update.mockImplementationOnce(original).mockRejectedValueOnce(new Error("gagal"));

    await expect(schema.change(id, columnId, draft("Harga"))).rejects.toThrow("gagal");
    expect(await snapshot()).toEqual(before);

    update.mockReset().mockRejectedValueOnce(new Error("gagal"));
    await expect(schema.remove(id, columnId)).rejects.toThrow("gagal");
    expect(await snapshot()).toEqual(before);
    expect(events).toEqual([]);
  });
});

describe("RecordService", () => {
  it("menaruh baris baru di urutan terakhir dan membuang nilai kosong", async () => {
    const { id, nameId, columnId } = await seed(draft("Lunas", "checkbox"), [true]);
    events.length = 0;

    const recordId = await records.create(id, { [nameId]: " ", [columnId]: false });

    const rows = await records.list(await reload(id));
    expect(rows.map((row) => row.id).at(-1)).toBe(recordId);
    expect((await recordRows.get(recordId))?.values).toEqual({});
    expect(events).toEqual([{ type: "record.saved", id: recordId }]);
  });

  it("menukar urutan dua baris", async () => {
    const { id, nameId } = await seed(draft("Harga", "number"), [1, 2, 3]);
    const [first, , last] = await records.list(await reload(id));
    events.length = 0;

    await records.swap(first?.id ?? "", last?.id ?? "");

    expect(await valuesOf(id, nameId)).toEqual(["Baris 2", "Baris 1", "Baris 0"]);
    expect(events).toEqual([
      { type: "record.saved", id: first?.id },
      { type: "record.saved", id: last?.id },
    ]);
  });

  it("menggabungkan perubahan bersamaan pada sel yang berbeda", async () => {
    const { id, nameId, columnId } = await seed(draft("Harga", "number"), [1]);
    const [row] = await records.list(await reload(id));
    const recordId = row?.id ?? "";

    await Promise.all([
      records.setValue(recordId, nameId, "Meja"),
      records.setValue(recordId, columnId, 5),
    ]);

    expect(await recordRows.get(recordId)).toMatchObject({
      values: { [nameId]: "Meja", [columnId]: 5 },
      rev: 3,
    });
  });

  it.each<[PropertyDraft, PropertyValue, PropertyValue | undefined]>([
    [draft("Kolom"), "Meja", undefined],
    [draft("Kolom", "checkbox"), true, false],
    [draft("Kolom", "multi_select", ["A"]), ["A"], []],
  ])("mengosongkan sel dengan menghapus key-nya", async (column, value, empty) => {
    const { id, nameId, columnId } = await seed(column, [value]);
    const [row] = await records.list(await reload(id));

    await records.setValue(row?.id ?? "", columnId, empty);

    expect((await recordRows.get(row?.id ?? ""))?.values).toEqual({
      [nameId]: "Baris 0",
    });
  });

  it("memvalidasi terhadap definisi kolom terbaru", async () => {
    const { id, columnId } = await seed(draft("Harga"), ["1"]);
    const [row] = await records.list(await reload(id));
    const recordId = row?.id ?? "";
    await schema.change(id, columnId, draft("Harga", "number"));
    const before = await snapshot();
    events.length = 0;

    await expect(records.setValue(recordId, columnId, "mahal")).rejects.toThrow(
      new InputError(
        "Isi kolom “Harga” tidak dapat disimpan. Isi dengan angka, misalnya 1250 atau 12,5.",
      ),
    );
    await expect(records.create(id, { [columnId]: "mahal" })).rejects.toThrow(InputError);
    await schema.remove(id, columnId);
    await expect(records.setValue(recordId, columnId, 5)).rejects.toThrow(
      new InputError("Kolom ini sudah dihapus di tab lain."),
    );

    expect(await db.count("databaseRecords")).toBe(before.records.length);
    expect(events.map(({ type }) => type)).toEqual(["database.saved"]);
  });

  it("melewati nilai rusak saat dibaca dan membiarkannya saat sel lain diubah", async () => {
    const { id, nameId, columnId } = await seed(draft("Harga", "number"), [1]);
    const [row] = await recordRows.listByDatabase(id);
    const foreignId = crypto.randomUUID();
    if (row) {
      const values = { [nameId]: "Meja", [columnId]: "rusak", [foreignId]: 1 };
      await putRecord({ ...row, values });
    }

    const [read] = await records.list(await reload(id));
    expect(read?.values).toEqual({ [nameId]: "Meja" });

    await records.setValue(row?.id ?? "", nameId, "Kursi");
    expect((await recordRows.get(row?.id ?? ""))?.values).toEqual({
      [nameId]: "Kursi",
      [columnId]: "rusak",
      [foreignId]: 1,
    });
  });

  it("menghapus satu baris saja", async () => {
    const { id, nameId } = await seed(draft("Harga", "number"), [1, 2]);
    const [first] = await records.list(await reload(id));
    events.length = 0;

    await records.delete(first?.id ?? "");

    expect(await valuesOf(id, nameId)).toEqual(["Baris 1"]);
    expect(events).toEqual([{ type: "record.deleted", id: first?.id }]);
    await expect(records.setValue(first?.id ?? "", nameId, "x")).rejects.toThrow(
      NotFoundError,
    );
  });
});

describe("ViewService", () => {
  it("menyimpan pengaturan dan membuang rujukan yang tidak berlaku", async () => {
    const { id, nameId, columnId } = await seed(draft("Harga", "number"), []);
    const { id: viewId } = await views.getTable(id);
    events.length = 0;

    await views.update(viewId, {
      sorts: [
        { propertyId: columnId, direction: "desc" },
        { propertyId: crypto.randomUUID(), direction: "asc" },
      ],
    });
    await views.update(viewId, {
      filters: [
        { propertyId: columnId, operator: "greater_than", value: 5 },
        { propertyId: columnId, operator: "contains", value: "5" },
      ],
      visibleProperties: [columnId, nameId],
    });

    expect(await views.getTable(id)).toMatchObject({
      id: viewId,
      sorts: [{ propertyId: columnId, direction: "desc" }],
      filters: [{ propertyId: columnId, operator: "greater_than", value: 5 }],
      visibleProperties: [columnId, nameId],
    });
    expect(events).toEqual([
      { type: "view.saved", id: viewId },
      { type: "view.saved", id: viewId },
    ]);
  });

  it("membuat ulang view yang hilang dengan semua kolom, hanya sekali", async () => {
    const { id, nameId, columnId } = await seed(draft("Harga", "number"), []);
    await db.clear("databaseViews");

    const view = await views.getTable(id);

    expect(view.visibleProperties).toEqual([nameId, columnId]);
    expect((await views.getTable(id)).id).toBe(view.id);
    expect(await db.count("databaseViews")).toBe(1);
  });

  it("menolak database atau view yang sudah dihapus", async () => {
    const { id } = await databases.create("Inventaris");
    const { id: viewId } = await views.getTable(id);
    await databases.delete(id);

    await expect(views.getTable(id)).rejects.toThrow(NotFoundError);
    await expect(views.update(viewId, { sorts: [] })).rejects.toThrow(NotFoundError);
    expect(await db.count("databaseViews")).toBe(0);
  });

  it("hanya membuat satu view bila dua halaman memintanya bersamaan", async () => {
    const { id } = await databases.create("Inventaris");
    await db.clear("databaseViews");

    await Promise.all([views.getTable(id), views.getTable(id)]);

    expect(await db.count("databaseViews")).toBe(1);
  });
});
