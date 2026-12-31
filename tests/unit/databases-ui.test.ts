// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { columnMenuItems, moved } from "@/modules/databases/components/column-menu";
import { toColumnRows } from "@/modules/databases/components/columns-panel";
import { rowName } from "@/modules/databases/components/data-grid";
import { formatValue, operatorLabel } from "@/modules/databases/components/database-ui";
import { toFilter, toFilterRow } from "@/modules/databases/components/filter-panel";
import {
  ensureEntry,
  moveFocus,
  neighbourOf,
  setEntry,
} from "@/modules/databases/components/grid-navigation";
import {
  arrange,
  summaryOf,
  totalsOf,
  withValue,
} from "@/modules/databases/components/loaded-database";
import type { DatabaseView, ViewFilter } from "@/modules/databases/model/database-view";
import type {
  DatabaseProperty,
  WorkspaceDatabase,
} from "@/modules/databases/model/workspace-database";

const property = (
  id: string,
  type: DatabaseProperty["type"],
  options?: string[],
): DatabaseProperty => ({ id, name: id, type, ...(options && { options }) });

const PROPERTIES = [
  property("judul", "text"),
  property("harga", "number"),
  property("tanggal", "date"),
  property("lunas", "checkbox"),
  property("genre", "multi_select", ["Fiksi", "Sains"]),
  property("situs", "url"),
];

const view = (overrides: Partial<DatabaseView> = {}) =>
  ({
    filters: [],
    sorts: [],
    visibleProperties: ["judul", "harga"],
    ...overrides,
  }) as unknown as DatabaseView;

describe("isian filter", () => {
  it.each<ViewFilter>([
    { propertyId: "judul", operator: "contains", value: "bumi" },
    { propertyId: "harga", operator: "less_than", value: 12.5 },
    { propertyId: "tanggal", operator: "equals", value: Date.UTC(2030, 0, 5) },
    { propertyId: "lunas", operator: "equals", value: false },
    { propertyId: "genre", operator: "contains", value: "Sains" },
    { propertyId: "situs", operator: "contains", value: "contoh" },
    { propertyId: "judul", operator: "is_empty" },
    { propertyId: "harga", operator: "equals" },
  ])("bolak-balik tanpa berubah: %o", (filter) => {
    const [row] = toFilterRow(filter, PROPERTIES);
    expect(row && toFilter(row)).toEqual(filter);
  });

  it("melewati kolom yang sudah tidak ada", () => {
    expect(
      toFilterRow({ propertyId: "hilang", operator: "is_empty" }, PROPERTIES),
    ).toEqual([]);
  });

  it("menyimpan filter tanpa nilai selama isiannya belum valid atau tidak diperlukan", () => {
    const [row] = toFilterRow({ propertyId: "harga", operator: "equals" }, PROPERTIES);
    if (!row) throw new Error("Baris filter tidak dibuat");
    expect(toFilter({ ...row, text: "abc" })).toEqual({
      propertyId: "harga",
      operator: "equals",
    });
    expect(toFilter({ ...row, operator: "is_empty", text: "5" })).toEqual({
      propertyId: "harga",
      operator: "is_empty",
    });
  });
});

describe("pengaturan kolom", () => {
  it("menampilkan kolom terlihat lebih dulu sesuai urutannya", () => {
    const rows = toColumnRows(PROPERTIES.slice(0, 3), ["tanggal", "hilang", "judul"]);
    expect(rows.map((row) => [row.property.id, row.isVisible])).toEqual([
      ["tanggal", true],
      ["judul", true],
      ["harga", false],
    ]);
  });

  it("menggeser satu langkah", () => {
    expect(moved(["a", "b", "c"], 1, -1)).toEqual(["b", "a", "c"]);
    expect(moved(["a", "b", "c"], 1, 1)).toEqual(["a", "c", "b"]);
    expect(moved(["a"], 3, 1)).toEqual(["a"]);
  });

  const items = (id: string, current: DatabaseView, isOnlyProperty = false) => {
    const updateView = vi.fn();
    const menu = columnMenuItems(property(id, "text"), current, isOnlyProperty, {
      edit: vi.fn(),
      remove: vi.fn(),
      updateView,
    });
    return {
      updateView,
      disabled: menu.filter((item) => item.disabled).map((item) => item.label),
      choose: (label: string) => {
        menu.find((item) => item.label === label)?.onSelect();
      },
      labels: menu.map((item) => item.label),
    };
  };

  it("menonaktifkan tindakan yang tidak berlaku", () => {
    expect(items("judul", view()).disabled).toEqual(["Geser ke kiri"]);
    expect(items("harga", view()).disabled).toEqual(["Geser ke kanan"]);
    expect(items("judul", view({ visibleProperties: ["judul"] }), true).disabled).toEqual(
      ["Geser ke kiri", "Geser ke kanan", "Sembunyikan", "Hapus kolom…"],
    );
  });

  it("mengganti urutan lama dan hanya menawarkan penghapusan pada kolom yang diurutkan", () => {
    const sorts = [
      { propertyId: "harga", direction: "asc" as const },
      { propertyId: "judul", direction: "desc" as const },
    ];
    const menu = items("judul", view({ sorts }));
    menu.choose("Urutkan naik");
    expect(menu.updateView).toHaveBeenLastCalledWith({
      sorts: [{ propertyId: "judul", direction: "asc" }],
    });
    menu.choose("Hapus urutan");
    expect(menu.updateView).toHaveBeenLastCalledWith({ sorts: [sorts[0]] });
    menu.choose("Sembunyikan");
    expect(menu.updateView).toHaveBeenLastCalledWith({ visibleProperties: ["harga"] });
    expect(items("judul", view()).labels).not.toContain("Hapus urutan");
  });
});

