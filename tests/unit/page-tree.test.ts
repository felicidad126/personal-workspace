import { describe, expect, it } from "vitest";
import {
  PageTree,
  positionBetween,
  type TreePage,
} from "@/modules/notes/model/page-tree";

const page = (id: string, parentId?: string, position?: number): TreePage => ({
  id,
  createdAt: 100,
  ...(parentId !== undefined && { parentId }),
  ...(position !== undefined && { position }),
});

const ids = (pages: readonly TreePage[]) => pages.map(({ id }) => id);

describe("PageTree", () => {
  it("menyusun halaman menurut posisi, lalu waktu dibuat, lalu ID", () => {
    const tree = new PageTree([
      page("d"),
      page("c"),
      { ...page("b"), createdAt: 50 },
      page("a", undefined, 200),
      page("e", undefined, 10),
    ]);

    expect(ids(tree.roots)).toEqual(["e", "b", "c", "d", "a"]);
  });

  it("menelusuri ke atas dan ke bawah", () => {
    const tree = new PageTree([
      page("rumah"),
      page("dapur", "rumah"),
      page("cat", "dapur"),
      page("teras", "rumah", 200),
    ]);

    expect(ids(tree.ancestorsOf("cat"))).toEqual(["rumah", "dapur"]);
    expect(ids(tree.descendantsOf("rumah"))).toEqual(["dapur", "cat", "teras"]);
    expect(tree.parentOf("rumah")).toBeUndefined();
    expect(ids(tree.childrenOf("cat"))).toEqual([]);
  });

  it("menampilkan halaman yang induknya tidak ada di tingkat teratas", () => {
    const tree = new PageTree([page("a", "sudah-dihapus"), page("b", "a")]);

    expect(ids(tree.roots)).toEqual(["a"]);
    expect(ids(tree.childrenOf("a"))).toEqual(["b"]);
  });

  it.each([
    [["a", "b", "c", "di-dalam"]],
    [["di-dalam", "c", "b", "a"]],
    [["b", "di-dalam", "a", "c"]],
  ])("memutus halaman yang saling memuat dengan hasil yang sama: %j", (order) => {
    const parents: Record<string, string> = { a: "b", b: "c", c: "a", "di-dalam": "b" };
    const tree = new PageTree(order.map((id) => page(id, parents[id])));

    expect(ids(tree.roots)).toEqual(["a"]);
    expect(ids(tree.descendantsOf("a"))).toEqual(["c", "b", "di-dalam"]);
  });

  it("menampilkan halaman yang memuat dirinya sendiri", () => {
    expect(ids(new PageTree([page("a", "a")]).roots)).toEqual(["a"]);
  });
});

describe("positionBetween", () => {
  it("menempatkan di ujung dan di antara dua saudara", () => {
    const [first, second] = [page("a", undefined, 10), page("b", undefined, 20)];

    expect(positionBetween(undefined, undefined, 1000)).toBe(1000);
    expect(positionBetween(second, undefined, 1000)).toBe(1000);
    expect(positionBetween(second, undefined, 5)).toBe(21);
    expect(positionBetween(undefined, first, 1000)).toBe(9);
    expect(positionBetween(first, second, 1000)).toBe(15);
  });

  it("menyerah bila tidak ada angka yang tersisa", () => {
    const next = 1 + Number.EPSILON;
    expect(
      positionBetween(page("a", undefined, 1), page("b", undefined, next), 5),
    ).toBeUndefined();
    expect(
      positionBetween(page("a", undefined, 1), page("b", undefined, 1), 5),
    ).toBeUndefined();
  });
});
