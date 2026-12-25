import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  type AppError,
  NotFoundError,
  PersistenceError,
  StaleWriteError,
} from "@/core/errors";
import { AutosaveQueue } from "@/modules/notes/services/autosave-queue";

/** `save` yang diselesaikan manual, agar urutannya dapat dikendalikan. */
function setup() {
  const saves: { resolve: () => void; reject: (error: Error) => void }[] = [];
  const statuses: string[] = [];
  const queue: AutosaveQueue = new AutosaveQueue({
    save: () =>
      new Promise<void>((resolve, reject) => {
        saves.push({ resolve, reject });
      }),
    onStatusChange: () => statuses.push(queue.status),
  });
  const settle = async (index: number, error?: Error) => {
    if (error) saves[index]?.reject(error);
    else saves[index]?.resolve();
    await vi.advanceTimersByTimeAsync(0);
  };
  return { queue, saves, statuses, settle };
}

const failure = new PersistenceError("disk rusak");

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("AutosaveQueue", () => {
  it("menyimpan sekali setelah jeda tanpa perubahan", async () => {
    const { queue, saves, statuses, settle } = setup();

    queue.markDirty();
    await vi.advanceTimersByTimeAsync(400);
    queue.markDirty();
    await vi.advanceTimersByTimeAsync(499);
    expect(saves).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(saves).toHaveLength(1);
    await settle(0);

    expect(statuses).toEqual(["dirty", "saving", "saved"]);
    expect(queue.isDirty).toBe(false);
  });

  it("tidak pernah menyimpan bersamaan; perubahan selama menyimpan ikut sesudahnya", async () => {
    const { queue, saves, settle } = setup();
    queue.markDirty();
    const flushed = queue.flush();

    queue.markDirty();
    queue.markDirty();
    await vi.advanceTimersByTimeAsync(2000);
    expect(saves).toHaveLength(1);

    await settle(0);
    expect(saves).toHaveLength(2);
    expect(queue.isDirty).toBe(true);
    await settle(1);
    await flushed;

    expect(saves).toHaveLength(2);
    expect(queue.status).toBe("saved");
  });

  it("mencoba lagi dengan jeda 1, 2, 4, 8 detik lalu berhenti dengan perubahan tetap ada", async () => {
    const { queue, saves, settle } = setup();
    queue.markDirty();
    await vi.advanceTimersByTimeAsync(500);

    for (const [index, seconds] of [1, 2, 4, 8].entries()) {
      await settle(index, failure);
      expect(queue.status).toBe("retrying");
      await vi.advanceTimersByTimeAsync(seconds * 1000 - 1);
      expect(saves).toHaveLength(index + 1);
      await vi.advanceTimersByTimeAsync(1);
      expect(saves).toHaveLength(index + 2);
    }
    await settle(4, failure);
    await vi.advanceTimersByTimeAsync(60_000);

    expect(saves).toHaveLength(5);
    expect(queue.status).toBe("failed");
    expect(queue.error).toBe(failure);
    expect(queue.isDirty).toBe(true);
  });

  it("perubahan baru setelah gagal memulai percobaan lagi", async () => {
    const { queue, settle, saves } = setup();
    queue.markDirty();
    for (let attempt = 0; attempt < 5; attempt++) {
      queue.flush().catch(() => undefined);
      await settle(attempt, failure);
    }
    expect(queue.status).toBe("failed");

    queue.markDirty();
    await vi.advanceTimersByTimeAsync(500);
    await settle(5);

    expect(saves).toHaveLength(6);
    expect(queue.status).toBe("saved");
    expect(queue.error).toBeUndefined();
  });

  it("flush gagal bila percobaannya gagal, dan percobaan ulang tetap berjalan", async () => {
    const { queue, saves, settle } = setup();
    queue.markDirty();
    const flushed = expect(queue.flush()).rejects.toBe(failure);
    await settle(0, failure);
    await flushed;

    await vi.advanceTimersByTimeAsync(1000);
    expect(saves).toHaveLength(2);
  });

  it.each<{ conflict: AppError }>([
    { conflict: new StaleWriteError("pages", "a", 1, 2) },
    { conflict: new NotFoundError("pages", "a") },
  ])("tidak mencoba lagi setelah $conflict.name", async ({ conflict }) => {
    const { queue, saves, settle } = setup();
    queue.markDirty();
    queue.flush().catch(() => undefined);
    await settle(0, conflict);

    queue.markDirty();
    await vi.advanceTimersByTimeAsync(60_000);

    expect(saves).toHaveLength(1);
    expect(queue.status).toBe("conflict");
    expect(queue.isDirty).toBe(true);
    await expect(queue.flush()).rejects.toBe(conflict);
  });

  it("discard membuang perubahan tertunda dan menunggu save yang berjalan", async () => {
    const { queue, saves, settle } = setup();
    queue.markDirty();
    queue.flush().catch(() => undefined);
    queue.markDirty();
    const discarded = queue.discard();
    await settle(0, failure);
    await discarded;
    await vi.advanceTimersByTimeAsync(60_000);

    expect(saves).toHaveLength(1);
    expect(queue.status).toBe("saved");
    expect(queue.isDirty).toBe(false);
  });
});