describe("teks tampilan", () => {
  it.each([
    ["number", 1234567.5, "1.234.567,5"],
    ["number", 0.1, "0,1"],
    ["date", Date.UTC(2030, 1, 28), "28 Feb 2030"],
    ["multi_select", ["Fiksi", "Sains"], "Fiksi, Sains"],
    ["text", "12", "12"],
  ] as const)("menulis nilai %s %o", (type, value, text) => {
    expect(formatValue(type, typeof value === "object" ? [...value] : value)).toBe(text);
  });

  it("menyebut operator menurut tipenya", () => {
    expect(operatorLabel("greater_than", "date")).toBe("setelah");
    expect(operatorLabel("greater_than", "number")).toBe("lebih dari");
    expect(operatorLabel("is_empty", "date")).toBe("kosong");
  });

  it("menamai baris dari kolom pertamanya", () => {
    const [title, price, , paid] = PROPERTIES;
    expect(rowName({ judul: "Kosmos" }, title ? [title] : [])).toBe("“Kosmos”");
    expect(rowName({ harga: 45000 }, price ? [price] : [])).toBe("“45.000”");
    expect(rowName({ lunas: true }, paid ? [paid] : [])).toBe("baris tanpa nama");
    expect(rowName({}, title ? [title] : [])).toBe("baris tanpa nama");
    expect(rowName({ judul: "Kosmos" }, [])).toBe("baris tanpa nama");
  });
});

describe("database yang dimuat", () => {
  const database = { properties: PROPERTIES } as unknown as WorkspaceDatabase;
  const rows = [
    { id: "a", rev: 1, values: { judul: "Bumi", harga: 5 } },
    { id: "b", rev: 1, values: { judul: "Awan" } },
  ];

  it("menghitung baris dengan dan tanpa filter", () => {
    const filters: ViewFilter[] = [{ propertyId: "judul", operator: "contains" }];
    expect(summaryOf(arrange(database, view(), []))).toContain("Belum ada baris");
    expect(summaryOf(arrange(database, view({ filters }), rows))).toBe("2 baris");
    const active = filters.map((filter) => ({ ...filter, value: "bu" }));
    expect(summaryOf(arrange(database, view({ filters: active }), rows))).toBe(
      "1 dari 2 baris cocok dengan filter.",
    );
  });

  it("menjumlahkan kolom angka pada baris yang tampil saja", () => {
    const priced = [
      { id: "a", rev: 1, values: { judul: "Bumi", harga: 0.1 } },
      { id: "b", rev: 1, values: { judul: "Awan", harga: 0.2 } },
      { id: "c", rev: 1, values: { judul: "Batu" } },
    ];
    expect([...totalsOf(arrange(database, view(), priced))]).toEqual([["harga", 0.3]]);

    const filters: ViewFilter[] = [
      { propertyId: "judul", operator: "contains", value: "bu" },
    ];
    expect([...totalsOf(arrange(database, view({ filters }), priced))]).toEqual([
      ["harga", 0.1],
    ]);
    // Kolom yang belum berisi angka tidak tampil sebagai 0.
    expect(totalsOf(arrange(database, view(), priced.slice(2))).size).toBe(0);
  });

  it("mengganti satu sel dan menata ulang tampilannya", () => {
    const sorts = [{ propertyId: "judul", direction: "asc" as const }];
    const loaded = arrange(database, view({ sorts }), rows);
    expect(loaded.visibleRows.map((row) => row.id)).toEqual(["b", "a"]);

    const [first] = loaded.rows;
    if (!first) throw new Error("Baris tidak ada");
    const renamed = withValue(loaded, first, "judul", "Ada");
    expect(renamed.visibleRows.map((row) => row.id)).toEqual(["a", "b"]);
    expect(renamed.rows[0]).toEqual({
      id: "a",
      rev: 2,
      values: { judul: "Ada", harga: 5 },
    });
    expect(withValue(loaded, first, "harga", undefined).rows[0]?.values).toEqual({
      judul: "Bumi",
    });
    expect(loaded.rows[0]).toBe(first);
  });
});

