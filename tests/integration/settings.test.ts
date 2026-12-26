import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Database } from "@/infrastructure/database/db";
import { IdbKeyValueRepository } from "@/infrastructure/database/repositories/key-value-repository";
import { IdbWorkspaceRepository } from "@/infrastructure/database/repositories/workspace-repository";
import { IdbTransactionRunner } from "@/infrastructure/database/transaction";
import { SettingsService, StorageService, WorkspaceService } from "@/modules/settings";
import type { DeviceStorage } from "@/modules/settings/model/device-storage";
import { openTestDatabase } from "./support";

let db: Database;
let metadata: IdbKeyValueRepository;

beforeEach(async () => {
  db = await openTestDatabase();
  metadata = new IdbKeyValueRepository(db, "metadata");
});

describe("WorkspaceService.ensureDefault", () => {
  const service = () =>
    new WorkspaceService(
      new IdbTransactionRunner(db),
      new IdbWorkspaceRepository(db),
      metadata,
    );

  it("membuat workspace sekali dan memakainya lagi berikutnya", async () => {
    const first = await service().ensureDefault();
    const second = await service().ensureDefault();

    expect(second).toEqual(first);
    expect(await db.count("workspaces")).toBe(1);
    expect(await metadata.get("defaultWorkspaceId")).toBe(first.id);
  });

  it("tetap menghasilkan satu workspace bila dipanggil bersamaan", async () => {
    const [first, second] = await Promise.all([
      service().ensureDefault(),
      service().ensureDefault(),
    ]);

    expect(second).toEqual(first);
    expect(await db.count("workspaces")).toBe(1);
  });

  it("memakai workspace yang ada bila metadata kosong", async () => {
    const existing = await new IdbWorkspaceRepository(db).create({ name: "Dari backup" });

    expect(await service().ensureDefault()).toEqual(existing);
    expect(await metadata.get("defaultWorkspaceId")).toBe(existing.id);
  });
});

describe("SettingsService", () => {
  const service = () => new SettingsService(new IdbKeyValueRepository(db, "settings"));
  const DEFAULTS = {
    theme: "system",
    sidebarCollapsed: false,
    expandedPages: [],
    backupReminderDays: 14,
  };

  it("memakai default sebelum ada yang disimpan", async () => {
    expect(await service().load()).toEqual(DEFAULTS);
  });

  it("menyimpan preferensi untuk pemuatan berikutnya", async () => {
    const settings = service();
    await settings.set("theme", "dark");

    expect(settings.current.theme).toBe("dark");
    expect(await service().load()).toEqual({ ...DEFAULTS, theme: "dark" });
  });

  it("mengembalikan hanya nilai yang rusak ke default", async () => {
    await db.put("settings", { key: "theme", value: "neon", updatedAt: 1 });
    await db.put("settings", { key: "sidebarCollapsed", value: true, updatedAt: 1 });
    await db.put("settings", { key: "backupReminderDays", value: 3, updatedAt: 1 });

    expect(await service().load()).toEqual({ ...DEFAULTS, sidebarCollapsed: true });
  });
});

describe("StorageService.ensurePersistent", () => {
  const fakeDevice = (initial: boolean, granted: boolean) => {
    let persisted = initial;
    return {
      requestPersistence: vi.fn(() => {
        persisted ||= granted;
        return Promise.resolve();
      }),
      getStatus: () => Promise.resolve({ persisted, usage: 10, quota: 100 }),
    } satisfies DeviceStorage;
  };

  it("meminta izin, memperbarui status, dan mencatat hasilnya", async () => {
    const device = fakeDevice(false, true);
    const storage = new StorageService(device, metadata);
    const listener = vi.fn();
    storage.subscribe(listener);

    await storage.ensurePersistent();

    expect(device.requestPersistence).toHaveBeenCalledOnce();
    expect(storage.status).toEqual({ persisted: true, usage: 10, quota: 100 });
    expect(listener).toHaveBeenCalled();
    expect(await metadata.get("storagePersisted")).toBe(true);
  });

  it("tidak meminta lagi bila sudah persisten", async () => {
    const device = fakeDevice(true, true);

    await new StorageService(device, metadata).ensurePersistent();

    expect(device.requestPersistence).not.toHaveBeenCalled();
  });

  it("mencatat penolakan", async () => {
    const storage = new StorageService(fakeDevice(false, false), metadata);

    await storage.ensurePersistent();

    expect(storage.status?.persisted).toBe(false);
    expect(await metadata.get("storagePersisted")).toBe(false);
  });
});
