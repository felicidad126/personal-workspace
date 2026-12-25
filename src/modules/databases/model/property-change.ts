import {
  createValueReader,
  parseInput,
  toInputText,
  type PropertyValue,
} from "./property-value";
import {
  hasOptions,
  type DatabaseProperty,
  type PropertyType,
} from "./workspace-database";

export interface OptionDraft {
  name: string;
  /** Nama sebelum diubah. Pilihan baru tidak memilikinya. */
  previous?: string;
}

/** Definisi property yang diinginkan pengguna. */
export interface PropertyDraft {
  name: string;
  type: PropertyType;
  /** Diabaikan bila tipenya tidak memakai pilihan. */
  options: readonly OptionDraft[];
}

export interface PropertyDraftProblems {
  name?: string;
  options?: string;
}

const NAME_LIMIT = 100;

const fold = (name: string): string => name.trim().toLocaleLowerCase("id");

/** Pesan untuk isian yang belum dapat diterima. `others` adalah property lain di database. */
export function validateDraft(
  { name, type, options }: PropertyDraft,
  others: readonly DatabaseProperty[],
): PropertyDraftProblems {
  const problems: PropertyDraftProblems = {};
  if (!name.trim()) problems.name = "Isi nama kolom.";
  else if (name.trim().length > NAME_LIMIT) {
    problems.name = `Nama kolom paling panjang ${NAME_LIMIT} karakter.`;
  } else if (others.some((other) => fold(other.name) === fold(name))) {
    problems.name = "Nama ini sudah dipakai kolom lain.";
  }

  if (!hasOptions(type)) return problems;
  const names = options.map((option) => fold(option.name)).filter(Boolean);
  if (names.length === 0) problems.options = "Isi minimal satu pilihan.";
  else if (names.length < options.length) {
    problems.options = "Isi nama pilihan yang masih kosong, atau hapus.";
  } else if (new Set(names).size < names.length) {
    problems.options = "Setiap pilihan harus berbeda.";
  } else if (names.some((option) => option.length > NAME_LIMIT)) {
    problems.options = `Pilihan paling panjang ${NAME_LIMIT} karakter.`;
  }
  return problems;
}

export const toProperty = (
  id: string,
  { name, type, options }: PropertyDraft,
): DatabaseProperty => ({
  id,
  name: name.trim(),
  type,
  ...(hasOptions(type) && { options: options.map((option) => option.name.trim()) }),
});

export interface PropertyChange {
  before: DatabaseProperty;
  after: DatabaseProperty;
  /** Nama baru setiap pilihan yang dipertahankan, menurut nama lamanya. */
  optionNames: ReadonlyMap<string, string>;
}

export const planChange = (
  before: DatabaseProperty,
  draft: PropertyDraft,
): PropertyChange => ({
  before,
  after: toProperty(before.id, draft),
  optionNames: new Map(
    draft.options.flatMap(({ previous, name }) =>
      previous === undefined ? [] : [[previous, name.trim()]],
    ),
  ),
});

/** Nilai setelah perubahan, atau `undefined` bila tidak dapat dipertahankan. */
function convertValue(
  value: PropertyValue,
  { before, after, optionNames }: PropertyChange,
): PropertyValue | undefined {
  if (hasOptions(before.type) && hasOptions(after.type)) {
    const kept = [value].flat().flatMap((name) => optionNames.get(String(name)) ?? []);
    if (after.type === "multi_select") return kept.length > 0 ? kept : undefined;
    return before.type === "select" ? kept[0] : undefined;
  }
  if (before.type === after.type) return value;
  if (after.type === "text" && ["number", "select", "url"].includes(before.type)) {
    return toInputText(before.type, value);
  }
  if (before.type !== "text" || !["number", "url"].includes(after.type)) return undefined;
  const text = String(value);
  if (after.type === "number" && isCode(text)) return undefined;
  const parsed = parseInput(after, text);
  return parsed.problem === undefined ? parsed.value : undefined;
}

/** Nomor telepon dan kode seperti `0812` atau `+62` berubah bila dibaca sebagai angka. */
const isCode = (text: string): boolean => /^\s*(\+|-?0\d)/.test(text);

export interface ConvertedValues {
  /** Objek yang sama bila tidak ada yang perlu ditulis. */
  values: Readonly<Record<string, unknown>>;
  /** Akibatnya bagi isi yang terlihat pengguna. */
  effect: "none" | "converted" | "lost";
}

/** Menerapkan perubahan property pada nilai satu record; `change` kosong berarti dihapus. */
export function convertValues(
  values: Readonly<Record<string, unknown>>,
  property: DatabaseProperty,
  change: PropertyChange | undefined,
): ConvertedValues {
  const { [property.id]: raw, ...rest } = values;
  if (raw === undefined) return { values, effect: "none" };

  const before = createValueReader([property])(values)[property.id];
  // Nilai yang tidak sesuai tipenya memang tidak pernah terlihat.
  if (before === undefined) return { values: rest, effect: "none" };
  const after = change && convertValue(before, change);
  if (after === undefined) return { values: rest, effect: "lost" };

  if (JSON.stringify(after) === JSON.stringify(before)) return { values, effect: "none" };
  const next = { ...rest, [property.id]: after };
  const isShorter = countItems(after) < countItems(before);
  return { values: next, effect: isShorter ? "lost" : "converted" };
}

const countItems = (value: PropertyValue): number =>
  Array.isArray(value) ? value.length : 1;

/** Jumlah record yang isinya berubah bentuk dan yang kehilangan isi. */
export interface SchemaImpact {
  converted: number;
  lost: number;
}

export const measureImpact = (results: readonly ConvertedValues[]): SchemaImpact => ({
  converted: results.filter(({ effect }) => effect === "converted").length,
  lost: results.filter(({ effect }) => effect === "lost").length,
});
