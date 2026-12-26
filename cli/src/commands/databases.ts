import type { ID } from "@/core/types";
import type { WorkspaceDatabase } from "@/modules/databases";
import type { PropertyDraft } from "@/modules/databases/model/property-change";
import {
  isEmptyValue,
  parseInput,
  toInputText,
  valueSchemaFor,
  type PropertyValue,
} from "@/modules/databases/model/property-value";
import {
  propertyTypeSchema,
  type DatabaseProperty,
} from "@/modules/databases/model/workspace-database";
import type { DatabaseRow } from "@/modules/databases/services/record-service";
import { parseDay } from "../dates";
import { confirmLoss, dataCommand, quoteAll, type DataContext } from "../engine/context";
import { isoDate, isoTime } from "../engine/fields";
import { findMany, findOne } from "../engine/references";
import { CliError } from "../errors";

const TYPES = propertyTypeSchema.options;

const nameOf = ({ name }: { name: string }): string => name;

async function findDatabase(
  { databases }: DataContext,
  reference: string,
): Promise<WorkspaceDatabase> {
  const all = (await databases.databases.list()).map(({ database }) => database);
  return findOne(all, reference, "database", nameOf);
}

const findColumn = (
  { properties }: WorkspaceDatabase,
  reference: string,
): DatabaseProperty => findOne(properties, reference, "kolom", nameOf);

const columnViewOf = ({ id, name, type, options }: DatabaseProperty) => ({
  id,
  name,
  type,
  ...(options && { options }),
});

/** Nilai sel untuk dibaca program: tanggal sebagai teks ISO, sisanya apa adanya. */
const cellOf = ({ type }: DatabaseProperty, value: PropertyValue | undefined) =>
  type === "date" && typeof value === "number" ? isoDate(value) : value;

const recordViewOf = (
  { properties }: WorkspaceDatabase,
  { id, values }: DatabaseRow,
) => ({
  id,
  values: Object.fromEntries(
    properties.flatMap((property) => {
      const value = cellOf(property, values[property.id]);
      return value === undefined ? [] : [[property.name, value]];
    }),
  ),
});

/** Isi kolom pertama, yang di tabel berperan sebagai nama baris. */
const titleIn =
  ({ properties: [first] }: WorkspaceDatabase) =>
  ({ values }: DatabaseRow): string =>
    first ? toInputText(first.type, values[first.id]) : "";

const CHECKED = ["true", "ya", "yes", "1"];
const UNCHECKED = ["false", "tidak", "no", "0"];

/**
 * Membaca nilai sel dari baris perintah atau JSON. Teks mengikuti aturan yang sama dengan
 * ketikan di tabel, sehingga `1.250` berarti seribu dua ratus lima puluh.
 */
function readCell(property: DatabaseProperty, raw: unknown): PropertyValue | undefined {
  const reject = (problem: string): never => {
    throw new CliError(
      "invalid_input",
      `Isi kolom “${property.name}” ditolak. ${problem}`,
      columnViewOf(property),
    );
  };
  const accept = (value: unknown): PropertyValue => {
    const result = valueSchemaFor(property).safeParse(value);
    return result.success ? result.data : reject(result.error.issues[0]?.message ?? "");
  };
  const textOf = (value: unknown): string => {
    if (typeof value === "string") return value.trim();
    return typeof value === "number" || typeof value === "boolean"
      ? String(value)
      : reject("Tulis satu nilai.");
  };
  const chooseOption = (text: string): string =>
    property.options?.find((option) => option.toLowerCase() === text.toLowerCase()) ??
    text;

  if (raw === null || (typeof raw !== "number" && isEmptyValue(raw))) return undefined;
  if (property.type === "multi_select") {
    const names = Array.isArray(raw) ? raw.map(textOf) : textOf(raw).split(",");
    const chosen = names.map((name) => chooseOption(name.trim())).filter(Boolean);
    return accept([...new Set(chosen)]);
  }
  const text = textOf(raw);
  switch (property.type) {
    case "select":
      return accept(chooseOption(text));
    case "checkbox": {
      const answer = text.toLowerCase();
      if (UNCHECKED.includes(answer)) return undefined;
      return CHECKED.includes(answer) || reject("Tulis ya atau tidak.");
    }
    case "date":
      return (
        parseDay(text) ?? reject("Tulis tanggal seperti 2026-12-31, besok, atau +3d.")
      );
    case "number":
      if (typeof raw === "number") return accept(raw);
      break;
  }
  const parsed = parseInput(property, text);
  return parsed.problem === undefined ? parsed.value : reject(parsed.problem);
}

const readCells = (database: WorkspaceDatabase, input: Record<string, unknown>) =>
  Object.entries(input).map(([column, raw]) => {
    const property = findColumn(database, column);
    return [property.id, readCell(property, raw)] as const;
  });

