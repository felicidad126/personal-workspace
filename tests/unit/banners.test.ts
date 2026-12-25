import { describe, expect, it, vi } from "vitest";
import { createBanners } from "@/app/banners";

const banner = (message: string) => ({ message });

describe("createBanners", () => {
  it("menampilkan yang paling penting, apa pun urutan datangnya", () => {
    const banners = createBanners();
    banners.set("install", banner("pasang"));
    banners.set("connection", banner("terputus"));
    banners.set("update", banner("versi baru"));
    expect(banners.current?.message).toBe("terputus");

    banners.set("connection", undefined);
    expect(banners.current?.message).toBe("versi baru");
    banners.set("update", undefined);
    expect(banners.current?.message).toBe("pasang");
    banners.set("install", undefined);
    expect(banners.current).toBeUndefined();
  });

  it("memberi tahu setiap perubahan", () => {
    const banners = createBanners();
    const listener = vi.fn();
    banners.subscribe(listener);
    banners.set("backup", banner("backup"));
    expect(listener).toHaveBeenCalledOnce();
  });
});
