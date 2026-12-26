import { describe, expect, it } from "vitest";
import type { Options } from "../../cli/src/commands/definition";
import { parseDay } from "../../cli/src/dates";
import { parseLine, readInput, splitWords } from "../../cli/src/parse";

const OPTIONS = {
  title: { type: "text", help: "" },
  due: { type: "date", help: "", clearable: true },
  priority: { type: ["low", "high"], help: "" },
  pinned: { type: "boolean", help: "" },
  tag: { type: "list", help: "" },
  set: { type: "pairs", help: "" },
  body: { type: "file", help: "" },
} satisfies Options;

const read = (tokens: string[], args: string[] = [], needsOption = false) =>
  readInput({ args, options: OPTIONS, needsOption }, parseLine(tokens, OPTIONS), (path) =>
    Promise.resolve(`isi ${path}`),
  );

describe("masukan perintah", () => {
  it("membaca argumen dan setiap jenis opsi", async () => {
    const tokens =
      "a b --title=x=y --due 2026-12-31 --priority HIGH --no-pinned --tag satu --tag dua --body -".split(
        " ",
      );
    expect(await read(tokens, ["task", "others..."])).toEqual({
      task: "a",
      others: ["b"],
      title: "x=y",
      due: Date.UTC(2026, 11, 31),
      priority: "high",
      pinned: false,
      tag: ["satu", "dua"],
      body: "isi -",
    });
  });

  it("menerima nilai yang diawali tanda minus, dan apa pun setelah --", async () => {
    expect(await read(["--title", "-5", "--", "--due"], ["name"])).toEqual({
      title: "-5",
      name: "--due",
    });
  });

  it("membedakan opsi yang dikosongkan dari yang tidak ditulis", async () => {
    expect(await read(["--due", "none"])).toEqual({ due: null });
    expect(await read(["--due", ""])).toEqual({ due: null });
    expect(await read(["--title", ""])).toEqual({ title: "" });
    expect(await read([])).toEqual({});
  });

  it("menggabungkan pasangan kolom dan objek JSON", async () => {
    const tokens = ["--set", "Harga=1.250", "--set", '{"Tag":["a","b"],"Lunas":true}'];
    expect(await read([...tokens, "--set", "Rumus=a=b"])).toEqual({
      set: { Harga: "1.250", Tag: ["a", "b"], Lunas: true, Rumus: "a=b" },
    });
  });

  it.each([
    [["--tidak-ada", "x"], "Tidak ada opsi --tidak-ada"],
    [["--constructor", "x"], "Tidak ada opsi --constructor"],
    [["--title"], "Isi nilai untuk --title"],
    [["--title", "a", "--title", "b"], "hanya boleh ditulis sekali"],
    [["--due", "2026-02-30"], "bukan tanggal"],
    [["--priority", "penting"], "Pilihannya: low, high"],
    [["--pinned=true"], "tanpa nilai"],
    [["--set", "Harga"], "Kolom=nilai"],
    [["--set", "{rusak"], "tidak dapat dibaca"],
    [["satu", "dua"], "“dua” tidak dikenal"],
  ])("menolak %j", async (tokens, message) => {
    await expect((async () => read(tokens, ["name?"]))()).rejects.toThrow(message);
  });

  it("menolak argumen wajib yang kosong dan perubahan tanpa isi", async () => {
    await expect(read([], ["name"])).rejects.toThrow("Isi <name>");
    await expect(read([], ["tasks..."])).rejects.toThrow("Isi <tasks...>");
    await expect(read(["a"], ["name"], true)).rejects.toThrow("minimal satu opsi");
  });
});

describe("baris REPL", () => {
  it.each([
    ["task  list ", ["task", "list"]],
    [
      `task add "Beli cat" --description 'a "b"'`,
      ["task", "add", "Beli cat", "--description", 'a "b"'],
    ],
    [`x --title=""`, ["x", "--title="]],
    [`x ""`, ["x", ""]],
    [String.raw`a\ b "c\"d"`, ["a b", 'c"d']],
  ])("memecah %s", (line, words) => {
    expect(splitWords(line)).toEqual(words);
  });

  it("menolak tanda kutip yang belum ditutup", () => {
    expect(() => splitWords('task add "Beli')).toThrow("belum ditutup");
  });
});

describe("tanggal", () => {
  const today = Date.UTC(2026, 11, 30);
  it.each([
    ["2028-02-29", Date.UTC(2028, 1, 29)],
    ["hari ini", today],
    ["Besok", Date.UTC(2026, 11, 31)],
    ["+3d", Date.UTC(2027, 0, 2)],
    ["-1w", Date.UTC(2026, 11, 23)],
    ["2027-02-29", undefined],
    ["31/12/2026", undefined],
    ["3d", undefined],
    ["", undefined],
  ])("membaca %j", (text, expected) => {
    expect(parseDay(text, today)).toBe(expected);
  });
});
