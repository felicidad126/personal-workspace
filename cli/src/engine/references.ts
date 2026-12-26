import type { ID } from "@/core/types";
import { CliError } from "../errors";

const MAX_SUGGESTIONS = 5;
const ID_PREFIX = /^[\da-f]{4}[\da-f-]*$/;

const fold = (text: string): string => text.trim().toLocaleLowerCase("id");

export interface Referable {
  id: ID;
  title: string;
}

/**
 * Mencari satu data menurut ID, judul lengkap tanpa membedakan huruf besar, atau awal ID.
 * Rujukan yang cocok dengan beberapa data ditolak, agar perintah tidak pernah menebak.
 */
export function findOne<T extends { id: ID }>(
  items: readonly T[],
  reference: string,
  kind: string,
  titleOf: (item: T) => string,
): T {
  const wanted = fold(reference);
  const matches = [
    items.filter(({ id }) => id === wanted),
    items.filter((item) => fold(titleOf(item)) === wanted),
    ID_PREFIX.test(wanted) ? items.filter(({ id }) => id.startsWith(wanted)) : [],
  ].find((found) => found.length > 0);

  const [match, ...others] = matches ?? [];
  if (match && others.length === 0) return match;

  const candidates =
    matches ?? items.filter((item) => fold(titleOf(item)).includes(wanted));
  const details = {
    candidates: candidates
      .slice(0, MAX_SUGGESTIONS)
      .map((item): Referable => ({ id: item.id, title: titleOf(item) })),
  };
  throw match
    ? new CliError(
        "ambiguous",
        `Ada ${matches?.length ?? 0} ${kind} yang cocok dengan “${reference}”. Pakai ID-nya.`,
        details,
      )
    : new CliError("not_found", `Tidak ada ${kind} “${reference}”.`, details);
}

/** Seperti `findOne` untuk beberapa rujukan, tanpa pengulangan. */
export const findMany = <T extends { id: ID }>(
  items: readonly T[],
  references: readonly string[],
  kind: string,
  titleOf: (item: T) => string,
): T[] => [
  ...new Set(references.map((reference) => findOne(items, reference, kind, titleOf))),
];
