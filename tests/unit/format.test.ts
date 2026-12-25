import { describe, expect, it } from "vitest";
import { formatBytes, formatDate, toDateInputValue } from "@/shared/format";

it.each([
  [0, "0 byte"],
  [999, "999 byte"],
  [1_000, "1 kB"],
  [12_340_000, "12,3 MB"],
  [64_000_000_000, "64 GB"],
])("formatBytes(%d) menghasilkan %j", (bytes, expected) => {
  expect(formatBytes(bytes).replace(/\s/g, " ")).toBe(expected);
});

describe("tanggal kalender", () => {
  const today = Date.UTC(2026, 11, 31);

  it.each([
    [Date.UTC(2026, 11, 30), "kemarin"],
    [today, "hari ini"],
    [Date.UTC(2027, 0, 1), "besok"],
    [Date.UTC(2026, 11, 24), "24 Des 2026"],
    [Date.UTC(2027, 0, 2), "2 Jan 2027"],
  ])("formatDate(%d) menghasilkan %j", (date, expected) => {
    expect(formatDate(date, today)).toBe(expected);
  });

  it("menghasilkan nilai untuk <input type=date>, juga sebelum 1970", () => {
    expect(toDateInputValue(today)).toBe("2026-12-31");
    expect(toDateInputValue(Date.UTC(1965, 0, 2))).toBe("1965-01-02");
    expect(toDateInputValue(undefined)).toBe("");
  });
});
