// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppServiceWorker } from "@/infrastructure/pwa/app-service-worker";
import { detectManualInstall } from "@/infrastructure/pwa/browser-app-installer";
import {
  shouldInviteToInstall,
  type InstallMethod,
} from "@/modules/settings/model/app-installer";
import { isStorageNearlyFull } from "@/modules/settings/model/storage-pressure";
import { InstallService } from "@/modules/settings/services/install-service";

describe("detectManualInstall", () => {
  const APPLE = "Apple Computer, Inc.";

  it.each([
    ["iPhone", APPLE, "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0)", 5, "ios"],
    ["iPad yang menyamar sebagai Mac", APPLE, "Mozilla/5.0 (Macintosh)", 5, "ios"],
    ["Mac", APPLE, "Mozilla/5.0 (Macintosh)", 0, "macos"],
    ["Chrome di Android", "Google Inc.", "Mozilla/5.0 (Linux; Android 16)", 5, undefined],
    ["Firefox", "", "Mozilla/5.0 (Macintosh)", 0, undefined],
  ])("%s", (_name, vendor, userAgent, maxTouchPoints, expected) => {
    expect(detectManualInstall({ vendor, userAgent, maxTouchPoints })).toBe(expected);
  });
});

describe("shouldInviteToInstall", () => {
  it.each<[InstallMethod, boolean, boolean]>([
    ["ios", true, true],
    ["macos", false, true],
    ["prompt", false, true],
    ["prompt", true, false],
    ["unavailable", false, false],
    ["installed", false, false],
  ])("%s dengan izin permanen %s: %s", (method, isPersisted, expected) => {
    expect(shouldInviteToInstall(method, isPersisted)).toBe(expected);
  });
});

describe("isStorageNearlyFull", () => {
  it.each([
    [{ usage: 79, quota: 100 }, false],
    [{ usage: 80, quota: 100 }, true],
    [{ usage: 5 }, false],
    [{ usage: 0, quota: 0 }, false],
    [{}, false],
  ])("%o: %s", (status, expected) => {
    expect(isStorageNearlyFull(status)).toBe(expected);
  });
});

/** Tiruan secukupnya: hanya bagian yang dibaca `AppServiceWorker`. */
class FakeWorker extends EventTarget {
  readonly messages: unknown[] = [];
  postMessage(message: unknown) {
    this.messages.push(message);
  }
}
class FakeRegistration extends EventTarget {
  active: FakeWorker | null = null;
  waiting: FakeWorker | null = null;
  installing: FakeWorker | null = null;
  readonly update = vi.fn(() => Promise.resolve());
}
class FakeContainer extends EventTarget {
  controller: FakeWorker | null = null;
  registered: FakeRegistration | undefined;
  readonly #registration: FakeRegistration;

  constructor(registration: FakeRegistration) {
    super();
    this.#registration = registration;
    if (registration.active) this.registered = registration;
  }
  getRegistration() {
    return Promise.resolve(this.registered);
  }
  register() {
    this.registered = this.#registration;
    return Promise.resolve(this.#registration);
  }
}

describe("AppServiceWorker", () => {
  const HOUR_MS = 60 * 60 * 1000;
  let registration: FakeRegistration;
  let now: number;

  beforeEach(() => {
    registration = new FakeRegistration();
    now = 0;
  });
  afterEach(() => {
    Reflect.deleteProperty(navigator, "serviceWorker");
    vi.restoreAllMocks();
  });

  const start = async () => {
    const container = new FakeContainer(registration);
    if (registration.active) container.controller = registration.active;
    Object.defineProperty(navigator, "serviceWorker", {
      value: container,
      configurable: true,
    });
    const worker = new AppServiceWorker();
    const onReplaced = vi.fn();
    await worker.start(onReplaced, () => now);
    return { container, worker, onReplaced };
  };

  it("tidak menganggap pemasangan pertama sebagai versi baru", async () => {
    const first = new FakeWorker();
    registration.installing = first;
    const { container, worker, onReplaced } = await start();
    expect(worker.status).toBe("preparing");

    registration.installing = null;
    registration.waiting = first;
    first.dispatchEvent(new Event("statechange"));
    expect(worker).toMatchObject({ status: "preparing", hasUpdate: false });

    registration.waiting = null;
    registration.active = first;
    first.dispatchEvent(new Event("statechange"));
    container.dispatchEvent(new Event("controllerchange"));
    expect(worker.status).toBe("ready");
    expect(onReplaced).not.toHaveBeenCalled();

    container.dispatchEvent(new Event("controllerchange"));
    expect(onReplaced).toHaveBeenCalledOnce();
  });

  it("menawarkan versi baru dan mengaktifkannya hanya bila diminta", async () => {
    registration.active = new FakeWorker();
    const { container, worker, onReplaced } = await start();
    const next = new FakeWorker();
    registration.installing = next;
    registration.dispatchEvent(new Event("updatefound"));
    expect(worker.hasUpdate).toBe(false);

    registration.installing = null;
    registration.waiting = next;
    next.dispatchEvent(new Event("statechange"));
    expect(worker.hasUpdate).toBe(true);
    expect(next.messages).toEqual([]);

    worker.activateUpdate();
    expect(next.messages).toEqual([{ type: "SKIP_WAITING" }]);
    container.dispatchEvent(new Event("controllerchange"));
    expect(onReplaced).toHaveBeenCalledOnce();
  });

  it("mengenali versi baru yang sudah menunggu sejak kunjungan sebelumnya", async () => {
    registration.active = new FakeWorker();
    registration.waiting = new FakeWorker();
    const { worker } = await start();
    expect(worker.hasUpdate).toBe(true);
  });

  it("memeriksa versi baru saat dibuka lagi, paling sering sejam sekali", async () => {
    registration.active = new FakeWorker();
    await start();
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
    const returnToPage = () => document.dispatchEvent(new Event("visibilitychange"));

    now = HOUR_MS - 1;
    returnToPage();
    expect(registration.update).not.toHaveBeenCalled();

    now = HOUR_MS;
    online.mockReturnValue(false);
    returnToPage();
    expect(registration.update).not.toHaveBeenCalled();

    online.mockReturnValue(true);
    returnToPage();
    returnToPage();
    expect(registration.update).toHaveBeenCalledOnce();
  });

  it("tetap berfungsi di browser tanpa service worker", async () => {
    const worker = new AppServiceWorker();
    await worker.start(vi.fn());
    expect(worker).toMatchObject({ status: "unavailable", hasUpdate: false });
  });
});

describe("InstallService", () => {
  it("mengingat ajakan yang ditutup", async () => {
    const stored = new Map<string, unknown>();
    const metadata = {
      get: (key: string) => Promise.resolve(stored.get(key)),
      getAll: () => Promise.resolve({}),
      set: (key: string, value: unknown) => {
        stored.set(key, value);
        return Promise.resolve();
      },
    };
    const installer = {
      method: "prompt" as const,
      subscribe: () => () => undefined,
      prompt: vi.fn(() => Promise.resolve()),
    };
    const service = new InstallService(installer, metadata, () => 123);

    expect(await service.isInviteDismissed()).toBe(false);
    await service.dismissInvite();

    expect(await service.isInviteDismissed()).toBe(true);
    expect(stored.get("installInviteDismissedAt")).toBe(123);
    // Menutup ajakan tidak menghilangkan pemasangan dari Settings.
    await service.install();
    expect(installer.prompt).toHaveBeenCalledOnce();
  });
});
