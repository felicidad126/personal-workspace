import { describe, expect, it } from "vitest";
import { toWebUrl } from "@/core/utilities";
import type { ViewFilter, ViewSort } from "@/modules/databases/model/database-view";
import {
  convertValues,
  measureImpact,
  planChange,
  validateDraft,
  type OptionDraft,
  type PropertyDraft,
} from "@/modules/databases/model/property-change";
import {
  createValueReader,
  isEmptyValue,
  parseInput,
  toInputText,
  valueSchemaFor,
  type PropertyValue,
} from "@/modules/databases/model/property-value";
import {
  cleanConfig,
  columnsOf,
  followChange,
  type ViewConfig,
} from "@/modules/databases/model/view-config";
import {
  applyView,
  FILTER_OPERATORS,
  valuesMatching,
} from "@/modules/databases/model/view-query";
import type {
  DatabaseProperty,
  PropertyType,
} from "@/modules/databases/model/workspace-database";
import { normalizeLink } from "@/modules/notes/model/link";

const DATE = Date.UTC(2026, 11, 24);
const OPTIONS = ["Rendah", "Sedang", "Tinggi"];

/** Property dengan ID yang sama dengan tipenya; pilihan hanya untuk tipe yang memakainya. */
const property = (type: PropertyType, options = OPTIONS): DatabaseProperty => ({
  id: type,
  name: `Kolom ${type}`,
  type,
  ...(type.endsWith("select") && { options }),
});
const ALL_TYPES = Object.keys(FILTER_OPERATORS) as PropertyType[];
const ALL_PROPERTIES = ALL_TYPES.map((type) => property(type));

const NUMBER_PROBLEM = "Isi dengan angka, misalnya 1250 atau 12,5.";
const URL_PROBLEM = "Isi dengan alamat web, misalnya https://contoh.id.";
const DATE_PROBLEM = "Isi tanggal, bulan, dan tahunnya.";

describe("valueSchemaFor", () => {
  it.each<[PropertyType, unknown]>([
    ["text", "Halo"],
    ["number", -12.5],
    ["checkbox", true],
    ["checkbox", false],
    ["date", DATE],
    ["date", Date.UTC(1945, 7, 17)],
    ["select", "Sedang"],
    ["multi_select", ["Tinggi", "Rendah"]],
    ["url", "https://contoh.id/a?b=1#c"],
    ["url", "http://localhost:3000"],
  ])("%s menerima %j", (type, value) => {
    expect(valueSchemaFor(property(type)).safeParse(value)).toEqual({
      success: true,
      data: value,
    });
  });

  it.each<[PropertyType, unknown, string]>([
    ["text", "", "Isi dengan teks."],
    ["text", 12, "Isi dengan teks."],
    ["number", "12", NUMBER_PROBLEM],
    ["number", Number.NaN, NUMBER_PROBLEM],
    ["number", Infinity, NUMBER_PROBLEM],
    ["checkbox", "true", "Pilih dicentang atau tidak dicentang."],
    ["date", DATE + 1, DATE_PROBLEM],
    ["date", "2026-12-24", DATE_PROBLEM],
    ["select", "Darurat", "Pilih salah satu pilihan yang tersedia."],
    ["select", ["Sedang"], "Pilih salah satu pilihan yang tersedia."],
    ["multi_select", "Sedang", "Pilih dari pilihan yang tersedia."],
    ["multi_select", [], "Pilih dari pilihan yang tersedia."],
    ["multi_select", ["Sedang", "Sedang"], "Pilih dari pilihan yang tersedia."],
    ["multi_select", ["Sedang", "Darurat"], "Pilih dari pilihan yang tersedia."],
    ["url", "contoh.id", URL_PROBLEM],
    ["url", "javascript:alert(1)", URL_PROBLEM],
    ["url", "mailto:a@contoh.id", URL_PROBLEM],
  ])("%s menolak %j dengan pesan yang jelas", (type, value, message) => {
    const { error } = valueSchemaFor(property(type)).safeParse(value);
    expect(error?.issues[0]?.message).toBe(message);
  });
});

