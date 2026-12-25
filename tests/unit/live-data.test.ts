import { describe, expect, it, vi } from "vitest";
import { createEventBus, type DomainEvent } from "@/core/events";
import { keepLoaded } from "@/shared/live-data";

const settle = () => new Promise((resolve) => setTimeout(resolve));

function setUp() {
  const events = createEventBus<DomainEvent>((error) => {
    throw error;
  });
  const pending: { resolve: () => void; reject: (error: Error) => void }[] = [];
  const load = vi.fn(
    () =>
      new Promise<void>((resolve, reject) => {
        pending.push({ resolve, reject });
      }),
  );
  const onError = vi.fn();
  const stop = keepLoaded(events, ["task.saved", "task.deleted"], load, onError);
  const change = (type: "task.saved" | "page.saved" = "task.saved") => {
    events.publish({ type, id: crypto.randomUUID() });
  };
  return { load, pending, onError, stop, change };
}

describe("keepLoaded", () => {
  it("memuat sekarang dan setiap kali event yang dipilih terjadi", async () => {
    const { load, pending, change } = setUp();
    expect(load).toHaveBeenCalledTimes(1);
    pending[0]?.resolve();
    await settle();

    change("page.saved");
    expect(load).toHaveBeenCalledTimes(1);
    change();
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("menggabungkan event selama memuat menjadi satu pemuatan ulang", async () => {
    const { load, pending, change } = setUp();
    change();
    change();
    change();
    expect(load).toHaveBeenCalledTimes(1);

    pending[0]?.resolve();
    await settle();
    expect(load).toHaveBeenCalledTimes(2);
    pending[1]?.resolve();
    await settle();
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("melaporkan kegagalan tanpa melewatkan event yang datang sementara itu", async () => {
    const { load, pending, onError, change } = setUp();
    change();
    pending[0]?.reject(new Error("gagal"));
    await settle();

    expect(onError).toHaveBeenCalledTimes(1);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("berhenti memuat setelah dihentikan", async () => {
    const { load, pending, stop, change } = setUp();
    change();
    stop();
    pending[0]?.resolve();
    await settle();
    change();
    expect(load).toHaveBeenCalledTimes(1);
  });
});
