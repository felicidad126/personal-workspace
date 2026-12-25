import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createEventBus, type DomainEvent } from "@/core/events";
import { dateSchema, timestampSchema } from "@/core/types";
import { createStore, debounce, toSingleLine } from "@/core/utilities";

describe("createEventBus", () => {
  const id = crypto.randomUUID();

  it("hanya memanggil pelanggan tipe yang sama sampai berhenti berlangganan", () => {
    const bus = createEventBus<DomainEvent>(vi.fn());
    const listener = vi.fn();
    const unsubscribe = bus.subscribe("page.saved", listener);

    bus.publish({ type: "page.saved", id });
    bus.publish({ type: "task.saved", id });
    unsubscribe();
    bus.publish({ type: "page.saved", id });

    expect(listener).toHaveBeenCalledExactlyOnceWith({ type: "page.saved", id });
  });

  it("tetap memanggil listener lain bila satu listener gagal", () => {
    const onListenerError = vi.fn();
    const bus = createEventBus<DomainEvent>(onListenerError);
    const error = new Error("listener rusak");
    const healthy = vi.fn();
    bus.subscribe("page.saved", () => {
      throw error;
    });
    bus.subscribe("page.saved", healthy);

    bus.publish({ type: "page.saved", id });

    expect(healthy).toHaveBeenCalledOnce();
    expect(onListenerError).toHaveBeenCalledExactlyOnceWith(error);
  });
});

describe("createStore", () => {
  it("menggabungkan patch dan memberi tahu pelanggan", () => {
    const store = createStore({ count: 0, label: "a" });
    const listener = vi.fn();
    const unsubscribe = store.subscribe(listener);

    store.set({ count: 1 });
    unsubscribe();
    store.set({ count: 2 });

    expect(listener).toHaveBeenCalledExactlyOnceWith({ count: 1, label: "a" });
    expect(store.get()).toEqual({ count: 2, label: "a" });
  });
});

describe("debounce", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("menjalankan panggilan terakhir setelah jeda", () => {
    const fn = vi.fn();
    const debounced = debounce(fn, 500);

    debounced("a");
    vi.advanceTimersByTime(499);
    debounced("b");
    vi.advanceTimersByTime(499);
    expect(fn).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);

    expect(fn).toHaveBeenCalledExactlyOnceWith("b");
  });

  it("flush menjalankan sekarang, sekali saja", () => {
    const fn = vi.fn();
    const debounced = debounce(fn, 500);

    debounced.flush();
    debounced("a");
    debounced.flush();
    vi.runAllTimers();

    expect(fn).toHaveBeenCalledExactlyOnceWith("a");
  });

  it("cancel membuang panggilan yang tertunda", () => {
    const fn = vi.fn();
    const debounced = debounce(fn, 500);

    debounced("a");
    debounced.cancel();
    vi.runAllTimers();

    expect(fn).not.toHaveBeenCalled();
  });
});

describe("toSingleLine", () => {
  it.each([
    ["satu\ndua", "satu dua"],
    ["satu  \n\n   dua\n", "satu dua"],
    ["tanpa baris baru  ", "tanpa baris baru  "],
    ["\n", ""],
  ])("%j menjadi %j", (text, expected) => {
    expect(toSingleLine(text)).toBe(expected);
  });

  it("tetap cepat untuk tempelan yang penuh spasi", () => {
    const start = performance.now();
    toSingleLine(`${" ".repeat(200_000)}x\ny`);
    expect(performance.now() - start).toBeLessThan(200);
  });
});

it("tanggal yang diterima skema selalu dapat ditampilkan", () => {
  const edges = [0, 8.64e15, 8.64e15 + 1, 9e15];
  const accepts = (schema: typeof dateSchema, value: number) =>
    schema.safeParse(value).success;

  expect(edges.map((value) => accepts(timestampSchema, value))).toEqual([
    true,
    true,
    false,
    false,
  ]);
  expect([-8.64e15, -8.64e15 - 1].map((value) => accepts(dateSchema, value))).toEqual([
    true,
    false,
  ]);
  expect(() => new Date(8.64e15).toISOString()).not.toThrow();
});