describe("parseInput", () => {
  it.each(ALL_TYPES)("%s: masukan kosong mengosongkan nilai", (type) => {
    expect(parseInput(property(type), "  ")).toEqual({ value: undefined });
  });

  it.each<[PropertyType, string, PropertyValue]>([
    ["text", "  Beli cat \n putih ", "Beli cat \n putih"],
    ["number", "1250", 1250],
    ["number", "1.250", 1250],
    ["number", "1.250.000", 1_250_000],
    ["number", "1.250,75", 1250.75],
    ["number", "12,5", 12.5],
    ["number", "12.5", 12.5],
    ["number", "1250.75", 1250.75],
    ["number", "0.125", 0.125],
    ["number", "0,125", 0.125],
    ["number", " -3 ", -3],
    ["number", "-1.250", -1250],
    ["number", "007", 7],
    ["number", "0", 0],
    ["number", "123456789012345", 123_456_789_012_345],
    ["checkbox", "true", true],
    ["checkbox", "false", false],
    ["date", "2026-12-24", DATE],
    ["date", "2028-02-29", Date.UTC(2028, 1, 29)],
    ["select", "Sedang", "Sedang"],
    ["multi_select", "Sedang", ["Sedang"]],
    ["url", "https://contoh.id/a", "https://contoh.id/a"],
    ["url", " contoh.id/a ", "https://contoh.id/a"],
    ["url", "contoh.id:8080", "https://contoh.id:8080"],
  ])("%s membaca %j", (type, text, value) => {
    expect(parseInput(property(type), text)).toEqual({ value });
  });

  it.each<[PropertyType, string, string]>([
    ["number", "dua belas", NUMBER_PROBLEM],
    ["number", "12 ribu", NUMBER_PROBLEM],
    ["number", "1,250,75", NUMBER_PROBLEM],
    ["number", "1.25.000", NUMBER_PROBLEM],
    ["number", "0x10", NUMBER_PROBLEM],
    ["number", "Infinity", NUMBER_PROBLEM],
    ["number", "1e999", NUMBER_PROBLEM],
    ["number", "1234567890123456", "Angka paling panjang 15 digit."],
    ["date", "2026-02-31", DATE_PROBLEM],
    ["date", "2026-13-01", DATE_PROBLEM],
    ["date", "24/12/2026", DATE_PROBLEM],
    ["select", "Darurat", "Pilih salah satu pilihan yang tersedia."],
    ["multi_select", "Darurat", "Pilih dari pilihan yang tersedia."],
    ["url", "bukan alamat", URL_PROBLEM],
    ["url", "asdf", URL_PROBLEM],
    ["url", "1250", URL_PROBLEM],
    ["url", "javascript:alert(1)", URL_PROBLEM],
    ["url", "ftp://contoh.id", URL_PROBLEM],
  ])("%s menolak %j dengan pesan yang jelas", (type, text, problem) => {
    expect(parseInput(property(type), text)).toEqual({ problem });
  });

  it.each<[PropertyType, PropertyValue, string]>([
    ["text", "Beli cat", "Beli cat"],
    ["number", 1250, "1250"],
    ["number", 1250.75, "1250,75"],
    ["number", 1.125, "1,125"],
    ["number", -0.5, "-0,5"],
    ["number", 1.5e21, "1,5e+21"],
    ["number", 1e-7, "1e-7"],
    ["checkbox", true, "true"],
    ["date", DATE, "2026-12-24"],
    ["date", Date.UTC(1945, 7, 17), "1945-08-17"],
    ["select", "Sedang", "Sedang"],
    ["multi_select", ["Sedang"], "Sedang"],
    ["url", "https://contoh.id/", "https://contoh.id/"],
  ])("toInputText %s %j dapat dibaca kembali", (type, value, text) => {
    expect(toInputText(type, value)).toBe(text);
    expect(parseInput(property(type), text)).toEqual({ value });
  });

  it("toInputText menulis nilai kosong sebagai teks kosong", () => {
    expect(ALL_TYPES.map((type) => toInputText(type, undefined)).join("")).toBe("");
  });
});

