import type { ID } from "@/core/types";
import type { Page } from "./page";

export type TreePage = Pick<Page, "id" | "parentId" | "position" | "createdAt">;

/** Halaman baru selalu berada setelah saudaranya yang lebih lama. */
export const orderOf = ({ position, createdAt }: TreePage): number =>
  position ?? createdAt;

const inOrder = (a: TreePage, b: TreePage): number =>
  orderOf(a) - orderOf(b) || (a.id < b.id ? -1 : 1);

/**
 * Susunan halaman bertingkat. Halaman yang induknya tidak ada di daftar tampil di tingkat
 * teratas, begitu juga salah satu dari halaman yang saling memuat: dua perangkat yang
 * offline dapat memindahkan A ke dalam B dan B ke dalam A.
 */
export class PageTree<T extends TreePage> {
  readonly #pages: ReadonlyMap<ID, T>;
  readonly #children = new Map<ID | undefined, T[]>();
  readonly #parents = new Map<ID, ID>();

  constructor(pages: Iterable<T>) {
    this.#pages = new Map([...pages].map((page) => [page.id, page]));
    for (const { id, parentId } of this.#pages.values()) {
      if (parentId && this.#pages.has(parentId)) this.#parents.set(id, parentId);
    }
    this.#breakCycles();
    for (const page of this.#pages.values()) {
      const parentId = this.#parents.get(page.id);
      const siblings = this.#children.get(parentId);
      if (siblings) siblings.push(page);
      else this.#children.set(parentId, [page]);
    }
    for (const siblings of this.#children.values()) siblings.sort(inOrder);
  }

  get roots(): readonly T[] {
    return this.childrenOf(undefined);
  }

  /** Halaman tepat di dalam `id`, atau di tingkat teratas bila `undefined`. */
  childrenOf(id: ID | undefined): readonly T[] {
    return this.#children.get(id) ?? [];
  }

  has(id: ID): boolean {
    return this.#pages.has(id);
  }

  parentOf(id: ID): T | undefined {
    return this.#pages.get(this.#parents.get(id) ?? "");
  }

  /** Halaman yang memuat `id`, mulai dari yang teratas. */
  ancestorsOf(id: ID): T[] {
    const ancestors: T[] = [];
    for (let page = this.parentOf(id); page; page = this.parentOf(page.id)) {
      ancestors.unshift(page);
    }
    return ancestors;
  }

  /** Semua halaman di dalam `id`, di tingkat mana pun, dari atas ke bawah. */
  descendantsOf(id: ID): T[] {
    return this.childrenOf(id).flatMap((child) => [
      child,
      ...this.descendantsOf(child.id),
    ]);
  }

  /** Melepas halaman dengan ID terkecil, agar hasilnya sama di semua perangkat. */
  #breakCycles(): void {
    const settled = new Set<ID>();
    for (const start of this.#parents.keys()) {
      const path: ID[] = [];
      let id: ID | undefined = start;
      while (id !== undefined && !settled.has(id)) {
        settled.add(id);
        path.push(id);
        id = this.#parents.get(id);
      }
      const from = id === undefined ? -1 : path.indexOf(id);
      if (from >= 0) this.#parents.delete(path.slice(from).sort()[0] ?? "");
    }
  }
}

/**
 * Posisi di antara dua saudara, atau `undefined` bila tidak ada angka yang tersisa di
 * antaranya. Tanpa `before` atau `after`, posisinya di ujung.
 */
export function positionBetween(
  before: TreePage | undefined,
  after: TreePage | undefined,
  now: number,
): number | undefined {
  if (!after) return Math.max(now, before ? orderOf(before) + 1 : now);
  if (!before) return orderOf(after) - 1;
  const [low, high] = [orderOf(before), orderOf(after)];
  const middle = low + (high - low) / 2;
  return middle > low && middle < high ? middle : undefined;
}