export const databaseCommands = {
  "database list": dataCommand({
    summary: "Daftar database",
    run: async ({ databases }) =>
      (await databases.databases.list()).map(({ database, recordCount }) => ({
        id: database.id,
        name: database.name,
        columns: database.properties.map(nameOf),
        records: recordCount,
      })),
  }),

  "database get": dataCommand({
    summary: "Kolom sebuah database beserta tipe dan pilihannya",
    args: ["database"],
    async run(context, input) {
      const database = await findDatabase(context, input.database);
      const rows = await context.databases.records.list(database);
      return {
        id: database.id,
        name: database.name,
        records: rows.length,
        updatedAt: isoTime(database.updatedAt),
        columns: database.properties.map(columnViewOf),
      };
    },
  }),

  "database add": dataCommand({
    summary: "Membuat database dengan satu kolom teks bernama Nama",
    args: ["name"],
    writes: true,
    run: async ({ databases }, input) => ({
      id: (await databases.databases.create(input.name)).id,
    }),
  }),

  "database rename": dataCommand({
    summary: "Mengganti nama database",
    args: ["database", "name"],
    writes: true,
    async run(context, input) {
      const { id } = await findDatabase(context, input.database);
      await context.databases.databases.rename(id, input.name);
      return { id };
    },
  }),

  "database delete": dataCommand({
    summary: "Menghapus database beserta semua barisnya",
    args: ["database"],
    writes: true,
    async run(context, input) {
      const database = await findDatabase(context, input.database);
      const rows = await context.databases.records.list(database);
      confirmLoss(
        context,
        `Hapus database “${database.name}” beserta ${rows.length} barisnya?`,
      );
      await context.databases.databases.delete(database.id);
    },
  }),

  "column add": dataCommand({
    summary: "Menambah kolom",
    args: ["database", "name"],
    options: {
      type: { type: TYPES, help: "Tipe; bawaannya text" },
      option: { type: "list", help: "Pilihan untuk select dan multi_select" },
    },
    writes: true,
    async run(context, input) {
      const { id } = await findDatabase(context, input.database);
      await context.databases.schema.add(id, {
        name: input.name,
        type: input.type ?? "text",
        options: (input.option ?? []).map((name) => ({ name })),
      });
    },
  }),

  "column update": dataCommand({
    summary: "Mengubah nama, tipe, atau pilihan sebuah kolom",
    args: ["database", "column"],
    options: {
      name: { type: "text", help: "Nama baru" },
      type: { type: TYPES, help: "Tipe baru" },
      option: { type: "list", help: "Ganti semua pilihan dengan ini" },
      "add-option": { type: "list", help: "Tambah pilihan" },
    },
    writes: true,
    needsOption: true,
    async run(context, input) {
      const { schema } = context.databases;
      const database = await findDatabase(context, input.database);
      const column = findColumn(database, input.column);
      const current = column.options ?? [];
      const names = [...(input.option ?? current), ...(input["add-option"] ?? [])];
      const draft: PropertyDraft = {
        name: input.name ?? column.name,
        type: input.type ?? column.type,
        options: names.map((name) => ({
          name,
          ...(current.includes(name) && { previous: name }),
        })),
      };
      const { lost } = await schema.preview(database.id, column.id, draft);
      if (lost > 0) {
        confirmLoss(
          context,
          `Perubahan ini mengosongkan isi kolom “${column.name}” di ${lost} baris. Lanjutkan?`,
        );
      }
      await schema.change(database.id, column.id, draft);
    },
  }),

  "column delete": dataCommand({
    summary: "Menghapus kolom beserta isinya di semua baris",
    args: ["database", "column"],
    writes: true,
    async run(context, input) {
      const { schema } = context.databases;
      const database = await findDatabase(context, input.database);
      const column = findColumn(database, input.column);
      const { lost } = await schema.preview(database.id, column.id);
      confirmLoss(context, `Hapus kolom “${column.name}” yang terisi di ${lost} baris?`);
      await schema.remove(database.id, column.id);
    },
  }),

  "record list": dataCommand({
    summary: "Baris sebuah database",
    args: ["database"],
    options: {
      where: { type: "pairs", help: "Hanya baris dengan Kolom=nilai ini" },
    },
    async run(context, input) {
      const database = await findDatabase(context, input.database);
      const wanted = readCells(database, input.where ?? {});
      const matches = (actual: PropertyValue | undefined, value?: PropertyValue) =>
        Array.isArray(actual) && Array.isArray(value)
          ? value.every((name) => actual.includes(name))
          : typeof actual === "string" && typeof value === "string"
            ? actual.toLowerCase() === value.toLowerCase()
            : actual === value;
      return (await context.databases.records.list(database))
        .filter(({ values }) => wanted.every(([id, value]) => matches(values[id], value)))
        .map((row) => recordViewOf(database, row));
    },
  }),

  "record add": dataCommand({
    summary: "Menambah baris",
    args: ["database"],
    options: { set: { type: "pairs", help: "Isi kolom: Kolom=nilai" } },
    writes: true,
    async run(context, input) {
      const database = await findDatabase(context, input.database);
      const values: Record<ID, PropertyValue> = {};
      for (const [id, value] of readCells(database, input.set ?? {})) {
        if (value !== undefined) values[id] = value;
      }
      return { id: await context.databases.records.create(database.id, values) };
    },
  }),

  "record update": dataCommand({
    summary: "Mengisi sel sebuah baris; nilai kosong mengosongkannya",
    args: ["database", "record"],
    options: { set: { type: "pairs", help: "Isi kolom: Kolom=nilai" } },
    writes: true,
    needsOption: true,
    async run(context, input) {
      const database = await findDatabase(context, input.database);
      const rows = await context.databases.records.list(database);
      const { id } = findOne(rows, input.record, "baris", titleIn(database));
      for (const [propertyId, value] of readCells(database, input.set ?? {})) {
        await context.databases.records.setValue(id, propertyId, value);
      }
      return { id };
    },
  }),

  "record delete": dataCommand({
    summary: "Menghapus baris",
    args: ["database", "records..."],
    writes: true,
    async run(context, input) {
      const database = await findDatabase(context, input.database);
      const all = await context.databases.records.list(database);
      const rows = findMany(all, input.records, "baris", titleIn(database));
      const names = rows.map((row) => titleIn(database)(row) || row.id);
      confirmLoss(context, `Hapus baris ${quoteAll(names)} dari “${database.name}”?`);
      for (const { id } of rows) await context.databases.records.delete(id);
    },
  }),
};