describe("pembacaan nilai record", () => {
  it("melewati key asing dan nilai yang rusak tanpa membuang nilai lain", () => {
    const read = createValueReader(ALL_PROPERTIES);

    expect(
      read({
        text: "Halo",
        number: "bukan angka",
        checkbox: true,
        date: DATE + 5,
        select: "Dihapus",
        multi_select: ["Rendah"],
        url: "javascript:alert(1)",
        hilang: "tanpa property",
      }),
    ).toEqual({ text: "Halo", checkbox: true, multi_select: ["Rendah"] });
  });

  it.each([
    [undefined, true],
    ["", true],
    ["  ", true],
    [false, true],
    [[], true],
    [0, false],
    ["0", false],
    [true, false],
    [["a"], false],
  ])("isEmptyValue(%j) adalah %s", (value, expected) => {
    expect(isEmptyValue(value)).toBe(expected);
  });
});

const draft = (
  type: PropertyType,
  options: readonly OptionDraft[] = [],
  name = "Kolom",
): PropertyDraft => ({ name, type, options });
const keep = (...names: string[]): OptionDraft[] =>
  names.map((name) => ({ name, previous: name }));

describe("validateDraft", () => {
  const others = [property("text")];

  it("menerima isian yang benar", () => {
    expect(validateDraft(draft("select", keep("A", "B")), others)).toEqual({});
    // Pilihan yang tertinggal di form tidak dipersoalkan bila tipenya tidak memakainya.
    expect(validateDraft(draft("text", [{ name: "" }]), others)).toEqual({});
  });

  it.each<[string, PropertyDraft, string]>([
    ["kosong", draft("text", [], "  "), "Isi nama kolom."],
    [
      "terlalu panjang",
      draft("text", [], "a".repeat(101)),
      "Nama kolom paling panjang 100 karakter.",
    ],
    [
      "sudah dipakai",
      draft("text", [], " kolom TEXT "),
      "Nama ini sudah dipakai kolom lain.",
    ],
  ])("menolak nama yang %s", (_label, input, name) => {
    expect(validateDraft(input, others)).toEqual({ name });
  });

  it.each<[string, OptionDraft[], string]>([
    ["tidak ada", [], "Isi minimal satu pilihan."],
    ["semuanya kosong", [{ name: " " }], "Isi minimal satu pilihan."],
    [
      "sebagian kosong",
      [{ name: "A" }, { name: "" }],
      "Isi nama pilihan yang masih kosong, atau hapus.",
    ],
    ["kembar", [{ name: "A" }, { name: " a " }], "Setiap pilihan harus berbeda."],
    [
      "terlalu panjang",
      [{ name: "a".repeat(101) }],
      "Pilihan paling panjang 100 karakter.",
    ],
  ])("menolak pilihan yang %s", (_label, options, problem) => {
    for (const type of ["select", "multi_select"] as const) {
      expect(validateDraft(draft(type, options), others)).toEqual({ options: problem });
    }
  });
});

