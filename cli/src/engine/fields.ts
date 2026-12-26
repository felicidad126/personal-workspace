import { titleOf } from "@/modules/notes";
import type { ID } from "@/core/types";
import type { DataContext } from "./context";
import { findOne } from "./references";

/** Tanggal kalender, misalnya `2026-12-31`. */
export const isoDate = (date: number | undefined): string | undefined =>
  date === undefined ? undefined : new Date(date).toISOString().slice(0, 10);

export const isoTime = (timestamp: number | undefined): string | undefined =>
  timestamp === undefined ? undefined : new Date(timestamp).toISOString();

type Present<T> = { [K in keyof T]?: Exclude<T[K], undefined> };

/** Membuang field yang `undefined`: yang tidak diminta, atau yang tidak ada isinya. */
export const present = <T extends object>(fields: T): Present<T> =>
  Object.fromEntries(
    Object.entries(fields).filter(([, value]) => value !== undefined),
  ) as Present<T>;

/**
 * Bentuk yang diterima service: `null` menjadi `undefined`, yang mengosongkan field, dan
 * field yang tidak disebut dihilangkan sehingga tidak ikut berubah.
 */
export const patchOf = <T extends object>(
  fields: T,
): { [K in keyof T]?: Exclude<T[K], null> } =>
  Object.fromEntries(
    Object.entries(fields)
      .filter(([, value]) => value !== undefined)
      .map(([name, value]) => [name, (value as unknown) ?? undefined]),
  ) as { [K in keyof T]?: Exclude<T[K], null> };

/** ID project dari rujukan. `null` dan `undefined` diteruskan apa adanya. */
export async function projectIdOf<T extends string | null | undefined>(
  { projects }: DataContext,
  reference: T,
): Promise<ID | Extract<T, null | undefined>> {
  if (typeof reference !== "string") return reference as Extract<T, null | undefined>;
  return findOne(await projects.list(), reference, "project", ({ name }) => name).id;
}

export async function noteIdOf<T extends string | null | undefined>(
  { notes }: DataContext,
  reference: T,
): Promise<ID | Extract<T, null | undefined>> {
  if (typeof reference !== "string") return reference as Extract<T, null | undefined>;
  return findOne(await notes.list(), reference, "catatan", titleOf).id;
}

/** Nama data yang dirujuk data lain. */
export async function namesOf({ projects, notes }: DataContext) {
  const [allProjects, allNotes] = await Promise.all([projects.list(), notes.list()]);
  return new Map([
    ...allProjects.map(({ id, name }) => [id, name] as const),
    ...allNotes.map((page) => [page.id, titleOf(page)] as const),
  ]);
}
