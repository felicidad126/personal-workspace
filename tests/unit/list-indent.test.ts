import { describe, expect, it } from "vitest";
import { alignOrderedLists } from "@/modules/notes/services/list-indent";

const lines = (...text: string[]): string => text.join("\n");

describe("alignOrderedLists", () => {
  it("menjorokkan isi daftar bernomor sejauh nomornya", () => {
    expect(
      alignOrderedLists(
        lines(
          "1. Satu",
          "  - anak",
          "    1. cucu",
          "      - cicit",
          "2. Dua",
          "  1. dua-satu",
          "10. Sepuluh",
          "  - x",
          "",
          "Akhir",
        ),
      ),
    ).toBe(
      lines(
        "1. Satu",
        "   - anak",
        "     1. cucu",
        "        - cicit",
        "2. Dua",
        "   1. dua-satu",
        "10. Sepuluh",
        "    - x",
        "",
        "Akhir",
      ),
    );
  });

  it("menjaga isi blok kode dan kutipan di dalam daftar", () => {
    expect(
      alignOrderedLists(
        lines(
          "1. Jalankan",
          "  ",
          "  ```sh",
          "  1. bukan daftar",
          "    - bukan daftar",
          "",
          "  > bukan kutipan",
          "  ```",
          "  ",
          "  > 1. Kutipan",
          "  >   - anak",
          "2. Selesai",
        ),
      ),
    ).toBe(
      lines(
        "1. Jalankan",
        "  ",
        "   ```sh",
        "   1. bukan daftar",
        "     - bukan daftar",
        "",
        "   > bukan kutipan",
        "   ```",
        "  ",
        "   > 1. Kutipan",
        "   >    - anak",
        "2. Selesai",
      ),
    );
  });

  it.each([
    ["jorokan yang sudah tepat", lines("1. a", "   - b", "     - c", "2. d")],
    ["jorokan empat spasi", lines("1. a", "    - b", "", "    teks", "10. c", "    - d")],
    ["daftar tanpa nomor", lines("- a", "  - b", "    - c")],
    ["kode di luar daftar", lines("```", "1. a", "  - b", "```")],
    ["kalimat yang diawali angka", lines("Naik sejak", "2026. Lalu turun", "  lagi")],
    ["teks setelah daftar", lines("1. a", "", "Teks", "  menjorok")],
  ])("membiarkan %s", (_name, source) => {
    expect(alignOrderedLists(source)).toBe(source);
  });
});