describe("perubahan property", () => {
  const convert = (from: PropertyType, value: unknown, to: PropertyDraft) => {
    const before = property(from);
    const { values, effect } = convertValues(
      { [from]: value, lain: 1 },
      before,
      planChange(before, to),
    );
    expect(values).toHaveProperty("lain", 1);
    return [values[from], effect];
  };

  it.each<[PropertyType, unknown, PropertyDraft, unknown]>([
    ["number", 1250.5, draft("text"), "1250,5"],
    ["select", "Sedang", draft("text"), "Sedang"],
    ["url", "https://contoh.id", draft("text"), "https://contoh.id"],
    ["text", " 1.250,5 ", draft("number"), 1250.5],
    ["text", "0", draft("number"), 0],
    ["text", "contoh.id", draft("url"), "https://contoh.id"],
    ["select", "Sedang", draft("multi_select", keep(...OPTIONS)), ["Sedang"]],
    [
      "select",
      "Sedang",
      draft("select", [{ name: "Biasa", previous: "Sedang" }]),
      "Biasa",
    ],
    [
      "multi_select",
      ["Tinggi", "Rendah"],
      draft("multi_select", [...keep("Tinggi"), { name: "Santai", previous: "Rendah" }]),
      ["Tinggi", "Santai"],
    ],
  ])("%s %j dikonversi tanpa kehilangan isi", (from, value, to, expected) => {
    const isSame = JSON.stringify(value) === JSON.stringify(expected);
    expect(convert(from, value, to)).toEqual([expected, isSame ? "none" : "converted"]);
  });

  it.each<[PropertyType, unknown, PropertyDraft]>([
    ["text", "dua belas", draft("number")],
    ["text", "081234567", draft("number")],
    ["text", "+62812345", draft("number")],
    ["text", "1234567890123456789", draft("number")],
    ["text", "bukan alamat", draft("url")],
    ["text", "Sedang", draft("select", keep(...OPTIONS))],
    ["text", "true", draft("checkbox")],
    ["number", 1, draft("checkbox")],
    ["number", DATE, draft("date")],
    ["checkbox", true, draft("text")],
    ["date", DATE, draft("text")],
    ["multi_select", ["Sedang"], draft("text")],
    ["multi_select", ["Sedang"], draft("select", keep(...OPTIONS))],
    ["url", "https://contoh.id", draft("number")],
    ["select", "Sedang", draft("select", keep("Rendah", "Tinggi"))],
    ["select", "Sedang", draft("multi_select", keep("Rendah"))],
    ["multi_select", ["Sedang", "Tinggi"], draft("multi_select", keep("Rendah"))],
  ])("%s %j dikosongkan bila tidak dapat dikonversi", (from, value, to) => {
    expect(convert(from, value, to)).toEqual([undefined, "lost"]);
  });

  it("melaporkan kehilangan bila sebagian pilihan ikut terhapus", () => {
    const to = draft("multi_select", keep("Rendah", "Tinggi"));

    expect(convert("multi_select", ["Rendah", "Sedang"], to)).toEqual([
      ["Rendah"],
      "lost",
    ]);
  });

  it("dapat menukar nama dua pilihan", () => {
    const to = draft("multi_select", [
      { name: "Tinggi", previous: "Rendah" },
      { name: "Rendah", previous: "Tinggi" },
    ]);

    expect(convert("multi_select", ["Rendah"], to)).toEqual([["Tinggi"], "converted"]);
  });

  it("tidak menganggap pilihan baru bernama sama sebagai pilihan lama", () => {
    expect(convert("select", "Sedang", draft("select", [{ name: "Sedang" }]))).toEqual([
      undefined,
      "lost",
    ]);
  });

  it.each(ALL_TYPES)("%s: ganti nama kolom tidak mengubah nilai", (type) => {
    const value = {
      text: "0812",
      number: 0.5,
      checkbox: true,
      date: DATE,
      select: "Tinggi",
      multi_select: ["Tinggi", "Rendah"],
      url: "https://contoh.id",
    }[type];

    expect(convert(type, value, draft(type, keep(...OPTIONS), "Nama lain"))).toEqual([
      value,
      "none",
    ]);
  });

  it("hanya membuang nilai kolom yang dihapus dan tidak menghitung yang tidak terlihat", () => {
    const target = property("number");
    const rows = [
      { number: 5, text: "a" },
      { text: "b" },
      { number: "rusak", text: "c" },
    ];
    const results = rows.map((values) => convertValues(values, target, undefined));

    expect(results.map(({ values }) => values)).toEqual([
      { text: "a" },
      { text: "b" },
      { text: "c" },
    ]);
    expect(measureImpact(results)).toEqual({ converted: 0, lost: 1 });
  });

  it("menghitung record yang dikonversi dan yang kehilangan isi secara terpisah", () => {
    const text = property("text");
    const change = planChange(text, draft("number"));
    const results = ["1", "2,5", "abc", undefined].map((value) =>
      convertValues(value === undefined ? {} : { text: value }, text, change),
    );

    expect(measureImpact(results)).toEqual({ converted: 2, lost: 1 });
  });

  it("membuang pilihan bila tipe barunya tidak memakainya", () => {
    const { after } = planChange(property("select"), draft("text", keep("A"), " Baru "));
    expect(after).toEqual({ id: "select", name: "Baru", type: "text" });
  });
});

