// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  matchRoute,
  pathFromHash,
  startRouter,
  type Route,
  type RouterOptions,
} from "@/app/router";

describe("pathFromHash", () => {
  it.each([
    ["", "/"],
    ["#", "/"],
    ["#/", "/"],
    ["#/notes/", "/notes"],
    ["#/notes/123", "/notes/123"],
    ["#/search?q=a/b&type=note", "/search"],
  ])("%j menjadi %j", (hash, path) => {
    expect(pathFromHash(hash)).toBe(path);
  });
});

describe("matchRoute", () => {
  const route = (path: string): Route => ({ path, title: path, mount: vi.fn() });
  const routes = [route("/"), route("/notes"), route("/notes/:id")];

  it("membedakan daftar dan detail", () => {
    expect(matchRoute(routes, "/notes")?.route.path).toBe("/notes");
    expect(matchRoute(routes, "/notes/abc")).toMatchObject({
      route: { path: "/notes/:id" },
      params: { id: "abc" },
    });
  });

  it("mengembalikan undefined bila tidak ada yang cocok", () => {
    expect(matchRoute(routes, "/notes/abc/edit")).toBeUndefined();
    expect(matchRoute(routes, "/lain")).toBeUndefined();
  });
});

describe("startRouter", () => {
  let outlet: HTMLElement;
  let events: string[];
  let stop: () => void;

  const page = (name: string): Omit<Route, "path"> => ({
    title: name,
    mount: (target) => {
      events.push(`mount ${name}`);
      target.innerHTML = `<h1 tabindex="-1">${name}</h1>`;
      return () => {
        events.push(`unmount ${name}`);
        target.replaceChildren();
      };
    },
  });
  const start = (overrides: Partial<RouterOptions> = {}) => {
    stop = startRouter({
      outlet,
      routes: [
        { path: "/", ...page("home") },
        { path: "/a", ...page("a") },
        { path: "/b", ...page("b") },
      ],
      fallback: page("missing"),
      onNavigate: vi.fn(),
      onError: vi.fn(),
      ...overrides,
    });
  };
  const goTo = (path: string) => {
    location.hash = `#${path}`;
    window.dispatchEvent(new Event("hashchange"));
  };

  beforeEach(() => {
    events = [];
    location.hash = "";
    outlet = document.createElement("main");
    document.body.replaceChildren(outlet);
  });
  afterEach(() => {
    stop();
  });

  it("memasang halaman awal tanpa merebut fokus, lalu memindahkannya saat navigasi", async () => {
    const onNavigate = vi.fn();
    start({ onNavigate });
    expect(events).toEqual(["mount home"]);
    expect(document.activeElement).toBe(document.body);

    goTo("/a");
    await vi.waitFor(() => {
      expect(events).toEqual(["mount home", "unmount home", "mount a"]);
    });

    expect(document.activeElement?.textContent).toBe("a");
    expect(onNavigate).toHaveBeenLastCalledWith("/a", "a");
  });

  it("menampilkan fallback untuk alamat yang tidak dikenal", () => {
    location.hash = "#/tidak-ada";
    start();

    expect(events).toEqual(["mount missing"]);
  });

  it("menunggu beforeLeave, dan hanya navigasi terakhir yang dipasang", async () => {
    const releases: (() => void)[] = [];
    start({
      beforeLeave: () =>
        new Promise((resolve) => {
          releases.push(resolve);
        }),
    });

    goTo("/a");
    goTo("/b");
    expect(events).toEqual(["mount home"]);
    for (const release of releases) release();

    await vi.waitFor(() => {
      expect(events).toEqual(["mount home", "unmount home", "mount b"]);
    });
  });

  it("tetap di halaman semula bila pengguna kembali selama menunggu", async () => {
    let release = () => {};
    start({
      beforeLeave: () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    });

    goTo("/a");
    goTo("/");
    release();
    await new Promise((resolve) => setTimeout(resolve));

    expect(events).toEqual(["mount home"]);
  });

  it("melaporkan kegagalan beforeLeave tanpa menahan navigasi", async () => {
    const error = new Error("gagal menyimpan");
    const onError = vi.fn();
    start({ onError, beforeLeave: () => Promise.reject(error) });

    goTo("/a");

    await vi.waitFor(() => {
      expect(events).toContain("mount a");
    });
    expect(onError).toHaveBeenCalledExactlyOnceWith(error);
  });
});
