import { z } from "@/core/validation";
import { MAX_DATE_MS } from "@/core/types";
import { DAY_MS, isWebUrl, toWebUrl } from "@/core/utilities";
import type { DatabaseProperty, PropertyType } from "./workspace-database";

export type PropertyValue = string | number | boolean | string[];

/** Nilai record menurut ID property. Property yang kosong tidak memiliki key. */
export type RecordValues = Readonly<Record<string, PropertyValue>>;

const PROBLEMS: Record<PropertyType, string> = {
  text: "Isi dengan teks.",
  number: "Isi dengan angka, misalnya 1250 atau 12,5.",
  checkbox: "Pilih dicentang atau tidak dicentang.",
  date: "Isi tanggal, bulan, dan tahunnya.",
  select: "Pilih salah satu pilihan yang tersedia.",
  multi_select: "Pilih dari pilihan yang tersedia.",
  url: "Isi dengan alamat web, misalnya https://contoh.id.",
};

/** Angka yang lebih panjang tidak dapat disimpan persis oleh tipe `number`. */
const MAX_DIGITS = 15;

/** Skema untuk satu nilai yang tidak kosong, dibangkitkan dari definisi property-nya. */
export function valueSchemaFor({
  type,
  options = [],
}: Pick<DatabaseProperty, "type" | "options">): z.ZodType<PropertyValue> {
  const error = PROBLEMS[type];
  switch (type) {
    case "text":
      return z.string(error).min(1, error);
    case "number":
      return z.number(error);
    case "checkbox":
      return z.boolean(error);
    case "date":
      return z
        .number(error)
        .multipleOf(DAY_MS, error)
        .min(-MAX_DATE_MS, error)
        .max(MAX_DATE_MS, error);
    case "select":
      return z.string(error).refine((value) => options.includes(value), error);
    case "multi_select":
      return z
        .array(z.string(error), error)
        .min(1, error)
        .refine(
          (values) =>
            new Set(values).size === values.length &&
            values.every((value) => options.includes(value)),
          error,
        );
    case "url":
      return z.string(error).refine(isWebUrl, error);
  }
}

/**
 * Pembaca nilai untuk sekumpulan property. Key tanpa property dan nilai yang tidak sesuai
 * tipenya dilewati, sehingga satu nilai rusak tidak membuat tabel gagal dibuka.
 */
export function createValueReader(
  properties: readonly DatabaseProperty[],
): (values: Readonly<Record<string, unknown>>) => RecordValues {
  const schemas = properties.map(({ id, ...rest }) => ({
    id,
    schema: valueSchemaFor(rest),
  }));
  return (values) =>
    Object.fromEntries(
      schemas.flatMap(({ id, schema }) => {
        const result = schema.safeParse(values[id]);
        return result.success ? [[id, result.data]] : [];
      }),
    );
}

/** Teks kosong, daftar kosong, dan kotak yang tidak dicentang disimpan sebagai kosong. */
export const isEmptyValue = (value: unknown): boolean =>
  value === undefined ||
  value === false ||
  (typeof value === "string" && value.trim() === "") ||
  (Array.isArray(value) && value.length === 0);

export type ParsedInput =
  { value: PropertyValue | undefined; problem?: undefined } | { problem: string };

/** Mengubah ketikan pengguna menjadi nilai, atau menjelaskan mengapa ditolak. */
export function parseInput(
  property: Pick<DatabaseProperty, "type" | "options">,
  text: string,
): ParsedInput {
  const trimmed = text.trim();
  if (!trimmed) return { value: undefined };
  const value = readText(property.type, trimmed);
  if (typeof value === "number" && countDigits(trimmed) > MAX_DIGITS) {
    return { problem: `Angka paling panjang ${MAX_DIGITS} digit.` };
  }
  const result = valueSchemaFor(property).safeParse(value);
  return result.success ? { value: result.data } : { problem: PROBLEMS[property.type] };
}

function readText(type: PropertyType, text: string): unknown {
  switch (type) {
    case "text":
    case "select":
      return text;
    case "multi_select":
      return [text];
    case "number":
      return parseNumber(text);
    case "checkbox":
      return text === "true";
    case "date":
      return parseDate(text);
    case "url":
      return toWebUrl(text);
  }
}

/** Tanggal seperti 31 Februari ditolak, bukan digeser ke bulan berikutnya. */
function parseDate(text: string): number | undefined {
  const date = Date.parse(text);
  const isExact = !Number.isNaN(date) && toInputText("date", date) === text;
  return isExact ? date : undefined;
}

/**
 * Membaca angka menurut kebiasaan Indonesia: titik memisahkan ribuan dan koma memisahkan
 * desimal. Titik yang tidak mungkin pemisah ribuan, seperti pada `12.5`, dibaca sebagai
 * desimal.
 */
function parseNumber(text: string): number | undefined {
  const isGrouped = /^[+-]?[1-9]\d{0,2}(\.\d{3})+(,\d+)?$/.test(text);
  if (!isGrouped && !/^[+-]?\d+([.,]\d+)?(e[+-]\d+)?$/i.test(text)) return undefined;
  const plain = isGrouped ? text.replaceAll(".", "") : text;
  const value = Number(plain.replace(",", "."));
  return Number.isFinite(value) ? value : undefined;
}

const countDigits = (text: string): number =>
  text.replace(/e.*$/i, "").replace(/\D/g, "").replace(/^0+/, "").length;

/** Kebalikan `parseInput`: teks yang menghasilkan nilai yang sama bila dibaca lagi. */
export function toInputText(
  type: PropertyType,
  value: PropertyValue | undefined,
): string {
  if (value === undefined) return "";
  if (Array.isArray(value)) return value.join(", ");
  if (type === "date") return new Date(Number(value)).toISOString().slice(0, 10);
  if (type === "number") return String(value).replace(".", ",");
  return String(value);
}