/** Baris dengan satu nilai; `undefined` berarti kosong. */
const rowsOf = (type: PropertyType, values: readonly (PropertyValue | undefined)[]) =>
  values.map((value, index) => ({
    id: index,
    values: value === undefined ? {} : { [type]: value },
  }));

const query = (
  type: PropertyType,
  values: readonly (PropertyValue | undefined)[],
  config: { filters?: ViewFilter[]; sorts?: ViewSort[] },
  options?: string[],
) =>
  applyView(rowsOf(type, values), [property(type, options)], {
    filters: [],
    sorts: [],
    ...config,
  }).map((row) => row.values[type]);

describe("filter", () => {
  const TEXTS = ["Apel", "apel merah", "Jeruk", undefined];
  const NUMBERS = [1, 2, 10, undefined];
  const DATES = [DATE, Date.UTC(2026, 11, 25), undefined];
  const TAGS = [["Rendah", "Sedang"], ["Tinggi"], undefined];

  it.each<
    [PropertyType, readonly (PropertyValue | undefined)[], string, unknown, number[]]
  >([
    ["text", TEXTS, "contains", "APEL", [0, 1]],
    ["text", TEXTS, "not_contains", "apel", [2, 3]],
    ["text", TEXTS, "equals", "APEL", [0]],
    ["text", TEXTS, "not_equals", "apel", [1, 2, 3]],
    ["text", TEXTS, "is_empty", undefined, [3]],
    ["text", TEXTS, "is_not_empty", undefined, [0, 1, 2]],
    ["url", ["https://Contoh.id/A", "https://lain.id"], "contains", "contoh", [0]],
    ["number", NUMBERS, "equals", 2, [1]],
    ["number", NUMBERS, "not_equals", 2, [0, 2, 3]],
    ["number", NUMBERS, "greater_than", 2, [2]],
    ["number", NUMBERS, "less_than", 10, [0, 1]],
    ["number", [0, undefined], "equals", 0, [0]],
    ["number", [0, undefined], "is_empty", undefined, [1]],
    ["date", DATES, "equals", DATE, [0]],
    ["date", DATES, "less_than", DATES[1], [0]],
    ["date", DATES, "greater_than", DATE, [1]],
    ["date", DATES, "is_empty", undefined, [2]],
    ["checkbox", [true, false, undefined], "equals", true, [0]],
    ["checkbox", [true, false, undefined], "equals", false, [1, 2]],
    ["select", ["Rendah", "Tinggi", undefined], "equals", "Tinggi", [1]],
    ["select", ["Rendah", "Tinggi", undefined], "not_equals", "Tinggi", [0, 2]],
    ["multi_select", TAGS, "contains", "Sedang", [0]],
    ["multi_select", TAGS, "not_contains", "Sedang", [1, 2]],
    ["multi_select", TAGS, "is_not_empty", undefined, [0, 1]],
  ])("%s %j %s %j", (type, values, operator, value, expected) => {
    const filter = {
      propertyId: type,
      operator,
      ...(value !== undefined && { value }),
    } as ViewFilter;

    expect(FILTER_OPERATORS[type]).toContain(operator);
    expect(query(type, values, { filters: [filter] })).toEqual(
      expected.map((index) => values[index]),
    );
  });

  it("mengabaikan filter yang belum lengkap atau menunjuk kolom yang tidak ada", () => {
    const filters: ViewFilter[] = [
      { propertyId: "text", operator: "contains" },
      { propertyId: "hilang", operator: "equals", value: "x" },
    ];
    expect(query("text", TEXTS, { filters })).toEqual(TEXTS);
  });

  it("menampilkan hanya baris yang memenuhi semua filter", () => {
    const filters: ViewFilter[] = [
      { propertyId: "number", operator: "greater_than", value: 1 },
      { propertyId: "number", operator: "less_than", value: 10 },
    ];
    expect(query("number", NUMBERS, { filters })).toEqual([2]);
  });
});