describe("navigasi grid", () => {
  let table: HTMLTableElement;

  const cell = (row: number, column: number) => {
    const found = table.rows[row]?.cells[column];
    if (!found) throw new Error(`Sel ${row},${column} tidak ada`);
    return found;
  };
  const press = (target: HTMLElement, key: string, modifiers: KeyboardEventInit = {}) => {
    let isMoved = false;
    table.addEventListener(
      "keydown",
      (event) => {
        isMoved = moveFocus(event, table);
      },
      { once: true },
    );
    target.dispatchEvent(
      new KeyboardEvent("keydown", {
        key,
        bubbles: true,
        cancelable: true,
        ...modifiers,
      }),
    );
    return isMoved;
  };

  beforeEach(() => {
    const row = `<tr><td><button tabindex="-1"></button></td>
      <th tabindex="-1" data-property="a"></th>
      <td data-property="b"><input type="checkbox" tabindex="-1"></td></tr>`;
    document.body.innerHTML = `<table>
      <thead><tr><th tabindex="-1"></th><th><button tabindex="-1"></button></th>
      <th><button tabindex="-1"></button></th></tr></thead>
      <tbody>${row}${row}</tbody></table>`;
    table = document.querySelector("table") ?? document.createElement("table");
  });

  it("memfokuskan isi interaktif sel dan berhenti di tepi", () => {
    cell(1, 1).focus();
    expect(press(cell(1, 1), "ArrowRight")).toBe(true);
    expect(document.activeElement).toBe(cell(1, 2).querySelector("input"));
    press(cell(1, 2), "ArrowRight");
    expect(document.activeElement).toBe(cell(1, 2).querySelector("input"));
    press(cell(1, 1), "ArrowUp");
    expect(document.activeElement).toBe(cell(0, 1).querySelector("button"));
    press(cell(1, 1), "End", { ctrlKey: true });
    expect(document.activeElement).toBe(cell(2, 2).querySelector("input"));
  });

  it("tidak berpindah ke baris jumlah di kaki tabel", () => {
    table.insertAdjacentHTML(
      "beforeend",
      "<tfoot><tr><td></td><th>Jumlah</th><td>3</td></tr></tfoot>",
    );
    cell(2, 1).focus();
    press(cell(2, 1), "ArrowDown");
    expect(document.activeElement).toBe(cell(2, 1));
    press(cell(1, 1), "End", { ctrlKey: true });
    expect(document.activeElement).toBe(cell(2, 2).querySelector("input"));
  });

  it("membiarkan kombinasi tombol milik browser", () => {
    expect(press(cell(1, 1), "ArrowLeft", { altKey: true })).toBe(false);
    expect(press(cell(1, 1), "ArrowDown", { ctrlKey: true })).toBe(false);
    expect(press(cell(1, 1), "a")).toBe(false);
  });

  it("menjaga tepat satu perhentian Tab", () => {
    const entries = () => [...table.querySelectorAll('[tabindex="0"]')];
    ensureEntry(table);
    expect(entries()).toEqual([cell(1, 1)]);
    setEntry(table, cell(2, 1));
    ensureEntry(table);
    expect(entries()).toEqual([cell(2, 1)]);
    table.rows[2]?.remove();
    ensureEntry(table);
    expect(entries()).toEqual([cell(1, 1)]);
  });

  it("mencari sel berikutnya menurut urutan baca", () => {
    expect(neighbourOf(cell(1, 1), 1)).toBe(cell(1, 2));
    expect(neighbourOf(cell(1, 2), 1)).toBe(cell(2, 1));
    expect(neighbourOf(cell(1, 1), -1)).toBeUndefined();
    expect(neighbourOf(cell(2, 2), 1)).toBeUndefined();
  });
});