describe("urutan", () => {
  const MANY = Array.from({ length: 12 }, (_, index) => `P${index}`);

  it.each<
    [string, PropertyType, (PropertyValue | undefined)[], (PropertyValue | undefined)[]]
  >([
    [
      "teks secara alami",
      "text",
      ["Bab 10", undefined, "bab 2", "Ápel", "Zebra"],
      ["Ápel", "bab 2", "Bab 10", "Zebra", undefined],
    ],
    ["angka menurut nilainya", "number", [10, -1, undefined, 2], [-1, 2, 10, undefined]],
    [
      "tanggal dari yang terlama",
      "date",
      [DATE, undefined, Date.UTC(1945, 7, 17)],
      [Date.UTC(1945, 7, 17), DATE, undefined],
    ],
    [
      "pilihan menurut urutan pilihannya",
      "select",
      ["P10", undefined, "P2", "P0"],
      ["P0", "P2", "P10", undefined],
    ],
    [
      "beberapa pilihan menurut pilihan terdepannya",
      "multi_select",
      [["P10"], undefined, ["P11", "P2"], ["P2"], ["P1", "P10"]],
      [["P1", "P10"], ["P2"], ["P11", "P2"], ["P10"], undefined],
    ],
  ])("mengurutkan %s; yang kosong selalu di akhir", (_label, type, values, ascending) => {
    const sorted = (direction: "asc" | "desc") =>
      query(type, values, { sorts: [{ propertyId: type, direction }] }, MANY);

    expect(sorted("asc")).toEqual(ascending);
    expect(sorted("desc")).toEqual([...ascending.slice(0, -1).reverse(), undefined]);
  });

  it("menganggap kotak kosong sama dengan tidak dicentang", () => {
    const sorted = (direction: "asc" | "desc") =>
      applyView(
        rowsOf("checkbox", [true, undefined, false, true]),
        [property("checkbox")],
        { filters: [], sorts: [{ propertyId: "checkbox", direction }] },
      ).map(({ id }) => id);

    expect(sorted("asc")).toEqual([1, 2, 0, 3]);
    expect(sorted("desc")).toEqual([0, 3, 1, 2]);
  });

  it("memakai urutan berikutnya untuk nilai yang sama, lalu urutan semula", () => {
    const rows = [
      { id: 0, values: { select: "Tinggi", number: 1 } },
      { id: 1, values: { select: "Rendah", number: 2 } },
      { id: 2, values: { select: "Tinggi", number: 3 } },
      { id: 3, values: { select: "Rendah", number: 2 } },
    ];
    const result = applyView(rows, ALL_PROPERTIES, {
      filters: [],
      sorts: [
        { propertyId: "hilang", direction: "asc" },
        { propertyId: "select", direction: "asc" },
        { propertyId: "number", direction: "desc" },
      ],
    });

    expect(result.map(({ id }) => id)).toEqual([1, 3, 2, 0]);
    expect(rows.map(({ id }) => id)).toEqual([0, 1, 2, 3]);
  });
});

describe("konfigurasi view", () => {
  const view = (changes: Partial<ViewConfig> = {}): ViewConfig => ({
    filters: [],
    sorts: [],
    visibleProperties: ["text"],
    ...changes,
  });

  it("mengisi baris baru agar cocok dengan filter yang aktif", () => {
    const filters: ViewFilter[] = [
      { propertyId: "select", operator: "equals", value: "Tinggi" },
      { propertyId: "multi_select", operator: "contains", value: "Rendah" },
      { propertyId: "checkbox", operator: "equals", value: true },
      { propertyId: "number", operator: "greater_than", value: 5 },
      { propertyId: "text", operator: "contains", value: "cat" },
      { propertyId: "url", operator: "equals", value: "contoh" },
      { propertyId: "date", operator: "equals" },
      { propertyId: "hilang", operator: "equals", value: "x" },
    ];
    const values = valuesMatching(filters, ALL_PROPERTIES);

    expect(values).toEqual({
      select: "Tinggi",
      multi_select: ["Rendah"],
      checkbox: true,
    });
    expect(
      applyView([{ values }], ALL_PROPERTIES, {
        filters: filters.slice(0, 3),
        sorts: [],
      }),
    ).toHaveLength(1);
  });

  it("menampilkan kolom sesuai urutan view dan melewati yang sudah tidak ada", () => {
    const columns = columnsOf(
      { visibleProperties: ["url", "hilang", "text"] },
      ALL_PROPERTIES,
    );
    expect(columns.map(({ id }) => id)).toEqual(["url", "text"]);
  });

  it("membuang rujukan yang tidak berlaku", () => {
    const valid: ViewFilter[] = [
      { propertyId: "text", operator: "contains" },
      { propertyId: "url", operator: "contains", value: "contoh" },
      { propertyId: "multi_select", operator: "contains", value: "Sedang" },
      { propertyId: "checkbox", operator: "equals", value: false },
      { propertyId: "number", operator: "is_empty" },
    ];
    const cleaned = cleanConfig(
      view({
        filters: [
          ...valid,
          { propertyId: "hilang", operator: "is_empty" },
          { propertyId: "text", operator: "greater_than", value: "a" },
          { propertyId: "number", operator: "equals", value: "5" },
          { propertyId: "select", operator: "equals", value: "Dihapus" },
        ],
        sorts: [
          { propertyId: "text", direction: "asc" },
          { propertyId: "hilang", direction: "asc" },
          { propertyId: "text", direction: "desc" },
        ],
        visibleProperties: ["url", "hilang", "text", "url"],
      }),
      ALL_PROPERTIES,
    );

    expect(cleaned).toEqual({
      filters: valid,
      sorts: [{ propertyId: "text", direction: "asc" }],
      visibleProperties: ["url", "text"],
    });
  });

  it("menampilkan semua kolom bila tidak ada lagi yang tampil", () => {
    const { visibleProperties } = cleanConfig(view({ visibleProperties: ["hilang"] }), [
      property("number"),
      property("date"),
    ]);
    expect(visibleProperties).toEqual(["number", "date"]);
  });

  it.each(["select", "multi_select"] as const)(
    "%s: filter mengikuti nama pilihan yang baru",
    (type) => {
      const operator = type === "select" ? "equals" : "contains";
      const other: ViewFilter = {
        propertyId: "text",
        operator: "contains",
        value: "Sedang",
      };
      const before = view({
        filters: [
          { propertyId: type, operator, value: "Sedang" },
          { propertyId: type, operator, value: "Tinggi" },
          { propertyId: type, operator },
          other,
        ],
        sorts: [{ propertyId: type, direction: "desc" }],
      });
      const change = planChange(
        property(type),
        draft(type, [...keep("Rendah"), { name: "Biasa", previous: "Sedang" }]),
      );

      expect(followChange(before, change)).toEqual({
        ...before,
        filters: [
          { propertyId: type, operator, value: "Biasa" },
          { propertyId: type, operator },
          other,
        ],
      });
    },
  );

  it("membuang filter kolom yang tipenya berubah, tetapi tidak saat namanya berubah", () => {
    const filters: ViewFilter[] = [
      { propertyId: "text", operator: "contains", value: "1" },
      { propertyId: "number", operator: "equals", value: 1 },
    ];
    const follow = (to: PropertyDraft) =>
      followChange(view({ filters }), planChange(property("text"), to)).filters;

    expect(follow(draft("number"))).toEqual([filters[1]]);
    expect(follow(draft("text", [], "Baru"))).toEqual(filters);
  });
});

describe("alamat web", () => {
  it.each([
    ["contoh.id", "https://contoh.id"],
    ["localhost:3000/a", "https://localhost:3000/a"],
    ["HTTP://contoh.id", "HTTP://contoh.id"],
    ["contoh", undefined],
    ["", undefined],
    ["data:text/html,x", undefined],
    ["nama@contoh.id", undefined],
  ])("toWebUrl(%j) adalah %j", (input, expected) => {
    expect(toWebUrl(input)).toBe(expected);
  });

  it.each([
    [" contoh.id ", "https://contoh.id"],
    ["nama@contoh.id", "mailto:nama@contoh.id"],
    ["mailto:nama@contoh.id", "mailto:nama@contoh.id"],
    ["https://contoh.id/@nama", "https://contoh.id/@nama"],
    ["javascript:alert@x", undefined],
    ["dua kata", undefined],
    ["", undefined],
  ])("normalizeLink(%j) adalah %j", (input, expected) => {
    expect(normalizeLink(input)).toBe(expected);
  });
});
